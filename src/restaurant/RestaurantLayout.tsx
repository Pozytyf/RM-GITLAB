import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  Briefcase,
  CalendarClock,
  Check,
  ChefHat,
  ClipboardList,
  CreditCard,
  Eye,
  LayoutDashboard,
  LayoutGrid,
  MapPin,
  Package,
  Plus,
  QrCode,
  Receipt,
  Settings,
  Sparkles,
  Star,
  Stethoscope,
  StickyNote,
  User,
  UserCheck,
  Users,
  Utensils,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  AppShell,
  type NavItem,
  type NavSection,
  type ShellAlert,
} from '../components/AppShell';
import { useAuth } from '../app/providers/AuthProvider';
import { useRestaurantTheme } from '../app/hooks/useRestaurantTheme';
import { useWebSocketRoom } from '../hooks/useWebSocket';
import { apiFetch } from '../services/api';
import { formatFcfa, formatTimeFr, getOrderStatusLabel } from '../utils/format';
import {
  filterSidebarNavSectionsByPermission,
  type RestaurantNavIconKey,
} from './restaurantMenuConfig';
import type {
  NotificationOrderDetails,
  RestaurantNotification,
  TableCall,
} from '../types';

const ICON_MAP: Record<RestaurantNavIconKey, NavItem['icon']> = {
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
  diagnostic: Stethoscope,
  settings: Settings,
  qr: QrCode,
  plus: Plus,
};

function playTableCallChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore autoplay restriction
  }
}

function playWaiterOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [659.25, 880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.09;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.09, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch {
    // Ignore autoplay restriction
  }
}

export function RestaurantLayout({
  title,
  actions,
  onRealtimeEvent,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  onRealtimeEvent?: (eventType: string) => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { theme, toggleTheme } = useRestaurantTheme();
  const [liveAlerts, setLiveAlerts] = useState<ShellAlert[]>([]);
  const [dbNotifications, setDbNotifications] = useState<
    RestaurantNotification[]
  >([]);
  const [pendingCalls, setPendingCalls] = useState<TableCall[]>([]);
  const [minimizedPopupIds, setMinimizedPopupIds] = useState<string[]>([]);
  const seenChimeIdsRef = useRef<Set<string>>(new Set());
  const initialNotificationsLoadedRef = useRef(false);

  const isServiceRole =
    user?.role === 'WAITER' ||
    user?.role === 'CASHIER' ||
    user?.role === 'OWNER' ||
    user?.role === 'MANAGER';
  const isSupervisor = user?.role === 'OWNER' || user?.role === 'MANAGER';

  const isWaiterOrderRelevant = useCallback(
    (n: Pick<RestaurantNotification, 'type' | 'isRead' | 'targetUserId'>) => {
      if (n.type !== 'WAITER_ORDER' || n.isRead) return false;
      if (n.targetUserId) {
        return n.targetUserId === user?.id || isSupervisor;
      }
      return isServiceRole;
    },
    [isServiceRole, isSupervisor, user?.id],
  );

  useEffect(() => {
    initialNotificationsLoadedRef.current = false;
    seenChimeIdsRef.current.clear();
    setMinimizedPopupIds([]);
  }, [user?.id, user?.restaurantId]);

  const loadNotifications = useCallback(() => {
    if (!user?.restaurantId) return;
    apiFetch<{ notifications: RestaurantNotification[] }>(
      '/api/restaurant/notifications',
    )
      .then((res) => {
        const list = res.notifications || [];
        if (initialNotificationsLoadedRef.current) {
          const newRelevantIds: string[] = [];
          for (const n of list) {
            if (isWaiterOrderRelevant(n) && !seenChimeIdsRef.current.has(n.id)) {
              seenChimeIdsRef.current.add(n.id);
              newRelevantIds.push(n.id);
            }
          }
          if (newRelevantIds.length > 0) {
            playWaiterOrderChime();
            setMinimizedPopupIds((prev) =>
              prev.filter((id) => !newRelevantIds.includes(id)),
            );
          }
        } else {
          const initialIds = list.map((n) => n.id);
          for (const id of initialIds) {
            seenChimeIdsRef.current.add(id);
          }
          setMinimizedPopupIds((prev) =>
            Array.from(new Set([...prev, ...initialIds])),
          );
          initialNotificationsLoadedRef.current = true;
        }
        setDbNotifications(list);
      })
      .catch((notifErr) => {
        console.warn('[RestaurantLayout] Notifications indisponibles:', notifErr);
      });
  }, [isWaiterOrderRelevant, user?.restaurantId]);

  const loadTableCalls = useCallback(() => {
    if (!user?.restaurantId || !can('orders:read')) return;
    apiFetch<{ calls: TableCall[] }>('/api/restaurant/table-calls')
      .then((res) =>
        setPendingCalls(res.calls.filter((c) => c.status === 'PENDING')),
      )
      .catch((callsErr) => {
        console.warn('[RestaurantLayout] Appels table indisponibles:', callsErr);
      });
  }, [user?.restaurantId, can]);

  useEffect(() => {
    loadNotifications();
    loadTableCalls();
    if (!user?.restaurantId) return;
    const timer = window.setInterval(() => {
      loadNotifications();
      loadTableCalls();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [loadNotifications, loadTableCalls, user?.id, user?.restaurantId]);

  const handleWs = useCallback(
    (msg: { type: string; payload?: unknown; timestamp?: string }) => {
      if (msg.type === 'connection:ready') return;
      const time = msg.timestamp
        ? formatTimeFr(msg.timestamp)
        : t('alerts.justNow');
      let text = '';
      if (msg.type === 'order:created') {
        const p = msg.payload as
          | { orderNumber?: string; orderType?: string }
          | undefined;
        text = t('alerts.newOrder', {
          orderNumber: p?.orderNumber || '',
          channel:
            p?.orderType === 'QR_TABLE'
              ? t('common.qrTable')
              : p?.orderType === 'DELIVERY'
                ? t('uiMenus.restaurantLayout.delivery')
                : p?.orderType === 'CLICK_COLLECT'
                  ? 'Click & Collect'
                  : t('common.dineIn'),
        });
      } else if (msg.type === 'order:updated') {
        const p = msg.payload as { status?: string } | undefined;
        text = t('alerts.orderUpdated', {
          status: p?.status ? getOrderStatusLabel(p.status) : '',
        });
      } else if (msg.type === 'payment:created') {
        text = t('alerts.paymentCreated');
      } else if (msg.type === 'payment:requested') {
        const p = msg.payload as { orderNumber?: string; amountXof?: number } | undefined;
        text = t('alerts.cashPaymentRequested', {
          orderNumber: p?.orderNumber || '',
          amount: Number(p?.amountXof || 0).toLocaleString('fr-FR'),
        });
      } else if (msg.type === 'table:call') {
        const p = msg.payload as { call?: TableCall } | undefined;
        if (p?.call) {
          playTableCallChime();
          text =
            p.call.callType === 'BILL'
              ? t('uiMenus.restaurantLayout.billRequested', { table: p.call.tableLabel })
              : t('uiMenus.restaurantLayout.waiterCall', { table: p.call.tableLabel });
          loadTableCalls();
        }
      } else if (msg.type === 'table:call_ack') {
        loadTableCalls();
      } else if (msg.type === 'review:created') {
        const p = msg.payload as
          | { review?: { rating?: number; serviceRating?: number; customerName?: string } }
          | undefined;
        if (p?.review) {
          text = t('uiMenus.restaurantLayout.newReview', {
            rating: p.review.rating ?? p.review.serviceRating ?? 5,
            name: p.review.customerName || t('uiMenus.restaurantLayout.guestFallback'),
          });
        }
      } else if (msg.type === 'waiter:order_notification') {
        const p = msg.payload as
          | {
              targetUserId?: string | null;
              waiterName?: string;
              tableLabel?: string;
              orderNumber?: string;
              orderDetails?: NotificationOrderDetails | null;
              notification?: RestaurantNotification;
            }
          | undefined;
        const incomingNotif = p?.notification
          ? {
              ...p.notification,
              orderDetails:
                p.orderDetails ?? p.notification.orderDetails ?? null,
            }
          : null;

        if (incomingNotif) {
          const relevant = isWaiterOrderRelevant(incomingNotif);
          if (relevant && !seenChimeIdsRef.current.has(incomingNotif.id)) {
            seenChimeIdsRef.current.add(incomingNotif.id);
            playWaiterOrderChime();
          }
          setMinimizedPopupIds((prev) =>
            prev.filter((id) => id !== incomingNotif.id),
          );
          setDbNotifications((prev) => [
            incomingNotif,
            ...prev.filter((item) => item.id !== incomingNotif.id),
          ]);
        }
        loadNotifications();

        const isTargetedToMe = Boolean(
          p?.targetUserId && user?.id && p.targetUserId === user.id,
        );
        const isUnassignedForService = !p?.targetUserId && isServiceRole;
        if (isTargetedToMe || isUnassignedForService || isSupervisor) {
          const baseTitle =
            p?.notification?.title ||
            t('uiMenus.restaurantLayout.orderPrefix', {
              table: p?.tableLabel || t('uiMenus.restaurantLayout.tableFallback'),
            });
          text =
            p?.waiterName && !isTargetedToMe
              ? `${baseTitle} (${p.waiterName})`
              : baseTitle;
        }
      } else if (
        msg.type === 'stock:alert' ||
        msg.type === 'notifications:updated'
      ) {
        loadNotifications();
      }
      if (text) {
        setLiveAlerts((prev) => [
          { id: `${Date.now()}-${Math.random()}`, text, time, read: false },
          ...prev.slice(0, 10),
        ]);
      }
      if (onRealtimeEvent) {
        onRealtimeEvent(msg.type);
      }
    },
    [
      isServiceRole,
      isSupervisor,
      isWaiterOrderRelevant,
      loadNotifications,
      loadTableCalls,
      onRealtimeEvent,
      t,
      user?.id,
    ],
  );

  useWebSocketRoom(
    user?.restaurantId ? `restaurant:${user.restaurantId}` : null,
    handleWs,
    user?.id ?? null,
  );

  const handleAckTableCall = async (callId: string) => {
    try {
      await apiFetch(`/api/restaurant/table-calls/${callId}/ack`, {
        method: 'POST',
      });
      setPendingCalls((prev) => prev.filter((c) => c.id !== callId));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    setLiveAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    try {
      await apiFetch('/api/restaurant/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ all: true }),
      });
      loadNotifications();
    } catch {
      // ignore
    }
  };

  const handleMarkOneRead = async (id: string) => {
    const notification = dbNotifications.find((item) => item.id === id);
    if (
      !isSupervisor &&
      notification &&
      ((notification.targetUserId && notification.targetUserId !== user?.id) ||
        (!notification.targetUserId && notification.type !== 'WAITER_ORDER'))
    ) {
      return;
    }
    setDbNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
    );
    try {
      await apiFetch('/api/restaurant/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ id }),
      });
      loadNotifications();
    } catch {
      // ignore
    }
  };

  const persistentAlerts: ShellAlert[] = dbNotifications.map((n) => ({
    id: n.id,
    text: n.title,
    subtitle: n.message,
    time: formatTimeFr(n.createdAt),
    read: n.isRead,
    persistent: true,
  }));

  const mergedAlerts = [...persistentAlerts, ...liveAlerts].slice(0, 20);
  const unreadCount = mergedAlerts.filter((a) => !a.read).length;

  const navSections: NavSection[] = filterSidebarNavSectionsByPermission(can).map(
    (section) => ({
      id: section.id,
      title: t(section.titleKey),
      items: section.items.map((item) => ({
        to: item.to,
        label: t(item.labelKey),
        icon: ICON_MAP[item.icon],
        end: item.end,
        matchPaths: item.matchPaths,
      })),
    }),
  );

  const unreadWaiterOrders = dbNotifications.filter((n) =>
    isWaiterOrderRelevant(n),
  );
  const visiblePopupWaiterOrders = unreadWaiterOrders
    .filter((n) => !minimizedPopupIds.includes(n.id))
    .slice(0, 3);
  const hiddenPopupCount = Math.max(
    0,
    unreadWaiterOrders.filter((n) => !minimizedPopupIds.includes(n.id)).length -
      visiblePopupWaiterOrders.length,
  );

  const getOrderChannelLabel = (orderType?: string) => {
    if (orderType === 'QR_TABLE') return t('common.qrTable');
    if (orderType === 'DINE_IN') return t('common.dineIn');
    if (orderType === 'TAKEAWAY') return t('common.takeaway');
    if (orderType === 'DELIVERY') return t('uiMenus.restaurantLayout.delivery');
    if (orderType === 'CLICK_COLLECT') return 'Click & Collect';
    return orderType || t('uiMenus.restaurantLayout.serviceFallback');
  };

  const combinedBanner =
    unreadWaiterOrders.length > 0 || pendingCalls.length > 0 ? (
      <div className="space-y-3">
        {unreadWaiterOrders.length > 0 && (
          <div
            data-testid="waiter-order-notifications-banner"
            className="rounded-xl border border-[#14B8A6]/40 bg-teal-50 dark:bg-teal-950/30 p-3 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-teal-900 dark:text-teal-200">
              <div className="flex items-center gap-2">
                <Utensils className="w-4 h-4 text-[#14B8A6] shrink-0" />
                <span>
                  {unreadWaiterOrders.length > 1
                    ? t('uiMenus.restaurantLayout.tableNotifPlural', { count: unreadWaiterOrders.length })
                    : t('uiMenus.restaurantLayout.tableNotifSingular', { count: unreadWaiterOrders.length })}
                </span>
              </div>
              {unreadWaiterOrders.length > 1 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="text-[11px] font-semibold text-teal-800 dark:text-teal-300 hover:underline cursor-pointer"
                >
                  {t('uiMenus.restaurantLayout.ackAll')}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {unreadWaiterOrders.slice(0, 6).map((n) => {
                const isMinimized = minimizedPopupIds.includes(n.id);
                return (
                  <div
                    key={n.id}
                    data-testid={`waiter-order-alert-${n.id}`}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--rm-surface)] border border-teal-200 dark:border-teal-500/30 px-3 py-1.5 text-xs"
                  >
                    <span className="font-bold text-[var(--rm-ink)]">
                      {n.title}
                    </span>
                    <span className="text-[var(--rm-ink-muted)]">
                      {n.message}
                    </span>
                    {isMinimized && (
                      <button
                        type="button"
                        onClick={() =>
                          setMinimizedPopupIds((prev) =>
                            prev.filter((id) => id !== n.id),
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--rm-border)] px-2 py-1 text-[11px] font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-soft)] cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>{t('uiMenus.restaurantLayout.details')}</span>
                      </button>
                    )}
                    {n.orderId && can('pos:use') && (
                      <Link
                        to={`/app/pos?orderId=${encodeURIComponent(n.orderId)}`}
                        className="inline-flex items-center rounded-md bg-[#FF8738] text-white px-2 py-1 text-[11px] font-semibold hover:bg-[#F07322]"
                      >
                        POS
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => handleMarkOneRead(n.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#14B8A6] text-white px-2 py-1 text-[11px] font-semibold hover:bg-[#0D9488] cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      <span>{t('uiMenus.restaurantLayout.ack')}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {pendingCalls.length > 0 && (
          <div
            data-testid="live-table-calls-banner"
            className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-col gap-2"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
              <BellRing className="w-4 h-4 text-[#FF8738] animate-pulse shrink-0" />
              <span>
                {pendingCalls.length > 1
                  ? t('uiMenus.restaurantLayout.pendingCallPlural', { count: pendingCalls.length })
                  : t('uiMenus.restaurantLayout.pendingCallSingular', { count: pendingCalls.length })}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {pendingCalls.map((call) => (
                <div
                  key={call.id}
                  data-testid={`pending-table-call-${call.id}`}
                  className="flex items-center gap-2.5 rounded-lg bg-[var(--rm-surface)] border border-amber-200 dark:border-amber-500/30 px-3 py-1.5 text-xs"
                >
                  {call.callType === 'BILL' ? (
                    <Receipt className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
                  ) : (
                    <BellRing className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                  )}
                  <span className="font-bold text-[var(--rm-ink)]">
                    {call.tableLabel}
                  </span>
                  <span className="text-[var(--rm-ink-muted)]">
                    {call.callType === 'BILL'
                      ? t('uiMenus.restaurantLayout.billRequestLabel')
                      : t('uiMenus.restaurantLayout.waiterCallLabel')}
                    {call.note ? ` · ${call.note}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAckTableCall(call.id)}
                    data-testid={`ack-table-call-${call.id}`}
                    className="inline-flex items-center gap-1 rounded-md bg-[#14B8A6] text-white px-2 py-1 text-[11px] font-semibold hover:bg-[#0D9488] cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    <span>{t('uiMenus.restaurantLayout.ack')}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <AppShell
        title={title}
        breadcrumb={`${t('common.brand')} / ${user?.restaurantName || t('header.venueFallback')}`}
        navSections={navSections}
        topBanner={combinedBanner}
        alerts={mergedAlerts}
        unreadCount={unreadCount}
        onMarkAllRead={handleMarkAllRead}
        onMarkRead={handleMarkOneRead}
        actions={actions}
        themeToggle={{ theme, onToggle: toggleTheme }}
      >
        {children}
      </AppShell>

      {visiblePopupWaiterOrders.length > 0 && (
        <aside
          aria-live="assertive"
          data-testid="waiter-visual-order-alert"
          className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-md space-y-3 pointer-events-none"
        >
          {visiblePopupWaiterOrders.map((n) => {
            const details = n.orderDetails;
            const isReadyAlert =
              n.title.toLowerCase().includes('prêt') ||
              details?.status === 'READY';
            const assignmentTag =
              n.targetUserId && n.targetUserId === user?.id
                ? t('uiMenus.restaurantLayout.forYou')
                : details?.waiterName
                  ? t('uiMenus.restaurantLayout.waiterPrefix', { name: details.waiterName })
                  : t('uiMenus.restaurantLayout.unassignedTable');

            return (
              <div
                key={n.id}
                data-testid={`waiter-visual-card-${n.id}`}
                className="pointer-events-auto rounded-2xl border-2 border-[#FF8738]/70 dark:border-[#FF8738]/60 bg-[var(--rm-surface)] shadow-2xl overflow-hidden transition-all duration-200"
              >
                <div
                  className={`px-4 py-2.5 text-white flex items-center justify-between gap-2 ${
                    isReadyAlert
                      ? 'bg-gradient-to-r from-[#0D9488] to-[#14B8A6]'
                      : 'bg-gradient-to-r from-[#E6661D] to-[#FF8738]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white" />
                    </span>
                    <span className="text-xs font-extrabold uppercase tracking-wider truncate">
                      {n.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-semibold bg-black/20 rounded-md px-2 py-0.5">
                      {formatTimeFr(n.createdAt)}
                    </span>
                    <button
                      type="button"
                      aria-label={t('uiMenus.restaurantLayout.minimizeAlert')}
                      onClick={() =>
                        setMinimizedPopupIds((prev) =>
                          prev.includes(n.id) ? prev : [...prev, n.id],
                        )
                      }
                      className="rounded-md p-1 hover:bg-white/20 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {details?.orderNumber && (
                        <span className="font-mono font-bold px-2 py-0.5 rounded-md bg-[var(--rm-surface-soft)] border border-[var(--rm-border)] text-[var(--rm-ink)]">
                          {details.orderNumber}
                        </span>
                      )}
                      {details?.tableLabel && (
                        <span className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/40 text-[#E6661D] dark:text-orange-300 border border-orange-200 dark:border-orange-500/30">
                          <MapPin className="w-3 h-3" />
                          <span>
                            {details.tableLabel}
                            {details.tableZone ? ` · ${details.tableZone}` : ''}
                          </span>
                        </span>
                      )}
                      <span className="font-semibold px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 border border-teal-200 dark:border-teal-500/30">
                        {assignmentTag}
                      </span>
                    </div>
                    {details?.status && (
                      <span className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
                        {getOrderStatusLabel(details.status)}
                      </span>
                    )}
                  </div>

                  {details ? (
                    <>
                      <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)] border-b border-[var(--rm-border)] pb-2">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rm-ink)]">
                          <User className="w-3.5 h-3.5 text-[var(--rm-ink-muted)]" />
                          <span>{details.customerName}</span>
                        </span>
                        <span>{getOrderChannelLabel(details.orderType)}</span>
                      </div>

                      {details.items.length > 0 ? (
                        <ul className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                          {details.items.map((item, idx) => (
                            <li
                              key={`${n.id}-item-${idx}`}
                              className="rounded-lg bg-[var(--rm-surface-soft)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-[var(--rm-ink)]">
                                  <span className="text-[#FF8738] font-extrabold mr-1.5">
                                    {item.quantity}×
                                  </span>
                                  {item.name}
                                </span>
                                {item.lineTotalXof !== undefined && (
                                  <span className="font-mono text-[11px] font-semibold text-[var(--rm-ink-muted)] shrink-0">
                                    {formatFcfa(item.lineTotalXof)}
                                  </span>
                                )}
                              </div>
                              {item.optionsSummary && (
                                <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                                  {item.optionsSummary}
                                </p>
                              )}
                              {item.notes && (
                                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                                  Note : {item.notes}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--rm-ink-muted)]">
                          {n.message}
                        </p>
                      )}

                      {details.notes && (
                        <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-2 text-xs text-amber-900 dark:text-amber-200">
                          <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                          <span>{details.notes}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-[var(--rm-border)]">
                        <span className="text-xs font-semibold text-[var(--rm-ink-muted)]">
                          {t('uiMenus.restaurantLayout.orderTotal')}
                        </span>
                        <span className="text-base font-extrabold text-[var(--rm-ink)]">
                          {formatFcfa(details.totalXof)}
                        </span>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--rm-ink)] leading-relaxed">
                      {n.message}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {n.orderId && can('pos:use') && (
                      <Link
                        to={`/app/pos?orderId=${encodeURIComponent(n.orderId)}`}
                        onClick={() =>
                          setMinimizedPopupIds((prev) =>
                            prev.includes(n.id) ? prev : [...prev, n.id],
                          )
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#FF8738] text-white px-3 py-2 text-xs font-bold hover:bg-[#F07322] transition-colors"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>{t('uiMenus.restaurantLayout.payPos')}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    )}
                    {can('orders:read') && (
                      <Link
                        to="/app/orders"
                        onClick={() =>
                          setMinimizedPopupIds((prev) =>
                            prev.includes(n.id) ? prev : [...prev, n.id],
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] text-[var(--rm-ink)] px-3 py-2 text-xs font-semibold hover:bg-[var(--rm-border)]/40 transition-colors"
                      >
                        <ClipboardList className="w-3.5 h-3.5" />
                        <span>{t('uiMenus.restaurantLayout.ordersBtn')}</span>
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => handleMarkOneRead(n.id)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#14B8A6] text-white px-3 py-2 text-xs font-bold hover:bg-[#0D9488] transition-colors cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{t('uiMenus.restaurantLayout.ack')}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {hiddenPopupCount > 0 && (
            <div className="pointer-events-auto rounded-xl bg-slate-900/90 text-white text-xs font-semibold px-3 py-2 text-center shadow-lg">
              {hiddenPopupCount > 1
                ? t('uiMenus.restaurantLayout.moreAlertsPlural', { count: hiddenPopupCount })
                : t('uiMenus.restaurantLayout.moreAlertsSingular', { count: hiddenPopupCount })}
            </div>
          )}
        </aside>
      )}
    </>
  );
}
