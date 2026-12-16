import type {
  DeliveryQuoteResult,
  DeliveryZone,
  MenuCategory,
  MenuCombo,
  MenuOption,
  MenuOptionGroup,
  MenuPortion,
} from '../../types';

export interface StorefrontMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  priceXof: number;
  effectivePriceXof?: number;
  promoLabel?: string | null;
  imageUrl: string | null;
  station?: 'KITCHEN' | 'BAR';
  portions?: MenuPortion[];
  options: MenuOption[];
  optionGroups?: MenuOptionGroup[];
}

export interface StorefrontReviewItem {
  id: string;
  customerName: string;
  rating: number;
  serviceRating: number;
  foodRating: number;
  speedRating: number;
  waiterName?: string;
  comment: string;
  reply?: string;
  createdAt: string;
}

export interface StorefrontRatingSummary {
  total: number;
  avgRating: number;
  avgServiceRating: number;
  avgFoodRating?: number;
  avgSpeedRating?: number;
  breakdown?: Record<number, number>;
}

export interface StorefrontPayload {
  restaurant: {
    id: string;
    name: string;
    logoUrl?: string | null;
    slug: string;
    city: string;
    address: string;
    phone: string;
    currency: string;
    taxRatePercent: number;
    openingHours: string;
    storefrontEnabled: boolean;
    deliveryEnabled: boolean;
    latitude?: number | null;
    longitude?: number | null;
    deliveryBaseFeeXof?: number;
    deliveryPerKmXof?: number;
    deliveryMaxKm?: number;
    deliveryZones: DeliveryZone[];
    pickupSlots: string[];
    loyaltyEnabled: boolean;
    loyaltyPointsPer1000Xof: number;
    loyaltyXofPerPoint: number;
  };
  ratingSummary?: StorefrontRatingSummary;
  waiters?: string[];
  recentReviews?: StorefrontReviewItem[];
  categories: MenuCategory[];
  items: StorefrontMenuItem[];
  combos: MenuCombo[];
}

export interface CartEntry {
  key: string;
  kind: 'ITEM' | 'COMBO';
  item?: StorefrontMenuItem;
  combo?: MenuCombo;
  portionId?: string | null;
  portionLabel?: string | null;
  unitPriceXof: number;
  optionIds: string[];
  optionsLabel: string;
  optionsDelta: number;
  quantity: number;
  notes: string;
}

export interface DeliveryQuoteState {
  loading: boolean;
  data: DeliveryQuoteResult | null;
  error: string | null;
}

export function computeOptionsSummaryAndDelta(
  item: StorefrontMenuItem,
  selectedIds: string[],
) {
  const groups = item.optionGroups || [];
  const labels: string[] = [];
  const used = new Set<string>();
  let delta = 0;

  for (const g of groups) {
    const picked = g.choices.filter((c) => selectedIds.includes(c.id));
    for (const c of picked) {
      used.add(c.id);
      labels.push(`${g.name}: ${c.label}`);
      delta += Number(c.priceDeltaXof || 0);
    }
  }
  for (const leg of item.options || []) {
    if (selectedIds.includes(leg.id) && !used.has(leg.id)) {
      used.add(leg.id);
      labels.push(leg.label);
      delta += Number(leg.priceDeltaXof || 0);
    }
  }
  return { label: labels.join(' · '), delta };
}

export function hasCustomizations(item: StorefrontMenuItem): boolean {
  return Boolean(
    (item.portions?.filter((p) => p.active !== false).length || 0) > 0 ||
      (item.optionGroups && item.optionGroups.length > 0) ||
      item.options.length > 0,
  );
}

export function buildQuoteKey(params: {
  slug: string;
  lat: number | null;
  lng: number | null;
  placeId: string;
  address: string;
  zoneId: string;
}): string {
  return JSON.stringify(params);
}
