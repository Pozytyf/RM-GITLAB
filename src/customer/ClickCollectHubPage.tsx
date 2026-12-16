import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  MapPin,
  Moon,
  Search,
  ShoppingBag,
  Star,
  Store,
  Sun,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRestaurantTheme } from '../app/hooks/useRestaurantTheme';
import { apiFetch } from '../services/api';
import { BrandLogo } from '../components/BrandLogo';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { RestaurantLogoAvatar } from '../components/RestaurantLogoAvatar';
import { formatFcfa } from '../utils/format';
import type { PublicStorefrontRestaurant } from '../types';

export function ClickCollectHubPage() {
  const { t } = useTranslation();
  const { theme, toggleTheme } = useRestaurantTheme();
  const [searchParams] = useSearchParams();
  const [restaurants, setRestaurants] = useState<PublicStorefrontRestaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'DELIVERY' | 'PICKUP'>(
    searchParams.get('mode') === 'delivery' ? 'DELIVERY' : 'ALL',
  );

  useEffect(() => {
    const mode = searchParams.get('mode');
    if (mode === 'delivery') {
      setChannelFilter('DELIVERY');
    } else if (mode === 'pickup') {
      setChannelFilter('PICKUP');
    }
  }, [searchParams]);

  useEffect(() => {
    setLoading(true);
    apiFetch<{ restaurants: PublicStorefrontRestaurant[] }>(
      '/api/public/storefronts',
    )
      .then((res) => {
        setRestaurants(res.restaurants || []);
        setError(null);
      })
      .catch((err) => {
        setError(
          err instanceof Error
            ? err.message
            : 'Impossible de charger les restaurants disponibles.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return restaurants.filter((r) => {
      if (channelFilter === 'DELIVERY' && !r.deliveryEnabled) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.city.toLowerCase().includes(q) ||
        r.address.toLowerCase().includes(q)
      );
    });
  }, [restaurants, search, channelFilter]);

  return (
    <div
      data-testid="click-collect-hub-page"
      className="min-h-screen bg-[var(--rm-canvas)] text-[var(--rm-ink)] transition-colors"
    >
      <header className="sticky top-0 z-30 bg-[#182333] dark:bg-[#0F172A] border-b border-white/10 text-white px-4 py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('uiMenus.storefrontMenu.home')}</span>
            </Link>
            <div className="hidden sm:block">
              <BrandLogo theme="dark" />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t('uiMenus.storefrontMenu.toggleTheme')}
              className="p-2 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#FF8738]" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <LanguageSwitcher variant="dark" />
            <Link
              to="/?reserver=1"
              className="hidden sm:inline-flex px-3 py-1.5 rounded-lg border border-white/20 hover:bg-white/10 text-xs font-semibold whitespace-nowrap"
            >
              {t('uiMenus.storefrontMenu.reserveTable')}
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        <section className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-wider text-[#FF8738] flex items-center gap-1.5">
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Click & Collect & Livraison géolocalisée</span>
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--rm-ink)] tracking-tight">
              Choisissez votre restaurant pour commander
            </h1>
            <p className="text-sm text-[var(--rm-ink-muted)] leading-relaxed">
              Parcourez les établissements partenaires ouverts à la commande en ligne,
              accédez à leur carte complète et faites-vous livrer directement à votre
              adresse Google Maps ou retirez votre commande sans attente.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 w-full lg:w-auto">
            <div className="relative flex-1 sm:w-72">
              <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                data-testid="storefront-search-input"
                placeholder="Rechercher un restaurant ou quartier…"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm text-[var(--rm-ink)]"
              />
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'ALL', label: t('uiMenus.storefrontMenu.filterAll') },
                { id: 'DELIVERY', label: t('uiMenus.storefrontMenu.filterDelivery') },
                { id: 'PICKUP', label: t('uiMenus.storefrontMenu.filterPickup') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChannelFilter(tab.id)}
                data-testid={`storefront-filter-${tab.id.toLowerCase()}`}
                className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  channelFilter === tab.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'bg-[var(--rm-surface)] border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:border-[#FF8738]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <p className="text-xs font-semibold text-[var(--rm-ink-muted)] tabular-nums">
            {filtered.length}{' '}
            {filtered.length > 1 ? 'établissements disponibles' : 'établissement disponible'}
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-64 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] animate-pulse p-6"
              />
            ))}
          </div>
        ) : error ? (
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-8 text-center space-y-3">
            <UtensilsCrossed className="w-8 h-8 text-[#E05252] mx-auto" />
            <p className="text-sm font-semibold text-[var(--rm-ink)]">{error}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-10 text-center space-y-2">
            <Store className="w-8 h-8 text-[var(--rm-ink-muted)] mx-auto" />
            <h2 className="text-base font-bold text-[var(--rm-ink)]">
              Aucun restaurant ne correspond à votre recherche
            </h2>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              Essayez un autre nom d’établissement ou réinitialisez les filtres.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((resto) => {
              const baseFee = Number(resto.deliveryBaseFeeXof ?? 1000);
              const perKmFee = Number(resto.deliveryPerKmXof ?? 300);

              return (
                <article
                  key={resto.id}
                  data-testid={`storefront-card-${resto.slug}`}
                  className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-5 flex flex-col justify-between gap-5 hover:border-[#FF8738]/70 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <RestaurantLogoAvatar
                          logoUrl={resto.logoUrl}
                          name={resto.name}
                          sizeClass="w-11 h-11"
                          roundedClass="rounded-xl"
                          textClass="text-sm"
                          testId={`storefront-hub-logo-${resto.slug}`}
                        />
                        <div className="min-w-0">
                          <h2 className="text-lg font-extrabold text-[var(--rm-ink)] truncate">
                            {resto.name}
                          </h2>
                          <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                            <span className="truncate">
                              {[resto.address, resto.city].filter(Boolean).join(' · ') ||
                                'Côte d’Ivoire'}
                            </span>
                          </p>
                        </div>
                      </div>
                      {resto.reviewsCount > 0 && (
                        <div className="shrink-0 text-right tabular-nums">
                          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#FF8738]">
                            <Star className="w-3.5 h-3.5 fill-[#FF8738]" />
                            {resto.avgRating.toFixed(1)}
                          </span>
                          <p className="text-[10px] text-[var(--rm-ink-muted)]">
                            {resto.reviewsCount} avis
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[var(--rm-border-subtle)] space-y-1.5 text-xs text-[var(--rm-ink-muted)]">
                      {resto.openingHours && (
                        <p className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                          <span>{resto.openingHours}</span>
                        </p>
                      )}
                      <p className="flex items-center gap-1.5">
                        <UtensilsCrossed className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                        <span className="tabular-nums">
                          {resto.itemsCount} plats & boissons au menu
                        </span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        {resto.deliveryEnabled ? (
                          <>
                            <Truck className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                            <span className="tabular-nums">
                              Livraison selon distance · Base {formatFcfa(baseFee)} +{' '}
                              {formatFcfa(perKmFee)}/km
                            </span>
                          </>
                        ) : (
                          <>
                            <Store className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                            <span>Retrait Click & Collect sur place</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 pt-2">
                    <Link
                      to={
                        channelFilter === 'DELIVERY' && resto.deliveryEnabled
                          ? `/c/${encodeURIComponent(resto.slug)}?mode=delivery`
                          : `/c/${encodeURIComponent(resto.slug)}`
                      }
                      data-testid={`choose-restaurant-menu-${resto.slug}`}
                      className={`w-full h-11 rounded-xl text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                        channelFilter === 'DELIVERY' && resto.deliveryEnabled
                          ? 'bg-[#0D9488] hover:bg-[#0F766E]'
                          : 'bg-[#FF8738] hover:bg-[#F07322]'
                      }`}
                    >
                      {channelFilter === 'DELIVERY' && resto.deliveryEnabled ? (
                        <Truck className="w-4 h-4" />
                      ) : (
                        <ShoppingBag className="w-4 h-4" />
                      )}
                      <span>
                        {channelFilter === 'DELIVERY' && resto.deliveryEnabled
                          ? 'Commander à livrer · Menu'
                          : 'Accéder au menu & commander'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                    {resto.deliveryEnabled && channelFilter !== 'DELIVERY' && (
                      <Link
                        to={`/c/${encodeURIComponent(resto.slug)}?mode=delivery`}
                        data-testid={`choose-restaurant-delivery-${resto.slug}`}
                        className="w-full h-10 rounded-xl border border-[var(--rm-border)] hover:border-[#14B8A6] text-[var(--rm-ink)] text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Truck className="w-3.5 h-3.5 text-[#14B8A6]" />
                        <span>Livraison Google Maps</span>
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
