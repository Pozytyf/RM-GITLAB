import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { generateId, getKnex } from '../../db.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { operationsRepository } from '../../repositories/operationsRepository.ts';
import { AppError } from '../errors.ts';
import {
  applyHappyHourToPortions,
  computeHappyHourForItem,
  loadActivePromotions,
  parseMenuPortions,
  parseOptionGroups,
  resolveItemOptionsSelection,
  resolveItemPortionSelection,
} from '../pricingEngine.ts';
import { roundStockQty } from '../../../shared/stockUnits.ts';

function canonicalizeFingerprintValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeFingerprintValue);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      out[k] = canonicalizeFingerprintValue(v);
    }
    return out;
  }
  return value === undefined ? null : value;
}

export function computeRequestFingerprint(payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalizeFingerprintValue(payload)))
    .digest('hex');
}

export function assertRestaurantOpen(row: Record<string, unknown>): void {
  if (
    row.deleted_at ||
    row.restaurant_status === 'SUSPENDED' ||
    row.restaurant_status === 'DELETED' ||
    row.status === 'SUSPENDED' ||
    row.status === 'DELETED'
  ) {
    throw new AppError(
      403,
      'Cet établissement n’accepte pas de commandes en ligne actuellement.',
    );
  }
}

export async function mapPublicCatalog(
  restaurantId: string,
  kx?: Knex | Knex.Transaction,
) {
  const conn = kx || getKnex();
  const categories = await publicRepository.findActiveCategories(restaurantId, conn);
  const itemsRaw = await publicRepository.findAvailableMenuItems(restaurantId, conn);
  const activePromos = await loadActivePromotions(conn, restaurantId);
  const items = itemsRaw.map((it) => {
    const basePrice = Number(it.price_xof);
    const hh = computeHappyHourForItem({
      basePriceXof: basePrice,
      categoryId: String(it.category_id),
      promotions: activePromos,
    });
    const publicPortions = applyHappyHourToPortions(
      parseMenuPortions(it.portions_json).filter((p) => p.active !== false),
      String(it.category_id),
      activePromos,
    ).map(({ costPriceXof: _cost, ...pub }) => pub);
    return {
      id: String(it.id),
      categoryId: String(it.category_id),
      name: String(it.name),
      description: String(it.description || ''),
      priceXof: basePrice,
      effectivePriceXof: hh.effectivePriceXof,
      promoLabel: hh.promoLabel,
      imageUrl: it.image_url ? String(it.image_url) : null,
      station: String(it.station || 'KITCHEN'),
      options: JSON.parse(String(it.options_json || '[]')),
      optionGroups: parseOptionGroups(it.option_groups_json),
      portions: publicPortions,
    };
  });
  const combos = await operationsRepository.findCombos(restaurantId, true, conn);
  return { categories, items, combos };
}

export async function buildPublicOrderLines(params: {
  restaurantId: string;
  rawItems: unknown[];
  rawCombos: unknown[];
  kx?: Knex | Knex.Transaction;
}) {
  const kx = params.kx || getKnex();
  const activePromos = await loadActivePromotions(kx, params.restaurantId);
  let grossXof = 0;
  const preparedLines: Array<{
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
  const combosQueue = [...params.rawCombos];

  for (const rawLine of params.rawItems) {
    const line = rawLine as {
      menuItemId?: unknown;
      comboId?: unknown;
      portionId?: unknown;
      quantity?: unknown;
      optionIds?: unknown;
      notes?: unknown;
    };
    if (line.comboId) {
      combosQueue.push({
        comboId: line.comboId,
        quantity: line.quantity,
        notes: line.notes,
      });
      continue;
    }

    const parsedQty = Number(line.quantity ?? 1);
    if (!Number.isFinite(parsedQty) || parsedQty < 1) {
      throw new AppError(400, 'Quantité d’article invalide.');
    }
    const qty = Math.max(1, Math.min(50, Math.floor(parsedQty)));
    const menuItem = await publicRepository.findMenuItemWithStation(
      String(line.menuItemId),
      params.restaurantId,
      kx,
    );

    if (!menuItem || !menuItem.available || !menuItem.category_active) {
      throw new AppError(
        400,
        'Un ou plusieurs articles sélectionnés ne sont plus disponibles.',
      );
    }

    const portionRes = resolveItemPortionSelection({
      itemName: String(menuItem.name),
      basePriceXof: Number(menuItem.price_xof),
      baseCostPriceXof: Number(menuItem.cost_price_xof ?? 0),
      categoryId: String(menuItem.category_id),
      portionsJson: menuItem.portions_json,
      selectedPortionId:
        typeof line.portionId === 'string' ? line.portionId : null,
      promotions: activePromos,
    });

    const selectedOptionIds: string[] = Array.isArray(line.optionIds)
      ? line.optionIds.map(String)
      : [];
    const { optionsSummary, optionsDeltaXof } = resolveItemOptionsSelection({
      itemName: String(menuItem.name),
      legacyOptionsJson: menuItem.options_json,
      optionGroupsJson: menuItem.option_groups_json,
      selectedOptionIds,
    });

    const unitPriceXof = portionRes.effectiveUnitPriceXof;
    const costPriceXof = portionRes.costPriceXof;
    const lineTotalXof = (unitPriceXof + optionsDeltaXof) * qty;
    grossXof += lineTotalXof;

    const baseDisplayName = portionRes.portionLabel
      ? `${String(menuItem.name)} · ${portionRes.portionLabel}`
      : String(menuItem.name);

    preparedLines.push({
      id: generateId('oi'),
      menuItemId: String(menuItem.id),
      portionId: portionRes.portionId,
      portionLabel: portionRes.portionLabel,
      name: portionRes.promoLabel
        ? `${baseDisplayName} (${portionRes.promoLabel})`
        : baseDisplayName,
      station: String(menuItem.station || 'KITCHEN'),
      unitPriceXof,
      costPriceXof,
      optionsSummary,
      optionsDeltaXof,
      quantity: qty,
      lineTotalXof,
      notes: String(line.notes || '').slice(0, 200),
    });
    recipeDeductItems.push({
      menuItemId: String(menuItem.id),
      quantity: roundStockQty(qty * portionRes.stockMultiplier),
    });
  }

  if (combosQueue.length > 0) {
    const fallbackItem = (await kx('menu_items')
      .select('id')
      .where('restaurant_id', params.restaurantId)
      .first()) as { id: string } | undefined;

    for (const rawCombo of combosQueue) {
      const cObj = (rawCombo || {}) as {
        comboId?: unknown;
        quantity?: unknown;
        notes?: unknown;
      };
      const combo = await operationsRepository.findComboById(
        String(cObj.comboId || ''),
        params.restaurantId,
        kx,
      );
      if (!combo || !combo.active) {
        throw new AppError(400, 'Une formule sélectionnée n’est plus disponible.');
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
      const lineTotalXof = combo.priceXof * qty;
      grossXof += lineTotalXof;
      preparedLines.push({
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
        lineTotalXof,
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

  if (preparedLines.length === 0) {
    throw new AppError(400, 'Votre panier est vide.');
  }

  return { grossXof, preparedLines, recipeDeductItems };
}
