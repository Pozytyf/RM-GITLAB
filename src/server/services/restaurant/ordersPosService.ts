import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { generateId, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastOrderTrackerEvent, broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { operationsRepository } from '../../repositories/operationsRepository.ts';
import { AppError } from '../errors.ts';
import {
  applyOrderPromoAndLoyaltyDiscounts,
  awardLoyaltyPointsOnPaidOrder,
  insertDeferredLoyaltyTransaction,
  loadActivePromotions,
  resolveItemOptionsSelection,
  resolveItemPortionSelection,
  reverseOrderPromoAndLoyaltyDiscounts,
} from '../pricingEngine.ts';
import { roundStockQty } from '../../../shared/stockUnits.ts';
import {
  aggregatePrepStatus,
  isNextPrepStep,
  resolveAllowedPrepStations,
  selectEligiblePrepLines,
  type PrepStation,
  type PrepStatus,
} from '../prepWorkflow.ts';
import { parseDateFilter } from './shared.ts';
import { dispatchCriticalStockAlert } from './stocksService.ts';
import { notifyTableAssignedWaiter } from './tablesService.ts';
import { autoPostOperationalSourceInTx } from './accountingService.ts';
import { recordTreasuryMovementTx } from './managementService.ts';

export async function getOrders(
  auth: AuthContext,
  query?: {
    page?: unknown;
    limit?: unknown;
    status?: unknown;
    orderType?: unknown;
    tableId?: unknown;
    search?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    sortBy?: unknown;
    sortDir?: unknown;
  },
) {
  const rid = auth.restaurantId!;
  const hasOrdersWrite = auth.permissions.includes('orders:write');
  const hasKitchenWrite = auth.permissions.includes('kitchen:write');
  const isSuperAdmin = auth.permissions.includes('superadmin:all');
  const hasPosOrFinance = auth.permissions.some((p) =>
    ['pos:use', 'pos:pay', 'finance:read'].includes(p),
  );
  const stationScope = resolveAllowedPrepStations(auth.permissions);
  const canSeeAllStations =
    hasOrdersWrite ||
    hasKitchenWrite ||
    isSuperAdmin ||
    hasPosOrFinance ||
    !stationScope.ok;
  const hasContactAndPricing = auth.permissions.some((p) =>
    ['orders:write', 'pos:use', 'pos:pay', 'finance:read', 'superadmin:all'].includes(p),
  );

  const result = await restaurantRepository.findOrdersWithItemsPaginated(rid, {
    page: query?.page !== undefined ? Number(query.page) : undefined,
    limit: query?.limit !== undefined ? Number(query.limit) : undefined,
    status: typeof query?.status === 'string' ? query.status : undefined,
    orderType: typeof query?.orderType === 'string' ? query.orderType : undefined,
    tableId: typeof query?.tableId === 'string' ? query.tableId : undefined,
    search: typeof query?.search === 'string' ? query.search : undefined,
    startDate: parseDateFilter(query?.startDate),
    endDate: parseDateFilter(query?.endDate),
    sortBy: typeof query?.sortBy === 'string' ? query.sortBy : undefined,
    sortDir: query?.sortDir === 'asc' ? 'asc' : 'desc',
    includePhoneSearch: hasContactAndPricing,
  });

  const filteredOrders = result.orders
    .map((order) => {
      const rawItems = Array.isArray(order.items)
        ? (order.items as Array<Record<string, unknown>>)
        : [];
      const stationItems =
        canSeeAllStations || !stationScope.ok
          ? rawItems
          : rawItems.filter((it) => {
              const st: PrepStation = it.station === 'BAR' ? 'BAR' : 'KITCHEN';
              return stationScope.stations.has(st);
            });

      if (!canSeeAllStations && stationItems.length === 0) {
        return null;
      }

      const visibleItems = hasContactAndPricing
        ? stationItems
        : stationItems.map((it) => ({
            ...it,
            unitPriceXof: 0,
            optionsDeltaXof: 0,
            lineTotalXof: 0,
          }));

      if (hasContactAndPricing) {
        return {
          ...order,
          items: visibleItems,
        };
      }

      return {
        ...order,
        customerPhone: '',
        customerEmail: '',
        deliveryAddress: '',
        subtotalXof: 0,
        discountXof: 0,
        taxXof: 0,
        totalXof: 0,
        paidXof: 0,
        deliveryFeeXof: 0,
        items: visibleItems,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  return {
    orders: filteredOrders,
    pagination: result.pagination,
  };
}

export async function createPosOrder(
  auth: AuthContext,
  body: Record<string, unknown>,
  offlineMeta?: { origin: 'pos-queue'; createdAt?: string; localRef?: string },
) {
  const rid = auth.restaurantId!;
  const {
    orderType,
    tableId,
    customerName,
    customerPhone,
    discountXof,
    promoCode,
    loyaltyPointsToUse,
    notes,
    items,
    combos,
    idempotencyKey,
  } = body || {};

  const rawItems = Array.isArray(items) ? items : [];
  const rawCombos = Array.isArray(combos) ? [...combos] : [];
  if (rawItems.length === 0 && rawCombos.length === 0) {
    throw new AppError(
      400,
      'La commande doit contenir au moins un article ou une formule.',
    );
  }

  if (idempotencyKey) {
    const existing = await restaurantRepository.findOrderByIdempotencyKey(
      rid,
      String(idempotencyKey),
    );
    if (existing) {
      return { order: existing, deduplicated: true };
    }
  }

  const resto = await restaurantRepository.findRestaurantTaxAndMode(rid);
  const now = new Date().toISOString();
  const orderId = generateId('ord');

  const txOutcome = await withTransaction(async (trx) => {
    if (idempotencyKey) {
      const existingInTx = await restaurantRepository.findOrderByIdempotencyKey(
        rid,
        String(idempotencyKey),
        trx,
      );
      if (existingInTx) {
        return {
          deduplicatedOrder: existingInTx,
          orderNumber: String(existingInTx.order_number || ''),
          deductionResult: { deductedCount: 0, lowStocksTriggered: [] },
          createdTotalXof: Number(existingInTx.total_xof || 0),
          createdDiscountXof: 0,
          createdLines: [],
        };
      }
    }

    if (tableId) {
      const tbl = await restaurantRepository.findTableById(String(tableId), rid, trx);
      if (!tbl) {
        throw new AppError(404, 'Table introuvable pour cet établissement.');
      }
    }

    const seq = await restaurantRepository.allocateNextSequence(rid, 'order', trx);
    const nextOrderNumber = `CMD-${seq}`;
    const activePromos = await loadActivePromotions(trx, rid);

    let grossXof = 0;
    const lines: Array<{
      id: string;
      menuItemId: string;
      portionId: string | null;
      portionLabel: string | null;
      name: string;
      station: string;
      unitPriceXof: number;
      costPriceXof: number;
      optionsSummary: string;
      optionsDeltaXof: number;
      quantity: number;
      lineTotalXof: number;
      notes: string;
    }> = [];
    const recipeDeductItems: Array<{ menuItemId: string; quantity: number }> = [];

    for (const rawLine of rawItems) {
      const line = rawLine as {
        menuItemId?: unknown;
        comboId?: unknown;
        portionId?: unknown;
        quantity?: unknown;
        optionIds?: unknown;
        notes?: unknown;
      };
      if (line.comboId) {
        rawCombos.push({
          comboId: line.comboId,
          quantity: line.quantity,
          notes: line.notes,
        });
        continue;
      }
      const qty = Math.max(1, Math.min(200, Math.floor(Number(line.quantity) || 1)));
      const menuItem = await restaurantRepository.findMenuItemWithStation(
        String(line.menuItemId),
        rid,
        trx,
      );
      if (!menuItem || !menuItem.available) {
        throw new AppError(400, 'Article indisponible dans le catalogue.');
      }

      const portionRes = resolveItemPortionSelection({
        itemName: String(menuItem.name),
        basePriceXof: Number(menuItem.price_xof),
        baseCostPriceXof: Number(menuItem.cost_price_xof || 0),
        categoryId: String(menuItem.category_id),
        portionsJson: menuItem.portions_json,
        selectedPortionId:
          typeof line.portionId === 'string' ? line.portionId : null,
        promotions: activePromos,
      });

      const reqOptIds: string[] = Array.isArray(line.optionIds)
        ? line.optionIds.map(String)
        : [];
      const { optionsSummary, optionsDeltaXof } = resolveItemOptionsSelection({
        itemName: String(menuItem.name),
        legacyOptionsJson: menuItem.options_json,
        optionGroupsJson: menuItem.option_groups_json,
        selectedOptionIds: reqOptIds,
      });

      const unit = portionRes.effectiveUnitPriceXof;
      const costSnapshot = portionRes.costPriceXof;
      const lineTotal = (unit + optionsDeltaXof) * qty;
      grossXof += lineTotal;

      const baseDisplayName = portionRes.portionLabel
        ? `${String(menuItem.name)} · ${portionRes.portionLabel}`
        : String(menuItem.name);

      lines.push({
        id: generateId('oi'),
        menuItemId: String(menuItem.id),
        portionId: portionRes.portionId,
        portionLabel: portionRes.portionLabel,
        name: portionRes.promoLabel
          ? `${baseDisplayName} (${portionRes.promoLabel})`
          : baseDisplayName,
        station: String(menuItem.station || 'KITCHEN'),
        unitPriceXof: unit,
        costPriceXof: costSnapshot,
        optionsSummary,
        optionsDeltaXof,
        quantity: qty,
        lineTotalXof: lineTotal,
        notes: String(line.notes || '').slice(0, 200),
      });
      recipeDeductItems.push({
        menuItemId: String(menuItem.id),
        quantity: roundStockQty(qty * portionRes.stockMultiplier),
      });
    }

    if (rawCombos.length > 0) {
      const fallbackItem = (await trx('menu_items')
        .select('id')
        .where('restaurant_id', rid)
        .first()) as { id: string } | undefined;

      for (const rawCombo of rawCombos) {
        const cObj = (rawCombo || {}) as {
          comboId?: unknown;
          quantity?: unknown;
          notes?: unknown;
        };
        const combo = await operationsRepository.findComboById(
          String(cObj.comboId || ''),
          rid,
          trx,
        );
        if (!combo || !combo.active) {
          throw new AppError(400, 'Formule indisponible.');
        }
        const qty = Math.max(1, Math.min(50, Math.floor(Number(cObj.quantity || 1))));
        const linkedMenuItemId =
          combo.items.find((ci) => ci.menuItemId)?.menuItemId || fallbackItem?.id;
        if (!linkedMenuItemId) {
          throw new AppError(
            400,
            'La formule doit être rattachée à au moins un plat du catalogue.',
          );
        }
        const lineTotal = combo.priceXof * qty;
        grossXof += lineTotal;
        lines.push({
          id: generateId('oi'),
          menuItemId: linkedMenuItemId,
          portionId: null,
          portionLabel: null,
          name: `Formule · ${combo.name}`,
          station: 'KITCHEN',
          unitPriceXof: combo.priceXof,
          costPriceXof: 0,
          optionsSummary: combo.items
            .map((ci) => `${ci.quantity}x ${ci.label}`)
            .join(' + '),
          optionsDeltaXof: 0,
          quantity: qty,
          lineTotalXof: lineTotal,
          notes: String(cObj.notes || '').slice(0, 200),
        });
        for (const ci of combo.items) {
          if (ci.menuItemId) {
            recipeDeductItems.push({
              menuItemId: ci.menuItemId,
              quantity: ci.quantity * qty,
            });
          }
        }
      }
    }

    const promoLoyalty = await applyOrderPromoAndLoyaltyDiscounts({
      kx: trx,
      restaurantId: rid,
      grossXof,
      manualDiscountXof: Number(discountXof || 0),
      promoCode: promoCode ? String(promoCode) : undefined,
      customerPhone: customerPhone ? String(customerPhone) : undefined,
      loyaltyPointsToUse: Number(loyaltyPointsToUse || 0),
      orderId,
      orderNumber: nextOrderNumber,
      nowIso: now,
      deferLoyaltyTransaction: true,
    });

    const discount = promoLoyalty.discountXof;
    const totalXof = Math.max(0, grossXof - discount);
    const taxRate = Number(resto?.tax_rate_percent || 18);
    const subtotalXof = Math.round(totalXof / (1 + taxRate / 100));
    const taxXof = totalXof - subtotalXof;

    const resolvedOrderType =
      orderType === 'TAKEAWAY' ||
      orderType === 'DELIVERY' ||
      orderType === 'CLICK_COLLECT'
        ? orderType
        : 'DINE_IN';

    await restaurantRepository.insertPosOrder(
      {
        orderId,
        rid,
        orderNumber: nextOrderNumber,
        orderType: resolvedOrderType,
        tableId: tableId ? String(tableId) : null,
        customerName: String(customerName || 'Client sur place').slice(0, 80),
        customerPhone: String(customerPhone || '').slice(0, 30),
        promoCode: promoLoyalty.appliedPromoCode,
        loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
        subtotalXof,
        discountXof: discount,
        taxXof,
        totalXof,
        notes: String(notes || '').slice(0, 300),
        idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
        userId: auth.userId,
        now,
        lines,
      },
      trx,
    );

    await insertDeferredLoyaltyTransaction({
      kx: trx,
      restaurantId: rid,
      loyaltyCustomerId: promoLoyalty.loyaltyCustomerId,
      loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
      orderId,
      orderNumber: nextOrderNumber,
      nowIso: now,
    });

    const deducted = await restaurantRepository.deductStocksForOrderItems(
      {
        rid,
        orderId,
        orderNumber: nextOrderNumber,
        items: recipeDeductItems,
        userId: auth.userId,
        now,
      },
      trx,
    );

    const sellableDeducted = await restaurantRepository.deductSellableMenuStocks(
      {
        rid,
        orderId,
        orderNumber: nextOrderNumber,
        items: recipeDeductItems,
        userId: auth.userId,
        now,
      },
      trx,
    );

    if (offlineMeta?.origin === 'pos-queue') {
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'OFFLINE_ORDER_SYNCED',
        targetType: 'ORDER',
        targetId: orderId,
        details: `${nextOrderNumber} (${totalXof} FCFA) · Ref locale=${offlineMeta.localRef || 'N/A'} · Créée hors-ligne=${offlineMeta.createdAt || now}`,
      });
    }

    await autoPostOperationalSourceInTx(
      {
        rid,
        actorUserId: auth.userId,
        sourceType: 'ORDER',
        sourceId: orderId,
      },
      trx,
    );

    return {
      deduplicatedOrder: null as Record<string, unknown> | null,
      orderNumber: nextOrderNumber,
      deductionResult: {
        deductedCount: deducted.deductedCount + sellableDeducted.deductedCount,
        lowStocksTriggered: [
          ...deducted.lowStocksTriggered,
          ...sellableDeducted.lowStocksTriggered,
        ],
      },
      createdTotalXof: totalXof,
      createdDiscountXof: discount,
      createdLines: lines,
    };
  });

  if (txOutcome.deduplicatedOrder) {
    return { order: txOutcome.deduplicatedOrder, deduplicated: true };
  }

  const {
    orderNumber,
    deductionResult,
    createdTotalXof,
    createdDiscountXof,
    createdLines,
  } = txOutcome;

  if (deductionResult.deductedCount > 0) {
    broadcastRestaurantEvent(rid, 'stock:updated', {
      orderId,
      orderNumber,
      deductedCount: deductionResult.deductedCount,
    });
    for (const low of deductionResult.lowStocksTriggered) {
      await dispatchCriticalStockAlert({
        restaurantId: rid,
        auth,
        stockId: low.id,
        stockName: low.name,
        quantity: low.quantity,
        minThreshold: low.minThreshold,
        unit: low.unit,
        supplierName: low.supplierName,
      });
    }
  }

  const resolvedTableId = tableId ? String(tableId) : null;
  const resolvedCustomer = String(customerName || 'Client sur place').slice(0, 80);

  broadcastRestaurantEvent(rid, 'order:created', {
    orderId,
    orderNumber,
    tableId: resolvedTableId,
    totalXof: createdTotalXof,
  });

  if (resolvedTableId || orderType === 'DINE_IN') {
    await notifyTableAssignedWaiter({
      restaurantId: rid,
      tableId: resolvedTableId,
      orderId,
      orderNumber,
      eventKind: 'ORDER_CREATED',
      totalXof: createdTotalXof,
      customerName: resolvedCustomer,
    });
  }

  return {
    deduplicated: false,
    order: {
      id: orderId,
      orderNumber,
      discountXof: createdDiscountXof,
      totalXof: createdTotalXof,
      status: 'PENDING',
      items: createdLines,
    },
  };
}

export async function updateOrderPrepStatus(
  auth: AuthContext,
  orderId: string,
  prepStatusRaw: unknown,
  stationRaw?: unknown,
) {
  const rid = auth.restaurantId!;
  const stationScope = resolveAllowedPrepStations(auth.permissions, stationRaw);
  if (!stationScope.ok) {
    const scopeError = 'error' in stationScope ? stationScope.error : 'NO_PERMISSION';
    if (scopeError === 'INVALID_STATION') {
      throw new AppError(400, 'Poste de préparation invalide.');
    }
    if (scopeError === 'STATION_FORBIDDEN') {
      throw new AppError(403, 'Vous n’êtes pas autorisé à modifier ce poste.');
    }
    throw new AppError(403, 'Permission cuisine/bar insuffisante.');
  }

  const nextPrepStatus = String(prepStatusRaw || '') as PrepStatus;
  if (!['PREPARING', 'READY', 'SERVED'].includes(nextPrepStatus)) {
    throw new AppError(400, 'Statut de préparation invalide.');
  }

  const effectiveStations = stationScope.stations;

  const txResult = await withTransaction(async (trx) => {
    const foundOrder = await restaurantRepository.findOrderForUpdate(orderId, rid, trx);
    if (!foundOrder) {
      throw new AppError(404, 'Commande introuvable.');
    }
    if (foundOrder.status === 'CANCELLED') {
      throw new AppError(409, 'Une commande annulée ne peut plus être modifiée.');
    }
    if (foundOrder.status === 'PAID') {
      throw new AppError(409, 'Une commande réglée ne peut plus changer de statut.');
    }

    const items = await restaurantRepository.findOrderItemsForPrep(orderId, trx);
    const prepLines = items.map((l) => ({
      id: l.id,
      station: (l.station === 'BAR' ? 'BAR' : 'KITCHEN') as PrepStation,
      prepStatus: (l.prep_status || 'PENDING') as PrepStatus,
    }));
    const eligible = selectEligiblePrepLines(prepLines, effectiveStations, nextPrepStatus);
    if (eligible.length === 0) {
      throw new AppError(
        409,
        'Aucune ligne éligible à cette étape de préparation pour votre poste.',
      );
    }

    const changedIds = eligible.map((l) => l.id);
    await restaurantRepository.updateOrderItemsPrepStatusByIds(
      orderId,
      changedIds,
      nextPrepStatus,
      trx,
    );

    const changedSet = new Set(changedIds);
    const updatedStatuses = prepLines.map((l) =>
      changedSet.has(l.id) ? nextPrepStatus : l.prepStatus,
    );
    const nextOrderStatus = aggregatePrepStatus(updatedStatuses);
    if (nextOrderStatus !== foundOrder.status) {
      await restaurantRepository.updateOrderStatusOnly(orderId, rid, nextOrderStatus, trx);
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'ORDER_PREP_UPDATED',
      targetType: 'ORDER',
      targetId: orderId,
      details: `${Array.from(effectiveStations).join(',')} -> ${nextPrepStatus} (${changedIds.length} ligne(s), statut=${nextOrderStatus})`,
    });

    return {
      changedCount: changedIds.length,
      orderStatus: nextOrderStatus,
      previousOrderStatus: foundOrder.status,
      tableId: foundOrder.table_id,
    };
  });

  broadcastRestaurantEvent(rid, 'order:updated', {
    orderId,
    status: txResult.orderStatus,
  });
  broadcastOrderTrackerEvent(orderId, 'order:updated', {
    orderId,
    status: txResult.orderStatus,
  });

  if (
    txResult.orderStatus === 'READY' &&
    txResult.previousOrderStatus !== 'READY' &&
    txResult.tableId
  ) {
    await notifyTableAssignedWaiter({
      restaurantId: rid,
      tableId: txResult.tableId,
      orderId,
      eventKind: 'ORDER_READY',
    });
  }

  return {
    ok: true,
    orderId,
    changedCount: txResult.changedCount,
    orderStatus: txResult.orderStatus,
  };
}

export async function updateOrderItemPrepStatus(
  auth: AuthContext,
  orderId: string,
  itemId: string,
  prepStatusRaw: unknown,
) {
  const rid = auth.restaurantId!;
  const stationScope = resolveAllowedPrepStations(auth.permissions);
  if (!stationScope.ok) {
    throw new AppError(403, 'Permission cuisine/bar insuffisante.');
  }

  const nextPrepStatus = String(prepStatusRaw || '') as PrepStatus;
  if (!['PREPARING', 'READY', 'SERVED'].includes(nextPrepStatus)) {
    throw new AppError(400, 'Statut de préparation invalide.');
  }

  const txResult = await withTransaction(async (trx) => {
    const foundOrder = await restaurantRepository.findOrderForUpdate(orderId, rid, trx);
    if (!foundOrder) {
      throw new AppError(404, 'Commande introuvable.');
    }
    if (foundOrder.status === 'CANCELLED') {
      throw new AppError(409, 'Une commande annulée ne peut plus être modifiée.');
    }
    if (foundOrder.status === 'PAID') {
      throw new AppError(409, 'Une commande réglée ne peut plus changer de statut.');
    }

    const items = await restaurantRepository.findOrderItemsForPrep(orderId, trx);
    const targetItem = items.find((l) => l.id === itemId);
    if (!targetItem) {
      throw new AppError(404, 'Article de commande introuvable.');
    }

    const itemStation: PrepStation = targetItem.station === 'BAR' ? 'BAR' : 'KITCHEN';
    if (!stationScope.stations.has(itemStation)) {
      throw new AppError(403, 'Vous n’êtes pas autorisé à modifier ce poste.');
    }

    const currentPrepStatus = (targetItem.prep_status || 'PENDING') as PrepStatus;
    if (!isNextPrepStep(currentPrepStatus, nextPrepStatus)) {
      throw new AppError(
        409,
        `Transition impossible pour cet article (${currentPrepStatus} -> ${nextPrepStatus}).`,
      );
    }

    await restaurantRepository.updateOrderItemsPrepStatusByIds(
      orderId,
      [itemId],
      nextPrepStatus,
      trx,
    );

    const updatedStatuses = items.map((l) =>
      l.id === itemId ? nextPrepStatus : ((l.prep_status || 'PENDING') as PrepStatus),
    );
    const nextOrderStatus = aggregatePrepStatus(updatedStatuses);
    if (nextOrderStatus !== foundOrder.status) {
      await restaurantRepository.updateOrderStatusOnly(orderId, rid, nextOrderStatus, trx);
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'ORDER_ITEM_PREP_UPDATED',
      targetType: 'ORDER_ITEM',
      targetId: itemId,
      details: `${orderId} · ${itemStation}: ${targetItem.prep_status} -> ${nextPrepStatus} (statut=${nextOrderStatus})`,
    });

    return {
      orderStatus: nextOrderStatus,
      previousOrderStatus: foundOrder.status,
      tableId: foundOrder.table_id,
    };
  });

  broadcastRestaurantEvent(rid, 'order:updated', {
    orderId,
    status: txResult.orderStatus,
  });
  broadcastOrderTrackerEvent(orderId, 'order:updated', {
    orderId,
    status: txResult.orderStatus,
  });

  if (
    txResult.orderStatus === 'READY' &&
    txResult.previousOrderStatus !== 'READY' &&
    txResult.tableId
  ) {
    await notifyTableAssignedWaiter({
      restaurantId: rid,
      tableId: txResult.tableId,
      orderId,
      eventKind: 'ORDER_READY',
    });
  }

  return {
    ok: true,
    orderId,
    itemId,
    prepStatus: nextPrepStatus,
    changedCount: 1,
    orderStatus: txResult.orderStatus,
  };
}

export async function updateOrderStatus(
  auth: AuthContext,
  orderId: string,
  status: unknown,
) {
  const rid = auth.restaurantId!;
  const valid = ['PENDING', 'IN_PREPARATION', 'READY', 'SERVED', 'CANCELLED'];
  if (!valid.includes(String(status))) {
    throw new AppError(400, 'Statut de commande invalide.');
  }

  const nextStatus = String(status);
  const hasOrdersWrite = auth.permissions.includes('orders:write');
  const hasKitchenWrite =
    auth.permissions.includes('kitchen:write') ||
    auth.permissions.includes('kitchen:write:KITCHEN') ||
    auth.permissions.includes('kitchen:write:BAR');
  if (!hasOrdersWrite && !hasKitchenWrite) {
    throw new AppError(403, 'Permission insuffisante.');
  }
  if (!hasOrdersWrite && !['IN_PREPARATION', 'READY', 'SERVED'].includes(nextStatus)) {
    throw new AppError(
      403,
      'La cuisine peut uniquement faire avancer la préparation (en préparation, prête ou servie).',
    );
  }

  const { existingOrder, restoredCount } = await withTransaction(async (trx) => {
    const foundOrder = await restaurantRepository.findOrderForUpdate(orderId, rid, trx);
    if (!foundOrder) {
      throw new AppError(404, 'Commande introuvable.');
    }

    if (foundOrder.status === 'CANCELLED') {
      throw new AppError(409, 'Une commande annulée ne peut plus être modifiée.');
    }
    if (foundOrder.status === 'PAID') {
      throw new AppError(
        409,
        'Une commande réglée ne peut plus changer de statut ; utilisez le remboursement si nécessaire.',
      );
    }
    const progress: Record<string, number> = {
      PENDING: 0,
      IN_PREPARATION: 1,
      READY: 2,
      SERVED: 3,
    };
    if (
      nextStatus !== 'CANCELLED' &&
      (progress[foundOrder.status] === undefined ||
        progress[nextStatus] < progress[foundOrder.status])
    ) {
      throw new AppError(409, 'Une commande ne peut pas revenir à une étape précédente.');
    }
    if (nextStatus === 'CANCELLED' && foundOrder.status === 'SERVED') {
      throw new AppError(409, 'Une commande déjà servie ne peut plus être annulée.');
    }
    if (nextStatus === 'CANCELLED' && Number(foundOrder.paid_xof) > 0) {
      throw new AppError(
        409,
        'Impossible d’annuler une commande ayant reçu un paiement ; remboursez d’abord tous les paiements encaissés.',
      );
    }
    if (
      nextStatus === 'CANCELLED' &&
      (await restaurantRepository.hasPendingOrderPayments(orderId, rid, trx))
    ) {
      throw new AppError(
        409,
        'Un paiement en ligne est encore en attente de confirmation. Attendez son résultat avant d’annuler la commande.',
      );
    }

    await restaurantRepository.updateOrderAndPrepStatus(
      orderId,
      rid,
      String(status),
      foundOrder.table_id,
      trx,
    );

    let stockRestoredCount = 0;
    if (nextStatus === 'CANCELLED' && foundOrder.status === 'PENDING') {
      const res = await restaurantRepository.restoreStocksForCancelledOrder(
        {
          rid,
          orderId,
          orderNumber: foundOrder.order_number,
          userId: auth.userId,
          now: new Date().toISOString(),
        },
        trx,
      );
      const sellableRes =
        await restaurantRepository.restoreSellableMenuStocksForCancelledOrder(
          {
            rid,
            orderId,
            now: new Date().toISOString(),
          },
          trx,
        );
      stockRestoredCount = res.restoredCount + sellableRes.restoredCount;
    }

    if (nextStatus === 'CANCELLED') {
      await reverseOrderPromoAndLoyaltyDiscounts({
        kx: trx,
        restaurantId: rid,
        orderId,
        orderNumber: foundOrder.order_number,
        promoCode: foundOrder.promo_code,
        nowIso: new Date().toISOString(),
      });
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: nextStatus === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_UPDATED',
      targetType: 'ORDER',
      targetId: orderId,
      details: `${foundOrder.status} -> ${nextStatus}; stockRestored=${stockRestoredCount}`,
    });

    return { existingOrder: foundOrder, restoredCount: stockRestoredCount };
  });

  broadcastRestaurantEvent(rid, 'order:updated', { orderId, status });
  broadcastOrderTrackerEvent(orderId, 'order:updated', { orderId, status });
  if (restoredCount > 0) {
    broadcastRestaurantEvent(rid, 'stock:updated', { orderId, restoredCount });
    broadcastRestaurantEvent(rid, 'menu:updated', { orderId });
  }

  if (status === 'READY' && existingOrder.table_id) {
    await notifyTableAssignedWaiter({
      restaurantId: rid,
      tableId: existingOrder.table_id,
      orderId,
      eventKind: 'ORDER_READY',
    });
  }
}

export async function getPayments(
  rid: string,
  query?: {
    page?: unknown;
    limit?: unknown;
    status?: unknown;
    method?: unknown;
    search?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    sortBy?: unknown;
    sortDir?: unknown;
  },
) {
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);
  return restaurantRepository.findPaymentsPaginated(rid, {
    page: query?.page !== undefined ? Number(query.page) : undefined,
    limit: query?.limit !== undefined ? Number(query.limit) : undefined,
    status: typeof query?.status === 'string' ? query.status : undefined,
    method: typeof query?.method === 'string' ? query.method : undefined,
    search: typeof query?.search === 'string' ? query.search : undefined,
    startDate,
    endDate,
    sortBy: typeof query?.sortBy === 'string' ? query.sortBy : undefined,
    sortDir: query?.sortDir === 'asc' ? 'asc' : 'desc',
  });
}

export async function payOrder(
  auth: AuthContext,
  orderId: string,
  body: Record<string, unknown>,
  offlineMeta?: { origin: 'pos-queue'; createdAt?: string; localRef?: string },
) {
  const rid = auth.restaurantId!;
  const { amountXof, method, payments: rawParts, idempotencyKey } = body || {};
  const validMethods = ['CASH', 'ORANGE_MONEY', 'MTN_MOMO', 'WAVE', 'CARD'];

  const parts: Array<{ amountXof: number; method: string; label?: string }> = [];
  if (Array.isArray(rawParts) && rawParts.length > 0) {
    for (const p of rawParts) {
      const obj = (p || {}) as { amountXof?: unknown; method?: unknown; label?: unknown };
      const m = String(obj.method || '');
      const amt = Math.round(Number(obj.amountXof || 0));
      if (!validMethods.includes(m)) {
        throw new AppError(400, 'Moyen de paiement invalide dans le partage.');
      }
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new AppError(400, 'Montant de part invalide.');
      }
      parts.push({
        amountXof: amt,
        method: m,
        label: typeof obj.label === 'string' ? obj.label.trim() : undefined,
      });
    }
  } else {
    if (!validMethods.includes(String(method))) {
      throw new AppError(400, 'Moyen de paiement invalide.');
    }
    const payAmount = Math.round(Number(amountXof || 0));
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw new AppError(400, 'Montant invalide.');
    }
    parts.push({ amountXof: payAmount, method: String(method) });
  }

  const totalPayAmount = parts.reduce((s, p) => s + p.amountXof, 0);

  const validateAndMapIdempotentGroup = async (
    rows: Array<{
      id: string;
      reference: string;
      amount_xof: number;
      method: string;
      status: string;
      order_id: string;
      mode: string;
      idempotency_key: string;
    }>,
    trx?: Knex | Knex.Transaction,
  ) => {
    if (rows.length === 0) return null;
    if (rows.some((r) => String(r.order_id) !== orderId)) {
      throw new AppError(
        409,
        'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
      );
    }
    const sorted = [...rows].sort((a, b) => {
      const idxA = a.idempotency_key.includes('#')
        ? Number(a.idempotency_key.split('#').pop())
        : 0;
      const idxB = b.idempotency_key.includes('#')
        ? Number(b.idempotency_key.split('#').pop())
        : 0;
      return idxA - idxB;
    });
    const matchesShape =
      sorted.length === parts.length &&
      sorted.every(
        (row, idx) =>
          String(row.method) === parts[idx].method &&
          Number(row.amount_xof) === parts[idx].amountXof,
      );
    if (!matchesShape) {
      throw new AppError(
        409,
        'Cette clé d’idempotence a déjà été utilisée avec un montant ou un moyen de paiement différent.',
      );
    }
    const existingOrder = await restaurantRepository.findOrderForUpdate(orderId, rid, trx);
    const fullyPaidOrder = Boolean(existingOrder?.status === 'PAID');
    const mapped = sorted.map((row) => ({
      id: String(row.id),
      orderId: String(row.order_id),
      amountXof: Number(row.amount_xof),
      method: String(row.method),
      mode: String(row.mode || 'TEST'),
      reference: String(row.reference),
      status: String(row.status),
      fullyPaid: fullyPaidOrder,
    }));
    return {
      payment: mapped[0],
      payments: mapped,
      pointsEarned: 0,
      fullyPaid: fullyPaidOrder,
      deduplicated: true as const,
    };
  };

  if (idempotencyKey) {
    const existingGroup = await restaurantRepository.findPaymentsByIdempotencyKeyGroup(
      rid,
      String(idempotencyKey),
    );
    const replay = await validateAndMapIdempotentGroup(existingGroup);
    if (replay) {
      return replay;
    }
  }

  const resto = await restaurantRepository.findRestaurantTaxAndMode(rid);

  const txResult = await withTransaction(async (trx) => {
    const order = await restaurantRepository.findOrderForUpdate(orderId, rid, trx);
    if (!order) {
      throw new AppError(404, 'Commande introuvable.');
    }
    if (idempotencyKey) {
      const existingGroupInTx =
        await restaurantRepository.findPaymentsByIdempotencyKeyGroup(
          rid,
          String(idempotencyKey),
          trx,
        );
      const replayInTx = await validateAndMapIdempotentGroup(existingGroupInTx, trx);
      if (replayInTx) {
        return {
          deduplicatedResult: replayInTx,
          orderStatus: order.status,
          createdPayments: [],
          fullyPaid: replayInTx.fullyPaid,
          pointsEarned: 0,
        };
      }
    }
    if (order.status === 'CANCELLED') {
      throw new AppError(400, 'Impossible d’encaisser une commande annulée.');
    }
    if (await restaurantRepository.hasPendingOrderPayments(orderId, rid, trx)) {
      throw new AppError(
        409,
        'Un paiement en ligne est en attente de confirmation. Attendez son résultat avant un encaissement au POS.',
      );
    }

    const remaining = Number(order.total_xof) - Number(order.paid_xof);
    if (remaining <= 0) {
      throw new AppError(409, 'Cette commande est déjà intégralement payée.');
    }
    if (totalPayAmount > remaining) {
      throw new AppError(400, 'Le montant dépasse le solde restant dû.');
    }

    const now = new Date().toISOString();
    const mode = resto?.payment_mode === 'LIVE' ? 'LIVE' : 'TEST';
    let runningPaid = Number(order.paid_xof);
    const settled: Array<{
      id: string;
      orderId: string;
      amountXof: number;
      method: string;
      mode: string;
      reference: string;
      fullyPaid: boolean;
    }> = [];

    for (let idx = 0; idx < parts.length; idx++) {
      const part = parts[idx];
      runningPaid += part.amountXof;
      const fullyPaidPart = runningPaid >= Number(order.total_xof);
      const paymentId = generateId('pay');
      const reference = `${mode}-${part.method.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;
      const partIdemKey = idempotencyKey
        ? parts.length === 1
          ? String(idempotencyKey)
          : `${String(idempotencyKey)}#${idx}`
        : null;

      await restaurantRepository.insertPaymentAndSettleOrder(
        {
          paymentId,
          rid,
          orderId,
          amountXof: part.amountXof,
          method: part.method,
          mode,
          reference,
          idempotencyKey: partIdemKey,
          userId: auth.userId,
          newPaid: runningPaid,
          fullyPaid: fullyPaidPart,
          tableId: order.table_id,
          now,
        },
        trx,
      );

      settled.push({
        id: paymentId,
        orderId,
        amountXof: part.amountXof,
        method: part.method,
        mode,
        reference,
        fullyPaid: fullyPaidPart,
      });

      await recordTreasuryMovementTx(
        {
          rid,
          paymentMethod: part.method,
          direction: 'IN',
          amountXof: part.amountXof,
          category: 'POS_SALE',
          label: `Encaissement ${order.order_number} (${part.method})`,
          reference,
          sourceType: 'PAYMENT',
          sourceId: paymentId,
          createdByUserId: auth.userId,
          movementDate: now,
        },
        trx,
      );
    }

    await autoPostOperationalSourceInTx(
      {
        rid,
        actorUserId: auth.userId,
        sourceType: 'ORDER',
        sourceId: orderId,
      },
      trx,
    );
    for (const sp of settled) {
      await autoPostOperationalSourceInTx(
        {
          rid,
          actorUserId: auth.userId,
          sourceType: 'PAYMENT',
          sourceId: sp.id,
        },
        trx,
      );
    }

    const isFullyPaid = runningPaid >= Number(order.total_xof);
    let earned = 0;
    if (isFullyPaid) {
      earned = await awardLoyaltyPointsOnPaidOrder(trx, rid, orderId);
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: parts.length > 1 ? 'MIXED_PAYMENT_RECORDED' : 'PAYMENT_RECORDED',
      targetType: 'ORDER',
      targetId: orderId,
      details:
        `${totalPayAmount} FCFA (${parts.map((p) => `${p.method}:${p.amountXof}`).join(' + ')})` +
        (offlineMeta?.origin === 'pos-queue'
          ? ` [Sync hors-ligne: ref=${offlineMeta.localRef || 'N/A'}, date=${offlineMeta.createdAt || now}]`
          : ''),
    });

    return {
      deduplicatedResult: null,
      orderStatus: order.status,
      createdPayments: settled,
      fullyPaid: isFullyPaid,
      pointsEarned: earned,
    };
  });

  if (txResult.deduplicatedResult) {
    return txResult.deduplicatedResult;
  }

  const { orderStatus, createdPayments, fullyPaid, pointsEarned } = txResult;

  for (const cp of createdPayments) {
    broadcastRestaurantEvent(rid, 'payment:created', {
      orderId,
      paymentId: cp.id,
      amountXof: cp.amountXof,
      fullyPaid,
    });
  }
  broadcastOrderTrackerEvent(orderId, 'order:updated', {
    orderId,
    status: fullyPaid ? 'PAID' : orderStatus,
  });

  return {
    deduplicated: false,
    payment: createdPayments[0],
    payments: createdPayments,
    pointsEarned,
  };
}

function buildRefundFingerprint(params: {
  paymentId: string;
  requestedAmountRaw: unknown;
  reason: string;
}) {
  const normalizedAmount =
    params.requestedAmountRaw !== undefined &&
    params.requestedAmountRaw !== null &&
    params.requestedAmountRaw !== ''
      ? Math.round(Number(params.requestedAmountRaw))
      : null;
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        paymentId: params.paymentId,
        amountXof: normalizedAmount,
        reason: params.reason,
      }),
    )
    .digest('hex');
}

export async function refundPayment(
  auth: AuthContext,
  paymentId: string,
  body: Record<string, unknown> = {},
) {
  const rid = auth.restaurantId!;
  const requestedAmountRaw = body?.amountXof;
  const reason =
    typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
  const idempotencyKey =
    typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 120)
      : null;
  const fingerprint = buildRefundFingerprint({
    paymentId,
    requestedAmountRaw,
    reason,
  });

  if (idempotencyKey) {
    const existingRefund = await restaurantRepository.findPaymentRefundByIdempotencyKey(
      rid,
      paymentId,
      idempotencyKey,
    );
    if (existingRefund) {
      if (existingRefund.requestFingerprint !== fingerprint) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée pour une autre demande de remboursement.',
        );
      }
      return {
        paymentId: existingRefund.paymentId,
        orderId: existingRefund.orderId,
        status: existingRefund.paymentStatus as 'REFUNDED' | 'PARTIALLY_REFUNDED',
        refundAmountXof: existingRefund.amountXof,
        refundedAmountXof: existingRefund.refundedAmountXof,
        remainingRefundableXof: existingRefund.remainingRefundableXof,
        orderStatus: existingRefund.orderStatus,
        deduplicated: true,
      };
    }
  }

  const outcome = await withTransaction(async (trx) => {
    const pay = await restaurantRepository.findPaymentForRefund(paymentId, rid, trx);
    if (!pay) {
      throw new AppError(404, 'Paiement introuvable.');
    }
    if (idempotencyKey) {
      const existingInTx = await restaurantRepository.findPaymentRefundByIdempotencyKey(
        rid,
        paymentId,
        idempotencyKey,
        trx,
      );
      if (existingInTx) {
        if (existingInTx.requestFingerprint !== fingerprint) {
          throw new AppError(
            409,
            'Cette clé d’idempotence a déjà été utilisée pour une autre demande de remboursement.',
          );
        }
        return {
          paymentId: existingInTx.paymentId,
          orderId: existingInTx.orderId,
          status: existingInTx.paymentStatus as 'REFUNDED' | 'PARTIALLY_REFUNDED',
          refundAmountXof: existingInTx.amountXof,
          refundedAmountXof: existingInTx.refundedAmountXof,
          remainingRefundableXof: existingInTx.remainingRefundableXof,
          orderStatus: existingInTx.orderStatus,
          deduplicated: true,
        };
      }
    }
    if (pay.status === 'REFUNDED') {
      throw new AppError(409, 'Ce paiement a déjà été intégralement remboursé.');
    }
    if (pay.status !== 'PAID' && pay.status !== 'PARTIALLY_REFUNDED') {
      throw new AppError(
        400,
        'Seul un paiement confirmé (PAID ou PARTIALLY_REFUNDED) peut être remboursé.',
      );
    }
    if (!['POS', 'SANDBOX'].includes(String(pay.provider || 'POS').toUpperCase())) {
      throw new AppError(
        409,
        'Ce paiement a été encaissé par un prestataire externe. Le remboursement doit être effectué auprès de ce prestataire ; Resto’MAX ne peut pas le déclarer remboursé automatiquement.',
      );
    }

    const alreadyRefunded = Math.max(0, Number(pay.refunded_amount_xof || 0));
    const remainingRefundable = Math.max(0, Number(pay.amount_xof) - alreadyRefunded);
    if (remainingRefundable <= 0) {
      throw new AppError(409, 'Aucun montant remboursable restant sur ce paiement.');
    }

    let refundAmountXof = remainingRefundable;
    if (
      requestedAmountRaw !== undefined &&
      requestedAmountRaw !== null &&
      requestedAmountRaw !== ''
    ) {
      const parsed = Math.round(Number(requestedAmountRaw));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new AppError(400, 'Montant de remboursement invalide.');
      }
      if (parsed > remainingRefundable) {
        throw new AppError(
          400,
          `Le montant dépasse le solde remboursable (${remainingRefundable} FCFA).`,
        );
      }
      refundAmountXof = parsed;
    }

    const order = await restaurantRepository.findOrderForUpdate(pay.order_id, rid, trx);
    if (!order) {
      throw new AppError(404, 'Commande liée au paiement introuvable.');
    }

    const nextRefundedAmountXof = alreadyRefunded + refundAmountXof;
    const nextStatus: 'REFUNDED' | 'PARTIALLY_REFUNDED' =
      nextRefundedAmountXof >= Number(pay.amount_xof)
        ? 'REFUNDED'
        : 'PARTIALLY_REFUNDED';
    const newOrderPaid = Math.max(0, Number(order.paid_xof) - refundAmountXof);
    const reopenOrderToServed =
      order.status === 'PAID' && newOrderPaid < Number(order.total_xof);
    const remainingRefundableXof = Number(pay.amount_xof) - nextRefundedAmountXof;
    const nextOrderStatus = reopenOrderToServed ? 'SERVED' : order.status;

    const refundId = await restaurantRepository.markPaymentRefunded(
      {
        paymentId,
        rid,
        orderId: pay.order_id,
        nextStatus,
        nextRefundedAmountXof,
        refundAmountXof,
        remainingRefundableXof,
        nextOrderStatus,
        reason,
        reopenOrderToServed,
        idempotencyKey: idempotencyKey || `auto_${generateId('rfk')}`,
        requestFingerprint: fingerprint,
        userId: auth.userId,
      },
      trx,
    );

    await recordTreasuryMovementTx(
      {
        rid,
        paymentMethod: pay.method || 'CASH',
        direction: 'OUT',
        amountXof: refundAmountXof,
        category: 'REFUND',
        label: `Remboursement ${order.order_number}${reason ? ` · ${reason}` : ''}`,
        reference: order.order_number,
        sourceType: 'REFUND',
        sourceId: refundId,
        createdByUserId: auth.userId,
      },
      trx,
    );

    await autoPostOperationalSourceInTx(
      {
        rid,
        actorUserId: auth.userId,
        sourceType: 'REFUND',
        sourceId: refundId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'PAYMENT_REFUNDED',
      targetType: 'PAYMENT',
      targetId: paymentId,
      details: `${nextStatus === 'PARTIALLY_REFUNDED' ? 'Remboursement partiel' : 'Remboursement total'} de ${refundAmountXof} FCFA${reason ? ` · Motif: ${reason}` : ''}`,
    });

    return {
      paymentId,
      orderId: pay.order_id,
      status: nextStatus,
      refundAmountXof,
      refundedAmountXof: nextRefundedAmountXof,
      remainingRefundableXof,
      orderStatus: nextOrderStatus,
      deduplicated: false,
    };
  });

  if (!outcome.deduplicated) {
    broadcastRestaurantEvent(rid, 'payment:refunded', {
      paymentId: outcome.paymentId,
      orderId: outcome.orderId,
      status: outcome.status,
      refundAmountXof: outcome.refundAmountXof,
    });
    broadcastRestaurantEvent(rid, 'order:updated', {
      orderId: outcome.orderId,
      status: outcome.orderStatus,
    });
    broadcastOrderTrackerEvent(outcome.orderId, 'order:updated', {
      orderId: outcome.orderId,
      status: outcome.orderStatus,
    });
  }

  return outcome;
}
