import QRCode from 'qrcode';
import { generateId, getKnex } from '../../db.ts';
import { withTransaction } from '../../knex.ts';
import {
  createOrderTrackingToken,
  recordAudit,
  verifyOrderTrackingToken,
} from '../../auth.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { consumeRateLimit } from '../../rateLimit.ts';
import { broadcastOrderTrackerEvent, broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import {
  applyOrderPromoAndLoyaltyDiscounts,
  awardLoyaltyPointsOnPaidOrder,
  insertDeferredLoyaltyTransaction,
  normalizePhoneKey,
  resolveLoyaltyForPhone,
} from '../pricingEngine.ts';
import {
  createUniversalOrderCheckout,
  isPaymentSimulationAllowed,
} from '../paymentGatewayService.ts';
import { dispatchCriticalStockAlert } from '../restaurant/stocksService.ts';
import { notifyTableAssignedWaiter } from '../restaurant/tablesService.ts';
import {
  assertRestaurantOpen,
  buildPublicOrderLines,
  computeRequestFingerprint,
  mapPublicCatalog,
} from './shared.ts';

export async function generateQrSvg(token: string, baseUrl: string): Promise<string> {
  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow) {
    throw new AppError(404, 'QR code introuvable ou invalide.');
  }
  if (qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'Ce QR code a été révoqué.');
  }

  try {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const targetUrl = `${cleanBase}/q/${encodeURIComponent(token)}`;
    return await QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 2,
      color: { dark: '#182333', light: '#FFFFFF' },
    });
  } catch {
    throw new AppError(500, 'Impossible de générer le QR code.');
  }
}

export async function getQrMenuContext(token: string) {
  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow) {
    throw new AppError(404, 'QR code introuvable ou invalide.');
  }
  if (qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(
      410,
      'Ce QR code a été révoqué. Veuillez demander le nouveau QR code de votre table.',
    );
  }
  assertRestaurantOpen(qrRow);

  const restaurantId = String(qrRow.restaurant_id);
  const tableId = qrRow.table_id ? String(qrRow.table_id) : null;
  const expiresAt = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
  const sessionId = await publicRepository.createQrTableSession({
    restaurantId,
    tableId,
    qrToken: token,
    expiresAt,
  });

  const catalog = await mapPublicCatalog(restaurantId);
  const ratingSummary = await publicRepository.findPublicRatingStats(restaurantId);
  const waiters = await publicRepository.findServiceWaiterNames(restaurantId);
  const recentReviews = await publicRepository.findPublicRecentReviews(restaurantId, 15);

  return {
    sessionId,
    tableAssignmentRequired: !tableId,
    restaurant: {
      id: restaurantId,
      name: qrRow.restaurant_name,
      slug: qrRow.restaurant_slug,
      logoUrl: qrRow.restaurant_logo_url ? String(qrRow.restaurant_logo_url) : null,
      city: qrRow.city,
      currency: qrRow.currency,
      taxRatePercent: Number(qrRow.tax_rate_percent),
      openingHours: qrRow.opening_hours,
      loyaltyEnabled: Boolean(qrRow.loyalty_enabled ?? 1),
      loyaltyPointsPer1000Xof: Number(qrRow.loyalty_points_per_1000_xof || 10),
      loyaltyXofPerPoint: Number(qrRow.loyalty_xof_per_point || 25),
    },
    table: {
      id: tableId,
      label: tableId ? qrRow.table_label : 'QR non affecté',
      zone: tableId ? qrRow.table_zone : 'À affecter',
    },
    ratingSummary,
    waiters,
    recentReviews,
    categories: catalog.categories,
    items: catalog.items,
    combos: catalog.combos,
  };
}

export async function lookupPublicLoyaltyByQr(
  token: string,
  phone: string,
  clientIp = 'unknown',
) {
  const rateKey = `pub_qr_loyalty:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    8,
    60_000,
    'Trop de vérifications fidélité en peu de temps. Veuillez patienter un instant.',
  );

  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow || qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(404, 'QR code introuvable ou révoqué.');
  }
  if (!qrRow.table_id) {
    throw new AppError(409, 'QR code non encore affecté à une table.');
  }
  const info = await resolveLoyaltyForPhone(
    getKnex(),
    String(qrRow.restaurant_id),
    phone,
  );
  if (!info) {
    throw new AppError(400, 'Numéro de téléphone invalide.');
  }
  return info;
}

export async function submitQrOrder(
  token: string,
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const rateKey = `pub_qr_order:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    30,
    60_000,
    'Trop de commandes envoyées en peu de temps. Veuillez patienter un instant.',
  );

  const {
    sessionId,
    customerName,
    customerPhone,
    notes,
    items,
    combos,
    promoCode,
    loyaltyPointsToUse,
    idempotencyKey,
  } = body || {};

  const rawItems = Array.isArray(items) ? items : [];
  const rawCombos = Array.isArray(combos) ? combos : [];
  if (rawItems.length === 0 && rawCombos.length === 0) {
    throw new AppError(400, 'Votre panier est vide.');
  }

  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow || qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'QR code révoqué ou invalide.');
  }
  assertRestaurantOpen(qrRow);

  if (!qrRow.table_id) {
    throw new AppError(409, 'QR code non encore affecté à une table.');
  }

  const restaurantId = String(qrRow.restaurant_id);
  const tableId = String(qrRow.table_id);
  const cleanIdempotencyKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 100)
      : null;

  const idempotencyFingerprint = computeRequestFingerprint({
    items: rawItems,
    combos: rawCombos,
    customerName: String(customerName || '').trim(),
    customerPhone: normalizePhoneKey(String(customerPhone || '')).slice(0, 30),
    notes: String(notes || '').trim().slice(0, 300),
    promoCode: promoCode ? String(promoCode).trim().toUpperCase() : '',
    loyaltyPointsToUse: Number(loyaltyPointsToUse || 0),
  });

  const cleanSessionId =
    typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : '';
  if (!cleanSessionId) {
    throw new AppError(
      403,
      'Session de table requise. Veuillez scanner le QR code de la table.',
    );
  }

  const sess = await publicRepository.findQrTableSession(cleanSessionId);
  if (
    !sess ||
    String(sess.restaurant_id) !== restaurantId ||
    String(sess.table_id || '') !== tableId ||
    (sess.qr_token && String(sess.qr_token) !== token) ||
    new Date(String(sess.expires_at)).getTime() < Date.now()
  ) {
    throw new AppError(
      403,
      'Session de table invalide ou expirée. Veuillez rescanner le QR code.',
    );
  }

  if (cleanIdempotencyKey) {
    const existingOrder = await publicRepository.findOrderByIdempotencyKey(
      restaurantId,
      cleanIdempotencyKey,
    );
    if (existingOrder) {
      if (
        existingOrder.idempotency_fingerprint &&
        existingOrder.idempotency_fingerprint !== idempotencyFingerprint
      ) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
        );
      }
      return {
        deduplicated: true,
        order: {
          id: existingOrder.id,
          orderNumber: existingOrder.order_number,
          totalXof: Number(existingOrder.total_xof),
          status: existingOrder.status,
          trackingToken: createOrderTrackingToken(
            String(existingOrder.id),
            restaurantId,
          ),
        },
      };
    }

    const existingAddition = await publicRepository.findQrOrderAdditionByIdempotencyKey(
      restaurantId,
      cleanIdempotencyKey,
    );
    if (existingAddition) {
      if (
        existingAddition.idempotency_fingerprint &&
        existingAddition.idempotency_fingerprint !== idempotencyFingerprint
      ) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
        );
      }
      const existingOrderRow = await publicRepository.findOrderForUpdate(
        String(existingAddition.order_id),
        restaurantId,
      );
      return {
        deduplicated: true,
        order: {
          id: existingAddition.order_id,
          orderNumber: existingOrderRow?.order_number || '',
          totalXof: Number(existingOrderRow?.total_xof ?? existingAddition.total_xof),
          status: existingOrderRow?.status || 'PENDING',
          trackingToken: createOrderTrackingToken(
            String(existingAddition.order_id),
            restaurantId,
          ),
        },
      };
    }
  }

  const now = new Date().toISOString();
  const freshOrderId = generateId('ord');

  type OrderOutcome = {
    deduplicatedOrder?: {
      id: string;
      orderNumber: string;
      totalXof: number;
      status: string;
    };
    appendedToExisting: boolean;
    orderId: string;
    orderNumber: string;
    createdTotalXof: number;
    createdPaidXof: number;
    createdDiscountXof: number;
    createdLines: Array<{
      id: string;
      menuItemId: string;
      name: string;
      station: string;
      unitPriceXof: number;
      costPriceXof: number;
      optionsSummary: string;
      optionsDeltaXof: number;
      quantity: number;
      lineTotalXof: number;
      notes: string;
    }>;
    deductionResult: {
      deductedCount: number;
      lowStocksTriggered: Array<{
        id: string;
        name: string;
        quantity: number;
        minThreshold: number;
        unit: string;
        supplierName: string;
      }>;
    };
  };

  let outcome: OrderOutcome;
  try {
    outcome = await withTransaction(async (trx): Promise<OrderOutcome> => {
      const lockedTable = await restaurantRepository.findTableById(
        tableId,
        restaurantId,
        trx,
      );
      if (!lockedTable) {
        throw new AppError(404, 'Table introuvable pour ce QR code.');
      }

      if (cleanIdempotencyKey) {
        const existingInTx = await publicRepository.findOrderByIdempotencyKey(
          restaurantId,
          cleanIdempotencyKey,
          trx,
        );
        if (existingInTx) {
          if (
            existingInTx.idempotency_fingerprint &&
            existingInTx.idempotency_fingerprint !== idempotencyFingerprint
          ) {
            throw new AppError(
              409,
              'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
            );
          }
          return {
            deduplicatedOrder: {
              id: String(existingInTx.id),
              orderNumber: String(existingInTx.order_number),
              totalXof: Number(existingInTx.total_xof),
              status: String(existingInTx.status),
            },
            appendedToExisting: false,
            orderId: String(existingInTx.id),
            orderNumber: String(existingInTx.order_number),
            createdTotalXof: Number(existingInTx.total_xof),
            createdPaidXof: Number(existingInTx.paid_xof || 0),
            createdDiscountXof: 0,
            createdLines: [],
            deductionResult: { deductedCount: 0, lowStocksTriggered: [] },
          };
        }

        const existingAddInTx = await publicRepository.findQrOrderAdditionByIdempotencyKey(
          restaurantId,
          cleanIdempotencyKey,
          trx,
        );
        if (existingAddInTx) {
          if (
            existingAddInTx.idempotency_fingerprint &&
            existingAddInTx.idempotency_fingerprint !== idempotencyFingerprint
          ) {
            throw new AppError(
              409,
              'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
            );
          }
          const ordRow = await publicRepository.findOrderForUpdate(
            String(existingAddInTx.order_id),
            restaurantId,
            trx,
          );
          return {
            deduplicatedOrder: {
              id: String(existingAddInTx.order_id),
              orderNumber: ordRow?.order_number || '',
              totalXof: Number(ordRow?.total_xof ?? existingAddInTx.total_xof),
              status: ordRow?.status || 'PENDING',
            },
            appendedToExisting: true,
            orderId: String(existingAddInTx.order_id),
            orderNumber: ordRow?.order_number || '',
            createdTotalXof: Number(ordRow?.total_xof ?? existingAddInTx.total_xof),
            createdPaidXof: Number(ordRow?.paid_xof || 0),
            createdDiscountXof: 0,
            createdLines: [],
            deductionResult: { deductedCount: 0, lowStocksTriggered: [] },
          };
        }
      }

      const activeSessionId = cleanSessionId;
      const sess = await publicRepository.findQrTableSessionForUpdate(
        activeSessionId,
        trx,
      );
      if (
        !sess ||
        String(sess.restaurant_id) !== restaurantId ||
        String(sess.table_id || '') !== tableId ||
        (sess.qr_token && String(sess.qr_token) !== token) ||
        new Date(String(sess.expires_at)).getTime() < Date.now()
      ) {
        throw new AppError(
          403,
          'Session de table invalide ou expirée. Veuillez rescanner le QR code.',
        );
      }
      if (sess.order_id) {
        const sessOrder = await publicRepository.findQrOrderForSession(
          String(sess.order_id),
          restaurantId,
          trx,
        );
        if (
          sessOrder &&
          (sessOrder.status === 'PAID' || sessOrder.service_status === 'CLOSED')
        ) {
          throw new AppError(
            409,
            'La note de cette session est déjà clôturée. Veuillez scanner le QR code pour ouvrir un nouveau ticket.',
          );
        }
      }

      const { grossXof, preparedLines, recipeDeductItems } =
        await buildPublicOrderLines({
          restaurantId,
          rawItems,
          rawCombos,
          kx: trx,
        });

      const openOrder = await publicRepository.findOpenQrOrderForTable(
        restaurantId,
        tableId,
        trx,
      );

      if (openOrder) {
        const owningSession = await publicRepository.findSessionOwningQrOrder(
          openOrder.id,
          restaurantId,
          trx,
        );
        if (owningSession && String(owningSession.id) !== activeSessionId) {
          throw new AppError(
            403,
            'Une commande est déjà en cours sur une autre session de cette table.',
          );
        }
        const newTotalXof = Math.max(0, Number(openOrder.total_xof) + grossXof);
        const taxRate = Number(qrRow.tax_rate_percent || 18);
        const ht = Math.round(newTotalXof / (1 + taxRate / 100));
        const taxXof = newTotalXof - ht;

        await publicRepository.appendQrOrderLinesAndUpdateInvoice(
          {
            orderId: openOrder.id,
            restaurantId,
            lines: preparedLines,
            subtotalHtXof: ht,
            taxXof,
            totalXof: newTotalXof,
            now,
          },
          trx,
        );

        if (cleanIdempotencyKey) {
          await publicRepository.updateQrTableSessionOrder(
            activeSessionId,
            restaurantId,
            tableId,
            openOrder.id,
            trx,
          );
          await publicRepository.insertQrOrderAddition(
            {
              id: generateId('qra'),
              restaurantId,
              sessionId: activeSessionId,
              orderId: openOrder.id,
              idempotencyKey: cleanIdempotencyKey,
              idempotencyFingerprint,
              totalXof: grossXof,
              createdAt: now,
            },
            trx,
          );
        } else if (activeSessionId) {
          await publicRepository.updateQrTableSessionOrder(
            activeSessionId,
            restaurantId,
            tableId,
            openOrder.id,
            trx,
          );
        }

        const deductionResult = await restaurantRepository.deductStocksForOrderItems(
          {
            rid: restaurantId,
            orderId: openOrder.id,
            orderNumber: openOrder.order_number,
            items: recipeDeductItems,
            userId: null,
            now,
          },
          trx,
        );

        const sellableDeducted = await restaurantRepository.deductSellableMenuStocks(
          {
            rid: restaurantId,
            orderId: openOrder.id,
            orderNumber: openOrder.order_number,
            items: recipeDeductItems,
            userId: null,
            now,
          },
          trx,
        );
        deductionResult.deductedCount += sellableDeducted.deductedCount;
        deductionResult.lowStocksTriggered.push(...sellableDeducted.lowStocksTriggered);

        await recordAudit(trx, {
          actorUserId: null,
          actorEmail: 'client-qr@table',
          actorRole: 'GUEST_QR',
          restaurantId,
          action: 'QR_ORDER_ITEMS_ADDED',
          targetType: 'ORDER',
          targetId: openOrder.id,
          details: `${openOrder.order_number} · +${preparedLines.length} ligne(s) (+${grossXof} FCFA -> ${newTotalXof} FCFA)`,
        });

        return {
          appendedToExisting: true,
          orderId: openOrder.id,
          orderNumber: openOrder.order_number,
          createdTotalXof: newTotalXof,
          createdPaidXof: Number(openOrder.paid_xof || 0),
          createdDiscountXof: Number(openOrder.discount_xof || 0),
          createdLines: preparedLines,
          deductionResult,
        };
      }

      const seq = await restaurantRepository.allocateNextSequence(
        restaurantId,
        'order',
        trx,
      );
      const orderNumber = `CMD-${seq}`;

      const cleanPhone = normalizePhoneKey(String(customerPhone || '')).slice(0, 30);
      const promoLoyalty = await applyOrderPromoAndLoyaltyDiscounts({
        kx: trx,
        restaurantId,
        grossXof,
        promoCode: promoCode ? String(promoCode) : undefined,
        customerPhone: cleanPhone || undefined,
        loyaltyPointsToUse: Number(loyaltyPointsToUse || 0),
        orderId: freshOrderId,
        orderNumber,
        nowIso: now,
        deferLoyaltyTransaction: true,
      });

      const discountXof = promoLoyalty.discountXof;
      const totalXof = Math.max(0, grossXof - discountXof);
      const taxRate = Number(qrRow.tax_rate_percent || 18);
      const ht = Math.round(totalXof / (1 + taxRate / 100));
      const taxXof = totalXof - ht;

      await publicRepository.insertPublicOrderTransaction(
        {
          orderId: freshOrderId,
          restaurantId,
          orderNumber,
          orderType: 'QR_TABLE',
          tableId,
          customerName: String(
            customerName || `${qrRow.table_label} (Client QR)`,
          ).slice(0, 80),
          customerPhone: cleanPhone,
          deliveryAddress: '',
          deliveryZone: '',
          deliveryFeeXof: 0,
          scheduledSlot: '',
          promoCode: promoLoyalty.appliedPromoCode,
          loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
          subtotalHtXof: ht,
          discountXof,
          taxXof,
          totalXof,
          notes: String(notes || '').slice(0, 300),
          idempotencyKey: cleanIdempotencyKey,
          idempotencyFingerprint,
          now,
          lines: preparedLines,
        },
        trx,
      );

      await insertDeferredLoyaltyTransaction({
        kx: trx,
        restaurantId,
        loyaltyCustomerId: promoLoyalty.loyaltyCustomerId,
        loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
        orderId: freshOrderId,
        orderNumber,
        nowIso: now,
      });

      if (activeSessionId) {
        await publicRepository.updateQrTableSessionOrder(
          activeSessionId,
          restaurantId,
          tableId,
          freshOrderId,
          trx,
        );
      }

      const deductionResult = await restaurantRepository.deductStocksForOrderItems(
        {
          rid: restaurantId,
          orderId: freshOrderId,
          orderNumber,
          items: recipeDeductItems,
          userId: null,
          now,
        },
        trx,
      );

      const sellableDeducted = await restaurantRepository.deductSellableMenuStocks(
        {
          rid: restaurantId,
          orderId: freshOrderId,
          orderNumber,
          items: recipeDeductItems,
          userId: null,
          now,
        },
        trx,
      );
      deductionResult.deductedCount += sellableDeducted.deductedCount;
      deductionResult.lowStocksTriggered.push(...sellableDeducted.lowStocksTriggered);

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: cleanPhone || 'client-qr@table',
        actorRole: 'GUEST_QR',
        restaurantId,
        action: 'QR_ORDER_CREATED',
        targetType: 'ORDER',
        targetId: freshOrderId,
        details: `${orderNumber} · Table ${String(qrRow.table_label || tableId)} (${totalXof} FCFA)`,
      });

      return {
        appendedToExisting: false,
        orderId: freshOrderId,
        orderNumber,
        createdTotalXof: totalXof,
        createdPaidXof: 0,
        createdDiscountXof: discountXof,
        createdLines: preparedLines,
        deductionResult,
      };
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(500, 'Erreur lors de l’envoi de la commande.');
  }

  if (outcome.deduplicatedOrder) {
    return {
      deduplicated: true,
      order: {
        id: outcome.deduplicatedOrder.id,
        orderNumber: outcome.deduplicatedOrder.orderNumber,
        totalXof: outcome.deduplicatedOrder.totalXof,
        status: outcome.deduplicatedOrder.status,
        trackingToken: createOrderTrackingToken(
          String(outcome.deduplicatedOrder.id),
          restaurantId,
        ),
      },
    };
  }

  const {
    appendedToExisting,
    orderId,
    orderNumber,
    deductionResult,
    createdTotalXof,
    createdPaidXof,
    createdDiscountXof,
    createdLines,
  } = outcome;

  if (deductionResult.deductedCount > 0) {
    broadcastRestaurantEvent(restaurantId, 'stock:updated', {
      orderId,
      orderNumber,
      deductedCount: deductionResult.deductedCount,
    });
    for (const low of deductionResult.lowStocksTriggered) {
      await dispatchCriticalStockAlert({
        restaurantId,
        stockId: low.id,
        stockName: low.name,
        quantity: low.quantity,
        minThreshold: low.minThreshold,
        unit: low.unit,
        supplierName: low.supplierName,
      });
    }
  }

  if (appendedToExisting) {
    broadcastRestaurantEvent(restaurantId, 'order:updated', {
      orderId,
      orderNumber,
      orderType: 'QR_TABLE',
      tableId,
      totalXof: createdTotalXof,
      addedLinesCount: createdLines.length,
    });
    broadcastOrderTrackerEvent(orderId, 'order:updated', {
      orderId,
      status: 'PENDING',
      totalXof: createdTotalXof,
    });
  } else {
    broadcastRestaurantEvent(restaurantId, 'order:created', {
      orderId,
      orderNumber,
      orderType: 'QR_TABLE',
      tableId,
      totalXof: createdTotalXof,
    });
    broadcastRestaurantEvent(restaurantId, 'table:updated', {
      tableId,
      status: 'OCCUPIED',
    });
    await notifyTableAssignedWaiter({
      restaurantId,
      tableId,
      orderId,
      orderNumber,
      eventKind: 'ORDER_CREATED',
      totalXof: createdTotalXof,
      customerName: String(customerName || 'Client table QR').slice(0, 80),
    });
  }

  return {
    deduplicated: false,
    appendedToExisting,
    order: {
      id: orderId,
      orderNumber,
      tableLabel: qrRow.table_label,
      discountXof: createdDiscountXof,
      totalXof: createdTotalXof,
      paidXof: createdPaidXof,
      status: 'PENDING',
      createdAt: now,
      trackingToken: createOrderTrackingToken(orderId, restaurantId),
      items: createdLines,
    },
  };
}

export async function trackQrOrder(
  token: string,
  orderId: string,
  trackingToken = '',
) {
  const result = await publicRepository.findTrackedQrOrder(token, orderId);
  if (!result) {
    throw new AppError(404, 'Commande introuvable pour cette table.');
  }
  const verified = trackingToken ? verifyOrderTrackingToken(trackingToken) : null;
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(result.order.restaurant_id)
  ) {
    throw new AppError(403, 'Jeton de suivi de commande requis ou invalide.');
  }
  const { order, items, review } = result;
  const statusStr = String(order.status);
  return {
    id: order.id,
    orderNumber: order.order_number,
    orderType: order.order_type || 'QR_TABLE',
    status: statusStr,
    discountXof: Number(order.discount_xof || 0),
    totalXof: Number(order.total_xof),
    paidXof: Number(order.paid_xof),
    customerName: String(order.customer_name || ''),
    customerPhone: String(order.customer_phone || ''),
    promoCode: String(order.promo_code || ''),
    loyaltyPointsUsed: Number(order.loyalty_points_used || 0),
    loyaltyPointsEarned: Number(order.loyalty_points_earned || 0),
    loyaltyEnabled: Boolean(order.loyalty_enabled ?? 1),
    notes: String(order.notes || ''),
    tableLabel: order.table_label,
    restaurantName: order.restaurant_name,
    restaurantLogoUrl: order.restaurant_logo_url
      ? String(order.restaurant_logo_url)
      : null,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    canReview: !review && (statusStr === 'PAID' || statusStr === 'SERVED'),
    review,
    trackingToken: createOrderTrackingToken(
      String(order.id),
      String(order.restaurant_id),
    ),
    items,
  };
}

export async function payQrOrder(
  token: string,
  orderId: string,
  body: Record<string, unknown>,
  baseUrl = '',
  trackingToken = '',
) {
  const method = String(body?.method || '').toUpperCase();
  const validMethods = ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD', 'CASH'];
  if (!validMethods.includes(method)) {
    throw new AppError(400, 'Moyen de paiement mobile, carte ou espèces invalide.');
  }

  const order = await publicRepository.findOrderForQrPayment(token, orderId);
  if (!order) {
    throw new AppError(404, 'Commande introuvable pour cette table.');
  }
  const rawTrackingToken = String(
    trackingToken || body?.token || body?.trackingToken || '',
  ).trim();
  const verified = rawTrackingToken
    ? verifyOrderTrackingToken(rawTrackingToken)
    : null;
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(order.restaurant_id)
  ) {
    throw new AppError(403, 'Jeton de suivi de commande requis ou invalide.');
  }
  if (
    order.deleted_at ||
    order.restaurant_status === 'SUSPENDED' ||
    order.restaurant_status === 'DELETED'
  ) {
    throw new AppError(403, 'Restaurant indisponible.');
  }
  if (order.status === 'CANCELLED') {
    throw new AppError(400, 'Cette commande a été annulée.');
  }

  const initialRemaining = Number(order.total_xof) - Number(order.paid_xof);
  const requestedAmount =
    body?.amountXof !== undefined && body?.amountXof !== null && body?.amountXof !== ''
      ? Math.round(Number(body.amountXof))
      : initialRemaining;

  const isCashRequest = method === 'CASH';
  const idempotencyKey = body?.idempotencyKey
    ? String(body.idempotencyKey).trim().slice(0, 100)
    : null;

  if (idempotencyKey) {
    const existing = await publicRepository.findQrPaymentByIdempotencyKey(
      order.restaurant_id,
      idempotencyKey,
    );
    if (existing) {
      const existingAmt = Number(existing.amountXof);
      const amtMismatch =
        body?.amountXof !== undefined &&
        body?.amountXof !== null &&
        body?.amountXof !== '' &&
        existingAmt !== requestedAmount;
      if (String(existing.method) !== method || amtMismatch) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée avec un montant ou un moyen de paiement différent.',
        );
      }
      return {
        payment: existing,
        checkoutUrl: existing.checkoutUrl ?? null,
        deduplicated: true,
        cashPaymentRequested: method === 'CASH',
        requiresConfirmation: String(existing.status) === 'PENDING',
      };
    }
  }

  if (!isCashRequest) {
    const existingPending = await publicRepository.findPendingPaymentForOrder(
      order.restaurant_id,
      order.id,
    );
    if (existingPending) {
      if (
        String(existingPending.method) !== method ||
        Number(existingPending.amountXof) !== requestedAmount
      ) {
        throw new AppError(
          409,
          'Un paiement en ligne est déjà en attente de confirmation pour cette commande.',
        );
      }
      return {
        payment: existingPending,
        checkoutUrl: existingPending.checkoutUrl ?? null,
        deduplicated: true,
        cashPaymentRequested: false,
        requiresConfirmation: true,
      };
    }
  }

  if (order.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'Ce QR code a été révoqué.');
  }

  if (initialRemaining <= 0) {
    throw new AppError(409, 'Cette commande est déjà intégralement réglée.');
  }

  if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
    throw new AppError(400, 'Montant de règlement invalide.');
  }
  if (requestedAmount > initialRemaining) {
    throw new AppError(400, 'Le montant dépasse le solde restant dû.');
  }
  const phoneClean = normalizePhoneKey(String(body?.phoneNumber || '')).slice(0, 20);
  if (!isCashRequest && method !== 'CARD' && phoneClean.length < 6) {
    throw new AppError(
      400,
      'Veuillez saisir votre numéro Mobile Money pour valider le paiement.',
    );
  }

  const now = new Date().toISOString();
  const paymentId = generateId('pay');
  const mode: 'LIVE' | 'TEST' = order.payment_mode === 'LIVE' ? 'LIVE' : 'TEST';
  const requiresExternalGateway =
    !isCashRequest && (mode === 'LIVE' || !isPaymentSimulationAllowed());

  let gatewayToken: string | null = null;
  let gatewayCheckoutUrl: string | null = null;
  let gatewayMode: 'LIVE' | 'TEST' = mode;
  let gatewayProvider = 'UNIVERSAL_API';

  if (requiresExternalGateway) {
    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    const trackUrl = `${cleanBase}/q/${encodeURIComponent(token)}/suivi/${encodeURIComponent(order.id)}`;
    try {
      const checkoutInit = await createUniversalOrderCheckout({
        paymentId,
        orderId: order.id,
        orderNumber: order.order_number,
        restaurantId: order.restaurant_id,
        restaurantName: order.restaurant_name,
        amountXof: requestedAmount,
        paymentMethod: method,
        channel: 'QR_TABLE',
        baseUrl: cleanBase,
        returnUrl: `${trackUrl}?payment_status=return`,
        cancelUrl: `${trackUrl}?payment_status=cancel`,
        preferredMode: mode,
        restaurantCredentials: {
          provider: order.payment_provider,
          gatewayUrl: order.payment_gateway_url,
          publicKey: order.payment_public_key,
          secretKey: order.payment_secret_key,
          webhookSecret: order.payment_webhook_secret,
        },
      });
      gatewayToken = checkoutInit.paymentToken;
      gatewayCheckoutUrl = checkoutInit.checkoutUrl;
      gatewayMode = checkoutInit.mode;
      gatewayProvider = checkoutInit.provider;
    } catch (err) {
      throw new AppError(
        502,
        err instanceof Error
          ? err.message
          : 'Erreur lors de la création du paiement en ligne.',
      );
    }
  }

  const reference = `QR-${gatewayMode}-${method.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;

  let txOutcome: {
    deduplicated: boolean;
    existingPayment?: Record<string, unknown>;
    newPaid: number;
    fullyPaid: boolean;
    pointsEarned: number;
    status: 'PAID' | 'PENDING';
    orderStatus: string;
  };

  try {
    txOutcome = await withTransaction(async (trx) => {
      const lockedOrder = await publicRepository.findOrderForUpdate(
        order.id,
        order.restaurant_id,
        trx,
      );
      if (!lockedOrder) {
        throw new AppError(404, 'Commande introuvable pour cette table.');
      }
      if (idempotencyKey) {
        const existingInTx = await publicRepository.findQrPaymentByIdempotencyKey(
          order.restaurant_id,
          idempotencyKey,
          trx,
        );
        if (existingInTx) {
          if (
            String(existingInTx.method) !== method ||
            Number(existingInTx.amountXof) !== requestedAmount
          ) {
            throw new AppError(
              409,
              'Cette clé d’idempotence a déjà été utilisée avec un montant ou un moyen de paiement différent.',
            );
          }
          return {
            deduplicated: true,
            existingPayment: existingInTx,
            newPaid: Number(lockedOrder.paid_xof),
            fullyPaid: false,
            pointsEarned: 0,
            status: String(existingInTx.status) === 'PENDING' ? 'PENDING' : 'PAID',
            orderStatus: lockedOrder.status,
          };
        }
      }
      if (lockedOrder.status === 'CANCELLED') {
        throw new AppError(400, 'Cette commande a été annulée.');
      }
      const remaining = Number(lockedOrder.total_xof) - Number(lockedOrder.paid_xof);
      if (remaining <= 0) {
        throw new AppError(409, 'Cette commande est déjà intégralement réglée.');
      }
      if (requestedAmount > remaining) {
        throw new AppError(400, 'Le montant dépasse le solde restant dû.');
      }

      if (isCashRequest) {
        await publicRepository.insertPublicOrderPayment(
          {
            paymentId,
            restaurantId: order.restaurant_id,
            orderId: lockedOrder.id,
            amountXof: requestedAmount,
            method: 'CASH',
            mode: gatewayMode,
            reference,
            idempotencyKey,
            newPaidXof: Number(lockedOrder.paid_xof),
            fullyPaid: false,
            status: 'PENDING',
            provider: 'CASH_ON_SITE',
            providerToken: null,
            checkoutUrl: null,
            now,
          },
          trx,
        );

        await recordAudit(trx, {
          actorUserId: null,
          actorEmail: 'client-qr@table',
          actorRole: 'GUEST_QR',
          restaurantId: order.restaurant_id,
          action: 'QR_CASH_PAYMENT_REQUESTED',
          targetType: 'ORDER',
          targetId: lockedOrder.id,
          details: `Demande règlement sur place ${requestedAmount} FCFA (CASH)`,
        });

        return {
          deduplicated: false,
          newPaid: Number(lockedOrder.paid_xof),
          fullyPaid: false,
          pointsEarned: 0,
          status: 'PENDING',
          orderStatus: lockedOrder.status,
        };
      }

      const loyaltyPhone = normalizePhoneKey(
        String(body?.customerPhone || phoneClean || lockedOrder.customer_phone || ''),
      );
      if (!lockedOrder.customer_phone && loyaltyPhone.length >= 6) {
        await publicRepository.updateOrderCustomerPhone(
          lockedOrder.id,
          order.restaurant_id,
          loyaltyPhone,
          trx,
        );
      }

      const newPaid = Number(lockedOrder.paid_xof) + requestedAmount;
      const fullyPaid =
        !requiresExternalGateway && newPaid >= Number(lockedOrder.total_xof);
      const paymentStatus: 'PAID' | 'PENDING' = requiresExternalGateway
        ? 'PENDING'
        : 'PAID';

      await publicRepository.insertPublicOrderPayment(
        {
          paymentId,
          restaurantId: order.restaurant_id,
          orderId: lockedOrder.id,
          amountXof: requestedAmount,
          method,
          mode: gatewayMode,
          reference,
          idempotencyKey,
          newPaidXof: newPaid,
          fullyPaid,
          status: paymentStatus,
          provider: requiresExternalGateway ? gatewayProvider : 'SANDBOX',
          providerToken: gatewayToken,
          checkoutUrl: gatewayCheckoutUrl,
          now,
        },
        trx,
      );

      let pointsEarned = 0;
      if (fullyPaid) {
        pointsEarned = await awardLoyaltyPointsOnPaidOrder(
          trx,
          order.restaurant_id,
          lockedOrder.id,
        );
      }

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: phoneClean || 'client-qr@table',
        actorRole: 'GUEST_QR',
        restaurantId: order.restaurant_id,
        action:
          paymentStatus === 'PENDING'
            ? 'QR_PAYMENT_INITIATED'
            : 'QR_PAYMENT_RECORDED',
        targetType: 'ORDER',
        targetId: lockedOrder.id,
        details: `${requestedAmount} FCFA via ${method} (${gatewayMode})${paymentStatus === 'PENDING' ? ' · En attente IPN' : ''}`,
      });

      return {
        deduplicated: false,
        newPaid,
        fullyPaid,
        pointsEarned,
        status: paymentStatus,
        orderStatus: lockedOrder.status,
      };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(500, 'Erreur lors du paiement en ligne.');
  }

  if (txOutcome.deduplicated) {
    return {
      payment: txOutcome.existingPayment,
      checkoutUrl: txOutcome.existingPayment?.checkoutUrl ?? null,
      deduplicated: true,
      cashPaymentRequested: method === 'CASH',
      requiresConfirmation: txOutcome.status === 'PENDING',
    };
  }

  if (isCashRequest) {
    await notifyTableAssignedWaiter({
      restaurantId: order.restaurant_id,
      tableId: order.table_id || null,
      orderId: order.id,
      orderNumber: order.order_number,
      eventKind: 'TABLE_CALL',
      callType: 'BILL',
      note: `Règlement espèces demandé (${requestedAmount.toLocaleString('fr-FR')} FCFA)`,
    });
    return {
      deduplicated: false,
      cashPaymentRequested: true,
      requiresConfirmation: true,
      payment: {
        id: paymentId,
        orderId: order.id,
        amountXof: requestedAmount,
        method: 'CASH',
        mode: gatewayMode,
        reference,
        status: 'PENDING',
        checkoutUrl: null,
        fullyPaid: false,
        createdAt: now,
      },
    };
  }

  if (txOutcome.status === 'PAID') {
    broadcastRestaurantEvent(order.restaurant_id, 'payment:created', {
      orderId: order.id,
      paymentId,
      amountXof: requestedAmount,
      fullyPaid: txOutcome.fullyPaid,
      channel: 'QR_CLIENT',
    });
    broadcastOrderTrackerEvent(order.id, 'order:updated', {
      orderId: order.id,
      status: txOutcome.fullyPaid ? 'PAID' : txOutcome.orderStatus,
    });
  }

  return {
    deduplicated: false,
    requiresConfirmation: txOutcome.status === 'PENDING',
    checkoutUrl: gatewayCheckoutUrl,
    paymentToken: gatewayToken,
    pointsEarned: txOutcome.pointsEarned,
    payment: {
      id: paymentId,
      orderId: order.id,
      amountXof: requestedAmount,
      method,
      mode: gatewayMode,
      reference,
      status: txOutcome.status,
      checkoutUrl: gatewayCheckoutUrl,
      fullyPaid: txOutcome.fullyPaid,
      createdAt: now,
    },
  };
}

export async function callWaiterOrBill(
  token: string,
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const rateKey = `pub_qr_call:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    5,
    60_000,
    'Trop d’appels envoyés en peu de temps. Veuillez patienter un instant.',
  );

  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow) {
    throw new AppError(404, 'QR code introuvable ou invalide.');
  }
  if (qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'Ce QR code a été révoqué.');
  }
  assertRestaurantOpen(qrRow);

  if (!qrRow.table_id) {
    throw new AppError(409, 'QR code non encore affecté à une table.');
  }

  const callType = body?.callType === 'BILL' ? 'BILL' : 'WAITER';
  const rawNote = String(body?.note || '').trim().slice(0, 200);
  const rawCustomerName = String(body?.customerName || '').trim().slice(0, 60);
  const note = rawCustomerName
    ? (rawNote ? `${rawCustomerName} : ${rawNote}` : rawCustomerName).slice(0, 220)
    : rawNote;
  const restaurantId = String(qrRow.restaurant_id);
  const tableId = String(qrRow.table_id);
  const tableLabel = String(qrRow.table_label);

  if (typeof body?.sessionId === 'string' && body.sessionId.trim()) {
    const sess = await publicRepository.findQrTableSession(body.sessionId.trim());
    if (
      !sess ||
      String(sess.restaurant_id) !== restaurantId ||
      String(sess.qr_token) !== token
    ) {
      throw new AppError(409, 'Session QR de table invalide ou expirée.');
    }
  }

  const call = await publicRepository.createTableCall({
    restaurantId,
    tableId,
    tableLabel,
    callType,
    note,
  });

  broadcastRestaurantEvent(restaurantId, 'table:call', { call });
  await notifyTableAssignedWaiter({
    restaurantId,
    tableId,
    eventKind: 'TABLE_CALL',
    callType,
    note,
  });
  return { call };
}
