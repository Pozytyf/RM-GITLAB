import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import {
  isEnvSmtpConfigured,
  sendCriticalStockAlertEmail,
  sendCriticalStockSummaryEmail,
  sendSmtpTestEmail,
} from '../mailer.ts';
import { isDisallowedInternalHost } from '../printerRelay.ts';
import { convertStockUnit, roundStockQty } from '../../../shared/stockUnits.ts';
import { normalizeRawCategoryName } from '../../../shared/stockCategories.ts';
import { assertTenantId } from './shared.ts';
import { enqueueFailedEmail } from '../emailQueueService.ts';
import { autoPostOperationalSourceInTx } from './accountingService.ts';

async function resolveStockAlertRecipients(
  rid: string,
  customEmailsCsv: string,
): Promise<string[]> {
  const parsed = customEmailsCsv
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@'));
  if (parsed.length > 0) {
    return Array.from(new Set(parsed));
  }
  return restaurantRepository.findManagerEmailsForRestaurant(rid);
}

export async function getStocks(rid: string) {
  const [data, rawCategories] = await Promise.all([
    restaurantRepository.findStocksAndMovements(rid),
    restaurantRepository.listRawStockCategories(rid),
  ]);
  return { ...data, rawCategories };
}

export async function listRawStockCategories(rid: string) {
  assertTenantId(rid);
  return restaurantRepository.listRawStockCategories(rid);
}

export async function createRawStockCategory(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const cleanName = normalizeRawCategoryName(body?.name);
  if (cleanName.length < 2) {
    throw new AppError(400, 'Nom de catégorie de stock brut requis (2 caractères min.).');
  }
  const result = await withTransaction(async (trx) => {
    const category = await restaurantRepository.ensureRawStockCategory(rid, cleanName, trx);
    if (!category) {
      throw new AppError(400, 'Nom de catégorie de stock brut invalide.');
    }
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'RAW_STOCK_CATEGORY_CREATED',
      targetType: 'STOCK_RAW_CATEGORY',
      targetId: category.id,
      details: `Catégorie stock brut créée/confirmée : ${category.name}`,
    });
    const rawCategories = await restaurantRepository.listRawStockCategories(rid, trx);
    return { category, rawCategories };
  });
  broadcastRestaurantEvent(rid, 'stock:updated', { rawCategoryId: result.category.id });
  return result;
}

export async function deleteRawStockCategory(auth: AuthContext, categoryId: string) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const deleted = await withTransaction(async (trx) => {
    const removed = await restaurantRepository.deleteRawStockCategory(categoryId, rid, trx);
    if (!removed) {
      throw new AppError(404, 'Catégorie de stock brut introuvable ou protégée.');
    }
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'RAW_STOCK_CATEGORY_DELETED',
      targetType: 'STOCK_RAW_CATEGORY',
      targetId: removed.id,
      details: `Catégorie stock brut supprimée : ${removed.name}`,
    });
    return removed;
  });
  broadcastRestaurantEvent(rid, 'stock:updated', { rawCategoryId: deleted.id });
  return { ok: true };
}

export async function dispatchCriticalStockAlert(params: {
  restaurantId?: string;
  auth?: AuthContext;
  stockId: string;
  stockName: string;
  stockSection?: 'KITCHEN' | 'BEVERAGE';
  quantity: number;
  minThreshold: number;
  unit: string;
  supplierName: string;
}) {
  const rid = params.restaurantId || params.auth?.restaurantId;
  if (!rid) {
    throw new AppError(400, 'Identifiant restaurant requis.');
  }
  const settings = await restaurantRepository.findStockAlertSettings(rid);
  const recipients = await resolveStockAlertRecipients(rid, settings.recipientEmails);
  const restaurantName = await restaurantRepository.findRestaurantNameById(rid);

  let emailResult: {
    dispatched: boolean;
    status: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED';
    recipients: string[];
    errorMessage?: string;
  } = {
    dispatched: false,
    status: 'SKIPPED',
    recipients,
  };

  if (settings.emailEnabled && recipients.length > 0) {
    emailResult = await sendCriticalStockAlertEmail({
      restaurantName,
      stockName: params.stockName,
      stockSection: params.stockSection,
      quantity: params.quantity,
      minThreshold: params.minThreshold,
      unit: params.unit,
      supplierName: params.supplierName,
      recipients,
      smtpConfig: settings.smtpHost
        ? {
            host: settings.smtpHost,
            port: settings.smtpPort,
            secure: settings.smtpSecure,
            user: settings.smtpUser,
            pass: settings.smtpPass,
            from: settings.smtpFrom,
          }
        : undefined,
    });
  }

  const title = `Stock critique : ${params.stockName}`;
  const message = `${params.stockName} est à ${params.quantity} ${params.unit} (seuil minimal : ${params.minThreshold} ${params.unit}).`;

  let notification = null;
  if (settings.inAppEnabled) {
    notification = await restaurantRepository.createNotification({
      rid,
      type: 'STOCK_CRITICAL',
      title,
      message,
      stockId: params.stockId,
      emailDispatched: emailResult.dispatched,
      emailRecipients: emailResult.recipients.join(', '),
      emailStatus: emailResult.status,
    });
  }

  if (emailResult.status === 'FAILED') {
    await enqueueFailedEmail({
      restaurantId: rid,
      notificationId: notification?.id ?? null,
      jobType: 'CRITICAL_STOCK_ALERT',
      recipientEmail: emailResult.recipients.join(', '),
      subject: `[Resto’MAX] Alerte stock critique : ${params.stockName} (${restaurantName})`,
      payload: {
        restaurantName,
        stockName: params.stockName,
        stockSection: params.stockSection,
        quantity: params.quantity,
        minThreshold: params.minThreshold,
        unit: params.unit,
        supplierName: params.supplierName,
        recipients,
        smtpConfig: settings.smtpHost
          ? {
              host: settings.smtpHost,
              port: settings.smtpPort,
              secure: settings.smtpSecure,
              user: settings.smtpUser,
              pass: settings.smtpPass,
              from: settings.smtpFrom,
            }
          : undefined,
      },
      errorMessage: emailResult.errorMessage,
    });
  }

  await recordAudit(getKnex(), {
    actorUserId: params.auth?.userId ?? null,
    actorEmail: params.auth?.email ?? 'system@restomax.ci',
    actorRole: params.auth?.role ?? 'SYSTEM',
    restaurantId: rid,
    action: 'STOCK_CRITICAL_ALERT',
    targetType: 'STOCK',
    targetId: params.stockId,
    details: `${params.stockName}: ${params.quantity}/${params.minThreshold} ${params.unit} (email=${emailResult.status}${emailResult.errorMessage ? ` · ${emailResult.errorMessage}` : ''})`,
  });

  broadcastRestaurantEvent(rid, 'stock:alert', {
    stockId: params.stockId,
    name: params.stockName,
    quantity: params.quantity,
    minThreshold: params.minThreshold,
    unit: params.unit,
    notificationId: notification?.id || null,
    emailStatus: emailResult.status,
  });

  return {
    notification,
    emailStatus: emailResult.status,
    recipients: emailResult.recipients,
    errorMessage: emailResult.errorMessage,
  };
}

export async function createStockItem(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  const {
    name,
    unit,
    stockSection,
    stockKind,
    kitchenStockType,
    rawCategory,
    sourceStockId,
    manualTracking,
    initialPurchase,
    priceXof,
    categoryId,
    quantity,
    minThreshold,
    unitCostXof,
    supplierName,
  } = body || {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new AppError(400, 'Nom d’ingrédient requis.');
  }
  const cleanName = name.trim().slice(0, 120);
  const cleanUnit = String(unit || 'kg').trim().slice(0, 24);
  if (!cleanUnit) {
    throw new AppError(400, 'Unité de mesure requise.');
  }
  const rawSection = String(stockSection || 'KITCHEN').toUpperCase();
  if (rawSection !== 'KITCHEN' && rawSection !== 'BEVERAGE') {
    throw new AppError(400, 'Section de stock invalide (KITCHEN ou BEVERAGE).');
  }
  const cleanSection: 'KITCHEN' | 'BEVERAGE' =
    rawSection === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN';
  if (cleanSection === 'BEVERAGE' && (kitchenStockType === 'RAW_BULK' || kitchenStockType === 'CONTROLLED')) {
    throw new AppError(
      400,
      'Le stock boissons est distinct des stocks cuisine (brut / contrôlé).',
    );
  }
  const resolvedKitchenType: 'RAW_BULK' | 'CONTROLLED' | null =
    cleanSection === 'BEVERAGE'
      ? null
      : kitchenStockType === 'RAW_BULK'
        ? 'RAW_BULK'
        : 'CONTROLLED';
  const resolvedKind: 'COMPONENT' | 'PRODUCT' =
    resolvedKitchenType === 'RAW_BULK'
      ? 'COMPONENT'
      : stockKind === 'COMPONENT'
        ? 'COMPONENT'
        : cleanSection === 'BEVERAGE' || stockKind === 'PRODUCT'
          ? 'PRODUCT'
          : 'COMPONENT';
  const cleanSourceStockId =
    cleanSection === 'KITCHEN' &&
    resolvedKitchenType === 'CONTROLLED' &&
    typeof sourceStockId === 'string' &&
    sourceStockId.trim()
      ? sourceStockId.trim()
      : null;
  const rawQty = quantity === undefined || quantity === null || quantity === '' ? 0 : Number(quantity);
  if (!Number.isFinite(rawQty) || rawQty < 0) {
    throw new AppError(400, 'La quantité initiale doit être positive ou nulle.');
  }
  const rawThreshold =
    minThreshold === undefined || minThreshold === null || minThreshold === '' ? 5 : Number(minThreshold);
  if (!Number.isFinite(rawThreshold) || rawThreshold < 0) {
    throw new AppError(400, 'Le seuil d’alerte doit être positif ou nul.');
  }
  const cleanQty = roundStockQty(rawQty);
  const cleanThreshold = roundStockQty(rawThreshold);
  const cleanUnitCost = Math.max(0, Math.round(Number(unitCostXof || 0)));
  const cleanSupplier = String(supplierName || '').trim().slice(0, 120);
  const cleanPriceXof =
    priceXof !== undefined && Number.isFinite(Number(priceXof)) && Number(priceXof) >= 0
      ? Math.round(Number(priceXof))
      : undefined;

  const cleanRawCategory =
    cleanSection === 'KITCHEN' && resolvedKitchenType === 'RAW_BULK'
      ? normalizeRawCategoryName(rawCategory)
      : '';

  const id = await withTransaction(async (trx) => {
    if (cleanSourceStockId) {
      const parentStock = await restaurantRepository.findStockById(cleanSourceStockId, rid, trx);
      if (
        !parentStock ||
        parentStock.stock_section !== 'KITCHEN' ||
        parentStock.kitchen_stock_type !== 'RAW_BULK'
      ) {
        throw new AppError(
          400,
          'Le stock source doit être un stock brut cuisine valide.',
        );
      }
    }
    if (cleanRawCategory) {
      await restaurantRepository.ensureRawStockCategory(rid, cleanRawCategory, trx);
    }
    return restaurantRepository.createStockItem(
      {
        rid,
        name: cleanName,
        unit: cleanUnit,
        stockSection: cleanSection,
        stockKind: resolvedKind,
        kitchenStockType: resolvedKitchenType,
        rawCategory: cleanRawCategory,
        sourceStockId: cleanSourceStockId,
        manualTracking: resolvedKitchenType === 'RAW_BULK' ? false : Boolean(manualTracking),
        initialPurchase: Boolean(initialPurchase),
        priceXof: cleanPriceXof,
        categoryId: typeof categoryId === 'string' && categoryId.trim() ? categoryId.trim() : undefined,
        quantity: cleanQty,
        minThreshold: cleanThreshold,
        unitCostXof: cleanUnitCost,
        supplierName: cleanSupplier,
        userId: auth.userId,
      },
      trx,
    );
  });

  if (cleanQty <= cleanThreshold) {
    await dispatchCriticalStockAlert({
      auth,
      stockId: id,
      stockName: cleanName,
      stockSection: cleanSection,
      quantity: cleanQty,
      minThreshold: cleanThreshold,
      unit: cleanUnit,
      supplierName: cleanSupplier,
    });
  }

  broadcastRestaurantEvent(rid, 'stock:updated', { stockId: id });
  if (resolvedKind === 'PRODUCT') {
    broadcastRestaurantEvent(rid, 'menu:updated', { stockId: id });
  }
  return id;
}

export async function reportManualStockDecrease(
  auth: AuthContext,
  stockId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawQty = Number(body?.quantity);
  if (!Number.isFinite(rawQty) || rawQty <= 0) {
    throw new AppError(400, 'La quantité de sortie doit être strictement positive.');
  }
  const qty = roundStockQty(rawQty);
  const reason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 240)
      : 'Baisse manuelle signalée';

  const { stock, nextQty } = await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findStockById(stockId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Article de stock introuvable.');
    }
    const stockOutPolicy = await restaurantRepository.getRestaurantStockOutPolicy(rid, trx);
    const currentQty = Number(existing.quantity);
    const computedNext = roundStockQty(currentQty - qty);

    if (computedNext < 0 && stockOutPolicy === 'BLOCK_ON_INSUFFICIENT') {
      throw new AppError(
        409,
        `Stock insuffisant pour « ${existing.name} » (disponible : ${currentQty} ${existing.unit}, demandé : ${qty} ${existing.unit}).`,
      );
    }

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: existing.id,
        nextQty: computedNext,
        movementType: 'OUT',
        delta: -qty,
        reason,
        userId: auth.userId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STOCK_MANUAL_DECREASE_REPORTED',
      targetType: 'STOCK',
      targetId: existing.id,
      details: `${existing.name}: -${qty} ${existing.unit} -> ${computedNext} ${existing.unit} (${reason})`,
    });

    return { stock: existing, nextQty: computedNext };
  });

  broadcastRestaurantEvent(rid, 'stock:updated', { stockId, quantity: nextQty });
  broadcastRestaurantEvent(rid, 'menu:updated', { stockId });

  let alertTriggered = false;
  let emailStatus: string | undefined;
  let emailError: string | undefined;
  if (nextQty <= stock.min_threshold && nextQty !== stock.quantity) {
    alertTriggered = true;
    const alertRes = await dispatchCriticalStockAlert({
      auth,
      stockId: stock.id,
      stockName: stock.name,
      stockSection: stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
      quantity: nextQty,
      minThreshold: stock.min_threshold,
      unit: stock.unit,
      supplierName: stock.supplier_name,
    });
    emailStatus = alertRes.emailStatus;
    emailError = alertRes.errorMessage;
  }

  return { id: stock.id, quantity: nextQty, alertTriggered, emailStatus, emailError };
}

export async function moveStock(
  auth: AuthContext,
  stockId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const { movementType, quantity, reason } = body || {};
  const validTypes = ['IN', 'OUT', 'LOSS', 'INVENTORY'];
  if (!validTypes.includes(String(movementType))) {
    throw new AppError(400, 'Type de mouvement invalide.');
  }
  const rawQty = Number(quantity);
  if (!Number.isFinite(rawQty) || rawQty < 0) {
    throw new AppError(400, 'La quantité doit être positive ou nulle.');
  }
  const qty = roundStockQty(rawQty);

  const { stock, nextQty } = await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findStockById(stockId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Article de stock introuvable.');
    }
    const stockOutPolicy = await restaurantRepository.getRestaurantStockOutPolicy(rid, trx);

    const currentQty = Number(existing.quantity);
    const delta = roundStockQty(
      movementType === 'IN'
        ? qty
        : movementType === 'INVENTORY'
          ? qty - currentQty
          : -qty,
    );
    const computedNext = roundStockQty(currentQty + delta);

    if (
      (movementType === 'OUT' || movementType === 'LOSS') &&
      computedNext < 0 &&
      stockOutPolicy === 'BLOCK_ON_INSUFFICIENT'
    ) {
      throw new AppError(
        409,
        `Stock insuffisant pour « ${existing.name} » (disponible : ${currentQty} ${existing.unit}, demandé : ${qty} ${existing.unit}).`,
      );
    }

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: existing.id,
        nextQty: computedNext,
        movementType: String(movementType),
        delta,
        reason: String(reason || '').trim(),
        userId: auth.userId,
      },
      trx,
    );

    return { stock: existing, nextQty: computedNext };
  });

  broadcastRestaurantEvent(rid, 'stock:updated', { stockId, quantity: nextQty });
  broadcastRestaurantEvent(rid, 'menu:updated', { stockId });

  let alertTriggered = false;
  let emailStatus: string | undefined;
  let emailError: string | undefined;
  if (nextQty <= stock.min_threshold && nextQty !== stock.quantity) {
    alertTriggered = true;
    const alertRes = await dispatchCriticalStockAlert({
      auth,
      stockId: stock.id,
      stockName: stock.name,
      stockSection: stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
      quantity: nextQty,
      minThreshold: stock.min_threshold,
      unit: stock.unit,
      supplierName: stock.supplier_name,
    });
    emailStatus = alertRes.emailStatus;
    emailError = alertRes.errorMessage;
  }

  return { quantity: nextQty, alertTriggered, emailStatus, emailError };
}

export async function updateStockItem(
  auth: AuthContext,
  stockId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const existing = await restaurantRepository.findStockById(stockId, rid);
  if (!existing) {
    throw new AppError(404, 'Ingrédient introuvable.');
  }
  const {
    name,
    unit,
    stockSection,
    kitchenStockType,
    rawCategory,
    sourceStockId,
    manualTracking,
    minThreshold,
    unitCostXof,
    supplierName,
  } = body || {};
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2)) {
    throw new AppError(400, 'Nom d’ingrédient invalide.');
  }
  let nextSection: 'KITCHEN' | 'BEVERAGE' | undefined;
  if (stockSection !== undefined) {
    const upper = String(stockSection).toUpperCase();
    if (upper !== 'KITCHEN' && upper !== 'BEVERAGE') {
      throw new AppError(400, 'Section de stock invalide (KITCHEN ou BEVERAGE).');
    }
    nextSection = upper === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN';
  }
  const effectiveSection: 'KITCHEN' | 'BEVERAGE' =
    nextSection ?? (existing.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN');
  if (
    effectiveSection === 'BEVERAGE' &&
    (kitchenStockType === 'RAW_BULK' || kitchenStockType === 'CONTROLLED')
  ) {
    throw new AppError(
      400,
      'Le stock boissons est distinct des stocks cuisine (brut / contrôlé).',
    );
  }
  let nextKitchenType: 'RAW_BULK' | 'CONTROLLED' | null | undefined;
  if (effectiveSection === 'BEVERAGE') {
    nextKitchenType = null;
  } else if (kitchenStockType === 'RAW_BULK' || kitchenStockType === 'CONTROLLED') {
    nextKitchenType = kitchenStockType;
  }

  let parsedThreshold: number | undefined;
  if (minThreshold !== undefined) {
    const rawMin = Number(minThreshold);
    if (!Number.isFinite(rawMin) || rawMin < 0) {
      throw new AppError(400, 'Le seuil d’alerte doit être positif ou nul.');
    }
    parsedThreshold = roundStockQty(rawMin);
  }
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : undefined;
  const cleanUnit =
    typeof unit === 'string' && unit.trim() ? unit.trim().slice(0, 24) : undefined;
  const cleanSupplier =
    typeof supplierName === 'string' ? supplierName.trim().slice(0, 120) : undefined;

  if (cleanUnit !== undefined && cleanUnit !== existing.unit) {
    const recipeRefCount = await restaurantRepository.countRecipeReferencesForStock(
      stockId,
      rid,
    );
    if (recipeRefCount > 0) {
      throw new AppError(
        409,
        'Impossible de changer l’unité d’un ingrédient utilisé dans des fiches techniques.',
      );
    }
  }

  if (nextKitchenType === 'RAW_BULK') {
    const recipeRefCount = await restaurantRepository.countRecipeReferencesForStock(stockId, rid);
    if (recipeRefCount > 0) {
      throw new AppError(
        409,
        'Impossible de passer cet ingrédient en stock brut tant qu’il est lié à des fiches techniques.',
      );
    }
  }

  const cleanSourceStockId =
    sourceStockId === null
      ? null
      : typeof sourceStockId === 'string' && sourceStockId.trim()
        ? sourceStockId.trim()
        : undefined;
  if (cleanSourceStockId) {
    if (cleanSourceStockId === stockId) {
      throw new AppError(400, 'Un stock ne peut pas être son propre stock brut source.');
    }
    const parentStock = await restaurantRepository.findStockById(cleanSourceStockId, rid);
    if (
      !parentStock ||
      parentStock.stock_section !== 'KITCHEN' ||
      parentStock.kitchen_stock_type !== 'RAW_BULK'
    ) {
      throw new AppError(400, 'Le stock source doit être un stock brut cuisine valide.');
    }
  }

  const effectiveKitchenType =
    effectiveSection === 'BEVERAGE'
      ? null
      : (nextKitchenType ?? existing.kitchen_stock_type ?? 'CONTROLLED');
  const cleanRawCategory =
    rawCategory !== undefined
      ? effectiveSection === 'KITCHEN' && effectiveKitchenType === 'RAW_BULK'
        ? normalizeRawCategoryName(rawCategory)
        : ''
      : undefined;
  if (cleanRawCategory) {
    await restaurantRepository.ensureRawStockCategory(rid, cleanRawCategory);
  }

  await restaurantRepository.updateStockItem(stockId, rid, {
    name: cleanName,
    unit: cleanUnit,
    stockSection: nextSection,
    kitchenStockType: nextKitchenType,
    rawCategory: cleanRawCategory,
    sourceStockId: cleanSourceStockId,
    manualTracking: typeof manualTracking === 'boolean' ? manualTracking : undefined,
    minThreshold: parsedThreshold,
    unitCostXof:
      unitCostXof !== undefined && Number.isFinite(Number(unitCostXof))
        ? Math.max(0, Math.round(Number(unitCostXof)))
        : undefined,
    supplierName: cleanSupplier,
  });
  broadcastRestaurantEvent(rid, 'stock:updated', { stockId });
  broadcastRestaurantEvent(rid, 'menu:updated', { stockId });

  let alertTriggered = false;
  let emailStatus: string | undefined;
  let emailError: string | undefined;
  if (
    parsedThreshold !== undefined &&
    Number(existing.quantity) <= parsedThreshold &&
    Number(existing.quantity) > Number(existing.min_threshold)
  ) {
    alertTriggered = true;
    const alertRes = await dispatchCriticalStockAlert({
      auth,
      stockId: existing.id,
      stockName: cleanName ?? existing.name,
      stockSection:
        nextSection ?? (existing.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN'),
      quantity: Number(existing.quantity),
      minThreshold: parsedThreshold,
      unit: cleanUnit ?? existing.unit,
      supplierName: cleanSupplier ?? existing.supplier_name,
    });
    emailStatus = alertRes.emailStatus;
    emailError = alertRes.errorMessage;
  }

  return { ok: true, alertTriggered, emailStatus, emailError };
}

export async function deleteStockItem(auth: AuthContext, stockId: string) {
  const rid = auth.restaurantId!;
  let affectedMenuItemIds: string[] = [];
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findStockById(stockId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Ingrédient introuvable.');
    }
    affectedMenuItemIds = await restaurantRepository.deleteStockItem(stockId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STOCK_DELETED',
      targetType: 'STOCK',
      targetId: stockId,
      details: `${existing.name}${affectedMenuItemIds.length > 0 ? ` (${affectedMenuItemIds.length} fiche(s) détachée(s))` : ''}`,
    });
  });
  broadcastRestaurantEvent(rid, 'stock:updated', { stockId });
  broadcastRestaurantEvent(rid, 'menu:updated', { unlinkedStockId: stockId, affectedMenuItemIds });
}

export async function transferKitchenStock(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const direction = String(body?.direction || '').toUpperCase();
  if (direction !== 'RAW_TO_CONTROLLED' && direction !== 'CONTROLLED_TO_RAW') {
    throw new AppError(400, 'Direction de transfert cuisine invalide.');
  }
  const sourceStockId = typeof body?.sourceStockId === 'string' ? body.sourceStockId.trim() : '';
  const requestedTargetId =
    typeof body?.targetStockId === 'string' && body.targetStockId.trim()
      ? body.targetStockId.trim()
      : null;
  const qty = Number(body?.quantity);
  if (!sourceStockId) {
    throw new AppError(400, 'Stock source requis.');
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AppError(400, 'La quantité transférée doit être strictement positive.');
  }
  const cleanQty = roundStockQty(qty);
  const requestedTransferUnit =
    typeof body?.unit === 'string' && body.unit.trim()
      ? body.unit.trim().slice(0, 24)
      : '';
  const customReason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 240)
      : '';
  const requestedTargetName =
    typeof body?.targetName === 'string' && body.targetName.trim().length >= 2
      ? body.targetName.trim().slice(0, 120)
      : '';
  const requestedTargetUnit =
    typeof body?.targetUnit === 'string' && body.targetUnit.trim()
      ? body.targetUnit.trim().slice(0, 24)
      : '';
  const sourceRawCategoryInput =
    typeof body?.sourceRawCategory === 'string'
      ? normalizeRawCategoryName(body.sourceRawCategory)
      : undefined;
  const targetRawCategoryInput =
    typeof body?.targetRawCategory === 'string'
      ? normalizeRawCategoryName(body.targetRawCategory)
      : undefined;
  const createRawIfMissing = Boolean(body?.createRawIfMissing);

  const lowAlertsToSend: Array<{
    stockId: string;
    stockName: string;
    quantity: number;
    minThreshold: number;
    unit: string;
    supplierName: string;
  }> = [];

  const result = await withTransaction(async (trx) => {
    const sourcePeek = await restaurantRepository.findStockById(sourceStockId, rid, trx);
    if (!sourcePeek) {
      throw new AppError(404, 'Stock source introuvable.');
    }
    if (sourcePeek.stock_section === 'BEVERAGE') {
      throw new AppError(
        400,
        'Le stock boissons est distinct du stock cuisine : transfert brut/contrôlé impossible sur une boisson.',
      );
    }
    if (direction === 'RAW_TO_CONTROLLED' && sourcePeek.kitchen_stock_type !== 'RAW_BULK') {
      throw new AppError(
        400,
        `« ${sourcePeek.name} » doit être classé en stock brut cuisine pour alimenter le stock contrôlé.`,
      );
    }
    if (direction === 'CONTROLLED_TO_RAW' && sourcePeek.kitchen_stock_type !== 'CONTROLLED') {
      throw new AppError(
        400,
        `« ${sourcePeek.name} » doit être classé en stock contrôlé cuisine pour être remis en stock brut.`,
      );
    }

    if (direction === 'RAW_TO_CONTROLLED' && sourceRawCategoryInput !== undefined) {
      if (sourceRawCategoryInput) {
        await restaurantRepository.ensureRawStockCategory(rid, sourceRawCategoryInput, trx);
      }
      await restaurantRepository.updateStockItem(
        sourcePeek.id,
        rid,
        { rawCategory: sourceRawCategoryInput },
        trx,
      );
    }

    let resolvedTargetId = requestedTargetId;
    let createdControlledStock = false;
    let createdRawStock = false;

    if (!resolvedTargetId && direction === 'CONTROLLED_TO_RAW') {
      if (!createRawIfMissing && sourcePeek.source_stock_id) {
        resolvedTargetId = sourcePeek.source_stock_id;
      } else if (createRawIfMissing) {
        const effectiveUnit = requestedTransferUnit || sourcePeek.unit;
        const srcConvCheck = convertStockUnit(cleanQty, effectiveUnit, sourcePeek.unit);
        if ('error' in srcConvCheck) {
          throw new AppError(400, srcConvCheck.error);
        }
        const targetUnit = requestedTargetUnit || sourcePeek.unit;
        const unitCheck = convertStockUnit(cleanQty, effectiveUnit, targetUnit);
        if ('error' in unitCheck) {
          throw new AppError(400, unitCheck.error);
        }
        const computedUnitCost =
          unitCheck.quantity > 0
            ? Math.max(
                0,
                Math.round(
                  (srcConvCheck.quantity * Number(sourcePeek.unit_cost_xof || 0)) /
                    unitCheck.quantity,
                ),
              )
            : Number(sourcePeek.unit_cost_xof || 0);
        const cleanTargetCat = targetRawCategoryInput || '';
        if (cleanTargetCat) {
          await restaurantRepository.ensureRawStockCategory(rid, cleanTargetCat, trx);
        }
        const baseCleanName = sourcePeek.name.replace(/\s*\((Contrôlé|Cuisine du jour)\)\s*$/i, '').trim();
        resolvedTargetId = await restaurantRepository.createStockItem(
          {
            rid,
            name: requestedTargetName || `${baseCleanName || sourcePeek.name} (Stock brut)`,
            unit: targetUnit,
            stockSection: 'KITCHEN',
            stockKind: 'COMPONENT',
            kitchenStockType: 'RAW_BULK',
            rawCategory: cleanTargetCat,
            manualTracking: false,
            quantity: 0,
            minThreshold: 0,
            unitCostXof: computedUnitCost,
            supplierName: sourcePeek.supplier_name || '',
            userId: auth.userId,
          },
          trx,
        );
        createdRawStock = true;
      } else {
        throw new AppError(400, 'Sélectionnez le stock brut cuisine de destination ou créez-en un.');
      }
    }

    if (!resolvedTargetId && direction === 'RAW_TO_CONTROLLED') {
      const existingLinked = await restaurantRepository.findLinkedControlledStockForBulk(
        sourceStockId,
        rid,
        trx,
      );
      if (existingLinked) {
        resolvedTargetId = existingLinked.id;
      } else {
        const effectiveUnit = requestedTransferUnit || sourcePeek.unit;
        const srcConvCheck = convertStockUnit(cleanQty, effectiveUnit, sourcePeek.unit);
        if ('error' in srcConvCheck) {
          throw new AppError(400, srcConvCheck.error);
        }
        const targetUnit = requestedTargetUnit || sourcePeek.unit;
        const unitCheck = convertStockUnit(cleanQty, effectiveUnit, targetUnit);
        if ('error' in unitCheck) {
          throw new AppError(400, unitCheck.error);
        }
        const computedUnitCost =
          unitCheck.quantity > 0
            ? Math.max(
                0,
                Math.round(
                  (srcConvCheck.quantity * Number(sourcePeek.unit_cost_xof || 0)) /
                    unitCheck.quantity,
                ),
              )
            : Number(sourcePeek.unit_cost_xof || 0);
        resolvedTargetId = await restaurantRepository.createStockItem(
          {
            rid,
            name: requestedTargetName || `${sourcePeek.name} (Cuisine du jour)`,
            unit: targetUnit,
            stockSection: 'KITCHEN',
            stockKind: 'COMPONENT',
            kitchenStockType: 'CONTROLLED',
            sourceStockId: sourcePeek.id,
            manualTracking: false,
            quantity: 0,
            minThreshold: 0,
            unitCostXof: computedUnitCost,
            supplierName: sourcePeek.supplier_name || '',
            userId: auth.userId,
          },
          trx,
        );
        createdControlledStock = true;
      }
    }

    if (!resolvedTargetId || resolvedTargetId === sourceStockId) {
      throw new AppError(400, 'Les stocks source et destination doivent être différents.');
    }

    const lockMap = await restaurantRepository.findStocksForUpdate(
      [sourceStockId, resolvedTargetId],
      rid,
      trx,
    );
    const source = lockMap.get(sourceStockId);
    const target = lockMap.get(resolvedTargetId);
    if (!source || !target) {
      throw new AppError(404, 'Stock source ou destination introuvable.');
    }
    if (source.stock_section === 'BEVERAGE' || target.stock_section === 'BEVERAGE') {
      throw new AppError(
        400,
        'Le stock boissons est distinct des stocks cuisine : impossible de mélanger boissons et stocks cuisine.',
      );
    }
    if (direction === 'RAW_TO_CONTROLLED' && target.kitchen_stock_type !== 'CONTROLLED') {
      throw new AppError(
        400,
        `« ${target.name} » doit être un stock contrôlé cuisine pour recevoir du stock brut.`,
      );
    }
    if (direction === 'CONTROLLED_TO_RAW' && target.kitchen_stock_type !== 'RAW_BULK') {
      throw new AppError(
        400,
        `« ${target.name} » doit être un stock brut cuisine pour recevoir un retour.`,
      );
    }

    const effectiveTransferUnit = requestedTransferUnit || source.unit;
    const srcConverted = convertStockUnit(cleanQty, effectiveTransferUnit, source.unit);
    if ('error' in srcConverted) {
      throw new AppError(
        400,
        `Unité de transfert (${effectiveTransferUnit}) incompatible avec « ${source.name} » (${source.unit}).`,
      );
    }
    const tgtConverted = convertStockUnit(cleanQty, effectiveTransferUnit, target.unit);
    if ('error' in tgtConverted) {
      throw new AppError(
        400,
        `Unités incompatibles entre « ${source.name} » (${effectiveTransferUnit}) et « ${target.name} » (${target.unit}).`,
      );
    }

    const sourceDeduction = roundStockQty(srcConverted.quantity);
    const sourceQty = Number(source.quantity || 0);
    if (sourceQty < sourceDeduction) {
      throw new AppError(
        409,
        `Quantité insuffisante dans « ${source.name} » (disponible : ${sourceQty} ${source.unit}, demandé : ${sourceDeduction} ${source.unit}).`,
      );
    }

    const nextSourceQty = roundStockQty(sourceQty - sourceDeduction);
    const targetDelta = roundStockQty(tgtConverted.quantity);
    const nextTargetQty = roundStockQty(Number(target.quantity || 0) + targetDelta);

    const outReason =
      customReason ||
      (direction === 'RAW_TO_CONTROLLED'
        ? `Allocation préparation du jour → ${target.name}`
        : `Remise en réserve globale → ${target.name}`);
    const inReason =
      customReason ||
      (direction === 'RAW_TO_CONTROLLED'
        ? `Reçu du stock brut ← ${source.name}`
        : `Retour excédent stock contrôlé ← ${source.name}`);

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: source.id,
        nextQty: nextSourceQty,
        movementType: 'TRANSFER_OUT',
        delta: -sourceDeduction,
        reason: outReason,
        userId: auth.userId,
      },
      trx,
    );

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: target.id,
        nextQty: nextTargetQty,
        movementType: 'TRANSFER_IN',
        delta: targetDelta,
        reason: inReason,
        userId: auth.userId,
      },
      trx,
    );

    if (direction === 'RAW_TO_CONTROLLED' && !target.source_stock_id) {
      await restaurantRepository.updateStockItem(
        target.id,
        rid,
        { sourceStockId: source.id },
        trx,
      );
    }
    if (direction === 'CONTROLLED_TO_RAW') {
      if (targetRawCategoryInput !== undefined && !createdRawStock) {
        if (targetRawCategoryInput) {
          await restaurantRepository.ensureRawStockCategory(rid, targetRawCategoryInput, trx);
        }
        await restaurantRepository.updateStockItem(
          target.id,
          rid,
          { rawCategory: targetRawCategoryInput },
          trx,
        );
      }
      if (!source.source_stock_id) {
        await restaurantRepository.updateStockItem(
          source.id,
          rid,
          { sourceStockId: target.id },
          trx,
        );
      }
    }

    if (nextSourceQty <= Number(source.min_threshold) && nextSourceQty !== sourceQty) {
      lowAlertsToSend.push({
        stockId: source.id,
        stockName: source.name,
        quantity: nextSourceQty,
        minThreshold: Number(source.min_threshold),
        unit: source.unit,
        supplierName: source.supplier_name || '',
      });
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action:
        direction === 'RAW_TO_CONTROLLED'
          ? 'KITCHEN_STOCK_ALLOCATED_TO_CONTROLLED'
          : 'KITCHEN_STOCK_RETURNED_TO_RAW',
      targetType: 'STOCK',
      targetId: target.id,
      details: `${source.name} (-${sourceDeduction} ${source.unit}) -> ${target.name} (+${targetDelta} ${target.unit})`,
    });

    return {
      direction,
      sourceStockId: source.id,
      sourceStockName: source.name,
      sourceUnit: source.unit,
      sourceQuantity: nextSourceQty,
      sourceNewQty: nextSourceQty,
      targetStockId: target.id,
      targetStockName: target.name,
      targetUnit: target.unit,
      targetQuantity: nextTargetQty,
      targetNewQty: nextTargetQty,
      transferredTargetQty: targetDelta,
      targetAddedQty: targetDelta,
      createdControlledStock,
      createdRawStock,
      targetRawCategory:
        direction === 'CONTROLLED_TO_RAW'
          ? (targetRawCategoryInput ?? target.raw_category)
          : undefined,
    };
  });

  broadcastRestaurantEvent(rid, 'stock:updated', {
    stockId: result.sourceStockId,
    targetStockId: result.targetStockId,
  });

  for (const low of lowAlertsToSend) {
    await dispatchCriticalStockAlert({
      auth,
      stockId: low.stockId,
      stockName: low.stockName,
      stockSection: 'KITCHEN',
      quantity: low.quantity,
      minThreshold: low.minThreshold,
      unit: low.unit,
      supplierName: low.supplierName,
    });
  }

  return result;
}

export async function getPurchaseOrders(rid: string) {
  assertTenantId(rid);
  return restaurantRepository.findPurchaseOrders(rid);
}

export async function createPurchaseOrder(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const { supplierId, supplierName, notes, expectedDate, dueDate, status, items } = body || {};
  if (typeof supplierName !== 'string' || supplierName.trim().length < 2) {
    throw new AppError(400, 'Nom du fournisseur requis.');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(400, 'Ajoutez au moins une ligne au bon de commande.');
  }

  const initialStatus = status === 'ORDERED' ? 'ORDERED' : 'DRAFT';

  return withTransaction(async (trx) => {
    const cleanItems: Array<{
      id: string;
      stockId: string;
      stockName: string;
      unit: string;
      quantity: number;
      unitCostXof: number;
      lineTotalXof: number;
    }> = [];
    let totalCostXof = 0;

    for (const raw of items) {
      const row = (raw || {}) as {
        stockId?: unknown;
        quantity?: unknown;
        unitCostXof?: unknown;
      };
      const stockId = typeof row.stockId === 'string' ? row.stockId.trim() : '';
      const rawQty = Number(row.quantity);
      if (!stockId || !Number.isFinite(rawQty) || rawQty <= 0) {
        throw new AppError(400, 'La quantité de réapprovisionnement doit être strictement positive.');
      }
      const qty = roundStockQty(rawQty);
      const stock = await restaurantRepository.findStockById(stockId, rid, trx);
      if (!stock) {
        throw new AppError(404, 'Ingrédient introuvable pour ce bon de commande.');
      }
      const unitCost =
        row.unitCostXof !== undefined && Number.isFinite(Number(row.unitCostXof))
          ? Math.max(0, Math.round(Number(row.unitCostXof)))
          : Number(stock.unit_cost_xof || 0);
      const lineTotal = Math.round(qty * unitCost);
      totalCostXof += lineTotal;
      cleanItems.push({
        id: generateId('poi'),
        stockId: stock.id,
        stockName: stock.name,
        unit: stock.unit,
        quantity: qty,
        unitCostXof: unitCost,
        lineTotalXof: lineTotal,
      });
    }

    let resolvedSupplierId: string | null =
      typeof supplierId === 'string' && supplierId.trim() ? supplierId.trim() : null;
    let termsDays: number | null = null;
    if (resolvedSupplierId) {
      const sup = (await trx('suppliers')
        .select('id', 'payment_terms_days')
        .where({ id: resolvedSupplierId, restaurant_id: rid })
        .first()) as { id: string; payment_terms_days: number } | undefined;
      if (!sup) {
        throw new AppError(404, 'Fournisseur introuvable.');
      }
      termsDays = Number(sup.payment_terms_days || 0);
    } else {
      const matchedSup = (await trx('suppliers')
        .select('id', 'payment_terms_days')
        .where('restaurant_id', rid)
        .whereRaw('lower(trim(name)) = lower(trim(?))', [supplierName.trim()])
        .first()) as { id: string; payment_terms_days: number } | undefined;
      if (matchedSup) {
        resolvedSupplierId = matchedSup.id;
        termsDays = Number(matchedSup.payment_terms_days || 0);
      }
    }
    if (termsDays === null) {
      const rSettings = (await trx('restaurants')
        .select('default_supplier_terms_days')
        .where('id', rid)
        .first()) as { default_supplier_terms_days?: number } | undefined;
      termsDays = Number(rSettings?.default_supplier_terms_days ?? 15);
    }

    const resolvedDueDate =
      typeof dueDate === 'string' && dueDate.trim()
        ? dueDate.trim()
        : termsDays > 0
          ? new Date(Date.now() + termsDays * 86_400_000).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10);

    const poId = generateId('po');
    const seq = await restaurantRepository.allocateNextSequence(rid, 'purchaseOrder', trx);
    const poNumber = `PO-${seq}`;
    const now = new Date().toISOString();

    await restaurantRepository.insertPurchaseOrder(
      {
        id: poId,
        rid,
        poNumber,
        supplierId: resolvedSupplierId,
        supplierName: supplierName.trim(),
        status: initialStatus,
        totalCostXof,
        dueDate: resolvedDueDate,
        notes: String(notes || '').trim(),
        expectedDate:
          typeof expectedDate === 'string' && expectedDate.trim()
            ? expectedDate.trim()
            : null,
        userId: auth.userId,
        now,
        items: cleanItems,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'PURCHASE_ORDER_CREATED',
      targetType: 'PURCHASE_ORDER',
      targetId: poId,
      details: `${poNumber} · ${supplierName.trim()} (${totalCostXof} FCFA)`,
    });

    return { id: poId, poNumber, totalCostXof, status: initialStatus, supplierId: resolvedSupplierId };
  });
}

export async function updatePurchaseOrderStatus(
  auth: AuthContext,
  poId: string,
  status: unknown,
) {
  const rid = auth.restaurantId!;
  const validStatuses = ['ORDERED', 'RECEIVED', 'CANCELLED'];
  if (!validStatuses.includes(String(status))) {
    throw new AppError(400, 'Statut de bon de commande invalide.');
  }

  const nextStatus = String(status);
  const now = new Date().toISOString();

  await withTransaction(async (trx) => {
    const found = await restaurantRepository.findPurchaseOrderById(poId, rid, trx);
    if (!found) {
      throw new AppError(404, 'Bon de commande introuvable.');
    }
    if (found.po.status === 'RECEIVED' || found.po.status === 'CANCELLED') {
      throw new AppError(409, 'Ce bon de commande est déjà clôturé.');
    }

    const updatedCount = await restaurantRepository.updatePurchaseOrderStatus(
      poId,
      rid,
      nextStatus,
      nextStatus === 'RECEIVED' ? now : null,
      trx,
    );
    if (updatedCount === 0) {
      throw new AppError(409, 'Ce bon de commande est déjà clôturé.');
    }

    if (nextStatus === 'RECEIVED') {
      const sortedIds = found.items.map((it) => it.stock_id);
      const stockMap = await restaurantRepository.findStocksForUpdate(sortedIds, rid, trx);
      for (const item of found.items) {
        const stock = stockMap.get(item.stock_id);
        if (!stock) {
          throw new AppError(
            409,
            `Ingrédient « ${item.stock_name} » introuvable pour la réception du bon ${found.po.po_number}.`,
          );
        }
        const qtyDelta = roundStockQty(Number(item.quantity));
        const nextQty = roundStockQty(Number(stock.quantity) + qtyDelta);
        stock.quantity = nextQty;
        await restaurantRepository.applyStockMovement(
          {
            rid,
            stockId: stock.id,
            nextQty,
            movementType: 'PURCHASE',
            delta: qtyDelta,
            reason: `Réception bon ${found.po.po_number} (${found.po.supplier_name})`,
            userId: auth.userId,
            unitCostXof: item.unit_cost_xof,
          },
          trx,
        );
      }

      const poCost = Math.round(Number(found.po.total_cost_xof || 0));
      if (poCost > 0) {
        await restaurantRepository.createPurchaseOrderExpenseIfMissing(
          {
            rid,
            purchaseOrderId: poId,
            poNumber: found.po.po_number,
            supplierId: found.po.supplier_id,
            supplierName: found.po.supplier_name,
            amountXof: poCost,
            expenseDate: now,
          },
          trx,
        );
        await autoPostOperationalSourceInTx(
          {
            rid,
            actorUserId: auth.userId,
            sourceType: 'PURCHASE_ORDER',
            sourceId: poId,
          },
          trx,
        );
      }
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: `PURCHASE_ORDER_${nextStatus}`,
      targetType: 'PURCHASE_ORDER',
      targetId: poId,
      details: `${found.po.po_number} -> ${nextStatus}`,
    });
  });

  if (nextStatus === 'RECEIVED') {
    broadcastRestaurantEvent(rid, 'stock:updated', { poId });
    broadcastRestaurantEvent(rid, 'menu:updated', { poId });
  }
}

export async function getStockAlertConfig(rid: string) {
  assertTenantId(rid);
  const settings = await restaurantRepository.findStockAlertSettings(rid);
  const resolvedRecipients = await resolveStockAlertRecipients(
    rid,
    settings.recipientEmails,
  );
  const recentAlerts = await restaurantRepository.findRecentStockAlerts(rid);
  return {
    settings: {
      restaurantId: settings.restaurantId,
      inAppEnabled: settings.inAppEnabled,
      emailEnabled: settings.emailEnabled,
      recipientEmails: settings.recipientEmails,
      resolvedRecipients,
      smtpHost: settings.smtpHost,
      smtpPort: settings.smtpPort,
      smtpSecure: settings.smtpSecure,
      smtpUser: settings.smtpUser,
      smtpFrom: settings.smtpFrom,
      smtpPassConfigured: Boolean(settings.smtpPass && settings.smtpPass.length > 0),
      envSmtpConfigured: isEnvSmtpConfigured(),
      updatedAt: settings.updatedAt,
    },
    recentAlerts,
  };
}

export async function updateStockAlertConfig(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const {
    inAppEnabled,
    emailEnabled,
    recipientEmails,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    smtpFrom,
  } = body || {};
  const current = await restaurantRepository.findStockAlertSettings(rid);

  const nextSmtpHost =
    typeof smtpHost === 'string' ? smtpHost.trim() : current.smtpHost;
  if (nextSmtpHost && isDisallowedInternalHost(nextSmtpHost)) {
    throw new AppError(
      400,
      'Hôte SMTP refusé pour des raisons de sécurité (boucle locale ou métadonnées).',
    );
  }

  const updated = await restaurantRepository.upsertStockAlertSettings({
    rid,
    inAppEnabled:
      typeof inAppEnabled === 'boolean' ? inAppEnabled : current.inAppEnabled,
    emailEnabled:
      typeof emailEnabled === 'boolean' ? emailEnabled : current.emailEnabled,
    recipientEmails:
      typeof recipientEmails === 'string'
        ? recipientEmails.trim()
        : current.recipientEmails,
    smtpHost: nextSmtpHost,
    smtpPort: Number.isFinite(Number(smtpPort))
      ? Math.max(1, Math.min(65535, Number(smtpPort)))
      : current.smtpPort,
    smtpSecure: typeof smtpSecure === 'boolean' ? smtpSecure : current.smtpSecure,
    smtpUser: typeof smtpUser === 'string' ? smtpUser.trim() : current.smtpUser,
    smtpPass: typeof smtpPass === 'string' ? smtpPass : undefined,
    smtpFrom: typeof smtpFrom === 'string' ? smtpFrom.trim() : current.smtpFrom,
  });

  await recordAudit(getKnex(), {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'STOCK_ALERT_CONFIG_UPDATED',
    targetType: 'RESTAURANT',
    targetId: rid,
    details: `inApp=${updated.inAppEnabled} email=${updated.emailEnabled} smtp=${updated.smtpHost || 'ENV'}`,
  });

  return {
    restaurantId: updated.restaurantId,
    inAppEnabled: updated.inAppEnabled,
    emailEnabled: updated.emailEnabled,
    recipientEmails: updated.recipientEmails,
    resolvedRecipients: await resolveStockAlertRecipients(rid, updated.recipientEmails),
    smtpHost: updated.smtpHost,
    smtpPort: updated.smtpPort,
    smtpSecure: updated.smtpSecure,
    smtpUser: updated.smtpUser,
    smtpFrom: updated.smtpFrom,
    smtpPassConfigured: Boolean(updated.smtpPass && updated.smtpPass.length > 0),
    envSmtpConfigured: isEnvSmtpConfigured(),
    updatedAt: updated.updatedAt,
  };
}

export async function testStockAlertEmail(auth: AuthContext) {
  const rid = auth.restaurantId!;
  const settings = await restaurantRepository.findStockAlertSettings(rid);
  const recipients = await resolveStockAlertRecipients(rid, settings.recipientEmails);
  const restaurantName = await restaurantRepository.findRestaurantNameById(rid);
  return sendSmtpTestEmail({
    restaurantName,
    recipients,
    smtpConfig: settings.smtpHost
      ? {
          host: settings.smtpHost,
          port: settings.smtpPort,
          secure: settings.smtpSecure,
          user: settings.smtpUser,
          pass: settings.smtpPass,
          from: settings.smtpFrom,
        }
      : undefined,
  });
}

export async function triggerManualStockAlert(auth: AuthContext, stockId: string) {
  const rid = auth.restaurantId!;
  const stock = await restaurantRepository.findStockById(stockId, rid);
  if (!stock) {
    throw new AppError(404, 'Article de stock introuvable.');
  }
  return dispatchCriticalStockAlert({
    auth,
    stockId: stock.id,
    stockName: stock.name,
    stockSection: stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
    quantity: stock.quantity,
    minThreshold: stock.min_threshold,
    unit: stock.unit,
    supplierName: stock.supplier_name,
  });
}

export async function dispatchCriticalStocksSummary(auth: AuthContext) {
  const rid = auth.restaurantId!;
  const criticalStocks = await restaurantRepository.findCriticalStocks(rid);
  const settings = await restaurantRepository.findStockAlertSettings(rid);
  const recipients = await resolveStockAlertRecipients(rid, settings.recipientEmails);

  if (criticalStocks.length === 0) {
    return {
      criticalCount: 0,
      dispatched: false,
      status: 'SKIPPED' as const,
      recipients,
      message: 'Aucun ingrédient n’est actuellement sous son seuil critique.',
    };
  }

  const restaurantName = await restaurantRepository.findRestaurantNameById(rid);
  let emailResult: {
    dispatched: boolean;
    status: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED';
    recipients: string[];
    errorMessage?: string;
  } = {
    dispatched: false,
    status: 'SKIPPED',
    recipients,
  };

  if (settings.emailEnabled && recipients.length > 0) {
    emailResult = await sendCriticalStockSummaryEmail({
      restaurantName,
      items: criticalStocks.map((st) => ({
        name: st.name,
        stockSection: st.stockSection === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
        quantity: st.quantity,
        minThreshold: st.minThreshold,
        unit: st.unit,
        unitCostXof: st.unitCostXof,
        supplierName: st.supplierName,
      })),
      recipients,
      smtpConfig: settings.smtpHost
        ? {
            host: settings.smtpHost,
            port: settings.smtpPort,
            secure: settings.smtpSecure,
            user: settings.smtpUser,
            pass: settings.smtpPass,
            from: settings.smtpFrom,
          }
        : undefined,
    });
  }

  let notification = null;
  if (settings.inAppEnabled) {
    const namesList = criticalStocks
      .slice(0, 5)
      .map((c) => `${c.name} (${c.quantity} ${c.unit})`)
      .join(', ');
    notification = await restaurantRepository.createNotification({
      rid,
      type: 'STOCK_CRITICAL',
      title: `Bilan stocks critiques (${criticalStocks.length} article${criticalStocks.length > 1 ? 's' : ''})`,
      message: `${namesList}${criticalStocks.length > 5 ? ` et ${criticalStocks.length - 5} autre(s)` : ''}.`,
      stockId: criticalStocks[0]?.id ?? null,
      emailDispatched: emailResult.dispatched,
      emailRecipients: emailResult.recipients.join(', '),
      emailStatus: emailResult.status,
    });
  }

  if (emailResult.status === 'FAILED') {
    await enqueueFailedEmail({
      restaurantId: rid,
      notificationId: notification?.id ?? null,
      jobType: 'CRITICAL_STOCK_SUMMARY',
      recipientEmail: emailResult.recipients.join(', '),
      subject: `[Resto’MAX] Bilan stocks critiques (${restaurantName})`,
      payload: {
        restaurantName,
        items: criticalStocks.map((st) => ({
          name: st.name,
          stockSection: st.stockSection === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
          quantity: st.quantity,
          minThreshold: st.minThreshold,
          unit: st.unit,
          unitCostXof: st.unitCostXof,
          supplierName: st.supplierName,
        })),
        recipients,
        smtpConfig: settings.smtpHost
          ? {
              host: settings.smtpHost,
              port: settings.smtpPort,
              secure: settings.smtpSecure,
              user: settings.smtpUser,
              pass: settings.smtpPass,
              from: settings.smtpFrom,
            }
          : undefined,
      },
      errorMessage: emailResult.errorMessage,
    });
  }

  await recordAudit(getKnex(), {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'STOCK_CRITICAL_ALERT_BATCH',
    targetType: 'STOCK',
    targetId: criticalStocks[0]?.id ?? rid,
    details: `${criticalStocks.length} article(s) critique(s) (email=${emailResult.status}${emailResult.errorMessage ? ` · ${emailResult.errorMessage}` : ''})`,
  });

  broadcastRestaurantEvent(rid, 'stock:alert', {
    stockId: criticalStocks[0]?.id ?? null,
    criticalCount: criticalStocks.length,
    notificationId: notification?.id || null,
    emailStatus: emailResult.status,
  });

  return {
    criticalCount: criticalStocks.length,
    dispatched: emailResult.dispatched,
    status: emailResult.status,
    recipients: emailResult.recipients,
    errorMessage: emailResult.errorMessage,
    notification,
  };
}

export async function getNotifications(auth: AuthContext) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const canViewStockRecipients =
    auth.permissions.includes('stocks:write') ||
    auth.permissions.includes('superadmin:all');
  const notifications = await restaurantRepository.findNotificationsForRestaurant(
    rid,
    50,
    { userId: auth.userId, role: auth.role },
  );
  const sanitized = canViewStockRecipients
    ? notifications
    : notifications.map((n) => ({
        ...n,
        emailRecipients: '',
      }));
  const unreadCount = sanitized.filter((n) => !n.isRead).length;
  return { notifications: sanitized, unreadCount };
}

export async function markNotificationsRead(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const id = typeof body?.id === 'string' ? body.id : undefined;
  const allowStockAlertDismiss =
    auth.permissions.includes('stocks:write') ||
    auth.permissions.includes('superadmin:all');
  await restaurantRepository.markNotificationsRead(
    rid,
    id,
    { userId: auth.userId, role: auth.role, allowStockAlertDismiss },
  );
  broadcastRestaurantEvent(rid, 'notifications:updated', { id: id || null });
}
