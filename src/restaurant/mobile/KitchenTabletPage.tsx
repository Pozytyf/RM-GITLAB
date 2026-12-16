import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  Flame,
  Maximize2,
  Minimize2,
  Moon,
  Printer,
  RefreshCw,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/providers/AuthProvider';
import { useRestaurantTheme } from '../../app/hooks/useRestaurantTheme';
import { useWebSocketRoom } from '../../hooks/useWebSocket';
import { apiFetch } from '../../services/api';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import {
  DownloadAppButton,
  MobilePwaContextMenu,
} from '../../components/MobilePwaInstallPrompt';
import {
  countKdsStatuses,
  filterKdsOrders,
  getElapsedMinutes,
  getPrepTimeTier,
  type KdsStationFilter,
  type KdsStatusFilter,
} from '../kitchen/kdsGrouping';
import { formatTimeFr, getOrderStatusLabel } from '../../utils/format';
import { executeThermalPrint } from '../../utils/thermalPrint';
import type { Order, OrderItem, OrderStatus } from '../../types';

const KDS_SOUND_STORAGE_KEY = 'restomax_kds_sound_v1';

function playKdsChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.11;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.11, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  } catch {
    // Ignore autoplay restriction
  }
}

export function KitchenTabletPage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { theme, toggleTheme } = useRestaurantTheme();
  const canKitchenWrite = can('kitchen:write') || can('kitchen:write:KITCHEN');
  const canBarWrite = can('kitchen:write') || can('kitchen:write:BAR');
  const stationOptions = [
    ...(canKitchenWrite || canBarWrite
      ? []
      : [{ id: 'ALL' as const, label: t('uiMenus.kitchenTablet.stationAll') }]),
    ...(canKitchenWrite
      ? [{ id: 'KITCHEN' as const, label: t('uiMenus.kitchenTablet.stationKitchen') }]
      : []),
    ...(canBarWrite
      ? [{ id: 'BAR' as const, label: t('uiMenus.kitchenTablet.stationBar') }]
      : []),
    ...(!canKitchenWrite && !canBarWrite
      ? [
          { id: 'KITCHEN' as const, label: t('uiMenus.kitchenTablet.stationKitchen') },
          { id: 'BAR' as const, label: t('uiMenus.kitchenTablet.stationBar') },
        ]
      : []),
    ...(canKitchenWrite && canBarWrite
      ? [{ id: 'ALL' as const, label: t('uiMenus.kitchenTablet.stationAll') }]
      : []),
  ];
  const { notify } = useToast();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [stationFilter, setStationFilter] = useState<KdsStationFilter>(() =>
    canKitchenWrite && canBarWrite
      ? 'ALL'
      : canKitchenWrite
        ? 'KITCHEN'
        : canBarWrite
          ? 'BAR'
          : 'ALL',
  );
  const [statusFilter, setStatusFilter] = useState<KdsStatusFilter>('ALL');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(KDS_SOUND_STORAGE_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  });

  const knownItemIdsRef = useRef<Set<string> | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const load = useCallback(() => {
    setLoadError(null);
    apiFetch<{ orders: Order[] }>('/api/restaurant/orders')
      .then((res) => {
        const active = (res.orders || []).filter((o) =>
          ['PENDING', 'IN_PREPARATION', 'READY'].includes(o.status),
        );
        const itemIds = new Set(active.flatMap((o) => o.items.map((i) => i.id)));
        if (knownItemIdsRef.current !== null && soundEnabledRef.current) {
          const hasNewPending = active.some((o) =>
            o.items.some(
              (i) => i.prepStatus === 'PENDING' && !knownItemIdsRef.current!.has(i.id),
            ),
          );
          if (hasNewPending) {
            playKdsChime();
          }
        }
        knownItemIdsRef.current = itemIds;
        setOrders(active);
        setNowMs(Date.now());
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des tickets KDS.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => setNowMs(Date.now()), 15000);
    const pollTimer = window.setInterval(() => load(), 10000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(pollTimer);
    };
  }, [load]);

  const handleWsEvent = useCallback(
    (msg: { type: string }) => {
      if (msg.type === 'connection:ready') return;
      if (
        msg.type === 'order:created' ||
        msg.type === 'order:updated' ||
        msg.type === 'payment:created'
      ) {
        load();
      }
    },
    [load],
  );

  const { connected: wsConnected } = useWebSocketRoom(
    user?.restaurantId ? `restaurant:${user.restaurantId}` : null,
    handleWsEvent,
    user?.id ?? null,
  );

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      notify('Plein écran non autorisé par le navigateur.', 'info');
    }
  };

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(KDS_SOUND_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      if (next) playKdsChime();
      return next;
    });
  };

  const updateStatus = async (orderId: string, nextStatus: OrderStatus) => {
    if (!canKitchenWrite && !canBarWrite) {
      notify('Votre compte dispose uniquement d’un accès en lecture au KDS.', 'error');
      return;
    }
    const prepStatus =
      nextStatus === 'IN_PREPARATION'
        ? 'PREPARING'
        : nextStatus === 'READY'
          ? 'READY'
          : 'SERVED';
    try {
      await apiFetch(`/api/restaurant/orders/${orderId}/prep-status`, {
        method: 'PATCH',
        body: JSON.stringify({
          prepStatus,
          station: stationFilter !== 'ALL' ? stationFilter : undefined,
        }),
      });
      notify(
        `Ticket mis à jour : ${getOrderStatusLabel(nextStatus)}`,
        'success',
      );
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur mise à jour ticket.',
        'error',
      );
    }
  };

  const handlePrintTicket = async (ord: Order, visibleItems: OrderItem[]) => {
    try {
      await executeThermalPrint({
        kind: 'KITCHEN',
        orderNumber: ord.orderNumber,
        tableLabel: ord.tableLabel,
        customerName: ord.customerName,
        stationLabel:
          stationFilter === 'BAR'
            ? 'Bar'
            : stationFilter === 'KITCHEN'
              ? 'Cuisine'
              : 'Cuisine / Bar',
        notes: ord.notes,
        items: visibleItems.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          optionsSummary: i.optionsSummary,
          notes: i.notes,
        })),
      });
      notify('Bon envoyé à l’impression.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur impression bon.',
        'error',
      );
    }
  };

  const statusCounts = useMemo(
    () => countKdsStatuses(orders, stationFilter),
    [orders, stationFilter],
  );

  const visibleTickets = useMemo(() => {
    const list = filterKdsOrders(orders, stationFilter, statusFilter);
    return [...list].sort(
      (a, b) =>
        new Date(a.order.createdAt).getTime() -
        new Date(b.order.createdAt).getTime(),
    );
  }, [orders, stationFilter, statusFilter]);

  return (
    <div
      data-testid="kitchen-tablet-page"
      className="min-h-[100dvh] bg-[var(--rm-canvas)] text-[var(--rm-ink)] flex flex-col"
    >
      {/* Kiosk Header Bar */}
      <header className="sticky top-0 z-30 bg-[var(--rm-surface)]/95 backdrop-blur-md border-b border-[var(--rm-border)] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  wsConnected ? 'bg-[#14B8A6]' : 'bg-[#E5A32A]'
                }`}
              />
              <h1 className="text-sm sm:text-base font-extrabold truncate">
                KDS Plein Écran · {user?.restaurantName || 'Cuisine & Bar'}
              </h1>
            </div>
            <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
              {t('uiMenus.kitchenTablet.ticketsSummary', {
                total: statusCounts.ALL,
                pending: statusCounts.PENDING,
                preparing: statusCounts.IN_PREPARATION,
              })}
            </p>
          </div>
        </div>

        {/* Station Selector */}
        <div className="inline-flex p-1 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] gap-1">
          {stationOptions.map((st) => (
            <button
              key={st.id}
              type="button"
              data-testid={`tablet-kds-station-${st.id}`}
              onClick={() => setStationFilter(st.id)}
              className={`min-h-[44px] px-4 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                stationFilter === st.id
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        {/* Utility Buttons */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <LanguageSwitcher variant="app" />
          <button
            type="button"
            onClick={toggleSound}
            aria-label={
              soundEnabled
                ? t('uiMenus.kitchenTablet.muteChime')
                : t('uiMenus.kitchenTablet.unmuteChime')
            }
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer ${
              soundEnabled
                ? 'border-[#14B8A6] bg-[#14B8A6]/15 text-[#0D9488] dark:text-[#2DD4BF]'
                : 'border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
            <span className="hidden md:inline">
              {soundEnabled
                ? t('uiMenus.kitchenTablet.soundOn')
                : t('uiMenus.kitchenTablet.soundMuted')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            data-testid="tablet-kds-fullscreen-btn"
            aria-label={
              isFullscreen
                ? t('uiMenus.kitchenTablet.exitFullscreen')
                : t('uiMenus.kitchenTablet.fullscreen')
            }
            className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[var(--rm-ink)] inline-flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
            <span className="hidden md:inline">
              {isFullscreen
                ? t('uiMenus.kitchenTablet.reduce')
                : t('uiMenus.kitchenTablet.fullscreen')}
            </span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={t('uiMenus.mobileHub.toggleTheme')}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#FF8738]" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => load()}
            aria-label={t('uiMenus.mobileWaiter.refresh')}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <DownloadAppButton
            compact
            appLabel="Resto’MAX KDS"
            testId="tablet-kds-download-btn"
            className="!min-h-[44px]"
          />
          <Link
            to="/app/kitchen"
            data-testid="tablet-kds-web-link"
            className="min-h-[44px] px-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('uiMenus.kitchenTablet.webView')}</span>
          </Link>
          <MobilePwaContextMenu appLabel="Resto’MAX KDS" />
        </div>
      </header>

      {loadError && (
        <div className="px-3 sm:px-5 pt-3">
          <LoadErrorBanner message={loadError} onRetry={load} />
        </div>
      )}

      {/* Status Filter Strip */}
      <div className="px-3 sm:px-5 pt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                id: 'ALL',
                label: t('uiMenus.kitchenTablet.statusAll'),
                count: statusCounts.ALL,
              },
              {
                id: 'PENDING',
                label: t('uiMenus.kitchenTablet.statusNew'),
                count: statusCounts.PENDING,
              },
              {
                id: 'IN_PREPARATION',
                label: t('uiMenus.kitchenTablet.statusPreparing'),
                count: statusCounts.IN_PREPARATION,
              },
              {
                id: 'READY',
                label: t('uiMenus.kitchenTablet.statusReady'),
                count: statusCounts.READY,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`tablet-kds-status-${f.id}`}
              onClick={() => setStatusFilter(f.id)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                statusFilter === f.id
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                  : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
              }`}
            >
              <span>{f.label}</span>
              <span className="font-mono tabular-nums opacity-85">
                {f.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-[var(--rm-ink-muted)] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" />
            <span>≥ 15 min</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" />
            <span>5–14 min</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#14B8A6]" />
            <span>&lt; 5 min</span>
          </span>
        </div>
      </div>

      {/* Main Ticket Grid */}
      <main className="flex-1 p-3 sm:p-5">
        {loading ? (
          <div className="py-16 text-center text-sm text-[var(--rm-ink-muted)]">
            Chargement des bons cuisine & bar…
          </div>
        ) : visibleTickets.length === 0 ? (
          <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-12 text-center text-sm text-[var(--rm-ink-muted)]">
            Aucun bon actif sur cette station pour le moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 items-start">
            {visibleTickets.map(({ order: ord, visibleItems }) => {
              const elapsed = getElapsedMinutes(ord.createdAt, nowMs);
              const tier = getPrepTimeTier(elapsed);
              const topBarClass =
                tier === 'CRITICAL'
                  ? 'bg-[#DC2626]'
                  : tier === 'ACTIVE'
                    ? 'bg-[#D97706]'
                    : 'bg-[#14B8A6]';

              const channelText = ord.tableLabel
                ? `${ord.tableLabel}${ord.tableZone ? ` · ${ord.tableZone}` : ''}`
                : ord.orderType === 'TAKEAWAY'
                  ? 'À emporter'
                  : ord.orderType === 'DELIVERY'
                    ? 'Livraison'
                    : 'Comptoir';

              return (
                <article
                  key={ord.id}
                  data-testid={`tablet-kds-ticket-${ord.id}`}
                  className={`rounded-2xl border bg-[var(--rm-surface)] overflow-hidden shadow-xs flex flex-col ${
                    tier === 'CRITICAL'
                      ? 'border-[#DC2626]/70'
                      : 'border-[var(--rm-border)]'
                  }`}
                >
                  <div className={`h-1.5 w-full ${topBarClass}`} />

                  <div className="p-4 space-y-3 flex-1">
                    {/* Ticket Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-lg font-extrabold">
                            {ord.orderNumber}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--rm-ink-muted)] tabular-nums">
                            {formatTimeFr(ord.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-[#FF8738] truncate">
                          {channelText}
                        </p>
                        <p className="text-xs text-[var(--rm-ink-muted)] truncate">
                          {ord.customerName}
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <div
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-extrabold tabular-nums ${
                            tier === 'CRITICAL'
                              ? 'bg-[#DC2626]/15 text-[#DC2626] dark:text-[#F87171]'
                              : tier === 'ACTIVE'
                                ? 'bg-[#D97706]/15 text-[#D97706] dark:text-[#FBBF24]'
                                : 'bg-[#14B8A6]/15 text-[#0D9488] dark:text-[#2DD4BF]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>{elapsed} min</span>
                        </div>
                        <p className="text-[11px] font-bold text-[var(--rm-ink-muted)] flex items-center justify-end gap-1">
                          {ord.status === 'PENDING' && (
                            <Bell className="w-3 h-3 text-[#FF8738]" />
                          )}
                          {ord.status === 'IN_PREPARATION' && (
                            <Flame className="w-3 h-3 text-[#2563EB]" />
                          )}
                          {ord.status === 'READY' && (
                            <CheckCircle2 className="w-3 h-3 text-[#16A34A]" />
                          )}
                          <span>{getOrderStatusLabel(ord.status)}</span>
                        </p>
                      </div>
                    </div>

                    {/* Ticket Items */}
                    <ul className="space-y-2 border-t border-[var(--rm-border-subtle)] pt-3">
                      {visibleItems.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-xl bg-[var(--rm-surface-muted)] px-3 py-2 space-y-0.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-sm sm:text-base font-extrabold leading-snug">
                              <span className="text-[#FF8738] mr-1.5 tabular-nums">
                                {item.quantity}×
                              </span>
                              {item.name}
                            </span>
                            {stationFilter === 'ALL' && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)] shrink-0 mt-1">
                                {item.station === 'BAR' ? 'BAR' : 'CUIS'}
                              </span>
                            )}
                          </div>
                          {item.optionsSummary && (
                            <p className="text-xs text-[var(--rm-ink-muted)]">
                              + {item.optionsSummary}
                            </p>
                          )}
                          {item.notes && (
                            <p className="text-xs font-bold text-[#D97706] dark:text-[#FBBF24]">
                              Note : {item.notes}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>

                    {ord.notes && (
                      <div className="rounded-xl border border-amber-300/70 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Note ticket : {ord.notes}
                      </div>
                    )}
                  </div>

                  {/* Large Touch Action Strip */}
                  <div className="px-4 pb-4 pt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePrintTicket(ord, visibleItems)}
                      aria-label="Imprimer bon cuisine"
                      className="min-w-[48px] min-h-[48px] rounded-xl border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[#FF8738] hover:border-[#FF8738] flex items-center justify-center cursor-pointer"
                    >
                      <Printer className="w-5 h-5" />
                    </button>

                    {(canKitchenWrite || canBarWrite) && ord.status === 'PENDING' && (
                      <button
                        type="button"
                        data-testid={`tablet-kds-start-${ord.id}`}
                        onClick={() =>
                          void updateStatus(ord.id, 'IN_PREPARATION')
                        }
                        className="flex-1 min-h-[48px] rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-sm font-extrabold cursor-pointer"
                      >
                        Démarrer prép.
                      </button>
                    )}

                    {(canKitchenWrite || canBarWrite) && ord.status === 'IN_PREPARATION' && (
                      <button
                        type="button"
                        data-testid={`tablet-kds-ready-${ord.id}`}
                        onClick={() => void updateStatus(ord.id, 'READY')}
                        className="flex-1 min-h-[48px] rounded-xl bg-[#14B8A6] hover:bg-[#0D9488] text-white text-sm font-extrabold cursor-pointer"
                      >
                        Prêt à servir
                      </button>
                    )}

                    {(canKitchenWrite || canBarWrite) && ord.status === 'READY' && (
                      <button
                        type="button"
                        data-testid={`tablet-kds-served-${ord.id}`}
                        onClick={() => void updateStatus(ord.id, 'SERVED')}
                        className="flex-1 min-h-[48px] rounded-xl bg-[#182333] hover:bg-[#223044] dark:bg-[#223044] text-white text-sm font-extrabold cursor-pointer"
                      >
                        Marquer servi
                      </button>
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
