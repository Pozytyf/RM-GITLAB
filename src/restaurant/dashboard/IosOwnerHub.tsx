import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Briefcase,
  CalendarClock,
  ChefHat,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Package,
  QrCode,
  Search,
  Settings,
  Smartphone,
  Sparkles,
  Star,
  Stethoscope,
  UserCheck,
  Users,
  Utensils,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/providers/AuthProvider';
import { formatFcfa, getActiveIntlLocale } from '../../utils/format';
import {
  filterNavSectionsByPermission,
  type RestaurantNavIconKey,
} from '../restaurantMenuConfig';
import type { DashboardData, FinanceOverviewData } from './widgets/types';

const ICON_MAP: Record<
  RestaurantNavIconKey,
  React.ComponentType<{ className?: string }>
> = {
  dashboard: LayoutDashboard,
  pos: CreditCard,
  orders: ClipboardList,
  floor: LayoutGrid,
  kitchen: ChefHat,
  menu: Utensils,
  stocks: Package,
  reservations: CalendarClock,
  customers: UserCheck,
  reviews: Star,
  finance: BarChart3,
  management: Briefcase,
  staff: Users,
  subscription: Sparkles,
  settings: Settings,
  diagnostic: Stethoscope,
  qr: QrCode,
  plus: CreditCard,
};

const IOS_TILE_STYLE: Record<
  string,
  {
    bgClass: string;
    subtitle?: string;
  }
> = {
  '/app': {
    bgClass: 'bg-gradient-to-br from-[#334155] to-[#0F172A]',
  },
  '/app/pos': {
    bgClass: 'bg-gradient-to-br from-[#FF9F43] to-[#EE5A24]',
  },
  '/app/orders': {
    bgClass: 'bg-gradient-to-br from-[#38BDF8] to-[#2563EB]',
  },
  '/app/floor': {
    bgClass: 'bg-gradient-to-br from-[#2DD4BF] to-[#0D9488]',
  },
  '/app/kitchen': {
    bgClass: 'bg-gradient-to-br from-[#F87171] to-[#DC2626]',
  },
  '/app/menu': {
    bgClass: 'bg-gradient-to-br from-[#FBBF24] to-[#D97706]',
  },
  '/app/stocks': {
    bgClass: 'bg-gradient-to-br from-[#A78BFA] to-[#7C3AED]',
  },
  '/app/reservations': {
    bgClass: 'bg-gradient-to-br from-[#F472B6] to-[#DB2777]',
  },
  '/app/customers': {
    bgClass: 'bg-gradient-to-br from-[#34D399] to-[#059669]',
  },
  '/app/reviews': {
    bgClass: 'bg-gradient-to-br from-[#FACC15] to-[#CA8A04]',
  },
  '/app/finance': {
    bgClass: 'bg-gradient-to-br from-[#10B981] to-[#047857]',
  },
  '/app/staff': {
    bgClass: 'bg-gradient-to-br from-[#818CF8] to-[#4F46E5]',
  },
  '/app/subscription': {
    bgClass: 'bg-gradient-to-br from-[#22D3EE] to-[#0284C7]',
  },
  '/app/settings': {
    bgClass: 'bg-gradient-to-br from-[#94A3B8] to-[#475569]',
  },
  '/app/diagnostic': {
    bgClass: 'bg-gradient-to-br from-[#06B6D4] to-[#0E7490]',
  },
};

export function IosOwnerHub({
  data,
  finance,
  lastSyncedAt,
}: {
  data: DashboardData;
  finance: FinanceOverviewData | null;
  lastSyncedAt: string | null;
}) {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const canReadFinance = can('finance:read') || can('superadmin:all');
  const [query, setQuery] = useState('');

  const sections = useMemo(() => {
    const allowed = filterNavSectionsByPermission(can).map((section) => ({
      ...section,
      items: section.items.filter((item) => item.to !== '/app'),
    }));
    const q = query.trim().toLowerCase();
    return allowed
      .map((section) => ({
        ...section,
        items: q
          ? section.items.filter((item) =>
              t(item.labelKey).toLowerCase().includes(q),
            )
          : section.items,
      }))
      .filter((section) => section.items.length > 0);
  }, [can, query, t]);

  const getTileMeta = (
    to: string,
  ): { badge?: number | string; badgeTone?: string; caption?: string } => {
    switch (to) {
      case '/app/pos':
        return canReadFinance
          ? {
              caption: finance
                ? formatFcfa(finance.today.collectedXof)
                : formatFcfa(data.kpis.collectedXof),
            }
          : {};
      case '/app/orders':
        return {
          badge:
            data.kpis.pendingOrdersCount > 0
              ? data.kpis.pendingOrdersCount
              : undefined,
          badgeTone: 'bg-[#EF4444]',
          caption: t('uiMenus.iosHub.totalCaption', { count: data.kpis.ordersCount }),
        };
      case '/app/floor':
        return {
          badge:
            data.kpis.tablesOccupied > 0
              ? `${data.kpis.tablesOccupied}/${data.kpis.tablesTotal}`
              : undefined,
          badgeTone: 'bg-[#0D9488]',
          caption: t('uiMenus.iosHub.tablesCaption', { count: data.kpis.tablesTotal }),
        };
      case '/app/kitchen':
        return {
          badge:
            data.kpis.pendingOrdersCount > 0
              ? data.kpis.pendingOrdersCount
              : undefined,
          badgeTone: 'bg-[#FF8738]',
          caption: t('uiMenus.iosHub.kdsRealtime'),
        };
      case '/app/stocks':
        return {
          badge: data.lowStocks.length > 0 ? data.lowStocks.length : undefined,
          badgeTone: 'bg-[#E05252]',
          caption:
            data.lowStocks.length > 0
              ? t(
                  data.lowStocks.length > 1
                    ? 'uiMenus.iosHub.alertPlural'
                    : 'uiMenus.iosHub.alertSingular',
                  { count: data.lowStocks.length },
                )
              : t('uiMenus.iosHub.healthyStocks'),
        };
      case '/app/reservations':
        return {
          badge:
            data.kpis.tablesReserved > 0
              ? data.kpis.tablesReserved
              : undefined,
          badgeTone: 'bg-[#DB2777]',
          caption: t('uiMenus.iosHub.reservations'),
        };
      case '/app/reviews':
        return data.reviewSummary
          ? {
              caption: `${data.reviewSummary.avgServiceRating.toFixed(1)}★ (${data.reviewSummary.total})`,
            }
          : { caption: t('uiMenus.iosHub.satisfaction') };
      case '/app/finance':
        return {
          caption: formatFcfa(data.kpis.totalRevenueXof),
        };
      default:
        return {};
    }
  };

  return (
    <section
      data-testid="ios-owner-hub"
      className="rounded-[28px] border border-[var(--rm-border)] bg-gradient-to-b from-[var(--rm-surface)] to-[var(--rm-surface-muted)] p-5 sm:p-6 shadow-sm space-y-6"
    >
      {/* iOS Control Strip / Status Dock */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[var(--rm-border-subtle)]">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#14B8A6]">
            <span className="w-2 h-2 rounded-full bg-[#14B8A6] animate-pulse" />
            <span>
              {user?.restaurantName || 'Resto’MAX'} · {t('uiMenus.iosHub.controlPanel')}
            </span>
            {lastSyncedAt && (
              <span className="text-[var(--rm-ink-muted)] font-normal">
                · {t('uiMenus.iosHub.syncLabel')}{' '}
                {new Date(lastSyncedAt).toLocaleTimeString(getActiveIntlLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--rm-ink)]">
            {t('uiMenus.iosHub.hubTitle')}
          </h2>
          {(can('pos:use') || can('kitchen:read')) && (
            <div className="flex flex-wrap items-center gap-2 pt-1.5">
              {can('pos:use') && (
                <Link
                  to="/app/mobile/waiter"
                  data-testid="ios-hub-mobile-waiter"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-xs font-semibold text-[var(--rm-ink)] transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5 text-[#FF8738]" />
                  <span>{t('uiMenus.iosHub.waiterApp')}</span>
                </Link>
              )}
              {can('kitchen:read') && (
                <Link
                  to="/app/mobile/kitchen"
                  data-testid="ios-hub-tablet-kds"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#14B8A6] text-xs font-semibold text-[var(--rm-ink)] transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#14B8A6]" />
                  <span>{t('uiMenus.iosHub.tabletKds')}</span>
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Quick iOS Metric Capsules */}
          <div className="flex items-center gap-4 px-4 py-2 rounded-2xl bg-[var(--rm-surface)] border border-[var(--rm-border)] text-xs tabular-nums">
            {canReadFinance && (
              <>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-[var(--rm-ink-muted)] block">
                    {t('uiMenus.iosHub.collectedCa')}
                  </span>
                  <span className="font-extrabold text-[var(--rm-ink)]">
                    {formatFcfa(
                      finance ? finance.today.collectedXof : data.kpis.collectedXof,
                    )}
                  </span>
                </div>
                <div className="w-px h-6 bg-[var(--rm-border)]" />
              </>
            )}
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[var(--rm-ink-muted)] block">
                {t('uiMenus.iosHub.inProgress')}
              </span>
              <span className="font-extrabold text-[#FF8738]">
                {t('uiMenus.iosHub.ordersShort', { count: data.kpis.pendingOrdersCount })}
              </span>
            </div>
            <div className="w-px h-6 bg-[var(--rm-border)]" />
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[var(--rm-ink-muted)] block">
                {t('uiMenus.iosHub.floor')}
              </span>
              <span className="font-extrabold text-[#14B8A6]">
                {data.kpis.tablesOccupied}/{data.kpis.tablesTotal}
              </span>
            </div>
          </div>

          {/* Spotlight-style Search */}
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('uiMenus.iosHub.searchModule')}
              data-testid="ios-hub-search"
              className="w-full pl-8 pr-3 py-2 rounded-2xl bg-[var(--rm-surface)] border border-[var(--rm-border)] text-xs text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] focus:outline-none focus:border-[#FF8738]"
            />
          </div>
        </div>
      </div>

      {/* Grouped iOS "Pavés" Containers */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {sections.map((section) => (
          <div
            key={section.id}
            data-testid={`ios-pave-${section.id}`}
            className="rounded-[24px] bg-[var(--rm-surface)] border border-[var(--rm-border)] p-4 sm:p-5 flex flex-col gap-4 shadow-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
                {t(section.titleKey)}
              </h3>
              <span className="text-[11px] font-semibold text-[var(--rm-ink-muted)] tabular-nums">
                {section.items.length}
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-3 gap-3.5">
              {section.items.map((item) => {
                const Icon = ICON_MAP[item.icon] || LayoutDashboard;
                const style = IOS_TILE_STYLE[item.to] || {
                  bgClass: 'bg-gradient-to-br from-[#64748B] to-[#334155]',
                };
                const meta = getTileMeta(item.to);
                const label = t(item.labelKey);

                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    data-testid={`ios-tile-${item.icon}`}
                    className="group flex flex-col items-center text-center gap-2 p-2 rounded-2xl hover:bg-[var(--rm-surface-muted)] transition-all active:scale-[0.97]"
                  >
                    <div className="relative">
                      <div
                        className={`w-14 h-14 rounded-[18px] ${style.bgClass} text-white shadow-md flex items-center justify-center group-hover:-translate-y-0.5 group-hover:shadow-lg transition-all duration-200`}
                      >
                        <Icon className="w-6 h-6 stroke-[2.1]" />
                      </div>
                      {meta.badge !== undefined && (
                        <span
                          className={`absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1.5 rounded-full ${meta.badgeTone || 'bg-[#EF4444]'} text-white text-[10px] font-extrabold flex items-center justify-center shadow-sm ring-2 ring-[var(--rm-surface)] tabular-nums`}
                        >
                          {meta.badge}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 w-full">
                      <p className="text-[12px] font-semibold text-[var(--rm-ink)] leading-tight truncate">
                        {label}
                      </p>
                      {meta.caption && (
                        <p className="text-[10px] text-[var(--rm-ink-muted)] truncate mt-0.5 tabular-nums">
                          {meta.caption}
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
