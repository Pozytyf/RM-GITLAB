import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  BellRing,
  ChefHat,
  Clock,
  Gift,
  Minus,
  Moon,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Sun,
  Tag,
  Trash2,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react';
import { MotionConfig, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useRestaurantTheme } from '../app/hooks/useRestaurantTheme';
import { apiFetch } from '../services/api';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { ResilientImage } from '../components/ResilientImage';
import { RestaurantLogoAvatar } from '../components/RestaurantLogoAvatar';
import { useToast } from '../components/Toast';
import {
  formatFcfa,
  getDeliveryStatusLabel,
  normalizeSearchText,
} from '../utils/format';
import { ServiceRatingForm, type ServiceRatingPayload } from './ServiceRatingForm';
import type {
  MenuCategory,
  MenuCombo,
  MenuOption,
  MenuOptionGroup,
  MenuPortion,
} from '../types';

interface GuestMenuItem {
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

interface QrPayload {
  sessionId: string;
  restaurant: {
    id: string;
    name: string;
    logoUrl?: string | null;
    slug?: string;
    city: string;
    currency: string;
    taxRatePercent?: number;
    openingHours: string;
    loyaltyEnabled?: boolean;
    loyaltyPointsPer1000Xof?: number;
    loyaltyXofPerPoint?: number;
  };
  table: {
    id: string | null;
    label: string;
    zone: string;
  };
  tableAssignmentRequired?: boolean;
  ratingSummary?: {
    total: number;
    avgRating: number;
    avgServiceRating: number;
    avgFoodRating?: number;
    avgSpeedRating?: number;
    breakdown?: Record<number, number>;
  };
  waiters?: string[];
  recentReviews?: Array<{
    id: string;
    customerName: string;
    tableLabel?: string;
    rating: number;
    serviceRating: number;
    foodRating: number;
    speedRating: number;
    waiterName?: string;
    comment: string;
    reply?: string;
    createdAt: string;
  }>;
  categories: MenuCategory[];
  items: GuestMenuItem[];
  combos?: MenuCombo[];
}

interface CartEntry {
  key: string;
  kind: 'ITEM' | 'COMBO';
  item?: GuestMenuItem;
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

interface RecentTrackedOrder {
  id: string;
  orderNumber: string;
  status: string;
  totalXof: number;
  trackingToken?: string;
}

interface StoredQrOrderRef {
  id: string;
  trackingToken?: string;
}

function getStorageKey(token: string): string {
  return `restomax_qr_orders:${token}`;
}

function loadStoredOrders(token: string): StoredQrOrderRef[] {
  try {
    const raw = window.localStorage.getItem(getStorageKey(token));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry): StoredQrOrderRef | null => {
        if (typeof entry === 'string') return { id: entry };
        if (entry && typeof entry === 'object' && typeof entry.id === 'string') {
          return {
            id: entry.id,
            trackingToken:
              typeof entry.trackingToken === 'string' && entry.trackingToken
                ? entry.trackingToken
                : undefined,
          };
        }
        return null;
      })
      .filter((x): x is StoredQrOrderRef => Boolean(x?.id))
      .slice(0, 5);
  } catch {
    return [];
  }
}

function saveStoredOrder(
  token: string,
  orderId: string,
  trackingToken?: string,
): void {
  try {
    const current = loadStoredOrders(token).filter((entry) => entry.id !== orderId);
    const nextEntry: StoredQrOrderRef = trackingToken
      ? { id: orderId, trackingToken }
      : { id: orderId };
    window.localStorage.setItem(
      getStorageKey(token),
      JSON.stringify([nextEntry, ...current].slice(0, 5)),
    );
  } catch {
    // Ignore storage errors
  }
}

export function QrMenuPage() {
  const { t } = useTranslation();
  const { theme, toggleTheme } = useRestaurantTheme();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [data, setData] = useState<QrPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeCat, setActiveCat] = useState<string>('ALL');
  const [stationFilter, setStationFilter] = useState<'ALL' | 'KITCHEN' | 'BAR'>(
    'ALL',
  );
  const [searchQuery, setSearchQuery] = useState('');

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [selectedItem, setSelectedItem] = useState<GuestMenuItem | null>(null);
  const [selectedPortionId, setSelectedPortionId] = useState<string | null>(null);
  const [chosenOpts, setChosenOpts] = useState<string[]>([]);
  const [itemNote, setItemNote] = useState('');

  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [loyaltyBalance, setLoyaltyBalance] = useState<{
    points: number;
    xofPerPoint: number;
    customerName?: string;
  } | null>(null);
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState(false);
  const [checkingLoyalty, setCheckingLoyalty] = useState(false);

  const [orderNotes, setOrderNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [callingType, setCallingType] = useState<'WAITER' | 'BILL' | null>(null);
  const [recentOrders, setRecentOrders] = useState<RecentTrackedOrder[]>([]);
  const [showServiceRating, setShowServiceRating] = useState(false);
  const [showReviewsModal, setShowReviewsModal] = useState(false);
  const [submittingRating, setSubmittingRating] = useState(false);

  const checkoutKeyRef = useRef<string>('');
  const refreshCheckoutKey = () => {
    // The public QR idempotency key is a bearer-like retry secret; use cryptographic entropy.
    checkoutKeyRef.current = `qr-${globalThis.crypto.randomUUID()}`;
  };

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiFetch<QrPayload>(`/api/public/qr/${encodeURIComponent(token)}`)
      .then((res) => {
        setData(res);
        setError(null);
        refreshCheckoutKey();
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : t('customer.invalidQr'));
      })
      .finally(() => setLoading(false));
  }, [token, t]);

  const refreshQrContext = async () => {
    if (!token) return;
    try {
      const refreshed = await apiFetch<QrPayload>(
        `/api/public/qr/${encodeURIComponent(token)}`,
      );
      setData(refreshed);
      if (!refreshed.tableAssignmentRequired) {
        notify('Cette table est maintenant affectée. Vous pouvez commander.', 'success');
      } else {
        notify('Ce QR code attend toujours son affectation à une table.', 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : t('customer.invalidQr'), 'error');
    }
  };

  useEffect(() => {
    if (!token) return;
    const refs = loadStoredOrders(token).filter((r) => Boolean(r.trackingToken));
    if (refs.length === 0) {
      setRecentOrders([]);
      return;
    }
    let active = true;
    Promise.all(
      refs.map((ref) =>
        apiFetch<{ order: RecentTrackedOrder }>(
          `/api/public/qr/${encodeURIComponent(token)}/orders/${encodeURIComponent(ref.id)}`,
          {
            headers: {
              'X-Order-Tracking-Token': ref.trackingToken!,
            },
          },
        )
          .then((r) => ({
            ...r.order,
            trackingToken: r.order.trackingToken || ref.trackingToken,
          }))
          .catch((err) => {
            console.warn('[QrMenuPage] Failed to refresh tracked order:', ref.id, err);
            return null;
          }),
      ),
    ).then((results) => {
      if (!active) return;
      const valid = results.filter(
        (o): o is RecentTrackedOrder =>
          o !== null && o.status !== 'CANCELLED',
      );
      setRecentOrders(valid);
    });
    return () => {
      active = false;
    };
  }, [token]);

  const computeOptionsSummaryAndDelta = (
    item: GuestMenuItem,
    selectedIds: string[],
  ) => {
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
  };

  const hasCustomizations = (it: GuestMenuItem) =>
    (it.portions?.filter((p) => p.active !== false).length || 0) > 0 ||
    (it.optionGroups && it.optionGroups.length > 0) ||
    it.options.length > 0;

  const openItemModal = (it: GuestMenuItem) => {
    setSelectedItem(it);
    const activePortions = (it.portions || []).filter((p) => p.active !== false);
    const defaultPortion =
      activePortions.find((p) => p.isDefault) || activePortions[0] || null;
    setSelectedPortionId(defaultPortion ? defaultPortion.id : null);
    const defaultIds: string[] = [];
    for (const g of it.optionGroups || []) {
      if (g.required && !g.multiple && g.choices[0]) {
        defaultIds.push(g.choices[0].id);
      }
    }
    setChosenOpts(defaultIds);
    setItemNote('');
  };

  const addItemToCart = (
    item: GuestMenuItem,
    optIds: string[],
    note: string,
    portion: MenuPortion | null = null,
  ) => {
    for (const g of item.optionGroups || []) {
      if (g.required && !g.choices.some((c) => optIds.includes(c.id))) {
        notify(`Veuillez choisir une option pour « ${g.name} ».`, 'error');
        return;
      }
    }

    const cleanNote = note.trim();
    const sortedIds = [...optIds].sort();
    const { label, delta } = computeOptionsSummaryAndDelta(item, sortedIds);
    const portionId = portion?.id ?? null;
    const portionLabel = portion?.label ?? null;
    const unitPriceXof = portion
      ? Number(portion.effectivePriceXof ?? portion.priceXof)
      : Number(item.effectivePriceXof ?? item.priceXof);
    const key = `item::${item.id}::${portionId || ''}::${sortedIds.join(',')}::${cleanNote}`;

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key,
          kind: 'ITEM',
          item,
          portionId,
          portionLabel,
          unitPriceXof,
          optionIds: sortedIds,
          optionsLabel: label,
          optionsDelta: delta,
          quantity: 1,
          notes: cleanNote,
        },
      ];
    });
    refreshCheckoutKey();
    setSelectedItem(null);
    setSelectedPortionId(null);
    setChosenOpts([]);
    setItemNote('');
    const displayName = portionLabel ? `${item.name} · ${portionLabel}` : item.name;
    notify(t('customer.addedToCartToast', { name: displayName }), 'success');
  };

  const addComboToCart = (combo: MenuCombo) => {
    const key = `combo::${combo.id}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key,
          kind: 'COMBO',
          combo,
          unitPriceXof: combo.priceXof,
          optionIds: [],
          optionsLabel: combo.items
            .map((ci) => `${ci.quantity}× ${ci.label}`)
            .join(' + '),
          optionsDelta: 0,
          quantity: 1,
          notes: '',
        },
      ];
    });
    refreshCheckoutKey();
    notify(`Formule « ${combo.name} » ajoutée au panier.`, 'success');
  };

  const updateCartQty = (key: string, delta: number) => {
    refreshCheckoutKey();
    setCart((prev) =>
      prev
        .map((c) =>
          c.key === key ? { ...c, quantity: c.quantity + delta } : c,
        )
        .filter((c) => c.quantity > 0),
    );
  };

  const removeCartEntry = (key: string) => {
    refreshCheckoutKey();
    setCart((prev) => prev.filter((c) => c.key !== key));
  };

  const totalCount = cart.reduce((a, c) => a + c.quantity, 0);
  const grossTotalXof = cart.reduce(
    (a, c) => a + (c.unitPriceXof + c.optionsDelta) * c.quantity,
    0,
  );
  const redeemablePts =
    useLoyaltyPoints && loyaltyBalance && loyaltyBalance.points > 0
      ? Math.min(
          loyaltyBalance.points,
          Math.floor(grossTotalXof / Math.max(1, loyaltyBalance.xofPerPoint)),
        )
      : 0;
  const loyaltyDiscountPreview =
    redeemablePts * (loyaltyBalance?.xofPerPoint || 25);
  const estimatedTotalXof = Math.max(0, grossTotalXof - loyaltyDiscountPreview);

  const selectedOptsDelta = useMemo(() => {
    if (!selectedItem) return 0;
    return computeOptionsSummaryAndDelta(selectedItem, chosenOpts).delta;
  }, [selectedItem, chosenOpts]);

  const handleCallService = async (callType: 'WAITER' | 'BILL') => {
    if (!token || callingType || data?.tableAssignmentRequired) return;
    setCallingType(callType);
    try {
      await apiFetch(`/api/public/qr/${encodeURIComponent(token)}/call`, {
        method: 'POST',
        body: JSON.stringify({ callType }),
      });
      notify(
        callType === 'BILL'
          ? 'Votre demande d’addition a été transmise au serveur.'
          : 'Un serveur arrive à votre table dans un instant.',
        'success',
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible d’envoyer l’appel.',
        'error',
      );
    } finally {
      window.setTimeout(() => setCallingType(null), 1500);
    }
  };

  const handleSubmitServiceRating = async (payload: ServiceRatingPayload) => {
    if (!token || submittingRating) return;
    setSubmittingRating(true);
    try {
      const res = await apiFetch<{
        review?: NonNullable<QrPayload['recentReviews']>[number];
        ratingSummary: NonNullable<QrPayload['ratingSummary']>;
      }>(`/api/public/qr/${encodeURIComponent(token)}/service-rating`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              ratingSummary: res.ratingSummary,
              recentReviews: res.review
                ? [res.review, ...(prev.recentReviews || [])]
                : prev.recentReviews,
            }
          : prev,
      );
      setShowServiceRating(false);
      notify('Merci ! Votre évaluation du service a bien été enregistrée.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible d’enregistrer votre note.',
        'error',
      );
    } finally {
      setSubmittingRating(false);
    }
  };

  const handleLookupLoyalty = async () => {
    if (!token || customerPhone.trim().length < 6) {
      notify('Entrez votre numéro de téléphone (6 chiffres min.).', 'error');
      return;
    }
    setCheckingLoyalty(true);
    try {
      const res = await apiFetch<{
        loyaltyEnabled: boolean;
        xofPerPoint: number;
        customer: { fullName: string; loyaltyPoints: number } | null;
      }>(
        `/api/public/qr/${encodeURIComponent(token)}/loyalty?phone=${encodeURIComponent(
          customerPhone.trim(),
        )}`,
      );
      if (res.customer) {
        setLoyaltyBalance({
          points: res.customer.loyaltyPoints,
          xofPerPoint: res.xofPerPoint,
          customerName: res.customer.fullName,
        });
        notify(
          `${res.customer.loyaltyPoints} pts disponibles (${formatFcfa(
            res.customer.loyaltyPoints * res.xofPerPoint,
          )})`,
          'success',
        );
      } else {
        setLoyaltyBalance({
          points: 0,
          xofPerPoint: res.xofPerPoint,
        });
        notify(
          'Nouveau numéro : vous gagnerez des points dès le règlement de cette commande !',
          'info',
        );
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur vérification fidélité.',
        'error',
      );
    } finally {
      setCheckingLoyalty(false);
    }
  };

  const handleCheckout = async () => {
    if (!token || !data || data.tableAssignmentRequired || cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      if (!checkoutKeyRef.current) {
        refreshCheckoutKey();
      }
      const itemEntries = cart.filter((c) => c.kind === 'ITEM' && c.item);
      const comboEntries = cart.filter((c) => c.kind === 'COMBO' && c.combo);
      const res = await apiFetch<{
        order: { id: string; trackingToken?: string };
      }>(
        `/api/public/qr/${encodeURIComponent(token)}/orders`,
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId: data.sessionId,
            customerName: customerName.trim(),
            customerPhone: customerPhone.trim() || undefined,
            promoCode: promoCode.trim() || undefined,
            loyaltyPointsToUse: redeemablePts > 0 ? redeemablePts : undefined,
            notes: orderNotes.trim(),
            idempotencyKey: checkoutKeyRef.current,
            items: itemEntries.map((c) => ({
              menuItemId: c.item!.id,
              portionId: c.portionId ?? null,
              optionIds: c.optionIds,
              quantity: c.quantity,
              notes: c.notes,
            })),
            combos: comboEntries.map((c) => ({
              comboId: c.combo!.id,
              quantity: c.quantity,
              notes: c.notes,
            })),
          }),
        },
      );
      saveStoredOrder(token, res.order.id, res.order.trackingToken);
      setCart([]);
      setOrderNotes('');
      setPromoCode('');
      setUseLoyaltyPoints(false);
      setCartOpen(false);
      refreshCheckoutKey();
      const trackingHash = res.order.trackingToken
        ? `#token=${encodeURIComponent(res.order.trackingToken)}`
        : '';
      navigate(
        `/q/${encodeURIComponent(token)}/suivi/${encodeURIComponent(res.order.id)}${trackingHash}`,
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('customer.orderSendError'),
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--rm-canvas)] flex items-center justify-center p-6">
        <p className="text-sm text-[var(--rm-ink-muted)]">
          {t('customer.verifyingTable')}
        </p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[var(--rm-canvas)] flex items-center justify-center p-6">
        <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-7 text-center space-y-3">
          <UtensilsCrossed className="w-8 h-8 text-[#E05252] mx-auto" />
          <h1 className="text-lg font-bold text-[var(--rm-ink)]">
            {t('customer.qrUnavailable')}
          </h1>
          <p className="text-sm text-[var(--rm-ink-muted)]">{error}</p>
        </div>
      </div>
    );
  }

  const query = normalizeSearchText(searchQuery);
  const categoryNameMap = new Map(data.categories.map((c) => [c.id, c.name]));
  const categoryStationMap = new Map(
    data.categories.map((c) => [c.id, c.station]),
  );
  const hasKitchenAndBar =
    data.categories.some((c) => c.station === 'KITCHEN') &&
    data.categories.some((c) => c.station === 'BAR');

  const itemsMatchingBase = data.items.filter((it) => {
    const itemStation = it.station || categoryStationMap.get(it.categoryId);
    if (stationFilter !== 'ALL' && itemStation !== stationFilter) {
      return false;
    }
    if (!query) return true;
    const catName = categoryNameMap.get(it.categoryId) || '';
    const haystack = normalizeSearchText(
      [
        it.name,
        it.description,
        catName,
        ...(it.portions || []).map((p) => p.label),
        ...(it.options || []).map((o) => o.label),
      ].join(' '),
    );
    return haystack.includes(query);
  });

  const qrCategoryCounts = new Map<string, number>();
  for (const item of itemsMatchingBase) {
    qrCategoryCounts.set(
      item.categoryId,
      (qrCategoryCounts.get(item.categoryId) || 0) + 1,
    );
  }

  const visibleCategories = data.categories.filter(
    (c) => stationFilter === 'ALL' || c.station === stationFilter,
  );

  const visibleItems = itemsMatchingBase.filter(
    (it) => activeCat === 'ALL' || it.categoryId === activeCat,
  );

  const activeRecentOrder =
    recentOrders.find((o) => o.status !== 'PAID') || recentOrders[0];

  return (
    <div className="min-h-screen bg-[var(--rm-canvas)] text-[var(--rm-ink)] pb-24 transition-colors">
      {/* Compact Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-[#182333] dark:bg-[#0F172A] border-b border-white/10 text-white px-4 py-3.5 shadow-sm">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <RestaurantLogoAvatar
              logoUrl={data.restaurant.logoUrl}
              name={data.restaurant.name}
              sizeClass="w-10 h-10"
              roundedClass="rounded-xl"
              textClass="text-xs"
              fallbackClassName="bg-[#223044] text-[#FF8738] border border-white/15"
              testId="qr-menu-restaurant-logo"
            />
            <div className="min-w-0">
              <h1 className="text-base font-extrabold truncate">
                {data.restaurant.name}
              </h1>
              <p className="text-xs text-slate-300 truncate">
                {data.table.label} · {data.table.zone}
                {data.restaurant.openingHours
                  ? ` · ${data.restaurant.openingHours}`
                  : ''}
                {data.ratingSummary && data.ratingSummary.total > 0
                  ? ` · ★ ${data.ratingSummary.avgRating.toFixed(1)} (${data.ratingSummary.total} avis)`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              data-testid="qr-theme-toggle"
              aria-label={
                theme === 'dark'
                  ? t('header.enableLightMode')
                  : t('header.enableDarkMode')
              }
              className="p-2 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#FF8738]" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <LanguageSwitcher variant="dark" />
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 pt-4 space-y-5">
        {data.tableAssignmentRequired && (
          <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 space-y-2">
            <p>Ce QR code est créé, mais n’est pas encore associé à une table. Le menu est consultable ; les commandes et appels de service seront disponibles après son affectation par le propriétaire ou le gérant.</p>
            <button type="button" onClick={refreshQrContext} className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-amber-500 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100">
              Vérifier l’affectation
            </button>
          </div>
        )}
        {/* Table Service Quick Buttons: Appeler serveur, Demander l'addition & Noter le service */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            disabled={callingType !== null || Boolean(data.tableAssignmentRequired)}
            onClick={() => handleCallService('WAITER')}
            data-testid="qr-call-waiter-btn"
            className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] hover:border-[#FF8738] text-xs font-bold text-[var(--rm-ink)] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
          >
            <BellRing className="w-4 h-4 text-[#FF8738] shrink-0" />
            <span>{t('uiMenus.qrMenu.callWaiter')}</span>
          </button>
          <button
            type="button"
            disabled={callingType !== null || Boolean(data.tableAssignmentRequired)}
            onClick={() => handleCallService('BILL')}
            data-testid="qr-request-bill-btn"
            className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] hover:border-[#14B8A6] text-xs font-bold text-[var(--rm-ink)] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
          >
            <Receipt className="w-4 h-4 text-[#14B8A6] shrink-0" />
            <span>{t('uiMenus.qrMenu.requestBill')}</span>
          </button>
          <button
            type="button"
            disabled={Boolean(data.tableAssignmentRequired)}
            onClick={() => setShowServiceRating(true)}
            data-testid="qr-rate-service-btn"
            className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] hover:border-[#FF8738] text-xs font-bold text-[var(--rm-ink)] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
          >
            <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738] shrink-0" />
            <span>{t('uiMenus.qrMenu.rateService')}</span>
          </button>
        </div>

        {/* Clickable Rating Summary & Reviews Preview Bar */}
        {data.ratingSummary && (
          <button
            type="button"
            onClick={() => setShowReviewsModal(true)}
            data-testid="qr-open-reviews-btn"
            className="w-full rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] hover:border-[#FF8738] px-4 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-2 font-semibold text-[var(--rm-ink)]">
              <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
              <span>
                {data.ratingSummary.total > 0
                  ? t('uiMenus.qrMenu.reviewsRatingSummary', {
                      rating: data.ratingSummary.avgRating.toFixed(1),
                      count: data.ratingSummary.total,
                    })
                  : t('uiMenus.qrMenu.reviewsFirstPrompt')}
              </span>
            </span>
            <span className="text-[#FF8738] font-bold shrink-0">
              {t('uiMenus.qrMenu.readReviews')}
            </span>
          </button>
        )}

        {/* Active table order tracking shortcut */}
        {activeRecentOrder && token && (
          <Link
            to={`/q/${encodeURIComponent(token)}/suivi/${encodeURIComponent(activeRecentOrder.id)}${
              activeRecentOrder.trackingToken
                ? `#token=${encodeURIComponent(activeRecentOrder.trackingToken)}`
                : ''
            }`}
            className="flex items-center justify-between gap-3 bg-[var(--rm-surface)] rounded-2xl border border-[#14B8A6]/40 p-4 hover:border-[#14B8A6] transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#14B8A6]/10 text-[#14B8A6] flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[var(--rm-ink)] truncate">
                  {t('customer.trackingLinkTitle', {
                    orderNumber: activeRecentOrder.orderNumber,
                  })}
                  <span className="text-[#FF8738]">
                    {getDeliveryStatusLabel(activeRecentOrder.status)}
                  </span>
                </p>
                <p className="text-[11px] text-[var(--rm-ink-muted)]">
                  {t('customer.trackingLinkDesc', {
                    amount: formatFcfa(activeRecentOrder.totalXof),
                  })}
                </p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-[var(--rm-ink)] shrink-0" />
          </Link>
        )}

        {/* Combos / Formules & Menus du jour */}
        {data.combos && data.combos.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FF8738]" />
              <h2 className="text-sm font-extrabold text-[var(--rm-ink)]">
                {t('uiMenus.qrMenu.combosTitle')}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {data.combos.map((cmb) => (
                <div
                  key={cmb.id}
                  data-testid={`qr-combo-card-${cmb.id}`}
                  className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-[var(--rm-ink)] truncate">
                        {cmb.name}
                      </h3>
                      {cmb.isDailySpecial && (
                        <span className="text-[10px] font-bold uppercase text-[#FF8738]">
                          {t('uiMenus.qrMenu.dailySpecial')}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5 line-clamp-2">
                      {cmb.items.map((ci) => `${ci.quantity}× ${ci.label}`).join(' + ')}
                    </p>
                    <p className="text-sm font-extrabold text-[#14B8A6] tabular-nums mt-1.5">
                      {formatFcfa(cmb.priceXof)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addComboToCart(cmb)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    {t('uiMenus.qrMenu.addBtn')}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Search + Category Scroller */}
        <MotionConfig reducedMotion="user">
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder={t('customer.searchPlaceholder')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] text-xs text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('uiMenus.qrMenu.clearSearch')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {hasKitchenAndBar && (
                <div className="inline-flex items-center p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1 self-start sm:self-auto">
                  {(
                    [
                      { id: 'ALL', label: t('uiMenus.qrMenu.stationAll'), icon: null },
                      { id: 'KITCHEN', label: t('uiMenus.qrMenu.stationKitchen'), icon: ChefHat },
                      { id: 'BAR', label: t('uiMenus.qrMenu.stationBar'), icon: Wine },
                    ] as const
                  ).map((st) => {
                    const active = stationFilter === st.id;
                    const Icon = st.icon;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setStationFilter(st.id);
                          if (st.id !== 'ALL' && activeCat !== 'ALL') {
                            const cat = data.categories.find(
                              (c) => c.id === activeCat,
                            );
                            if (cat && cat.station !== st.id) {
                              setActiveCat('ALL');
                            }
                          }
                        }}
                        className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'text-white'
                            : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="qr-station-active"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                          />
                        )}
                        {Icon && <Icon className="w-3 h-3 relative z-10" />}
                        <span className="relative z-10">{st.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setActiveCat('ALL')}
                className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeCat === 'ALL'
                    ? 'text-white border-transparent'
                    : 'bg-[var(--rm-surface)] border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {activeCat === 'ALL' && (
                  <motion.span
                    layoutId="qr-menu-active-cat"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                  />
                )}
                <span className="relative z-10">
                  {t('customer.allMenuCount', { count: itemsMatchingBase.length })}
                </span>
              </button>
              {visibleCategories.map((c) => {
                const count = qrCategoryCounts.get(c.id) || 0;
                const active = activeCat === c.id;
                const isDimmed = !active && count === 0 && query.length > 0;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveCat(c.id)}
                    className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'text-white border-transparent'
                        : isDimmed
                          ? 'bg-[var(--rm-surface)] border-[var(--rm-border)] text-[var(--rm-ink-muted)]/55'
                          : 'bg-[var(--rm-surface)] border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="qr-menu-active-cat"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                      />
                    )}
                    <span className="relative z-10">{c.name}</span>
                    <span
                      className={`relative z-10 tabular-nums text-[11px] ${
                        active ? 'text-white/80' : 'text-[var(--rm-ink-muted)]'
                      }`}
                    >
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </MotionConfig>

        {/* Menu Grid */}
        {visibleItems.length === 0 ? (
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-8 text-center space-y-3">
            <UtensilsCrossed className="w-7 h-7 text-[var(--rm-ink-muted)] mx-auto" />
            <p className="text-sm font-bold text-[var(--rm-ink)]">
              {t('customer.emptyCategoryTitle')}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {data.items.length === 0
                ? t('customer.emptyMenuPublished')
                : t('customer.emptyMenuFilter')}
            </p>
            {(activeCat !== 'ALL' || stationFilter !== 'ALL' || query.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setActiveCat('ALL');
                  setStationFilter('ALL');
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                <span>{t('customer.showAllMenu')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {visibleItems.map((it) => {
              const activePortions = (it.portions || []).filter(
                (p) => p.active !== false,
              );
              const portionPrices = activePortions.map((p) =>
                Number(p.effectivePriceXof ?? p.priceXof),
              );
              const effPrice =
                portionPrices.length > 0
                  ? Math.min(...portionPrices)
                  : Number(it.effectivePriceXof ?? it.priceXof);
              const maxPortionPrice =
                portionPrices.length > 0 ? Math.max(...portionPrices) : effPrice;
              const hasPromo =
                activePortions.length === 0 && effPrice < it.priceXof;
              const customizable = hasCustomizations(it);
              return (
                <div
                  key={it.id}
                  data-testid={`qr-menu-item-${it.id}`}
                  className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] overflow-hidden flex flex-col justify-between"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openItemModal(it)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openItemModal(it);
                      }
                    }}
                    className="text-left cursor-pointer"
                  >
                    <div className="h-44 w-full bg-[#182333] overflow-hidden">
                      <ResilientImage
                        src={it.imageUrl}
                        alt={it.name}
                        className="w-full h-full object-cover"
                        fallbackTitle={it.name}
                      />
                    </div>
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="text-base font-bold text-[var(--rm-ink)]">
                          {it.name}
                        </h2>
                        <span className="text-[11px] font-semibold text-[var(--rm-ink-muted)] shrink-0">
                          {it.station === 'BAR'
                            ? t('common.bar')
                            : t('common.kitchen')}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--rm-ink-muted)] leading-relaxed">
                        {it.description}
                      </p>
                      {activePortions.length > 0 && (
                        <div className="mt-2 pt-1.5 border-t border-[var(--rm-border-subtle)] space-y-0.5">
                          {activePortions.map((portion) => (
                            <div
                              key={portion.id}
                              className="flex items-center justify-between text-[11px] text-[var(--rm-ink)]"
                            >
                              <span>{portion.label}</span>
                              <span className="font-bold tabular-nums">
                                {formatFcfa(
                                  portion.effectivePriceXof ?? portion.priceXof,
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {it.promoLabel && (
                        <p className="mt-1.5 text-[11px] font-bold text-[#14B8A6]">
                          {it.promoLabel}
                        </p>
                      )}
                      {customizable && activePortions.length === 0 && (
                        <p className="mt-1.5 text-[11px] font-semibold text-[#FF8738]">
                          Variantes, cuissons ou suppléments disponibles
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="px-4 pb-4 pt-2 flex items-center justify-between gap-3">
                    <div className="flex items-baseline gap-2">
                      <span className="text-base font-extrabold text-[var(--rm-ink)] tabular-nums">
                        {activePortions.length > 0 && effPrice !== maxPortionPrice
                          ? `${formatFcfa(effPrice)} – ${formatFcfa(maxPortionPrice)}`
                          : formatFcfa(effPrice)}
                      </span>
                      {hasPromo && (
                        <span className="text-xs line-through text-[var(--rm-ink-muted)] tabular-nums">
                          {formatFcfa(it.priceXof)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (customizable) {
                          openItemModal(it);
                        } else {
                          addItemToCart(it, [], '', null);
                        }
                      }}
                      className="min-h-[44px] px-4 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
                    >
                      {customizable ? t('common.choose') : t('common.add')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Sticky Cart Bar */}
      {totalCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 p-3 bg-[var(--rm-surface)]/95 backdrop-blur-md border-t border-[var(--rm-border)]">
          <div className="max-w-4xl mx-auto">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="w-full h-12 rounded-xl bg-[#182333] dark:bg-[#FF8738] text-white px-5 flex items-center justify-between text-sm font-bold cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#FF8738] dark:text-white" />
                <span>{t('customer.viewCart', { count: totalCount })}</span>
              </span>
              <span className="tabular-nums">{formatFcfa(estimatedTotalXof)}</span>
            </button>
          </div>
        </div>
      )}

      {/* Item Options, OptionGroups & Note Modal */}
      {selectedItem && (() => {
        const activeModalPortions = (selectedItem.portions || []).filter(
          (p) => p.active !== false,
        );
        const chosenPortion =
          activeModalPortions.find((p) => p.id === selectedPortionId) ||
          activeModalPortions[0] ||
          null;
        const modalBasePrice = chosenPortion
          ? Number(chosenPortion.effectivePriceXof ?? chosenPortion.priceXof)
          : Number(selectedItem.effectivePriceXof ?? selectedItem.priceXof);
        return (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedItem(null)}
        >
          <div
            className="bg-[var(--rm-surface)] border border-[var(--rm-border)] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-[var(--rm-ink)]">
                  {selectedItem.name}
                </h3>
                <p className="text-sm font-bold text-[#FF8738] tabular-nums">
                  {formatFcfa(modalBasePrice + selectedOptsDelta)}
                </p>
              </div>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setSelectedItem(null)}
                className="p-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedItem.description && (
              <p className="text-xs text-[var(--rm-ink-muted)] leading-relaxed">
                {selectedItem.description}
              </p>
            )}

            {activeModalPortions.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[var(--rm-ink)]">
                    Portion / format
                  </p>
                  <span className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
                    Obligatoire · 1 choix
                  </span>
                </div>
                <div className="space-y-1.5">
                  {activeModalPortions.map((por) => {
                    const pPrice = Number(por.effectivePriceXof ?? por.priceXof);
                    const checked = chosenPortion?.id === por.id;
                    return (
                      <label
                        key={por.id}
                        className={`flex items-center justify-between p-3 rounded-xl border text-xs cursor-pointer ${
                          checked
                            ? 'border-[#FF8738] bg-[#FF8738]/8'
                            : 'border-[var(--rm-border)]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="qr_item_portion"
                            checked={checked}
                            onChange={() => setSelectedPortionId(por.id)}
                          />
                          <span className="font-semibold text-[var(--rm-ink)]">
                            {por.label}
                          </span>
                        </span>
                        <span className="font-bold tabular-nums text-[var(--rm-ink)]">
                          {pPrice < por.priceXof && (
                            <span className="line-through text-[var(--rm-ink-muted)] font-normal mr-1.5">
                              {formatFcfa(por.priceXof)}
                            </span>
                          )}
                          {formatFcfa(pPrice)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Structured Option Groups */}
            {(selectedItem.optionGroups || []).map((grp) => (
              <div key={grp.id} className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[var(--rm-ink)]">
                    {grp.name}
                  </p>
                  <span className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
                    {grp.required ? 'Obligatoire' : 'Facultatif'} ·{' '}
                    {grp.multiple ? 'Choix multiple' : '1 choix'}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {grp.choices.map((ch) => {
                    const checked = chosenOpts.includes(ch.id);
                    return (
                      <label
                        key={ch.id}
                        className={`flex items-center justify-between p-3 rounded-xl border text-xs cursor-pointer ${
                          checked
                            ? 'border-[#FF8738] bg-[#FF8738]/8'
                            : 'border-[var(--rm-border)]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type={grp.multiple ? 'checkbox' : 'radio'}
                            name={`grp_${grp.id}`}
                            checked={checked}
                            onChange={(e) => {
                              if (grp.multiple) {
                                setChosenOpts((prev) =>
                                  e.target.checked
                                    ? [...prev, ch.id]
                                    : prev.filter((x) => x !== ch.id),
                                );
                              } else {
                                const groupChoiceIds = new Set(
                                  grp.choices.map((x) => x.id),
                                );
                                setChosenOpts((prev) => [
                                  ...prev.filter((x) => !groupChoiceIds.has(x)),
                                  ch.id,
                                ]);
                              }
                            }}
                          />
                          <span className="font-medium text-[var(--rm-ink)]">
                            {ch.label}
                          </span>
                        </span>
                        <span className="font-semibold tabular-nums text-[var(--rm-ink-muted)]">
                          {ch.priceDeltaXof > 0
                            ? `+${formatFcfa(ch.priceDeltaXof)}`
                            : t('common.included')}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Legacy Flat Options */}
            {selectedItem.options.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[var(--rm-ink)]">
                  {t('customer.optionsAndExtras')}
                </p>
                {selectedItem.options.map((opt) => (
                  <label
                    key={opt.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-[var(--rm-border)] text-xs cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={chosenOpts.includes(opt.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setChosenOpts((p) => [...p, opt.id]);
                          } else {
                            setChosenOpts((p) =>
                              p.filter((x) => x !== opt.id),
                            );
                          }
                        }}
                      />
                      <span className="font-medium text-[var(--rm-ink)]">
                        {opt.label}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums text-[var(--rm-ink-muted)]">
                      {opt.priceDeltaXof > 0
                        ? `+${formatFcfa(opt.priceDeltaXof)}`
                        : t('common.included')}
                    </span>
                  </label>
                ))}
              </div>
            )}

            <input
              type="text"
              placeholder={t('customer.specialInstructionPlaceholder')}
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
            />

            <button
              type="button"
              onClick={() =>
                addItemToCart(selectedItem, chosenOpts, itemNote, chosenPortion)
              }
              className="w-full h-12 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-sm font-bold cursor-pointer tabular-nums"
            >
              {t('customer.addToCartBtn', {
                amount: formatFcfa(modalBasePrice + selectedOptsDelta),
              })}
            </button>
          </div>
        </div>
        );
      })()}

      {/* Cart Checkout Bottom Sheet */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCartOpen(false)}
        >
          <div
            className="bg-[var(--rm-surface)] border border-[var(--rm-border)] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-[var(--rm-ink)]">
                {t('customer.yourOrderTitle', { table: data.table.label })}
              </h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setCartOpen(false)}
                className="p-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[var(--rm-border-subtle)]">
              {cart.map((c) => (
                <div
                  key={c.key}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--rm-ink)]">
                      {c.kind === 'COMBO'
                        ? `Formule · ${c.combo?.name}`
                        : c.portionLabel
                          ? `${c.item?.name} · ${c.portionLabel}`
                          : c.item?.name}
                    </p>
                    {c.optionsLabel && (
                      <p className="text-xs text-[var(--rm-ink-muted)]">
                        {c.optionsLabel}
                      </p>
                    )}
                    {c.notes && (
                      <p className="text-[11px] text-[var(--rm-ink-muted)] italic">
                        {t('common.note')} : {c.notes}
                      </p>
                    )}
                    <p className="text-xs font-bold text-[#FF8738] tabular-nums mt-0.5">
                      {formatFcfa((c.unitPriceXof + c.optionsDelta) * c.quantity)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={t('customer.decreaseQty')}
                      onClick={() => updateCartQty(c.key, -1)}
                      className="w-9 h-9 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-5 text-center text-sm font-bold text-[var(--rm-ink)] tabular-nums">
                      {c.quantity}
                    </span>
                    <button
                      type="button"
                      aria-label={t('customer.increaseQty')}
                      onClick={() => updateCartQty(c.key, 1)}
                      className="w-9 h-9 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('common.delete')}
                      onClick={() => removeCartEntry(c.key)}
                      className="w-8 h-9 rounded-lg text-[var(--rm-ink-muted)] hover:text-[#E05252] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2.5 pt-2">
              <input
                type="text"
                placeholder={t('customer.firstNamePlaceholder')}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
              />

              {data.restaurant.loyaltyEnabled !== false && (
                <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--rm-ink)]">
                    <Gift className="w-3.5 h-3.5 text-[#14B8A6]" />
                    <span>Programme de fidélité</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      placeholder="Téléphone (cumul / échange pts)"
                      value={customerPhone}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        setLoyaltyBalance(null);
                        setUseLoyaltyPoints(false);
                      }}
                      className="flex-1 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
                    />
                    <button
                      type="button"
                      disabled={checkingLoyalty}
                      onClick={handleLookupLoyalty}
                      className="px-3 py-2 rounded-lg bg-[#182333] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {checkingLoyalty ? '…' : 'Vérifier'}
                    </button>
                  </div>
                  {loyaltyBalance && loyaltyBalance.points > 0 && (
                    <label className="flex items-center justify-between text-xs pt-1 cursor-pointer">
                      <span className="text-[var(--rm-ink)]">
                        Utiliser {loyaltyBalance.points} pts (-
                        {formatFcfa(
                          loyaltyBalance.points * loyaltyBalance.xofPerPoint,
                        )}
                        )
                      </span>
                      <input
                        type="checkbox"
                        checked={useLoyaltyPoints}
                        onChange={(e) => setUseLoyaltyPoints(e.target.checked)}
                      />
                    </label>
                  )}
                </div>
              )}

              <div className="relative">
                <Tag className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Code promo (ex: BIENVENUE10)"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-mono"
                />
              </div>

              <textarea
                rows={2}
                placeholder={t('customer.kitchenCommentPlaceholder')}
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
              />
            </div>

            <div className="pt-2 border-t border-[var(--rm-border)] space-y-1">
              {loyaltyDiscountPreview > 0 && (
                <div className="flex items-center justify-between text-xs text-[#14B8A6] font-semibold">
                  <span>Remise fidélité ({redeemablePts} pts)</span>
                  <span className="tabular-nums">
                    -{formatFcfa(loyaltyDiscountPreview)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between text-base font-extrabold text-[var(--rm-ink)]">
                <span>{t('customer.totalToPay')}</span>
                <span className="tabular-nums">{formatFcfa(estimatedTotalXof)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting || Boolean(data.tableAssignmentRequired)}
              onClick={handleCheckout}
              className="w-full h-12 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {submitting
                ? t('customer.sendingToKitchen')
                : t('customer.confirmOrderBtn')}
            </button>
          </div>
        </div>
      )}

      {showReviewsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowReviewsModal(false)}
        >
          <div
            className="bg-[var(--rm-surface)] border border-[var(--rm-border)] rounded-t-3xl sm:rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
                  <span>Avis clients · {data.restaurant.name}</span>
                </h3>
                {data.ratingSummary && data.ratingSummary.total > 0 && (
                  <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 tabular-nums">
                    Global {data.ratingSummary.avgRating.toFixed(1)}/5 · Service{' '}
                    {data.ratingSummary.avgServiceRating.toFixed(1)}/5 ({data.ratingSummary.total} avis)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowReviewsModal(false)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowReviewsModal(false);
                  setShowServiceRating(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#FF8738] text-white text-xs font-bold cursor-pointer"
              >
                Laisser une note
              </button>
              {data.restaurant.slug && (
                <Link
                  to={`/avis/${encodeURIComponent(data.restaurant.slug)}`}
                  className="px-3.5 py-2 rounded-xl border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738]"
                >
                  Ouvrir la page d’avis complète
                </Link>
              )}
            </div>

            <div className="divide-y divide-[var(--rm-border-subtle)] border-t border-[var(--rm-border)]">
              {!data.recentReviews || data.recentReviews.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--rm-ink-muted)]">
                  Aucun avis publié pour le moment.
                </p>
              ) : (
                data.recentReviews.map((rev) => (
                  <div key={rev.id} className="py-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--rm-ink)]">
                        {rev.customerName || 'Client'}
                        {rev.waiterName ? ` · Serveur : ${rev.waiterName}` : ''}
                      </span>
                      <span className="font-extrabold text-[#FF8738] tabular-nums">
                        ★ {rev.rating}/5
                      </span>
                    </div>
                    {rev.comment && (
                      <p className="text-[var(--rm-ink)] leading-relaxed">
                        {rev.comment}
                      </p>
                    )}
                    {rev.reply && (
                      <p className="p-2 rounded-lg bg-[var(--rm-surface-muted)] text-[11px] text-[var(--rm-ink-muted)]">
                        <strong className="text-[#14B8A6]">Réponse : </strong>
                        {rev.reply}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showServiceRating && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
                  <span>Noter le service & laisser un avis</span>
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)]">
                  {data.restaurant.name} · {data.table.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowServiceRating(false)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ServiceRatingForm
              waiters={data.waiters || []}
              askCustomerName
              submitting={submittingRating}
              submitLabel="Envoyer mon évaluation"
              testIdPrefix="qr-service"
              onSubmit={handleSubmitServiceRating}
            />
          </div>
        </div>
      )}
    </div>
  );
}
