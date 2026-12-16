import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  MapPin,
  Moon,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRestaurantTheme } from '../app/hooks/useRestaurantTheme';
import { apiFetch } from '../services/api';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { RestaurantLogoAvatar } from '../components/RestaurantLogoAvatar';
import { useToast } from '../components/Toast';
import type { GoogleMapsLocationValue } from './GoogleMapsDeliveryPicker';
import type { ServiceRatingPayload } from './ServiceRatingForm';
import type { DeliveryQuoteResult, MenuCombo, MenuPortion } from '../types';
import { normalizeSearchText } from '../utils/format';
import {
  buildQuoteKey,
  computeOptionsSummaryAndDelta,
  type CartEntry,
  type DeliveryQuoteState,
  type StorefrontMenuItem,
  type StorefrontPayload,
} from './storefront/storefrontTypes';
import { StorefrontCatalogSection } from './storefront/StorefrontCatalogSection';
import { StorefrontItemOptionsModal } from './storefront/StorefrontItemOptionsModal';
import { StorefrontCheckoutPanel } from './storefront/StorefrontCheckoutPanel';
import { StorefrontReviewsModal } from './storefront/StorefrontReviewsModal';

export function StorefrontPage() {
  const { t } = useTranslation();
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useRestaurantTheme();
  const { notify } = useToast();

  const [data, setData] = useState<StorefrontPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [orderType, setOrderType] = useState<'CLICK_COLLECT' | 'DELIVERY'>(
    searchParams.get('mode') === 'delivery' ? 'DELIVERY' : 'CLICK_COLLECT',
  );
  const [activeCat, setActiveCat] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [selectedItem, setSelectedItem] = useState<StorefrontMenuItem | null>(
    null,
  );
  const [selectedPortionId, setSelectedPortionId] = useState<string | null>(
    null,
  );
  const [chosenOpts, setChosenOpts] = useState<string[]>([]);
  const [itemNote, setItemNote] = useState('');

  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [scheduledSlot, setScheduledSlot] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [deliveryLocation, setDeliveryLocation] =
    useState<GoogleMapsLocationValue>({
      address: '',
      lat: null,
      lng: null,
      placeId: '',
    });
  const [promoCode, setPromoCode] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [quotaExceededGlobal, setQuotaExceededGlobal] = useState(false);
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuoteState>({
    loading: false,
    data: null,
    error: null,
  });
  const lastQuoteKeyRef = useRef('');
  const failedQuoteKeyRef = useRef('');

  const [loyaltyBalance, setLoyaltyBalance] = useState<{
    points: number;
    xofPerPoint: number;
  } | null>(null);
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState(false);
  const [checkingLoyalty, setCheckingLoyalty] = useState(false);

  const [payNow, setPayNow] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<
    'WAVE' | 'ORANGE_MONEY' | 'MTN_MOMO' | 'CARD'
  >('WAVE');
  const [submitting, setSubmitting] = useState(false);
  const [showServiceRating, setShowServiceRating] = useState(false);
  const [showReviewsModal, setShowReviewsModal] = useState(false);
  const [submittingRating, setSubmittingRating] = useState(false);
  // Idempotency keys are high-entropy client secrets; never use short Math.random fragments.
  const checkoutKeyRef = useRef(`web-${globalThis.crypto.randomUUID()}`);
  const refreshCheckoutKey = () => {
    checkoutKeyRef.current = `web-${globalThis.crypto.randomUUID()}`;
  };

  useEffect(() => {
    const onQuota = () => setQuotaExceededGlobal(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    apiFetch<StorefrontPayload>(`/api/public/store/${encodeURIComponent(slug)}`)
      .then((res) => {
        setData(res);
        setScheduledSlot(
          res.restaurant.pickupSlots[0] || 'Dès que possible (20 min)',
        );
        setSelectedZoneId('');
        if (
          searchParams.get('mode') === 'delivery' &&
          res.restaurant.deliveryEnabled
        ) {
          setOrderType('DELIVERY');
        } else if (!res.restaurant.deliveryEnabled) {
          setOrderType('CLICK_COLLECT');
        }
        setError(null);
      })
      .catch((err) => {
        setError(
          err instanceof Error
            ? err.message
            : 'Boutique en ligne indisponible.',
        );
      })
      .finally(() => setLoading(false));
  }, [slug, searchParams]);

  const handleSubmitServiceRating = async (payload: ServiceRatingPayload) => {
    if (!slug || submittingRating) return;
    setSubmittingRating(true);
    try {
      const res = await apiFetch<{
        review?: NonNullable<StorefrontPayload['recentReviews']>[number];
        ratingSummary: NonNullable<StorefrontPayload['ratingSummary']>;
      }>(`/api/public/store/${encodeURIComponent(slug)}/service-rating`, {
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
      notify('Merci ! Votre avis a bien été enregistré.', 'success');
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer votre avis.',
        'error',
      );
    } finally {
      setSubmittingRating(false);
    }
  };

  const openItemModal = (it: StorefrontMenuItem) => {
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
    item: StorefrontMenuItem,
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
    notify(`${displayName} ajouté au panier.`, 'success');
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

  const selectedZone = useMemo(
    () =>
      data?.restaurant.deliveryZones.find((z) => z.id === selectedZoneId) ||
      null,
    [data, selectedZoneId],
  );

  const selectedOptsDelta = useMemo(() => {
    if (!selectedItem) return 0;
    return computeOptionsSummaryAndDelta(selectedItem, chosenOpts).delta;
  }, [selectedItem, chosenOpts]);

  const requestDeliveryQuote = useCallback(
    async (force = false) => {
      if (
        !slug ||
        orderType !== 'DELIVERY' ||
        !data?.restaurant.deliveryEnabled
      ) {
        return;
      }
      const cleanAddress = deliveryLocation.address.trim();
      const hasCoords =
        deliveryLocation.lat !== null && deliveryLocation.lng !== null;
      const hasPlaceId = deliveryLocation.placeId.trim().length > 0;
      if (!hasCoords && !hasPlaceId && cleanAddress.length < 5) {
        setDeliveryQuote({ loading: false, data: null, error: null });
        return;
      }

      const quoteKey = buildQuoteKey({
        slug,
        lat: deliveryLocation.lat,
        lng: deliveryLocation.lng,
        placeId: deliveryLocation.placeId,
        address: cleanAddress,
        zoneId: selectedZoneId,
      });

      if (
        !force &&
        (lastQuoteKeyRef.current === quoteKey ||
          failedQuoteKeyRef.current === quoteKey)
      ) {
        return;
      }

      setDeliveryQuote((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await apiFetch<DeliveryQuoteResult>(
          `/api/public/store/${encodeURIComponent(slug)}/delivery-quote`,
          {
            method: 'POST',
            body: JSON.stringify({
              deliveryAddress: cleanAddress || undefined,
              deliveryLat: hasCoords ? deliveryLocation.lat : undefined,
              deliveryLng: hasCoords ? deliveryLocation.lng : undefined,
              deliveryPlaceId: hasPlaceId
                ? deliveryLocation.placeId
                : undefined,
              deliveryZoneId: selectedZoneId || undefined,
            }),
          },
        );
        lastQuoteKeyRef.current = quoteKey;
        failedQuoteKeyRef.current = '';
        if (res.quotaExceeded && !quotaExceededGlobal) {
          window.dispatchEvent(
            new CustomEvent('gmp-quota-exceeded', {
              detail: { message: 'Quota Google Maps Routes dépassé.' },
            }),
          );
        }
        setDeliveryQuote({ loading: false, data: res, error: null });
      } catch (err) {
        failedQuoteKeyRef.current = quoteKey;
        setDeliveryQuote({
          loading: false,
          data: null,
          error:
            err instanceof Error
              ? err.message
              : 'Impossible de calculer la distance de livraison.',
        });
      }
    },
    [
      slug,
      orderType,
      data?.restaurant.deliveryEnabled,
      deliveryLocation.address,
      deliveryLocation.lat,
      deliveryLocation.lng,
      deliveryLocation.placeId,
      selectedZoneId,
      quotaExceededGlobal,
    ],
  );

  useEffect(() => {
    if (orderType !== 'DELIVERY') {
      setDeliveryQuote({ loading: false, data: null, error: null });
      return;
    }
    const cleanAddress = deliveryLocation.address.trim();
    const hasCoords =
      deliveryLocation.lat !== null && deliveryLocation.lng !== null;
    const hasPlaceId = deliveryLocation.placeId.trim().length > 0;
    if (!hasCoords && !hasPlaceId && cleanAddress.length < 5) {
      setDeliveryQuote({ loading: false, data: null, error: null });
      return;
    }
    const timer = setTimeout(() => {
      void requestDeliveryQuote(false);
    }, 450);
    return () => clearTimeout(timer);
  }, [
    orderType,
    deliveryLocation.address,
    deliveryLocation.lat,
    deliveryLocation.lng,
    deliveryLocation.placeId,
    selectedZoneId,
    requestDeliveryQuote,
  ]);

  const totalCount = cart.reduce((a, c) => a + c.quantity, 0);
  const grossFoodXof = cart.reduce(
    (a, c) => a + (c.unitPriceXof + c.optionsDelta) * c.quantity,
    0,
  );
  const baseDeliveryFee = Number(data?.restaurant.deliveryBaseFeeXof ?? 1000);
  const perKmDeliveryFee = Number(data?.restaurant.deliveryPerKmXof ?? 300);
  const deliveryFeeXof =
    orderType === 'DELIVERY'
      ? deliveryQuote.data
        ? deliveryQuote.data.deliveryFeeXof
        : selectedZone
          ? Number(selectedZone.feeXof || 0)
          : baseDeliveryFee
      : 0;
  const redeemablePts =
    useLoyaltyPoints && loyaltyBalance && loyaltyBalance.points > 0
      ? Math.min(
          loyaltyBalance.points,
          Math.floor(grossFoodXof / Math.max(1, loyaltyBalance.xofPerPoint)),
        )
      : 0;
  const loyaltyDiscountPreview =
    redeemablePts * (loyaltyBalance?.xofPerPoint || 25);
  const estimatedTotalXof =
    Math.max(0, grossFoodXof - loyaltyDiscountPreview) + deliveryFeeXof;

  const handleLookupLoyalty = async () => {
    if (!slug || customerPhone.trim().length < 6) {
      notify('Entrez votre numéro de téléphone (6 chiffres min.).', 'error');
      return;
    }
    setCheckingLoyalty(true);
    try {
      const res = await apiFetch<{
        xofPerPoint: number;
        customer: { loyaltyPoints: number } | null;
      }>(
        `/api/public/store/${encodeURIComponent(slug)}/loyalty?phone=${encodeURIComponent(
          customerPhone.trim(),
        )}`,
      );
      setLoyaltyBalance({
        points: res.customer?.loyaltyPoints || 0,
        xofPerPoint: res.xofPerPoint,
      });
      notify(
        res.customer
          ? `${res.customer.loyaltyPoints} pts disponibles !`
          : 'Nouveau numéro : cumul automatique après paiement.',
        'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur fidélité.', 'error');
    } finally {
      setCheckingLoyalty(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug || !data || cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const itemEntries = cart.filter((c) => c.kind === 'ITEM' && c.item);
      const comboEntries = cart.filter((c) => c.kind === 'COMBO' && c.combo);
      const res = await apiFetch<{
        order: { id: string; trackingToken: string };
        checkoutUrl?: string | null;
      }>(`/api/public/store/${encodeURIComponent(slug)}/orders`, {
        method: 'POST',
        body: JSON.stringify({
          orderType,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim() || undefined,
          scheduledSlot:
            orderType === 'CLICK_COLLECT' ? scheduledSlot : undefined,
          deliveryZoneId:
            orderType === 'DELIVERY' && selectedZoneId
              ? selectedZoneId
              : undefined,
          deliveryAddress:
            orderType === 'DELIVERY'
              ? deliveryLocation.address.trim()
              : undefined,
          deliveryLat:
            orderType === 'DELIVERY'
              ? (deliveryLocation.lat ?? deliveryQuote.data?.resolvedLat ?? null)
              : undefined,
          deliveryLng:
            orderType === 'DELIVERY'
              ? (deliveryLocation.lng ?? deliveryQuote.data?.resolvedLng ?? null)
              : undefined,
          deliveryPlaceId:
            orderType === 'DELIVERY' && deliveryLocation.placeId
              ? deliveryLocation.placeId
              : undefined,
          pricingMode: orderType === 'DELIVERY' ? 'DISTANCE' : undefined,
          promoCode: promoCode.trim() || undefined,
          loyaltyPointsToUse: redeemablePts > 0 ? redeemablePts : undefined,
          notes: orderNotes.trim(),
          payNow,
          paymentMethod: payNow ? paymentMethod : undefined,
          paymentPhone: payNow ? customerPhone.trim() : undefined,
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
      });
      setCart([]);
      refreshCheckoutKey();
      setCartOpen(false);
      if (res.checkoutUrl && res.checkoutUrl.startsWith('https://')) {
        window.location.assign(res.checkoutUrl);
        return;
      }
      navigate(`/c/${encodeURIComponent(slug)}/suivi/${res.order.id}#token=${encodeURIComponent(res.order.trackingToken)}`);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’envoyer la commande.',
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--rm-canvas)] flex items-center justify-center p-6 text-sm text-[var(--rm-ink-muted)]">
        Chargement de la vitrine…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[var(--rm-canvas)] flex items-center justify-center p-6">
        <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-7 text-center space-y-3">
          <UtensilsCrossed className="w-8 h-8 text-[#E05252] mx-auto" />
          <h1 className="text-lg font-bold text-[var(--rm-ink)]">
            Vitrine indisponible
          </h1>
          <p className="text-sm text-[var(--rm-ink-muted)]">{error}</p>
          <Link
            to="/"
            className="inline-flex px-4 py-2 rounded-xl bg-[#182333] text-white text-xs font-semibold"
          >
            Retour à l’accueil
          </Link>
        </div>
      </div>
    );
  }

  const query = normalizeSearchText(searchQuery);
  const visibleItems = data.items.filter((it) => {
    const matchesCat = activeCat === 'ALL' || it.categoryId === activeCat;
    const matchesQuery =
      !query ||
      normalizeSearchText(it.name).includes(query) ||
      normalizeSearchText(it.description).includes(query);
    return matchesCat && matchesQuery;
  });

  return (
    <div className="min-h-screen bg-[var(--rm-canvas)] text-[var(--rm-ink)] pb-24 transition-colors">
      <header className="sticky top-0 z-30 bg-[#182333] dark:bg-[#0F172A] border-b border-white/10 text-white px-4 py-3.5 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <RestaurantLogoAvatar
              logoUrl={data.restaurant.logoUrl}
              name={data.restaurant.name}
              sizeClass="w-10 h-10"
              roundedClass="rounded-xl"
              textClass="text-xs"
              fallbackClassName="bg-[#223044] text-[#FF8738] border border-white/15"
              testId="storefront-restaurant-logo"
            />
            <div className="min-w-0">
              <h1 className="text-base font-extrabold truncate">
                {data.restaurant.name}
              </h1>
              <p className="text-xs text-slate-300 truncate flex items-center gap-2">
                <MapPin className="w-3 h-3 text-[#FF8738] shrink-0" />
                <span>
                  {data.restaurant.address || data.restaurant.city} ·{' '}
                  {data.restaurant.openingHours}
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/commander"
              data-testid="switch-restaurant-btn"
              className="px-2.5 py-1.5 rounded-lg border border-white/20 hover:bg-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#FF8738]" />
              <span className="hidden sm:inline">
                {t('uiMenus.storefrontMenu.switchRestaurant')}
              </span>
              <span className="sm:hidden">
                {t('uiMenus.storefrontMenu.restaurantsShort')}
              </span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 cursor-pointer"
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

      <StorefrontCatalogSection
        data={data}
        orderType={orderType}
        onChangeOrderType={setOrderType}
        baseDeliveryFee={baseDeliveryFee}
        perKmDeliveryFee={perKmDeliveryFee}
        activeCat={activeCat}
        onChangeCat={setActiveCat}
        searchQuery={searchQuery}
        onChangeSearchQuery={setSearchQuery}
        visibleItems={visibleItems}
        onAddCombo={addComboToCart}
        onOpenItemModal={openItemModal}
        onQuickAddItem={(item) => addItemToCart(item, [], '', null)}
        onOpenReviews={() => setShowReviewsModal(true)}
        onOpenServiceRating={() => setShowServiceRating(true)}
        totalCount={totalCount}
        estimatedTotalXof={estimatedTotalXof}
        onOpenCart={() => setCartOpen(true)}
      />

      {selectedItem && (
        <StorefrontItemOptionsModal
          selectedItem={selectedItem}
          selectedPortionId={selectedPortionId}
          onChangePortionId={setSelectedPortionId}
          chosenOpts={chosenOpts}
          onChangeChosenOpts={setChosenOpts}
          itemNote={itemNote}
          onChangeItemNote={setItemNote}
          selectedOptsDelta={selectedOptsDelta}
          onClose={() => setSelectedItem(null)}
          onAdd={addItemToCart}
        />
      )}

      {cartOpen && (
        <StorefrontCheckoutPanel
          restaurant={data.restaurant}
          orderType={orderType}
          cart={cart}
          onDecrementCart={(key) => {
            refreshCheckoutKey();
            setCart((prev) =>
              prev
                .map((x) =>
                  x.key === key ? { ...x, quantity: x.quantity - 1 } : x,
                )
                .filter((x) => x.quantity > 0),
            );
          }}
          onIncrementCart={(key) => {
            refreshCheckoutKey();
            setCart((prev) =>
              prev.map((x) =>
                x.key === key ? { ...x, quantity: x.quantity + 1 } : x,
              ),
            );
          }}
          onRemoveCart={(key) => {
            refreshCheckoutKey();
            setCart((prev) => prev.filter((x) => x.key !== key));
          }}
          customerName={customerName}
          onChangeCustomerName={setCustomerName}
          customerPhone={customerPhone}
          onChangeCustomerPhone={(value) => {
            setCustomerPhone(value);
            setLoyaltyBalance(null);
            setUseLoyaltyPoints(false);
          }}
          customerEmail={customerEmail}
          onChangeCustomerEmail={setCustomerEmail}
          scheduledSlot={scheduledSlot}
          onChangeScheduledSlot={setScheduledSlot}
          selectedZoneId={selectedZoneId}
          onChangeSelectedZoneId={setSelectedZoneId}
          selectedZone={selectedZone}
          deliveryLocation={deliveryLocation}
          onChangeDeliveryLocation={setDeliveryLocation}
          quotaExceededGlobal={quotaExceededGlobal}
          deliveryQuote={deliveryQuote}
          onRefreshDeliveryQuote={() => void requestDeliveryQuote(true)}
          baseDeliveryFee={baseDeliveryFee}
          perKmDeliveryFee={perKmDeliveryFee}
          promoCode={promoCode}
          onChangePromoCode={setPromoCode}
          loyaltyBalance={loyaltyBalance}
          useLoyaltyPoints={useLoyaltyPoints}
          onChangeUseLoyaltyPoints={setUseLoyaltyPoints}
          checkingLoyalty={checkingLoyalty}
          onLookupLoyalty={handleLookupLoyalty}
          orderNotes={orderNotes}
          onChangeOrderNotes={setOrderNotes}
          payNow={payNow}
          onChangePayNow={setPayNow}
          paymentMethod={paymentMethod}
          onChangePaymentMethod={setPaymentMethod}
          deliveryFeeXof={deliveryFeeXof}
          loyaltyDiscountPreview={loyaltyDiscountPreview}
          estimatedTotalXof={estimatedTotalXof}
          submitting={submitting}
          onClose={() => setCartOpen(false)}
          onSubmit={handleSubmitOrder}
        />
      )}

      <StorefrontReviewsModal
        restaurantName={data.restaurant.name}
        restaurantSlug={data.restaurant.slug}
        ratingSummary={data.ratingSummary}
        recentReviews={data.recentReviews}
        waiters={data.waiters || []}
        showReviewsModal={showReviewsModal}
        showServiceRating={showServiceRating}
        submittingRating={submittingRating}
        onCloseReviewsModal={() => setShowReviewsModal(false)}
        onSwitchToRateService={() => {
          setShowReviewsModal(false);
          setShowServiceRating(true);
        }}
        onCloseServiceRating={() => setShowServiceRating(false)}
        onSubmitServiceRating={handleSubmitServiceRating}
      />
    </div>
  );
}
