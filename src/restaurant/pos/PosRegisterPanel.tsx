import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calculator,
  CalendarDays,
  CloudUpload,
  Keyboard,
  KeyRound,
  RefreshCw,
  Smartphone,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DownloadAppButton } from '../../components/MobilePwaInstallPrompt';
import { formatFcfa, getPaymentMethodLabel, getRoleLabel } from '../../utils/format';
import { formatCacheTime } from './posTypes';
import type {
  OfflineCreateOrderEntry,
  OfflinePayOrderEntry,
  OfflineQueueEntry,
} from './posOfflineDb';
import type {
  AuthUser,
  Order,
  RegisterDailySummary,
  RegisterGlobalSummary,
} from '../../types';

interface PosShortcutsAndRevenueProps {
  user: AuthUser | null;
  registerOpen: boolean | null;
  isOnline: boolean;
  cachedAt: string | null;
  offlineQueue: OfflineQueueEntry[];
  pendingCount: number;
  failedCount: number;
  syncing: boolean;
  onNewCustomerShortcut: () => void;
  onCancelShortcut: () => void;
  onOpenRegisterModal: (tab: 'session' | 'calendar') => void;
  onOpenPinModal: () => void;
  onRunSync: (includeFailed: boolean) => void;
}

export function PosRegisterPanel({
  user,
  registerOpen,
  isOnline,
  cachedAt,
  offlineQueue,
  pendingCount,
  failedCount,
  syncing,
  onNewCustomerShortcut,
  onCancelShortcut,
  onOpenRegisterModal,
  onOpenPinModal,
  onRunSync,
}: PosShortcutsAndRevenueProps) {
  const { t } = useTranslation();

  return (
    <>
      <div
        data-testid="pos-shortcuts-bar"
        className="mb-4 px-3.5 py-2.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--rm-ink-muted)]"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rm-ink)]">
          <Keyboard className="w-3.5 h-3.5 text-[#FF8738]" />
          {t('pos.shortcutsBarLabel')}
        </span>
        <button
          type="button"
          onClick={onNewCustomerShortcut}
          className="inline-flex items-center gap-1.5 hover:text-[var(--rm-ink)] cursor-pointer"
        >
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[11px] font-bold text-[var(--rm-ink)]">
            F1
          </kbd>
          <span>{t('pos.shortcutNewClient')}</span>
        </button>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[11px] font-bold text-[var(--rm-ink)]">
            F2
          </kbd>
          <span>{t('pos.shortcutValidate')}</span>
        </span>
        <button
          type="button"
          onClick={onCancelShortcut}
          className="inline-flex items-center gap-1.5 hover:text-[var(--rm-ink)] cursor-pointer"
        >
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[11px] font-bold text-[var(--rm-ink)]">
            F3
          </kbd>
          <span>{t('pos.shortcutCancel')}</span>
        </button>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[11px] font-bold text-[var(--rm-ink)]">
            F4
          </kbd>
          <span>{t('pos.shortcutKitchen')}</span>
        </span>
        <span className="hidden sm:inline-flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[11px] font-bold text-[var(--rm-ink)]">
            /
          </kbd>
          <span>{t('pos.shortcutSearch')}</span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          {user && (
            <span
              data-testid="pos-active-operator"
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] text-[11px] font-semibold text-[var(--rm-ink)]"
            >
              <span className="w-2 h-2 rounded-full bg-[#14B8A6]" />
              <span>
                {user.fullName} · {getRoleLabel(user.role)}
              </span>
            </span>
          )}
          <button
            type="button"
            data-testid="pos-calendar-btn"
            onClick={() => onOpenRegisterModal('calendar')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] text-[var(--rm-ink)] text-xs font-semibold cursor-pointer"
          >
            <CalendarDays className="w-3.5 h-3.5 text-[#FF8738]" />
            <span>Calendrier recettes</span>
          </button>
          <button
            type="button"
            data-testid="pos-register-btn"
            onClick={() => onOpenRegisterModal('session')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
              registerOpen === true
                ? 'border-[#14B8A6]/50 bg-[#14B8A6]/10 text-[#14B8A6]'
                : 'border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[var(--rm-ink)] hover:border-[#FF8738]'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>{registerOpen ? 'Caisse ouverte · Z' : 'Caisse / Clôture Z'}</span>
          </button>
          <button
            type="button"
            data-testid="pos-pin-switch-btn"
            onClick={onOpenPinModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#14B8A6] text-[var(--rm-ink)] font-semibold cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#14B8A6]" />
            <span>Bascule PIN</span>
          </button>
          <Link
            to="/app/mobile/waiter"
            data-testid="pos-mobile-waiter-link"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] text-[var(--rm-ink)] font-semibold"
          >
            <Smartphone className="w-3.5 h-3.5 text-[#FF8738]" />
            <span className="hidden sm:inline">Mode Mobile</span>
          </Link>
          <DownloadAppButton
            compact
            appLabel="Resto’MAX POS & Serveur"
            testId="pos-download-app-btn"
            className="!min-h-[28px] !py-1 !px-2.5"
          />
        </div>
      </div>


      {(!isOnline || offlineQueue.length > 0) && (
        <div
          className={`mb-5 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            !isOnline
              ? 'bg-[#FF8738]/10 border-[#FF8738]/40 text-[var(--rm-ink)]'
              : failedCount > 0
                ? 'bg-[#E05252]/10 border-[#E05252]/40 text-[var(--rm-ink)]'
                : 'bg-[#14B8A6]/10 border-[#14B8A6]/40 text-[var(--rm-ink)]'
          }`}
        >
          <div className="flex items-start gap-3">
            {!isOnline ? (
              <WifiOff className="w-5 h-5 text-[#FF8738] shrink-0 mt-0.5" />
            ) : failedCount > 0 ? (
              <AlertTriangle className="w-5 h-5 text-[#E05252] shrink-0 mt-0.5" />
            ) : (
              <CloudUpload className="w-5 h-5 text-[#14B8A6] shrink-0 mt-0.5" />
            )}
            <div className="text-xs space-y-0.5">
              <p className="font-bold text-sm">
                {!isOnline
                  ? t('pos.offlineBannerTitle')
                  : t('pos.pendingBannerTitle', { count: offlineQueue.length })}
              </p>
              <p className="text-[var(--rm-ink-muted)]">
                {cachedAt
                  ? t('pos.cachedAt', { time: formatCacheTime(cachedAt) })
                  : t('pos.cacheReady')}
                {pendingCount > 0 &&
                  t('pos.pendingAutoSend', { count: pendingCount })}
                {failedCount > 0 && t('pos.failedCount', { count: failedCount })}
              </p>
            </div>
          </div>

          {isOnline && offlineQueue.length > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => onRunSync(true)}
              className="px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] hover:bg-[#223044] dark:hover:bg-[#F07322] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`}
              />
              <span>{syncing ? t('pos.syncing') : t('pos.syncNow')}</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function PosRevenueSummarySection({
  registerDaily,
  registerGlobal,
  onOpenCalendar,
}: {
  registerDaily: RegisterDailySummary | null;
  registerGlobal: RegisterGlobalSummary | null;
  onOpenCalendar: () => void;
}) {
  if (!registerDaily && !registerGlobal) return null;

  return (
    <div
      data-testid="pos-revenue-summary"
      className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
    >
      {registerDaily && (
        <div className="rounded-xl border border-[#14B8A6]/40 bg-[var(--rm-surface)] px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#14B8A6] flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              <span>CA journalier (Aujourd’hui)</span>
            </p>
            <p
              data-testid="pos-daily-ca"
              className="text-lg font-extrabold text-[var(--rm-ink)] tabular-nums mt-0.5"
            >
              {formatFcfa(registerDaily.collectedXof)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate">
              {registerDaily.ordersCount} cmd · Esp.{' '}
              {formatFcfa(registerDaily.cashXof)} · Mob.{' '}
              {formatFcfa(registerDaily.mobileXof)}
            </p>
          </div>
        </div>
      )}

      {registerGlobal && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
              CA global cumulé
            </p>
            <p
              data-testid="pos-global-ca"
              className="text-lg font-extrabold text-[#FF8738] tabular-nums mt-0.5"
            >
              {formatFcfa(registerGlobal.collectedXof)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate">
              {registerGlobal.ordersCount} cmd ·{' '}
              {registerGlobal.paymentsCount} encaissement(s)
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenCalendar}
        className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer sm:col-span-2 lg:col-span-1"
      >
        <div>
          <p className="text-xs font-bold text-[var(--rm-ink)] flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-[#FF8738]" />
            <span>Calendrier des recettes</span>
          </p>
          <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
            Consulter les recettes jour par jour et le détail par mode
          </p>
        </div>
        <span className="text-xs font-bold text-[#FF8738] shrink-0">
          Ouvrir →
        </span>
      </button>
    </div>
  );
}

interface PosOfflineQueueSectionProps {
  restaurantId: string;
  offlineQueue: OfflineQueueEntry[];
  offlineOrders: OfflineCreateOrderEntry[];
  offlinePayments: OfflinePayOrderEntry[];
  isOnline: boolean;
  syncing: boolean;
  onOpenPayModal: (ord: Order, due: number) => void;
  onRetryOfflineEntry: (localId: string) => void;
  onDeleteOfflineEntry: (localId: string) => void;
}

export function PosOfflineQueueSection({
  restaurantId,
  offlineQueue,
  offlineOrders,
  offlinePayments,
  isOnline,
  syncing,
  onOpenPayModal,
  onRetryOfflineEntry,
  onDeleteOfflineEntry,
}: PosOfflineQueueSectionProps) {
  const { t } = useTranslation();
  if (offlineQueue.length === 0) return null;

  return (
    <div className="bg-[var(--rm-surface)] rounded-xl border border-[#FF8738]/40 p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[var(--rm-ink)]">
          {t('pos.offlineQueueTitle', { count: offlineQueue.length })}
        </h2>
        <span className="text-[11px] font-semibold text-[#FF8738]">
          {t('pos.indexedDbStorage')}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {offlineOrders.map((ord) => (
          <div
            key={ord.localId}
            className="p-3.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-bold text-[var(--rm-ink)]">
                  {ord.localOrderNumber} ·{' '}
                  {ord.preview.tableLabel || ord.preview.customerName}
                </p>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                    ord.status === 'FAILED'
                      ? 'bg-[#E05252]/15 text-[#E05252]'
                      : 'bg-[#FF8738]/15 text-[#FF8738]'
                  }`}
                >
                  {ord.status === 'FAILED'
                    ? ord.errorCode === 'CONFLICT'
                      ? t('pos.conflictStatus')
                      : t('pos.toVerify')
                    : t('pos.pendingStatus')}
                </span>
              </div>
              <p className="text-[11px] text-[var(--rm-ink-muted)] line-clamp-1">
                {ord.preview.itemsSummary
                  .map((i) => `${i.quantity}× ${i.name}`)
                  .join(', ')}
              </p>
              <p className="text-xs text-[var(--rm-ink)] font-bold tabular-nums">
                {formatFcfa(ord.preview.totalXof)}
                {ord.pendingPayment && (
                  <span className="ml-2 text-[11px] font-semibold text-[#14B8A6]">
                    {t('pos.paidBadge', {
                      method: getPaymentMethodLabel(ord.pendingPayment.method),
                    })}
                  </span>
                )}
              </p>
              {ord.lastError && (
                <p className="text-[11px] text-[#E05252]">{ord.lastError}</p>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              {!ord.pendingPayment && ord.status !== 'FAILED' && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPayModal(
                      {
                        id: ord.localId,
                        restaurantId,
                        orderNumber: ord.localOrderNumber,
                        orderType: ord.payload.orderType,
                        tableId: ord.payload.tableId,
                        tableLabel: ord.preview.tableLabel,
                        customerName: ord.preview.customerName,
                        status: 'PENDING',
                        subtotalXof: ord.preview.totalXof,
                        discountXof: ord.payload.discountXof,
                        taxXof: 0,
                        totalXof: ord.preview.totalXof,
                        paidXof: 0,
                        notes: '',
                        createdByUserId: null,
                        createdAt: ord.createdAt,
                        updatedAt: ord.createdAt,
                        items: [],
                      },
                      ord.preview.totalXof,
                    )
                  }
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('pos.collectBtn')}
                </button>
              )}
              {ord.status === 'FAILED' && (
                <>
                  {isOnline && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => onRetryOfflineEntry(ord.localId)}
                      className="py-1.5 px-2.5 rounded-lg border border-[#14B8A6]/40 text-[#14B8A6] hover:bg-[#14B8A6]/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {t('pos.retryEntry')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteOfflineEntry(ord.localId)}
                    className="py-1.5 px-2.5 rounded-lg border border-[#E05252]/40 text-[#E05252] hover:bg-[#E05252]/10 text-xs font-semibold cursor-pointer"
                  >
                    {t('common.delete')}
                  </button>
                </>
              )}
            </div>
          </div>
        ))}

        {offlinePayments.map((pay) => (
          <div
            key={pay.localId}
            className="p-3.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex flex-col justify-between gap-2"
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-bold text-[var(--rm-ink)]">
                  {t('pos.offlinePayLabel', {
                    orderNumber: pay.targetOrderNumber,
                  })}
                </p>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                    pay.status === 'FAILED'
                      ? 'bg-[#E05252]/15 text-[#E05252]'
                      : 'bg-[#14B8A6]/15 text-[#14B8A6]'
                  }`}
                >
                  {pay.status === 'FAILED'
                    ? pay.errorCode === 'CONFLICT'
                      ? t('pos.conflictStatus')
                      : t('pos.syncErrorStatus')
                    : t('pos.paymentPendingStatus')}
                </span>
              </div>
              <p className="text-xs font-bold text-[var(--rm-ink)] tabular-nums">
                {formatFcfa(pay.payload.amountXof)} ·{' '}
                {getPaymentMethodLabel(pay.payload.method)}
              </p>
              {pay.lastError && (
                <p className="text-[11px] text-[#E05252]">{pay.lastError}</p>
              )}
            </div>
            {pay.status === 'FAILED' && (
              <div className="flex items-center gap-2">
                {isOnline && (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => onRetryOfflineEntry(pay.localId)}
                    className="py-1 px-2.5 rounded-lg border border-[#14B8A6]/40 text-[#14B8A6] hover:bg-[#14B8A6]/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {t('pos.retryEntry')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteOfflineEntry(pay.localId)}
                  className="py-1 px-2.5 rounded-lg border border-[#E05252]/40 text-[#E05252] hover:bg-[#E05252]/10 text-xs font-semibold cursor-pointer"
                >
                  {t('common.delete')}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
