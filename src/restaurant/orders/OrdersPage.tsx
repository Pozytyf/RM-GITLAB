import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  ExternalLink,
  Loader2,
  MapPin,
  MessageCircle,
  Printer,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { executeThermalPrint } from '../../utils/thermalPrint';
import { sanitizeExternalHref } from '../../utils/safeUrl';
import {
  formatDateTimeFr,
  formatFcfa,
  formatTimeFr,
  getOrderStatusLabel,
} from '../../utils/format';
import type { Order } from '../../types';

const FILTER_IDS = [
  'ALL',
  'PENDING',
  'IN_PREPARATION',
  'READY',
  'PAID',
  'QR_TABLE',
  'TAKEAWAY',
  'CLICK_COLLECT',
  'DELIVERY',
] as const;

const PAGE_SIZE = 15;

const ORDER_PROGRESS_STEPS: Array<{
  status: 'PENDING' | 'IN_PREPARATION' | 'READY' | 'SERVED';
  label: string;
}> = [
  { status: 'PENDING', label: 'Reçue' },
  { status: 'IN_PREPARATION', label: 'En prép.' },
  { status: 'READY', label: 'Prête' },
  { status: 'SERVED', label: 'Servie' },
];

function getProgressStepIndex(status: Order['status']): number {
  if (status === 'PENDING') return 0;
  if (status === 'IN_PREPARATION') return 1;
  if (status === 'READY') return 2;
  if (status === 'SERVED' || status === 'PAID') return 3;
  return -1;
}

interface ValidationFeedbackState {
  orderId: string;
  orderNumber: string;
  status: Order['status'];
  title: string;
  subtitle: string;
  tone: 'orange' | 'teal' | 'midnight' | 'red';
  key: number;
}

function getValidationFeedbackMeta(
  status: Order['status'],
): Omit<ValidationFeedbackState, 'orderId' | 'orderNumber' | 'key'> {
  if (status === 'IN_PREPARATION') {
    return {
      status,
      title: 'Commande validée en préparation',
      subtitle: 'Les postes cuisine et bar ont reçu la confirmation.',
      tone: 'orange',
    };
  }
  if (status === 'READY') {
    return {
      status,
      title: 'Commande validée · Prête',
      subtitle: 'La commande est prête pour le service en salle ou le retrait.',
      tone: 'teal',
    };
  }
  if (status === 'SERVED') {
    return {
      status,
      title: 'Service validé',
      subtitle: 'La commande a été marquée comme servie au client.',
      tone: 'teal',
    };
  }
  if (status === 'CANCELLED') {
    return {
      status,
      title: 'Commande annulée',
      subtitle: 'Le statut d’annulation a bien été enregistré.',
      tone: 'red',
    };
  }
  return {
    status,
    title: 'Statut mis à jour',
    subtitle: `Nouveau statut : ${getOrderStatusLabel(status)}`,
    tone: 'midnight',
  };
}

function getQuickNextAction(
  status: Order['status'],
): { nextStatus: Order['status']; label: string; toneClass: string } | null {
  if (status === 'PENDING') {
    return {
      nextStatus: 'IN_PREPARATION',
      label: 'Valider prép.',
      toneClass:
        'bg-[#FF8738]/12 text-[#FF8738] hover:bg-[#FF8738] hover:text-white border-[#FF8738]/30',
    };
  }
  if (status === 'IN_PREPARATION') {
    return {
      nextStatus: 'READY',
      label: 'Marquer Prête',
      toneClass:
        'bg-[#14B8A6]/12 text-[#0D9488] dark:text-[#14B8A6] hover:bg-[#14B8A6] hover:text-white border-[#14B8A6]/30',
    };
  }
  if (status === 'READY') {
    return {
      nextStatus: 'SERVED',
      label: 'Servie',
      toneClass:
        'bg-[#182333]/10 dark:bg-white/10 text-[var(--rm-ink)] hover:bg-[#182333] hover:text-white dark:hover:bg-[#FF8738] border-[var(--rm-border)]',
    };
  }
  return null;
}

export function OrdersPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Order | null>(null);
  const [waPhone, setWaPhone] = useState('');
  const [waLink, setWaLink] = useState<string | null>(null);
  const [sendingWa, setSendingWa] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [updatingActionKey, setUpdatingActionKey] = useState<string | null>(null);
  const [recentlyValidatedId, setRecentlyValidatedId] = useState<string | null>(
    null,
  );
  const [validationFeedback, setValidationFeedback] =
    useState<ValidationFeedbackState | null>(null);

  const feedbackTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected]);

  const load = useCallback(() => {
    setLoadError(null);
    apiFetch<{ orders: Order[] }>('/api/restaurant/orders')
      .then((res) => setOrders(res.orders))
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des commandes.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [filter, search, startDate, endDate]);

  const changeStatus = async (order: Order, status: Order['status']) => {
    const actionKey = `${order.id}:${status}`;
    setUpdatingActionKey(actionKey);
    try {
      await apiFetch(`/api/restaurant/orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(t('orders.statusUpdated'), 'success');

      setOrders((prev) =>
        prev.map((row) =>
          row.id === order.id ? { ...row, status } : row,
        ),
      );
      setSelected((prev) =>
        prev && prev.id === order.id ? { ...prev, status } : prev,
      );

      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);

      const meta = getValidationFeedbackMeta(status);
      setValidationFeedback({
        ...meta,
        orderId: order.id,
        orderNumber: order.orderNumber,
        key: Date.now(),
      });
      setRecentlyValidatedId(order.id);

      feedbackTimerRef.current = window.setTimeout(() => {
        setValidationFeedback(null);
      }, 2600);
      highlightTimerRef.current = window.setTimeout(() => {
        setRecentlyValidatedId(null);
      }, 2400);

      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('orders.statusUpdateError'),
        'error',
      );
    } finally {
      setUpdatingActionKey(null);
    }
  };

  const handlePrintReceipt = async (ord: Order) => {
    setPrinting(true);
    try {
      const res = await executeThermalPrint({
        kind: 'RECEIPT',
        orderNumber: ord.orderNumber,
        tableLabel: ord.tableLabel,
        customerName: ord.customerName,
        totalXof: ord.totalXof,
        paidAmountXof: ord.paidXof,
        items: ord.items.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          lineTotalXof: it.lineTotalXof,
          optionsSummary: it.optionsSummary,
        })),
      });
      if (res.mode === 'BROWSER') {
        notify('Aperçu ticket prêt pour impression.', 'info');
      } else {
        notify('Ticket envoyé à l’imprimante thermique.', 'success');
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur impression du ticket.',
        'error',
      );
    } finally {
      setPrinting(false);
    }
  };

  const sendWhatsappReceipt = async () => {
    if (!selected || !waPhone.trim()) return;
    setSendingWa(true);
    try {
      const res = await apiFetch<{
        dispatched: boolean;
        waMeLink: string;
      }>(`/api/restaurant/orders/${selected.id}/whatsapp-receipt`, {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: waPhone }),
      });
      setWaLink(res.waMeLink);
      notify(
        res.dispatched
          ? 'Reçu digital envoyé par WhatsApp.'
          : 'Lien WhatsApp généré — cliquez pour envoyer au client.',
        res.dispatched ? 'success' : 'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSendingWa(false);
    }
  };

  const getChannelLabel = (orderType: Order['orderType']) => {
    if (orderType === 'QR_TABLE') return t('common.qrTable');
    if (orderType === 'TAKEAWAY') return t('common.takeaway');
    if (orderType === 'CLICK_COLLECT') return 'Click & Collect';
    if (orderType === 'DELIVERY') return 'Livraison';
    return t('common.dineIn');
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter !== 'ALL') {
        if (
          filter === 'QR_TABLE' ||
          filter === 'DINE_IN' ||
          filter === 'TAKEAWAY' ||
          filter === 'CLICK_COLLECT' ||
          filter === 'DELIVERY'
        ) {
          if (o.orderType !== filter) return false;
        } else if (o.status !== filter) {
          return false;
        }
      }
      if (startDate) {
        const day = o.createdAt.slice(0, 10);
        if (day < startDate) return false;
      }
      if (endDate) {
        const day = o.createdAt.slice(0, 10);
        if (day > endDate) return false;
      }
      if (q) {
        const haystack = [
          o.orderNumber,
          o.customerName,
          o.customerPhone || '',
          o.tableLabel || '',
          o.deliveryZone || '',
          o.promoCode || '',
          ...o.items.map((i) => i.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [orders, filter, search, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [visible, safePage],
  );

  const selectedStepIndex = selected ? getProgressStepIndex(selected.status) : -1;

  return (
    <MotionConfig reducedMotion="user">
      <RestaurantLayout title={t('orders.title')} onRealtimeEvent={load}>
        {loading ? (
          <TableSkeleton
            showFilterPills
            rows={6}
            columns={8}
            testId="orders-loading-skeleton"
          />
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-5 no-print"
          >
            {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}

            {/* Animated table-level validation confirmation banner when modal is closed */}
            <AnimatePresence>
              {validationFeedback && !selected && (
                <motion.div
                  key={validationFeedback.key}
                  data-testid="orders-validation-banner"
                  initial={{ opacity: 0, y: -10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.98 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
                    validationFeedback.tone === 'red'
                      ? 'border-red-300/70 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30'
                      : validationFeedback.tone === 'orange'
                        ? 'border-[#FF8738]/40 bg-[#FF8738]/10'
                        : 'border-[#14B8A6]/40 bg-[#14B8A6]/10'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`relative w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-white ${
                        validationFeedback.tone === 'red'
                          ? 'bg-[#E05252]'
                          : validationFeedback.tone === 'orange'
                            ? 'bg-[#FF8738]'
                            : 'bg-[#14B8A6]'
                      }`}
                    >
                      <motion.span
                        initial={{ scale: 0.8, opacity: 0.6 }}
                        animate={{ scale: 1.55, opacity: 0 }}
                        transition={{ duration: 0.65, ease: 'easeOut' }}
                        className={`absolute inset-0 rounded-full ${
                          validationFeedback.tone === 'red'
                            ? 'bg-[#E05252]'
                            : validationFeedback.tone === 'orange'
                              ? 'bg-[#FF8738]'
                              : 'bg-[#14B8A6]'
                        }`}
                      />
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        className="w-4 h-4 relative z-10"
                        aria-hidden="true"
                      >
                        <motion.path
                          d="M5 13l4 4L19 7"
                          stroke="currentColor"
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          initial={{ pathLength: 0 }}
                          animate={{ pathLength: 1 }}
                          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--rm-ink)] truncate">
                        {validationFeedback.orderNumber} · {validationFeedback.title}
                      </p>
                      <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                        {validationFeedback.subtitle}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setValidationFeedback(null)}
                    aria-label={t('common.close')}
                    className="p-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Barre de recherche & période */}
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher par n° commande, client, téléphone, table ou plat..."
                  data-testid="orders-search-input"
                  className="w-full pl-9 pr-8 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Effacer la recherche"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] shrink-0" />
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  aria-label="Date de début"
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                <span className="text-[var(--rm-ink-muted)]">au</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  aria-label="Date de fin"
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                {(startDate || endDate) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartDate('');
                      setEndDate('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] text-xs font-semibold cursor-pointer"
                  >
                    Réinitialiser
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {FILTER_IDS.map((tabId) => {
                  const isActive = filter === tabId;
                  return (
                    <button
                      key={tabId}
                      type="button"
                      onClick={() => setFilter(tabId)}
                      className={`relative px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'text-white'
                          : 'bg-[var(--rm-surface)] border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="orders-active-filter"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                        />
                      )}
                      <span className="relative z-10">
                        {t(`orders.filters.${tabId}`)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                {visible.length} commande{visible.length > 1 ? 's' : ''}
              </span>
            </div>

            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
                    <tr>
                      <th className="px-5 py-3 font-semibold">
                        {t('dashboard.orderNoCol')}
                      </th>
                      <th className="px-5 py-3 font-semibold">
                        {t('dashboard.customerTableCol')}
                      </th>
                      <th className="px-5 py-3 font-semibold">
                        {t('common.channel')}
                      </th>
                      <th className="px-5 py-3 font-semibold">
                        {t('orders.itemsCol')}
                      </th>
                      <th className="px-5 py-3 font-semibold">
                        {t('common.status')}
                      </th>
                      <th className="px-5 py-3 font-semibold text-right">
                        {t('common.total')}
                      </th>
                      <th className="px-5 py-3 font-semibold text-right">
                        {t('common.paid')}
                      </th>
                      <th className="px-5 py-3 font-semibold text-right">
                        {t('common.action')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                    {paginated.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="px-5 py-10 text-center text-sm text-[var(--rm-ink-muted)]"
                        >
                          {t('orders.emptyFiltered')}
                        </td>
                      </tr>
                    ) : (
                      paginated.map((ord, index) => {
                        const isRecentlyValidated = recentlyValidatedId === ord.id;
                        const quickAction = getQuickNextAction(ord.status);
                        const quickActionBusy =
                          quickAction &&
                          updatingActionKey === `${ord.id}:${quickAction.nextStatus}`;

                        return (
                          <motion.tr
                            key={ord.id}
                            data-testid={`order-row-${ord.id}`}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{
                              opacity: 1,
                              y: 0,
                              backgroundColor: isRecentlyValidated
                                ? 'rgba(20, 184, 166, 0.10)'
                                : 'rgba(20, 184, 166, 0)',
                            }}
                            transition={{
                              opacity: { duration: 0.16, delay: Math.min(index * 0.02, 0.16) },
                              y: { duration: 0.18, delay: Math.min(index * 0.02, 0.16) },
                              backgroundColor: { duration: 0.45 },
                            }}
                            className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                          >
                            <td className="px-5 py-3 font-mono font-bold text-[var(--rm-ink)]">
                              {ord.orderNumber}
                              <div className="text-[11px] font-normal text-[var(--rm-ink-muted)]">
                                {formatTimeFr(ord.createdAt)} · {ord.createdAt.slice(0, 10)}
                              </div>
                            </td>
                            <td className="px-5 py-3 text-[var(--rm-ink)]">
                              <div>{ord.tableLabel || ord.customerName}</div>
                              {ord.customerPhone && (
                                <div className="text-[11px] text-[var(--rm-ink-muted)] font-mono">
                                  {ord.customerPhone}
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)]">
                              <div>{getChannelLabel(ord.orderType)}</div>
                              {ord.orderType === 'DELIVERY' && ord.deliveryZone && (
                                <div className="text-[10px] text-[#FF8738] font-medium">
                                  {ord.deliveryZone}
                                </div>
                              )}
                              {ord.orderType === 'CLICK_COLLECT' && ord.scheduledSlot && (
                                <div className="text-[10px] text-[#14B8A6] font-medium">
                                  {ord.scheduledSlot}
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)] max-w-xs truncate">
                              {ord.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                            </td>
                            <td className="px-5 py-3 text-xs font-semibold">
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.span
                                  key={ord.status}
                                  initial={{ opacity: 0, y: -4 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: 4 }}
                                  transition={{ duration: 0.16 }}
                                  className={`inline-flex items-center gap-1.5 ${
                                    ord.status === 'PAID' || ord.status === 'SERVED'
                                      ? 'text-[#14B8A6]'
                                      : ord.status === 'CANCELLED'
                                        ? 'text-[#E05252]'
                                        : 'text-[#FF8738]'
                                  }`}
                                >
                                  {isRecentlyValidated && (
                                    <Check className="w-3.5 h-3.5 text-[#14B8A6]" />
                                  )}
                                  <span>{getOrderStatusLabel(ord.status)}</span>
                                </motion.span>
                              </AnimatePresence>
                            </td>
                            <td className="px-5 py-3 text-right font-semibold text-[var(--rm-ink)] tabular-nums">
                              {formatFcfa(ord.totalXof)}
                            </td>
                            <td className="px-5 py-3 text-right tabular-nums text-[var(--rm-ink-muted)]">
                              {formatFcfa(ord.paidXof)}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-2">
                                {quickAction && (
                                  <motion.button
                                    whileTap={{ scale: 0.96 }}
                                    type="button"
                                    disabled={Boolean(updatingActionKey)}
                                    data-testid={`order-quick-validate-${ord.id}`}
                                    onClick={() =>
                                      void changeStatus(ord, quickAction.nextStatus)
                                    }
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${quickAction.toneClass}`}
                                  >
                                    {quickActionBusy && (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    )}
                                    <span>{quickAction.label}</span>
                                  </motion.button>
                                )}
                                <button
                                  type="button"
                                  data-testid={`order-details-btn-${ord.id}`}
                                  onClick={() => {
                                    setSelected(ord);
                                    setWaPhone(ord.customerPhone || '');
                                    setWaLink(null);
                                  }}
                                  className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {t('common.details')}
                                </button>
                              </div>
                            </td>
                          </motion.tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-5 py-3 border-t border-[var(--rm-border-subtle)] flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                  <span className="tabular-nums">
                    Page {safePage} / {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Précédent</span>
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      <span>Suivant</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}

        <AnimatePresence>
          {selected && (
            <motion.div
              key="order-detail-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setSelected(null);
                }
              }}
              className="fixed inset-0 z-50 bg-[#0B1220]/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto receipt-print-backdrop"
            >
              <motion.div
                key={`order-detail-sheet-${selected.id}`}
                data-testid="order-detail-modal"
                initial={{ opacity: 0, scale: 0.96, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 10 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="relative bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-lg w-full p-6 space-y-4 my-8 receipt-print-sheet overflow-hidden"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <RestaurantLogoAvatar
                      logoUrl={user?.restaurantLogoUrl}
                      name={user?.restaurantName}
                      sizeClass="w-11 h-11"
                      roundedClass="rounded-xl"
                      textClass="text-sm"
                      testId="receipt-restaurant-logo"
                    />
                    <div className="min-w-0">
                      {user?.restaurantName && (
                        <p className="text-xs font-extrabold text-[var(--rm-ink)] truncate">
                          {user.restaurantName}
                        </p>
                      )}
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold text-[var(--rm-ink)] font-mono">
                          {selected.orderNumber}
                        </h3>
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.span
                            key={selected.status}
                            initial={{ opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 4 }}
                            transition={{ duration: 0.16 }}
                            className={`text-xs font-semibold ${
                              selected.status === 'PAID' ||
                              selected.status === 'SERVED'
                                ? 'text-[#14B8A6]'
                                : selected.status === 'CANCELLED'
                                  ? 'text-[#E05252]'
                                  : 'text-[#FF8738]'
                            }`}
                          >
                            {getOrderStatusLabel(selected.status)}
                          </motion.span>
                        </AnimatePresence>
                      </div>
                      <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                        {selected.tableLabel || selected.customerName} ·{' '}
                        {getChannelLabel(selected.orderType)} ·{' '}
                        {formatDateTimeFr(selected.createdAt)}
                      </p>
                      {selected.customerPhone && (
                        <p className="text-xs font-mono text-[var(--rm-ink)] mt-0.5">
                          Tél : {selected.customerPhone}
                          {selected.customerEmail ? ` · ${selected.customerEmail}` : ''}
                        </p>
                      )}
                      {!selected.customerPhone && selected.customerEmail && (
                        <p className="text-xs text-[var(--rm-ink)] mt-0.5">
                          E-mail : {selected.customerEmail}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="text-xs text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer no-print shrink-0"
                  >
                    {t('common.close')}
                  </button>
                </div>

                {/* Animated Progress Rail */}
                {selected.status !== 'CANCELLED' && (
                  <div className="no-print rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border-subtle)] px-3.5 py-3 space-y-2">
                    <div className="relative h-1.5 rounded-full bg-[var(--rm-border)] overflow-hidden">
                      <motion.div
                        initial={false}
                        animate={{
                          scaleX:
                            selectedStepIndex >= 0
                              ? (selectedStepIndex + 1) / ORDER_PROGRESS_STEPS.length
                              : 0,
                        }}
                        transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                        style={{ transformOrigin: '0% 50%' }}
                        className={`h-full w-full rounded-full ${
                          selectedStepIndex >= 2 ? 'bg-[#14B8A6]' : 'bg-[#FF8738]'
                        }`}
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1 text-[11px]">
                      {ORDER_PROGRESS_STEPS.map((step, idx) => {
                        const completed = idx <= selectedStepIndex;
                        const active = idx === selectedStepIndex;
                        return (
                          <div
                            key={step.status}
                            className={`flex items-center gap-1 transition-colors ${
                              active
                                ? 'font-bold text-[var(--rm-ink)]'
                                : completed
                                  ? 'font-medium text-[#14B8A6]'
                                  : 'text-[var(--rm-ink-muted)]'
                            }`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-full flex items-center justify-center text-[9px] shrink-0 transition-colors ${
                                active
                                  ? 'bg-[#FF8738] text-white'
                                  : completed
                                    ? 'bg-[#14B8A6] text-white'
                                    : 'bg-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                              }`}
                            >
                              {completed ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                            </span>
                            <span className="truncate">{step.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Visual Validation Confirmation Animation inside Modal */}
                <AnimatePresence mode="wait">
                  {validationFeedback && validationFeedback.orderId === selected.id && (
                    <motion.div
                      key={validationFeedback.key}
                      data-testid="order-validation-animation"
                      initial={{ opacity: 0, y: -8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                      className={`no-print rounded-xl border p-3.5 flex items-center gap-3.5 ${
                        validationFeedback.tone === 'red'
                          ? 'border-red-300/70 dark:border-red-900/60 bg-red-50/90 dark:bg-red-950/30'
                          : validationFeedback.tone === 'orange'
                            ? 'border-[#FF8738]/40 bg-[#FF8738]/10'
                            : 'border-[#14B8A6]/40 bg-[#14B8A6]/10'
                      }`}
                    >
                      <div
                        className={`relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white ${
                          validationFeedback.tone === 'red'
                            ? 'bg-[#E05252]'
                            : validationFeedback.tone === 'orange'
                              ? 'bg-[#FF8738]'
                              : 'bg-[#14B8A6]'
                        }`}
                      >
                        <motion.span
                          initial={{ scale: 0.85, opacity: 0.65 }}
                          animate={{ scale: 1.65, opacity: 0 }}
                          transition={{ duration: 0.7, ease: 'easeOut' }}
                          className={`absolute inset-0 rounded-full ${
                            validationFeedback.tone === 'red'
                              ? 'bg-[#E05252]'
                              : validationFeedback.tone === 'orange'
                                ? 'bg-[#FF8738]'
                                : 'bg-[#14B8A6]'
                          }`}
                        />
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          className="w-5 h-5 relative z-10"
                          aria-hidden="true"
                        >
                          <motion.circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="currentColor"
                            strokeWidth={1.75}
                            strokeOpacity={0.35}
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.28, ease: 'easeOut' }}
                          />
                          <motion.path
                            d="M7.5 12.5l3 3 6-6.5"
                            stroke="currentColor"
                            strokeWidth={2.4}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{
                              duration: 0.34,
                              delay: 0.08,
                              ease: [0.16, 1, 0.3, 1],
                            }}
                          />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-[var(--rm-ink)]">
                          {validationFeedback.title}
                        </p>
                        <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                          {validationFeedback.subtitle}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {(selected.deliveryAddress ||
                  selected.deliveryZone ||
                  selected.scheduledSlot ||
                  selected.notes ||
                  selected.promoCode ||
                  (selected.loyaltyPointsUsed ?? 0) > 0 ||
                  (selected.loyaltyPointsEarned ?? 0) > 0 ||
                  (typeof selected.deliveryLat === 'number' &&
                    typeof selected.deliveryLng === 'number')) && (
                  <div className="rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border-subtle)] p-3.5 space-y-1.5 text-xs">
                    {selected.deliveryZone && (
                      <p className="flex items-center gap-1.5 text-[var(--rm-ink)]">
                        <MapPin className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                        <span>
                          <strong>Zone :</strong> {selected.deliveryZone}
                          {selected.deliveryFeeXof
                            ? ` (${formatFcfa(selected.deliveryFeeXof)})`
                            : ''}
                        </span>
                      </p>
                    )}
                    {typeof selected.deliveryDistanceKm === 'number' && (
                      <p className="text-[var(--rm-ink-muted)] tabular-nums">
                        <strong>Distance estimée :</strong>{' '}
                        {selected.deliveryDistanceKm.toFixed(1)} km
                        {typeof selected.deliveryDurationMin === 'number'
                          ? ` · ~${selected.deliveryDurationMin} min`
                          : ''}
                      </p>
                    )}
                    {selected.deliveryAddress && (
                      <p className="text-[var(--rm-ink)]">
                        <strong>Adresse de livraison :</strong>{' '}
                        {selected.deliveryAddress}
                      </p>
                    )}
                    {typeof selected.deliveryLat === 'number' &&
                      typeof selected.deliveryLng === 'number' && (
                        <p className="flex flex-wrap items-center gap-2.5 text-[11px]">
                          <span className="font-mono tabular-nums text-[#14B8A6] font-semibold">
                            GPS : {selected.deliveryLat.toFixed(5)},{' '}
                            {selected.deliveryLng.toFixed(5)}
                          </span>
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                              `${selected.deliveryLat},${selected.deliveryLng}`,
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-bold text-[#FF8738] hover:underline"
                          >
                            Ouvrir l’adresse sur Google Maps ↗
                          </a>
                        </p>
                      )}
                    {selected.scheduledSlot && (
                      <p className="text-[var(--rm-ink)]">
                        <strong>Créneau de retrait :</strong>{' '}
                        {selected.scheduledSlot}
                      </p>
                    )}
                    {selected.promoCode && (
                      <p className="flex items-center gap-1.5 text-[#14B8A6] font-semibold">
                        <Tag className="w-3.5 h-3.5 shrink-0" />
                        <span>Code promo appliqué : {selected.promoCode}</span>
                      </p>
                    )}
                    {((selected.loyaltyPointsUsed ?? 0) > 0 ||
                      (selected.loyaltyPointsEarned ?? 0) > 0) && (
                      <p className="text-[var(--rm-ink-muted)]">
                        Fidélité :{' '}
                        {(selected.loyaltyPointsUsed ?? 0) > 0
                          ? `${selected.loyaltyPointsUsed} pts utilisés`
                          : ''}
                        {(selected.loyaltyPointsUsed ?? 0) > 0 &&
                        (selected.loyaltyPointsEarned ?? 0) > 0
                          ? ' · '
                          : ''}
                        {(selected.loyaltyPointsEarned ?? 0) > 0
                          ? `+${selected.loyaltyPointsEarned} pts gagnés`
                          : ''}
                      </p>
                    )}
                    {selected.notes && (
                      <p className="text-[var(--rm-ink)] italic">
                        <strong>Notes :</strong> {selected.notes}
                      </p>
                    )}
                  </div>
                )}

                <div className="border-t border-b border-[var(--rm-border-subtle)] py-3 space-y-2 text-xs text-[var(--rm-ink)] max-h-56 overflow-y-auto">
                  {selected.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2">
                      <div>
                        <span>
                          <strong>{it.quantity}×</strong> {it.name}
                        </span>
                        {it.optionsSummary && (
                          <p className="text-[11px] text-[var(--rm-ink-muted)]">
                            {it.optionsSummary}
                          </p>
                        )}
                        {it.notes && (
                          <p className="text-[11px] italic text-[#FF8738]">
                            {it.notes}
                          </p>
                        )}
                      </div>
                      <span className="tabular-nums font-semibold shrink-0">
                        {formatFcfa(it.lineTotalXof)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1 text-xs">
                  {(selected.discountXof ?? 0) > 0 && (
                    <div className="flex justify-between text-[#14B8A6]">
                      <span>Remise / Fidélité</span>
                      <span className="tabular-nums font-semibold">
                        -{formatFcfa(selected.discountXof)}
                      </span>
                    </div>
                  )}
                  {(selected.deliveryFeeXof ?? 0) > 0 && (
                    <div className="flex justify-between text-[var(--rm-ink-muted)]">
                      <span>Frais de livraison</span>
                      <span className="tabular-nums">
                        {formatFcfa(selected.deliveryFeeXof || 0)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-[var(--rm-ink)] pt-1">
                    <span>{t('common.totalTtc')}</span>
                    <span className="tabular-nums">
                      {formatFcfa(selected.totalXof)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-[var(--rm-ink-muted)]">
                    <span>Encaissé</span>
                    <span className="tabular-nums">
                      {formatFcfa(selected.paidXof)}
                    </span>
                  </div>
                </div>

                {/* Progression de statut + POS + Impression */}
                <div className="flex flex-wrap gap-2 pt-2 no-print">
                  {selected.status === 'PENDING' && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={Boolean(updatingActionKey)}
                      data-testid="modal-validate-prep-btn"
                      onClick={() => void changeStatus(selected, 'IN_PREPARATION')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {updatingActionKey === `${selected.id}:IN_PREPARATION` && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>En préparation</span>
                    </motion.button>
                  )}
                  {(selected.status === 'PENDING' ||
                    selected.status === 'IN_PREPARATION') && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={Boolean(updatingActionKey)}
                      data-testid="modal-validate-ready-btn"
                      onClick={() => void changeStatus(selected, 'READY')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {updatingActionKey === `${selected.id}:READY` && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Marquer Prête</span>
                    </motion.button>
                  )}
                  {selected.status !== 'PAID' &&
                    selected.status !== 'CANCELLED' &&
                    selected.status !== 'SERVED' && (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        disabled={Boolean(updatingActionKey)}
                        data-testid="modal-validate-served-btn"
                        onClick={() => void changeStatus(selected, 'SERVED')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {updatingActionKey === `${selected.id}:SERVED` && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>{t('orders.markServed')}</span>
                      </motion.button>
                    )}
                  {selected.status !== 'PAID' &&
                    selected.status !== 'CANCELLED' && (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={() => {
                          const oid = selected.id;
                          setSelected(null);
                          navigate(`/app/pos?orderId=${oid}`);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-bold cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Encaisser au POS</span>
                      </motion.button>
                    )}
                  <button
                    type="button"
                    disabled={printing}
                    onClick={() => void handlePrintReceipt(selected)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{printing ? 'Impression...' : 'Imprimer ticket'}</span>
                  </button>
                  {selected.status !== 'PAID' &&
                    selected.status !== 'CANCELLED' &&
                    selected.status !== 'SERVED' &&
                    Number(selected.paidXof || 0) <= 0 && (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        disabled={Boolean(updatingActionKey)}
                        onClick={() => void changeStatus(selected, 'CANCELLED')}
                        className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-[#E05252] text-xs font-semibold cursor-pointer ml-auto disabled:opacity-60"
                      >
                        {t('common.cancel')}
                      </motion.button>
                    )}
                </div>

                <div className="pt-3 border-t border-[var(--rm-border-subtle)] space-y-2 no-print">
                  <p className="text-xs font-semibold text-[var(--rm-ink)] flex items-center gap-1.5">
                    <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                    <span>Reçu digital WhatsApp</span>
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      placeholder="Ex: 0700000000"
                      value={waPhone}
                      onChange={(e) => setWaPhone(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                    />
                    <button
                      type="button"
                      disabled={sendingWa || !waPhone.trim()}
                      onClick={() => void sendWhatsappReceipt()}
                      className="px-3 py-1.5 rounded-lg bg-[#25D366] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {sendingWa ? '...' : 'Envoyer'}
                    </button>
                  </div>
                  {(() => {
                    const safeWaLink = sanitizeExternalHref(waLink);
                    return safeWaLink ? (
                      <a
                        href={safeWaLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#25D366] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Ouvrir WhatsApp avec le ticket prêt</span>
                      </a>
                    ) : null;
                  })()}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </RestaurantLayout>
    </MotionConfig>
  );
}
