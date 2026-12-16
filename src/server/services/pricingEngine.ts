import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import { AppError } from './errors.ts';
import type {
  DeliveryZone,
  MenuOption,
  MenuOptionGroup,
  MenuPortion,
  Promotion,
} from '../../types/index.ts';

export function parseOptionGroups(raw: unknown): MenuOptionGroup[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((g) => {
        const grp = (g || {}) as Record<string, unknown>;
        const name = String(grp.name || '').trim();
        if (!name) return null;
        const choicesRaw = Array.isArray(grp.choices) ? grp.choices : [];
        const choices: MenuOption[] = choicesRaw
          .map((c) => {
            const ch = (c || {}) as Record<string, unknown>;
            const label = String(ch.label || '').trim();
            if (!label) return null;
            return {
              id:
                typeof ch.id === 'string' && ch.id.trim()
                  ? ch.id.trim()
                  : generateId('opt'),
              label,
              priceDeltaXof: Math.max(
                0,
                Math.round(Number(ch.priceDeltaXof || 0)),
              ),
            };
          })
          .filter((x): x is MenuOption => x !== null);
        if (choices.length === 0) return null;
        return {
          id:
            typeof grp.id === 'string' && grp.id.trim()
              ? grp.id.trim()
              : generateId('grp'),
          name,
          required: Boolean(grp.required),
          multiple: Boolean(grp.multiple),
          choices,
        };
      })
      .filter((x): x is MenuOptionGroup => x !== null);
  } catch {
    return [];
  }
}

export function sanitizeOptionGroups(raw: unknown): MenuOptionGroup[] {
  return parseOptionGroups(raw);
}

function roundPortionMultiplier(val: number): number {
  return Math.round(val * 1000) / 1000;
}

export function parseMenuPortions(raw: unknown): MenuPortion[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const mapped = parsed
      .map((p): MenuPortion | null => {
        const obj = (p || {}) as Record<string, unknown>;
        const label = String(obj.label || '').trim().slice(0, 80);
        if (!label) return null;
        const priceNum = Number(obj.priceXof);
        if (!Number.isFinite(priceNum) || priceNum < 0) return null;
        const rawCost = obj.costPriceXof;
        const costPriceXof =
          rawCost !== null &&
          rawCost !== undefined &&
          rawCost !== '' &&
          Number.isFinite(Number(rawCost)) &&
          Number(rawCost) >= 0
            ? Math.round(Number(rawCost))
            : null;
        const multNum = Number(obj.stockMultiplier ?? 1);
        const stockMultiplier =
          Number.isFinite(multNum) && multNum > 0
            ? Math.min(100, Math.max(0.01, roundPortionMultiplier(multNum)))
            : 1;
        return {
          id:
            typeof obj.id === 'string' && obj.id.trim()
              ? obj.id.trim().slice(0, 80)
              : generateId('por'),
          label,
          priceXof: Math.round(priceNum),
          costPriceXof,
          stockMultiplier,
          isDefault: Boolean(obj.isDefault),
          active: obj.active === undefined ? true : Boolean(obj.active),
        };
      })
      .filter((x): x is MenuPortion => x !== null);

    if (mapped.length === 0) return [];
    const activePortions = mapped.filter((p) => p.active !== false);
    const hasDefaultActive = activePortions.some((p) => p.isDefault);
    if (!hasDefaultActive && activePortions.length > 0) {
      const firstActiveId = activePortions[0].id;
      return mapped.map((p) => ({
        ...p,
        isDefault: p.id === firstActiveId,
      }));
    }
    let seenDefault = false;
    return mapped.map((p) => {
      if (p.isDefault && p.active !== false && !seenDefault) {
        seenDefault = true;
        return p;
      }
      return { ...p, isDefault: false };
    });
  } catch {
    return [];
  }
}

export function sanitizeMenuPortions(raw: unknown): MenuPortion[] {
  return parseMenuPortions(raw);
}

export function parseDeliveryZones(raw: unknown): DeliveryZone[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((z) => {
        const obj = (z || {}) as Record<string, unknown>;
        const name = String(obj.name || '').trim();
        if (!name) return null;
        return {
          id:
            typeof obj.id === 'string' && obj.id.trim()
              ? obj.id.trim()
              : generateId('zone'),
          name,
          feeXof: Math.max(0, Math.round(Number(obj.feeXof || 0))),
          minOrderXof: Math.max(0, Math.round(Number(obj.minOrderXof || 0))),
        };
      })
      .filter((x): x is DeliveryZone => x !== null);
  } catch {
    return [];
  }
}

export function parsePickupSlots(raw: unknown): string[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((s) => String(s || '').trim())
      .filter((s) => s.length > 0);
  } catch {
    return [];
  }
}

export function mapPromotionRow(r: Record<string, unknown>): Promotion {
  let days: number[] = [0, 1, 2, 3, 4, 5, 6];
  try {
    const parsed = JSON.parse(String(r.days_json || '[0,1,2,3,4,5,6]'));
    if (Array.isArray(parsed)) {
      days = parsed.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    }
  } catch {
    days = [0, 1, 2, 3, 4, 5, 6];
  }
  return {
    id: String(r.id),
    restaurantId: String(r.restaurant_id),
    name: String(r.name),
    code: r.code ? String(r.code) : null,
    promoType: r.promo_type === 'HAPPY_HOUR' ? 'HAPPY_HOUR' : 'PROMO_CODE',
    discountType: r.discount_type === 'FIXED_XOF' ? 'FIXED_XOF' : 'PERCENT',
    discountValue: Number(r.discount_value || 0),
    minOrderXof: Number(r.min_order_xof || 0),
    days,
    startTime: String(r.start_time || '00:00'),
    endTime: String(r.end_time || '23:59'),
    categoryId: r.category_id ? String(r.category_id) : null,
    maxUses: r.max_uses != null ? Number(r.max_uses) : null,
    usesCount: Number(r.uses_count || 0),
    active: Boolean(r.active),
    createdAt: String(r.created_at),
  };
}

export function isScheduleActiveNow(
  days: number[],
  startTime: string,
  endTime: string,
  now = new Date(),
): boolean {
  const day = now.getDay();
  if (days.length > 0 && !days.includes(day)) return false;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const cur = `${hh}:${mm}`;
  if (startTime <= endTime) {
    return cur >= startTime && cur <= endTime;
  }
  return cur >= startTime || cur <= endTime;
}

export async function loadActivePromotions(
  kx: Knex | Knex.Transaction,
  restaurantId: string,
): Promise<Promotion[]> {
  const rows = (await kx('promotions')
    .where({ restaurant_id: restaurantId, active: 1 })
    .select('*')) as Array<Record<string, unknown>>;
  return rows.map(mapPromotionRow);
}

export function computeHappyHourForItem(params: {
  basePriceXof: number;
  categoryId: string;
  promotions: Promotion[];
  now?: Date;
}): { effectivePriceXof: number; promoLabel: string | null } {
  const now = params.now || new Date();
  let bestPrice = params.basePriceXof;
  let bestLabel: string | null = null;

  for (const promo of params.promotions) {
    if (promo.promoType !== 'HAPPY_HOUR' || !promo.active) continue;
    if (promo.categoryId && promo.categoryId !== params.categoryId) continue;
    if (!isScheduleActiveNow(promo.days, promo.startTime, promo.endTime, now)) {
      continue;
    }
    const candidate =
      promo.discountType === 'PERCENT'
        ? Math.max(
            0,
            Math.round(params.basePriceXof * (1 - promo.discountValue / 100)),
          )
        : Math.max(0, params.basePriceXof - promo.discountValue);
    if (candidate < bestPrice) {
      bestPrice = candidate;
      bestLabel =
        promo.discountType === 'PERCENT'
          ? `${promo.name} (-${promo.discountValue}%)`
          : `${promo.name} (-${promo.discountValue} FCFA)`;
    }
  }

  return { effectivePriceXof: bestPrice, promoLabel: bestLabel };
}

export function applyHappyHourToPortions(
  portions: MenuPortion[],
  categoryId: string,
  promotions: Promotion[],
  now = new Date(),
): MenuPortion[] {
  return portions.map((p) => {
    const hh = computeHappyHourForItem({
      basePriceXof: p.priceXof,
      categoryId,
      promotions,
      now,
    });
    return {
      ...p,
      effectivePriceXof: hh.effectivePriceXof,
      promoLabel: hh.promoLabel,
    };
  });
}

export function resolveItemPortionSelection(params: {
  itemName: string;
  basePriceXof: number;
  baseCostPriceXof: number;
  categoryId: string;
  portionsJson: unknown;
  selectedPortionId?: string | null;
  promotions: Promotion[];
  now?: Date;
}): {
  portionId: string | null;
  portionLabel: string | null;
  baseUnitPriceXof: number;
  effectiveUnitPriceXof: number;
  promoLabel: string | null;
  costPriceXof: number;
  stockMultiplier: number;
} {
  const cleanPortionId =
    typeof params.selectedPortionId === 'string' && params.selectedPortionId.trim()
      ? params.selectedPortionId.trim()
      : null;

  const activePortions = parseMenuPortions(params.portionsJson).filter(
    (p) => p.active !== false,
  );

  if (activePortions.length === 0) {
    if (cleanPortionId) {
      throw new AppError(
        400,
        `Portion sélectionnée invalide pour « ${params.itemName} ».`,
      );
    }
    const hh = computeHappyHourForItem({
      basePriceXof: params.basePriceXof,
      categoryId: params.categoryId,
      promotions: params.promotions,
      now: params.now,
    });
    return {
      portionId: null,
      portionLabel: null,
      baseUnitPriceXof: params.basePriceXof,
      effectiveUnitPriceXof: hh.effectivePriceXof,
      promoLabel: hh.promoLabel,
      costPriceXof: Math.max(0, Math.round(params.baseCostPriceXof || 0)),
      stockMultiplier: 1,
    };
  }

  let chosen: MenuPortion | undefined;
  if (cleanPortionId) {
    chosen = activePortions.find((p) => p.id === cleanPortionId);
    if (!chosen) {
      throw new AppError(
        400,
        `Portion sélectionnée invalide ou indisponible pour « ${params.itemName} ».`,
      );
    }
  } else {
    chosen = activePortions.find((p) => p.isDefault) || activePortions[0];
  }

  const hh = computeHappyHourForItem({
    basePriceXof: chosen.priceXof,
    categoryId: params.categoryId,
    promotions: params.promotions,
    now: params.now,
  });

  const resolvedCost =
    chosen.costPriceXof !== null && chosen.costPriceXof !== undefined
      ? Math.max(0, Math.round(chosen.costPriceXof))
      : Math.max(0, Math.round((params.baseCostPriceXof || 0) * chosen.stockMultiplier));

  return {
    portionId: chosen.id,
    portionLabel: chosen.label,
    baseUnitPriceXof: chosen.priceXof,
    effectiveUnitPriceXof: hh.effectivePriceXof,
    promoLabel: hh.promoLabel,
    costPriceXof: resolvedCost,
    stockMultiplier: chosen.stockMultiplier,
  };
}

export function resolveItemOptionsSelection(params: {
  itemName: string;
  legacyOptionsJson: unknown;
  optionGroupsJson: unknown;
  selectedOptionIds: string[];
}): { optionsSummary: string; optionsDeltaXof: number } {
  const selectedSet = new Set(params.selectedOptionIds.map(String));
  const groups = parseOptionGroups(params.optionGroupsJson);
  const legacyOptions = (() => {
    try {
      const arr = JSON.parse(String(params.legacyOptionsJson || '[]'));
      return Array.isArray(arr)
        ? (arr as Array<{ id: string; label: string; priceDeltaXof: number }>)
        : [];
    } catch {
      return [];
    }
  })();

  const pickedLabels: string[] = [];
  const usedIds = new Set<string>();
  let totalDelta = 0;

  for (const group of groups) {
    const chosenInGroup = group.choices.filter((c) => selectedSet.has(c.id));
    if (group.required && chosenInGroup.length === 0) {
      throw new AppError(
        400,
        `Veuillez sélectionner une option obligatoire pour « ${group.name} » (${params.itemName}).`,
      );
    }
    const effectiveChosen = group.multiple
      ? chosenInGroup
      : chosenInGroup.slice(0, 1);
    for (const c of effectiveChosen) {
      usedIds.add(c.id);
      pickedLabels.push(`${group.name}: ${c.label}`);
      totalDelta += Number(c.priceDeltaXof || 0);
    }
  }

  for (const leg of legacyOptions) {
    if (selectedSet.has(leg.id) && !usedIds.has(leg.id)) {
      usedIds.add(leg.id);
      pickedLabels.push(String(leg.label));
      totalDelta += Number(leg.priceDeltaXof || 0);
    }
  }

  return {
    optionsSummary: pickedLabels.join(' · '),
    optionsDeltaXof: Math.max(0, Math.round(totalDelta)),
  };
}

export function normalizePhoneKey(raw: string): string {
  return raw.replace(/[^\d+]/g, '').trim();
}

export async function resolveLoyaltyForPhone(
  kx: Knex | Knex.Transaction,
  restaurantId: string,
  phone: string,
) {
  const cleanPhone = normalizePhoneKey(phone);
  if (cleanPhone.length < 6) return null;
  const digitsTail = cleanPhone.replace(/\D/g, '').slice(-8);
  const resto = (await kx('restaurants')
    .select('loyalty_enabled', 'loyalty_points_per_1000_xof', 'loyalty_xof_per_point')
    .where('id', restaurantId)
    .first()) as
    | {
        loyalty_enabled: number;
        loyalty_points_per_1000_xof: number;
        loyalty_xof_per_point: number;
      }
    | undefined;

  const customer = (await kx('customers')
    .select('id', 'full_name', 'phone', 'loyalty_points', 'total_spent_xof', 'visits_count')
    .where('restaurant_id', restaurantId)
    .andWhere((qb) => {
      qb.where('phone', cleanPhone).orWhereRaw(
        "replace(replace(phone, ' ', ''), '+', '') LIKE ?",
        [`%${digitsTail}`],
      );
    })
    .first()) as
    | {
        id: string;
        full_name: string;
        phone: string;
        loyalty_points: number;
        total_spent_xof: number;
        visits_count: number;
      }
    | undefined;

  return {
    loyaltyEnabled: Boolean(resto?.loyalty_enabled ?? 1),
    pointsPer1000Xof: Number(resto?.loyalty_points_per_1000_xof || 10),
    xofPerPoint: Number(resto?.loyalty_xof_per_point || 25),
    customer: customer
      ? {
          id: customer.id,
          fullName: customer.full_name,
          phone: customer.phone,
          loyaltyPoints: Number(customer.loyalty_points || 0),
          totalSpentXof: Number(customer.total_spent_xof || 0),
          visitsCount: Number(customer.visits_count || 0),
        }
      : null,
  };
}

export async function applyOrderPromoAndLoyaltyDiscounts(params: {
  kx: Knex | Knex.Transaction;
  restaurantId: string;
  grossXof: number;
  manualDiscountXof?: number;
  promoCode?: string;
  customerPhone?: string;
  loyaltyPointsToUse?: number;
  orderId: string;
  orderNumber: string;
  nowIso: string;
  deferLoyaltyTransaction?: boolean;
}): Promise<{
  discountXof: number;
  appliedPromoCode: string;
  loyaltyPointsUsed: number;
  loyaltyCustomerId: string | null;
}> {
  let discount = Math.max(0, Math.round(Number(params.manualDiscountXof || 0)));
  let appliedPromoCode = '';

  const rawCode = String(params.promoCode || '').trim().toUpperCase();
  if (rawCode) {
    const promoRow = (await params.kx('promotions')
      .where({
        restaurant_id: params.restaurantId,
        promo_type: 'PROMO_CODE',
        active: 1,
      })
      .whereRaw('upper(code) = ?', [rawCode])
      .first()) as Record<string, unknown> | undefined;

    if (!promoRow) {
      throw new AppError(400, `Code promo « ${rawCode} » invalide ou expiré.`);
    }
    const promo = mapPromotionRow(promoRow);
    if (!isScheduleActiveNow(promo.days, promo.startTime, promo.endTime)) {
      throw new AppError(
        400,
        `Le code promo « ${rawCode} » n’est pas actif sur ce créneau.`,
      );
    }
    if (promo.maxUses !== null && promo.usesCount >= promo.maxUses) {
      throw new AppError(
        400,
        `Le code promo « ${rawCode} » a atteint son nombre maximum d’utilisations.`,
      );
    }
    if (params.grossXof < promo.minOrderXof) {
      throw new AppError(
        400,
        `Minimum de commande requis pour « ${rawCode} » : ${promo.minOrderXof} FCFA.`,
      );
    }

    const promoDiscount =
      promo.discountType === 'PERCENT'
        ? Math.round((params.grossXof * promo.discountValue) / 100)
        : promo.discountValue;

    discount += Math.max(0, promoDiscount);
    appliedPromoCode = rawCode;
    const promoUsageUpdate = params.kx('promotions').where({
      id: promo.id,
      restaurant_id: params.restaurantId,
    });
    if (promo.maxUses !== null) {
      promoUsageUpdate.whereRaw('COALESCE(uses_count, 0) < ?', [promo.maxUses]);
    }
    const promoUsageUpdated = await promoUsageUpdate.increment('uses_count', 1);
    if (Number(promoUsageUpdated) === 0) {
      throw new AppError(
        409,
        `Le code promo « ${rawCode} » vient d’atteindre son nombre maximum d’utilisations.`,
      );
    }
  }

  let loyaltyPointsUsed = 0;
  let loyaltyCustomerId: string | null = null;
  const requestedPts = Math.max(
    0,
    Math.floor(Number(params.loyaltyPointsToUse || 0)),
  );
  if (requestedPts > 0) {
    const cleanPhone = normalizePhoneKey(String(params.customerPhone || ''));
    if (cleanPhone.length < 6) {
      throw new AppError(
        400,
        'Numéro de téléphone requis pour utiliser vos points de fidélité.',
      );
    }
    const loyaltyInfo = await resolveLoyaltyForPhone(
      params.kx,
      params.restaurantId,
      cleanPhone,
    );
    if (!loyaltyInfo || !loyaltyInfo.loyaltyEnabled) {
      throw new AppError(
        400,
        'Le programme de fidélité n’est pas activé sur cet établissement.',
      );
    }
    if (!loyaltyInfo.customer || loyaltyInfo.customer.loyaltyPoints < requestedPts) {
      throw new AppError(
        400,
        'Solde de points fidélité insuffisant pour ce numéro.',
      );
    }

    const pointValue = Math.max(1, Number(loyaltyInfo.xofPerPoint || 25));
    const remainingDiscountCapacity = Math.max(0, params.grossXof - discount);
    const maxPointsForOrder = Math.floor(remainingDiscountCapacity / pointValue);
    loyaltyPointsUsed = Math.min(requestedPts, maxPointsForOrder);
    if (loyaltyPointsUsed > 0) {
      discount += loyaltyPointsUsed * pointValue;

      const debited = await params.kx('customers')
        .where({ id: loyaltyInfo.customer.id, restaurant_id: params.restaurantId })
        .andWhere('loyalty_points', '>=', loyaltyPointsUsed)
        .decrement('loyalty_points', loyaltyPointsUsed);
      if (Number(debited) === 0) {
        throw new AppError(409, 'Votre solde de points a changé. Veuillez actualiser votre panier.');
      }

      loyaltyCustomerId = loyaltyInfo.customer.id;
      if (!params.deferLoyaltyTransaction) {
        await params.kx('loyalty_transactions').insert({
          id: generateId('ltx'),
          restaurant_id: params.restaurantId,
          customer_id: loyaltyCustomerId,
          order_id: params.orderId,
          points_delta: -loyaltyPointsUsed,
          reason: `Échange remise · ${params.orderNumber}`,
          created_at: params.nowIso,
        });
      }
    }
  }

  return {
    discountXof: Math.min(params.grossXof, discount),
    appliedPromoCode,
    loyaltyPointsUsed,
    loyaltyCustomerId,
  };
}

export async function insertDeferredLoyaltyTransaction(params: {
  kx: Knex | Knex.Transaction;
  restaurantId: string;
  loyaltyCustomerId: string | null;
  loyaltyPointsUsed: number;
  orderId: string;
  orderNumber: string;
  nowIso: string;
}) {
  if (!params.loyaltyCustomerId || params.loyaltyPointsUsed <= 0) return;
  await params.kx('loyalty_transactions').insert({
    id: generateId('ltx'),
    restaurant_id: params.restaurantId,
    customer_id: params.loyaltyCustomerId,
    order_id: params.orderId,
    points_delta: -params.loyaltyPointsUsed,
    reason: `Échange remise · ${params.orderNumber}`,
    created_at: params.nowIso,
  });
}

export async function reverseOrderPromoAndLoyaltyDiscounts(params: {
  kx: Knex | Knex.Transaction;
  restaurantId: string;
  orderId: string;
  orderNumber: string;
  promoCode?: string | null;
  nowIso: string;
}) {
  const cleanCode = String(params.promoCode || '').trim().toUpperCase();
  if (cleanCode) {
    await params.kx('promotions')
      .where({
        restaurant_id: params.restaurantId,
        promo_type: 'PROMO_CODE',
      })
      .whereRaw('upper(code) = ?', [cleanCode])
      .where('uses_count', '>', 0)
      .decrement('uses_count', 1);
  }

  const debits = (await params.kx('loyalty_transactions')
    .select('customer_id', 'points_delta')
    .where({
      restaurant_id: params.restaurantId,
      order_id: params.orderId,
    })
    .andWhere('points_delta', '<', 0)) as Array<{
    customer_id: string;
    points_delta: number;
  }>;

  if (debits.length === 0) return;

  const existingRefunds = (await params.kx('loyalty_transactions')
    .select('customer_id', 'points_delta')
    .where({
      restaurant_id: params.restaurantId,
      order_id: params.orderId,
    })
    .andWhere('points_delta', '>', 0)
    .andWhere('reason', 'like', 'Annulation remise%')) as Array<{
    customer_id: string;
    points_delta: number;
  }>;

  const alreadyRefunded = existingRefunds.reduce(
    (s, r) => s + Number(r.points_delta || 0),
    0,
  );
  if (alreadyRefunded > 0) return;

  for (const debit of debits) {
    const restorePts = Math.abs(Math.round(Number(debit.points_delta || 0)));
    if (!debit.customer_id || restorePts <= 0) continue;
    await params.kx('customers')
      .where({ id: debit.customer_id, restaurant_id: params.restaurantId })
      .increment('loyalty_points', restorePts);
    await params.kx('loyalty_transactions').insert({
      id: generateId('ltx'),
      restaurant_id: params.restaurantId,
      customer_id: debit.customer_id,
      order_id: params.orderId,
      points_delta: restorePts,
      reason: `Annulation remise · ${params.orderNumber}`,
      created_at: params.nowIso,
    });
  }
}

export async function awardLoyaltyPointsOnPaidOrder(
  kx: Knex | Knex.Transaction,
  restaurantId: string,
  orderId: string,
): Promise<number> {
  const order = (await kx('orders')
    .select(
      'id',
      'order_number',
      'customer_name',
      'customer_phone',
      'total_xof',
      'status',
      'loyalty_points_earned',
    )
    .where({ id: orderId, restaurant_id: restaurantId })
    .first()) as
    | {
        id: string;
        order_number: string;
        customer_name: string;
        customer_phone: string;
        total_xof: number;
        status: string;
        loyalty_points_earned: number;
      }
    | undefined;

  if (!order || order.status !== 'PAID') return 0;
  if (Number(order.loyalty_points_earned || 0) > 0) {
    return Number(order.loyalty_points_earned);
  }

  const cleanPhone = normalizePhoneKey(String(order.customer_phone || ''));
  if (cleanPhone.length < 6) return 0;

  const info = await resolveLoyaltyForPhone(kx, restaurantId, cleanPhone);
  if (!info || !info.loyaltyEnabled) return 0;

  const earned = Math.floor(
    (Number(order.total_xof || 0) / 1000) * info.pointsPer1000Xof,
  );
  const now = new Date().toISOString();

  let customerId = info.customer?.id;
  if (!customerId) {
    customerId = generateId('cust');
    await kx('customers').insert({
      id: customerId,
      restaurant_id: restaurantId,
      full_name: String(order.customer_name || 'Client').slice(0, 80),
      phone: cleanPhone,
      email: '',
      loyalty_points: earned,
      total_spent_xof: Number(order.total_xof || 0),
      visits_count: 1,
      preferences: '',
      created_at: now,
    });
  } else {
    await kx('customers')
      .where({ id: customerId, restaurant_id: restaurantId })
      .increment('loyalty_points', earned)
      .increment('total_spent_xof', Number(order.total_xof || 0))
      .increment('visits_count', 1);
  }

  if (earned > 0) {
    await kx('loyalty_transactions').insert({
      id: generateId('ltx'),
      restaurant_id: restaurantId,
      customer_id: customerId,
      order_id: order.id,
      points_delta: earned,
      reason: `Commande payée · ${order.order_number}`,
      created_at: now,
    });
    await kx('orders')
      .where({ id: order.id, restaurant_id: restaurantId })
      .update({ loyalty_points_earned: earned });
  }

  return earned;
}
