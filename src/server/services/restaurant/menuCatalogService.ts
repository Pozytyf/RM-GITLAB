import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { operationsRepository } from '../../repositories/operationsRepository.ts';
import { AppError } from '../errors.ts';
import {
  applyHappyHourToPortions,
  computeHappyHourForItem,
  loadActivePromotions,
  parseMenuPortions,
  parseOptionGroups,
  sanitizeMenuPortions,
  sanitizeOptionGroups,
} from '../pricingEngine.ts';
import { roundStockQty } from '../../../shared/stockUnits.ts';
import { assertTenantId } from './shared.ts';
import { dispatchCriticalStockAlert } from './stocksService.ts';

function sanitizeMenuItemImageUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new AppError(400, 'Format de photo invalide.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 600_000) {
    throw new AppError(400, 'Photo trop volumineuse (max 450 Ko).');
  }
  if (/^\/[a-zA-Z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/[^\s<>"]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  throw new AppError(
    400,
    'URL ou format de photo invalide (PNG, JPG, WebP, GIF ou lien HTTPS).',
  );
}

function sanitizeMenuOptions(
  rawOptions: unknown,
): Array<{ id: string; label: string; priceDeltaXof: number }> {
  if (!Array.isArray(rawOptions)) return [];
  return rawOptions
    .map((raw) => {
      const o = (raw || {}) as {
        id?: unknown;
        label?: unknown;
        priceDeltaXof?: unknown;
      };
      const label = String(o.label || '').trim();
      if (!label) return null;
      const existingId =
        typeof o.id === 'string' && o.id.trim().length > 0
          ? o.id.trim()
          : generateId('opt');
      return {
        id: existingId,
        label,
        priceDeltaXof: Math.max(0, Math.round(Number(o.priceDeltaXof || 0))),
      };
    })
    .filter(
      (opt): opt is { id: string; label: string; priceDeltaXof: number } =>
        opt !== null,
    );
}

export async function getMenu(auth: AuthContext) {
  const rid = auth.restaurantId!;
  const canReadCost =
    auth.permissions.includes('menu:write') ||
    auth.permissions.includes('superadmin:all');
  const categories = await restaurantRepository.findMenuCategories(rid);
  const itemsRaw = await restaurantRepository.findMenuItems(rid);
  const recipes = canReadCost ? await restaurantRepository.findMenuRecipes(rid) : [];
  const adjustments = await restaurantRepository.findMenuItemStockAdjustments(rid);
  const promos = await loadActivePromotions(getKnex(), rid);
  const combos = await operationsRepository.findCombos(rid, false);
  const recipesByItem = new Map<string, typeof recipes>();
  for (const r of recipes) {
    const list = recipesByItem.get(r.menuItemId) || [];
    list.push(r);
    recipesByItem.set(r.menuItemId, list);
  }
  const adjustmentsByItem = new Map<
    string,
    Array<{
      id: string;
      quantityDelta: number;
      reason: string;
      createdByUserId: string | null;
      createdAt: string;
    }>
  >();
  for (const adj of adjustments) {
    const list = adjustmentsByItem.get(adj.menuItemId) || [];
    list.push({
      id: adj.id,
      quantityDelta: adj.quantityDelta,
      reason: adj.reason,
      createdByUserId: adj.createdByUserId,
      createdAt: adj.createdAt,
    });
    adjustmentsByItem.set(adj.menuItemId, list);
  }
  return {
    categories: categories.map((c) => ({ ...c, active: Boolean(c.active) })),
    items: itemsRaw.map((r) => {
      const basePrice = Number(r.priceXof);
      const hh = computeHappyHourForItem({
        basePriceXof: basePrice,
        categoryId: String(r.categoryId),
        promotions: promos,
      });
      const rawPortions = applyHappyHourToPortions(
        parseMenuPortions(r.portions_json),
        String(r.categoryId),
        promos,
      ).map((p) => ({
        ...p,
        costPriceXof: canReadCost ? (p.costPriceXof ?? null) : null,
      }));
      return {
        ...r,
        costPriceXof: canReadCost ? Number(r.costPriceXof || 0) : 0,
        available: Boolean(r.available),
        stockTrackingEnabled: Boolean(r.stockTrackingEnabled),
        stockQuantity:
          r.stockQuantity === null || r.stockQuantity === undefined
            ? null
            : Number(r.stockQuantity),
        stockMinQuantity: Number(r.stockMinQuantity || 0),
        stockId: r.stockId ? String(r.stockId) : null,
        stockAdjustments: adjustmentsByItem.get(String(r.id)) || [],
        options: JSON.parse(String(r.options_json || '[]')),
        optionGroups: parseOptionGroups(r.option_groups_json),
        portions: rawPortions,
        effectivePriceXof: hh.effectivePriceXof,
        promoLabel: hh.promoLabel,
        recipeLines: canReadCost ? recipesByItem.get(String(r.id)) || [] : [],
      };
    }),
    combos,
    promotions: promos,
  };
}

export async function getRecipes(rid: string, menuItemId?: string) {
  assertTenantId(rid);
  return restaurantRepository.findMenuRecipes(rid, menuItemId);
}

export async function updateMenuItemRecipe(
  auth: AuthContext,
  menuItemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawLines = Array.isArray(body?.lines) ? body.lines : [];

  const saved = await withTransaction(async (trx) => {
    const item = await restaurantRepository.findMenuItemById(menuItemId, rid, trx);
    if (!item) {
      throw new AppError(404, 'Article du menu introuvable.');
    }

    const cleanMap = new Map<
      string,
      { quantityPerUnit: number; recipeUnit?: string | null; isOptional?: boolean }
    >();
    for (const raw of rawLines) {
      const row = raw as {
        stockId?: unknown;
        quantityPerUnit?: unknown;
        recipeUnit?: unknown;
        isOptional?: unknown;
      };
      const stockId = typeof row.stockId === 'string' ? row.stockId.trim() : '';
      if (!stockId) continue;
      const stock = await restaurantRepository.findStockById(stockId, rid, trx);
      if (!stock) {
        throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
      }
      if (stock.stock_section === 'KITCHEN' && stock.kitchen_stock_type === 'RAW_BULK') {
        throw new AppError(
          400,
          `« ${stock.name} » fait partie du stock brut cuisine (global). Transférez une quantité vers le stock contrôlé pour l’associer à un plat.`,
        );
      }
      const isOpt = Boolean(row.isOptional) || Boolean(stock.manual_tracking);
      const rawQty =
        row.quantityPerUnit === undefined || row.quantityPerUnit === null || row.quantityPerUnit === ''
          ? 0
          : Number(row.quantityPerUnit);
      if (!Number.isFinite(rawQty) || rawQty < 0 || (!isOpt && rawQty <= 0)) {
        throw new AppError(
          400,
          `La quantité par portion doit être positive pour « ${stock.name} ».`,
        );
      }
      const rawUnit =
        typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
          ? row.recipeUnit.trim().slice(0, 24)
          : null;
      cleanMap.set(stockId, {
        quantityPerUnit: roundStockQty(Math.max(0, rawQty)),
        recipeUnit: rawUnit,
        isOptional: Boolean(row.isOptional),
      });
    }

    const cleanLines = Array.from(cleanMap.entries()).map(([stockId, val]) => ({
      stockId,
      quantityPerUnit: val.quantityPerUnit,
      recipeUnit: val.recipeUnit,
      isOptional: val.isOptional,
    }));
    const updated = await restaurantRepository.replaceMenuItemRecipe(
      rid,
      menuItemId,
      cleanLines,
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_RECIPE_UPDATED',
      targetType: 'MENU_ITEM',
      targetId: menuItemId,
      details: `${updated.length} ingrédient(s) lié(s)`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId: menuItemId });
  return saved;
}

export async function createCategory(rid: string, body: Record<string, unknown>) {
  const { name, station } = body || {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new AppError(400, 'Nom de catégorie requis.');
  }
  const st = station === 'BAR' ? 'BAR' : 'KITCHEN';
  const count = await restaurantRepository.countCategories(rid);
  const id = await restaurantRepository.createCategory(rid, name.trim(), st, count + 1);
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId: id });
  return {
    id,
    restaurantId: rid,
    name: name.trim(),
    station: st,
    sortOrder: count + 1,
    active: true,
  };
}

export async function updateCategory(
  rid: string,
  categoryId: string,
  body: Record<string, unknown>,
) {
  const existing = await restaurantRepository.findCategory(categoryId, rid);
  if (!existing) {
    throw new AppError(404, 'Catégorie introuvable.');
  }
  const { name, station, sortOrder, active } = body || {};
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2)) {
    throw new AppError(400, 'Nom de catégorie invalide.');
  }
  await restaurantRepository.updateCategory(categoryId, rid, {
    name: typeof name === 'string' ? name.trim() : undefined,
    station: station === 'BAR' ? 'BAR' : station === 'KITCHEN' ? 'KITCHEN' : undefined,
    sortOrder:
      sortOrder !== undefined && Number.isFinite(Number(sortOrder))
        ? Math.max(0, Math.round(Number(sortOrder)))
        : undefined,
    active: typeof active === 'boolean' ? active : undefined,
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId });
}

export async function deleteCategory(auth: AuthContext, categoryId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findCategory(categoryId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Catégorie introuvable.');
    }
    const itemsCount = await restaurantRepository.countItemsInCategory(categoryId, rid, trx);
    if (itemsCount > 0) {
      throw new AppError(
        409,
        `Impossible de supprimer cette catégorie : elle contient encore ${itemsCount} article(s). Déplacez ou supprimez ces articles d’abord.`,
      );
    }
    await restaurantRepository.deleteCategory(categoryId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_CATEGORY_DELETED',
      targetType: 'MENU_CATEGORY',
      targetId: categoryId,
      details: existing.name,
    });
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId });
}

export async function createMenuItem(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  const {
    categoryId,
    name,
    description,
    priceXof,
    costPriceXof,
    costXof,
    imageUrl,
    available,
    sortOrder,
    stockTrackingEnabled,
    stockQuantity,
    stockMinQuantity,
    stockId,
    options,
    optionGroups,
    portions,
    recipeLines,
  } = body || {};
  if (
    typeof categoryId !== 'string' ||
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    !Number.isFinite(Number(priceXof)) ||
    Number(priceXof) < 0
  ) {
    throw new AppError(400, 'Données du produit invalides.');
  }

  const sanitizedImageUrl = sanitizeMenuItemImageUrl(imageUrl);
  const cleanOptions = sanitizeMenuOptions(options);
  const cleanOptionGroups = sanitizeOptionGroups(optionGroups);
  const cleanPortions = sanitizeMenuPortions(portions);
  const defaultPortion =
    cleanPortions.find((p) => p.active !== false && p.isDefault) ||
    cleanPortions.find((p) => p.active !== false);
  const roundedPrice =
    Math.round(Number(priceXof)) > 0
      ? Math.round(Number(priceXof))
      : (defaultPortion?.priceXof ?? Math.round(Number(priceXof)));
  const resolvedCost = Math.max(0, Math.round(Number(costPriceXof ?? costXof ?? 0)));
  const parsedSortOrder = Number.isFinite(Number(sortOrder))
    ? Math.max(0, Math.round(Number(sortOrder)))
    : 99;
  const hasExplicitQuantity =
    stockQuantity !== undefined &&
    stockQuantity !== null &&
    stockQuantity !== '';
  if (hasExplicitQuantity) {
    const parsedQty = Number(stockQuantity);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      throw new AppError(400, 'La quantité en stock doit être positive ou nulle.');
    }
  }
  const hasExplicitMin =
    stockMinQuantity !== undefined &&
    stockMinQuantity !== null &&
    stockMinQuantity !== '';
  if (hasExplicitMin) {
    const parsedMin = Number(stockMinQuantity);
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      throw new AppError(400, 'Le seuil d’alerte stock doit être positif ou nul.');
    }
  }
  const tracking =
    typeof stockTrackingEnabled === 'boolean'
      ? stockTrackingEnabled
      : hasExplicitQuantity;
  const initialQty = tracking
    ? hasExplicitQuantity
      ? roundStockQty(Number(stockQuantity))
      : 0
    : null;
  const minQty = tracking ? (hasExplicitMin ? roundStockQty(Number(stockMinQuantity)) : 0) : 0;
  const requestedStockId =
    typeof stockId === 'string' && stockId.trim() ? stockId.trim() : null;

  const id = await withTransaction(async (trx) => {
    const cat = await restaurantRepository.findCategory(categoryId, rid, trx);
    if (!cat) {
      throw new AppError(404, 'Catégorie introuvable.');
    }

    let linkedStockId: string | null = requestedStockId;
    let finalItemQty: number | null = initialQty;
    let loggedDelta = initialQty ?? 0;
    let adjustmentReason = 'Stock initial catalogue';

    if (tracking) {
      if (linkedStockId) {
        const existingStock = await restaurantRepository.findStockById(linkedStockId, rid, trx);
        if (!existingStock) {
          throw new AppError(404, 'Stock lié introuvable.');
        }
        if (existingStock.stock_section === 'KITCHEN' && existingStock.kitchen_stock_type === 'RAW_BULK') {
          throw new AppError(
            400,
            `« ${existingStock.name} » est un stock brut cuisine et ne peut pas être lié directement au catalogue.`,
          );
        }
        await restaurantRepository.syncProductStockMetadata(
          linkedStockId,
          rid,
          {
            quantity: initialQty ?? 0,
            minThreshold: minQty,
            unitCostXof: resolvedCost,
          },
          trx,
        );
      } else {
        const stockSync = await restaurantRepository.upsertOrIncrementProductStockForMenuItem(
          {
            rid,
            name: name.trim(),
            station: cat.station === 'BAR' ? 'BAR' : 'KITCHEN',
            quantity: initialQty ?? 0,
            minThreshold: minQty,
            unitCostXof: resolvedCost,
            userId: auth.userId,
          },
          trx,
        );
        linkedStockId = stockSync.linkStockId;
        finalItemQty = stockSync.quantity;
        loggedDelta = stockSync.addedQuantity;
        if (stockSync.incremented) {
          adjustmentReason = 'Ajout article catalogue (incrément stock)';
        }
      }
    }

    const effectiveAvailable =
      tracking && (finalItemQty ?? 0) <= 0
        ? false
        : typeof available === 'boolean'
          ? available
          : true;

    const createdId = await restaurantRepository.createMenuItem(
      {
        rid,
        categoryId,
        name: name.trim(),
        description: String(description || '').trim(),
        priceXof: roundedPrice,
        costPriceXof: resolvedCost,
        imageUrl: sanitizedImageUrl,
        available: effectiveAvailable,
        sortOrder: parsedSortOrder,
        stockTrackingEnabled: tracking,
        stockQuantity: finalItemQty,
        stockMinQuantity: minQty,
        stockId: linkedStockId,
        optionsJson: JSON.stringify(cleanOptions),
        optionGroupsJson: JSON.stringify(cleanOptionGroups),
        portionsJson: JSON.stringify(cleanPortions),
      },
      trx,
    );

    if (tracking) {
      await restaurantRepository.insertMenuItemStockAdjustment(
        {
          rid,
          menuItemId: createdId,
          quantityDelta: loggedDelta,
          reason: adjustmentReason,
          userId: auth.userId,
        },
        trx,
      );
    }

    if (Array.isArray(recipeLines) && recipeLines.length > 0) {
      const cleanMap = new Map<
        string,
        { quantityPerUnit: number; recipeUnit?: string | null; isOptional?: boolean }
      >();
      for (const raw of recipeLines) {
        const row = raw as {
          stockId?: unknown;
          quantityPerUnit?: unknown;
          recipeUnit?: unknown;
          isOptional?: unknown;
        };
        const sid = typeof row.stockId === 'string' ? row.stockId.trim() : '';
        if (!sid) continue;
        const stock = await restaurantRepository.findStockById(sid, rid, trx);
        if (!stock) {
          throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
        }
        if (stock.stock_section === 'KITCHEN' && stock.kitchen_stock_type === 'RAW_BULK') {
          throw new AppError(
            400,
            `« ${stock.name} » fait partie du stock brut cuisine (global). Transférez une quantité vers le stock contrôlé pour l’associer à un plat.`,
          );
        }
        const isOpt = Boolean(row.isOptional) || Boolean(stock.manual_tracking);
        const rawQty =
          row.quantityPerUnit === undefined || row.quantityPerUnit === null || row.quantityPerUnit === ''
            ? 0
            : Number(row.quantityPerUnit);
        if (!Number.isFinite(rawQty) || rawQty < 0 || (!isOpt && rawQty <= 0)) {
          throw new AppError(
            400,
            `La quantité par portion doit être positive pour « ${stock.name} ».`,
          );
        }
        const rawUnit =
          typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
            ? row.recipeUnit.trim().slice(0, 24)
            : null;
        cleanMap.set(sid, {
          quantityPerUnit: roundStockQty(Math.max(0, rawQty)),
          recipeUnit: rawUnit,
          isOptional: Boolean(row.isOptional),
        });
      }
      if (cleanMap.size > 0) {
        await restaurantRepository.replaceMenuItemRecipe(
          rid,
          createdId,
          Array.from(cleanMap.entries()).map(([sid, val]) => ({
            stockId: sid,
            quantityPerUnit: val.quantityPerUnit,
            recipeUnit: val.recipeUnit,
            isOptional: val.isOptional,
          })),
          trx,
        );
      }
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_CREATED',
      targetType: 'MENU_ITEM',
      targetId: createdId,
      details: `${name.trim()} (${roundedPrice} FCFA)`,
    });

    return createdId;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId: id });
  if (tracking) {
    broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: id });
  }
  return id;
}

export async function addMenuItemStock(
  auth: AuthContext,
  itemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawQty = Number(body?.quantity);
  if (!Number.isFinite(rawQty) || rawQty <= 0) {
    throw new AppError(400, 'La quantité à ajouter doit être strictement positive.');
  }
  const qty = roundStockQty(rawQty);
  const reason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 240)
      : 'Réapprovisionnement catalogue';

  const result = await withTransaction(async (trx) => {
    const updated = await restaurantRepository.adjustMenuItemCommercialStock(
      {
        rid,
        itemId,
        delta: qty,
        reason,
        movementType: 'PURCHASE',
        userId: auth.userId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_RESTOCKED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: `+${qty} (${updated.stockQuantity}) · ${reason}`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
  return result;
}

export async function adjustMenuItemStock(
  auth: AuthContext,
  itemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawDelta =
    body?.quantityDelta !== undefined
      ? Number(body.quantityDelta)
      : body?.direction === 'OUT'
        ? -Math.abs(Number(body?.quantity))
        : Math.abs(Number(body?.quantity));
  if (!Number.isFinite(rawDelta) || rawDelta === 0) {
    throw new AppError(400, 'La variation de stock doit être un nombre non nul.');
  }
  const delta = roundStockQty(rawDelta);
  const reason =
    typeof body?.reason === 'string' && body.reason.trim().length >= 2
      ? body.reason.trim().slice(0, 240)
      : '';
  if (!reason) {
    throw new AppError(400, 'Motif d’ajustement requis.');
  }

  const result = await withTransaction(async (trx) => {
    const updated = await restaurantRepository.adjustMenuItemCommercialStock(
      {
        rid,
        itemId,
        delta,
        reason,
        movementType: delta > 0 ? 'IN' : 'OUT',
        userId: auth.userId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_STOCK_ADJUSTED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: `${delta > 0 ? `+${delta}` : delta} -> ${updated.stockQuantity} · ${reason}`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
  return result;
}

export async function updateMenuItem(
  authOrRid: AuthContext | string,
  itemId: string,
  body: Record<string, unknown>,
) {
  const auth = typeof authOrRid === 'string' ? null : authOrRid;
  const rid = typeof authOrRid === 'string' ? authOrRid : authOrRid.restaurantId!;
  assertTenantId(rid);
  const existing = await restaurantRepository.findMenuItemById(itemId, rid);
  if (!existing) {
    throw new AppError(404, 'Article introuvable.');
  }

  const {
    categoryId,
    available,
    priceXof,
    costPriceXof,
    costXof,
    name,
    description,
    imageUrl,
    sortOrder,
    stockTrackingEnabled,
    stockQuantity,
    stockMinQuantity,
    options,
    optionGroups,
    portions,
    recipeLines,
  } = body || {};

  let validatedCategoryId: string | undefined;
  let nextCategoryStation: string | undefined;
  if (typeof categoryId === 'string' && categoryId.trim()) {
    const cat = await restaurantRepository.findCategory(categoryId.trim(), rid);
    if (!cat) {
      throw new AppError(404, 'Catégorie introuvable.');
    }
    validatedCategoryId = categoryId.trim();
    nextCategoryStation = cat.station;
  }

  const hasImageUrl =
    body !== null &&
    typeof body === 'object' &&
    Object.prototype.hasOwnProperty.call(body, 'imageUrl');

  const resolvedCost =
    costPriceXof !== undefined &&
    Number.isFinite(Number(costPriceXof)) &&
    Number(costPriceXof) >= 0
      ? Math.round(Number(costPriceXof))
      : costXof !== undefined &&
          Number.isFinite(Number(costXof)) &&
          Number(costXof) >= 0
        ? Math.round(Number(costXof))
        : undefined;

  const cleanName =
    typeof name === 'string' && name.trim().length >= 2 ? name.trim() : undefined;
  const hasStockQtyInput =
    stockQuantity !== undefined &&
    stockQuantity !== null &&
    stockQuantity !== '';
  if (hasStockQtyInput) {
    const parsed = Number(stockQuantity);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new AppError(400, 'La quantité en stock doit être positive ou nulle.');
    }
  }
  const cleanStockQty = hasStockQtyInput ? roundStockQty(Number(stockQuantity)) : undefined;
  const cleanStockTracking =
    typeof stockTrackingEnabled === 'boolean'
      ? stockTrackingEnabled
      : cleanStockQty !== undefined
        ? true
        : undefined;
  const hasStockMinInput =
    stockMinQuantity !== undefined &&
    stockMinQuantity !== null &&
    stockMinQuantity !== '';
  if (hasStockMinInput) {
    const parsedMin = Number(stockMinQuantity);
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      throw new AppError(400, 'Le seuil d’alerte stock doit être positif ou nul.');
    }
  }
  const cleanStockMin = hasStockMinInput ? roundStockQty(Number(stockMinQuantity)) : undefined;

  let alertStockCandidate: {
    stockId: string;
    stockName: string;
    stockSection: 'KITCHEN' | 'BEVERAGE';
    quantity: number;
    minThreshold: number;
    unit: string;
    supplierName: string;
  } | null = null;

  await withTransaction(async (trx) => {
    let ensuredStockId: string | undefined;
    let resolvedMenuStockQty = cleanStockQty;
    const willTrack =
      cleanStockTracking !== undefined
        ? cleanStockTracking
        : Boolean(existing.stock_tracking_enabled);

    if (willTrack && !existing.stock_id) {
      const cat = validatedCategoryId
        ? { station: nextCategoryStation || 'KITCHEN' }
        : await restaurantRepository.findCategory(existing.category_id, rid, trx);
      const stockSync = await restaurantRepository.upsertOrIncrementProductStockForMenuItem(
        {
          rid,
          name: cleanName ?? existing.name,
          station: cat?.station === 'BAR' ? 'BAR' : 'KITCHEN',
          quantity: cleanStockQty ?? Number(existing.stock_quantity || 0),
          minThreshold: cleanStockMin ?? Number(existing.stock_min_quantity || 0),
          unitCostXof: resolvedCost ?? Number(existing.cost_price_xof || 0),
          userId: auth?.userId ?? null,
        },
        trx,
      );
      ensuredStockId = stockSync.linkStockId ?? undefined;
      resolvedMenuStockQty = stockSync.quantity;
    } else if (existing.stock_id && willTrack) {
      await restaurantRepository.syncProductStockMetadata(
        existing.stock_id,
        rid,
        {
          name: cleanName,
          quantity: cleanStockQty,
          minThreshold: cleanStockMin,
          unitCostXof: resolvedCost,
        },
        trx,
      );
      if (cleanStockQty !== undefined) {
        const previousQty = Number(existing.stock_quantity ?? 0);
        const delta = roundStockQty(cleanStockQty - previousQty);
        if (delta !== 0) {
          await restaurantRepository.insertMenuItemStockAdjustment(
            {
              rid,
              menuItemId: itemId,
              quantityDelta: delta,
              reason: 'Modification fiche article',
              userId: auth?.userId ?? null,
            },
            trx,
          );
        }
      }
    }

    const effectiveAvailable =
      willTrack && resolvedMenuStockQty !== undefined && resolvedMenuStockQty <= 0 && typeof available !== 'boolean'
        ? false
        : typeof available === 'boolean'
          ? available
          : undefined;

    await restaurantRepository.updateMenuItem(
      itemId,
      rid,
      {
        categoryId: validatedCategoryId,
        available: effectiveAvailable,
        priceXof:
          priceXof !== undefined && Number.isFinite(Number(priceXof)) && Number(priceXof) >= 0
            ? Math.round(Number(priceXof))
            : undefined,
        costPriceXof: resolvedCost,
        name: cleanName,
        description: typeof description === 'string' ? description.trim() : undefined,
        imageUrl: hasImageUrl ? sanitizeMenuItemImageUrl(imageUrl) : undefined,
        sortOrder:
          sortOrder !== undefined && Number.isFinite(Number(sortOrder))
            ? Math.max(0, Math.round(Number(sortOrder)))
            : undefined,
        stockTrackingEnabled: cleanStockTracking,
        stockQuantity: resolvedMenuStockQty,
        stockMinQuantity: cleanStockMin,
        stockId: ensuredStockId,
        optionsJson: Array.isArray(options)
          ? JSON.stringify(sanitizeMenuOptions(options))
          : undefined,
        optionGroupsJson: Array.isArray(optionGroups)
          ? JSON.stringify(sanitizeOptionGroups(optionGroups))
          : undefined,
        portionsJson: Array.isArray(portions)
          ? JSON.stringify(sanitizeMenuPortions(portions))
          : undefined,
      },
      trx,
    );

    const targetStockId = ensuredStockId || existing.stock_id;
    const effectiveQty = resolvedMenuStockQty ?? Number(existing.stock_quantity ?? 0);
    const effectiveMin = cleanStockMin ?? Number(existing.stock_min_quantity ?? 0);
    if (
      willTrack &&
      targetStockId &&
      (cleanStockQty !== undefined || cleanStockMin !== undefined) &&
      effectiveQty <= effectiveMin
    ) {
      const stockRow = await restaurantRepository.findStockById(targetStockId, rid, trx);
      if (stockRow) {
        alertStockCandidate = {
          stockId: stockRow.id,
          stockName: cleanName ?? stockRow.name,
          stockSection: stockRow.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
          quantity: effectiveQty,
          minThreshold: effectiveMin,
          unit: stockRow.unit || 'unité',
          supplierName: stockRow.supplier_name || '',
        };
      }
    }

    if (Array.isArray(recipeLines)) {
      const cleanMap = new Map<
        string,
        { quantityPerUnit: number; recipeUnit?: string | null; isOptional?: boolean }
      >();
      for (const raw of recipeLines) {
        const row = raw as {
          stockId?: unknown;
          quantityPerUnit?: unknown;
          recipeUnit?: unknown;
          isOptional?: unknown;
        };
        const sid = typeof row.stockId === 'string' ? row.stockId.trim() : '';
        if (!sid) continue;
        const stock = await restaurantRepository.findStockById(sid, rid, trx);
        if (!stock) {
          throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
        }
        if (stock.stock_section === 'KITCHEN' && stock.kitchen_stock_type === 'RAW_BULK') {
          throw new AppError(
            400,
            `« ${stock.name} » fait partie du stock brut cuisine (global). Transférez une quantité vers le stock contrôlé pour l’associer à un plat.`,
          );
        }
        const isOpt = Boolean(row.isOptional) || Boolean(stock.manual_tracking);
        const rawQty =
          row.quantityPerUnit === undefined || row.quantityPerUnit === null || row.quantityPerUnit === ''
            ? 0
            : Number(row.quantityPerUnit);
        if (!Number.isFinite(rawQty) || rawQty < 0 || (!isOpt && rawQty <= 0)) {
          throw new AppError(
            400,
            `La quantité par portion doit être positive pour « ${stock.name} ».`,
          );
        }
        const rawUnit =
          typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
            ? row.recipeUnit.trim().slice(0, 24)
            : null;
        cleanMap.set(sid, {
          quantityPerUnit: roundStockQty(Math.max(0, rawQty)),
          recipeUnit: rawUnit,
          isOptional: Boolean(row.isOptional),
        });
      }
      await restaurantRepository.replaceMenuItemRecipe(
        rid,
        itemId,
        Array.from(cleanMap.entries()).map(([sid, val]) => ({
          stockId: sid,
          quantityPerUnit: val.quantityPerUnit,
          recipeUnit: val.recipeUnit,
          isOptional: val.isOptional,
        })),
        trx,
      );
    }

    if (auth) {
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'MENU_ITEM_UPDATED',
        targetType: 'MENU_ITEM',
        targetId: itemId,
        details: cleanName || existing.name,
      });
    }
  });

  if (alertStockCandidate) {
    await dispatchCriticalStockAlert({
      restaurantId: rid,
      auth: auth ?? undefined,
      stockId: alertStockCandidate.stockId,
      stockName: alertStockCandidate.stockName,
      stockSection: alertStockCandidate.stockSection,
      quantity: alertStockCandidate.quantity,
      minThreshold: alertStockCandidate.minThreshold,
      unit: alertStockCandidate.unit,
      supplierName: alertStockCandidate.supplierName,
    });
  }

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
}

export async function deleteMenuItem(auth: AuthContext, itemId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findMenuItemById(itemId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Article introuvable.');
    }
    await restaurantRepository.deleteMenuItem(itemId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_DELETED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: `${existing.name} (ingrédients et stocks conservés)`,
    });
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { unlinkedMenuItemId: itemId });
}
