import {
  BellRing,
  Check,
  CheckCircle2,
  CreditCard,
  MapPin,
  Printer,
  Receipt,
  Search,
  StickyNote,
  User,
  X,
} from 'lucide-react';
import {
  formatFcfa,
  formatTimeFr,
  getOrderStatusLabel,
  getPaymentMethodLabel,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { PAYMENT_METHODS, type LastReceiptState } from './waiterTypes';
import type {
  Order,
  PaymentMethod,
  RestaurantNotification,
  TableCall,
} from '../../types';

interface WaiterAlertsTabProps {
  tableCalls: TableCall[];
  waiterAlerts: RestaurantNotification[];
  orders: Order[];
  onAckCall: (callId: string) => void;
  onAckNotification: (notifId: string) => void;
  onPayOrder: (order: Order) => void;
}

export function WaiterAlertsTab({
  tableCalls,
  waiterAlerts,
  orders,
  onAckCall,
  onAckNotification,
  onPayOrder,
}: WaiterAlertsTabProps) {
  return (
    <section data-testid="waiter-tab-alerts" className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-base font-extrabold">
            Alertes & Appels en direct
          </h1>
          <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
            {tableCalls.length} appel(s) table · {waiterAlerts.length}{' '}
            notification(s) commande
          </p>
        </div>
      </div>

      {tableCalls.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#E6661D] dark:text-[#FF8738]">
            Appels clients à traiter
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {tableCalls.map((call) => (
              <div
                key={call.id}
                className="rounded-2xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#FF8738] text-white flex items-center justify-center shrink-0">
                    {call.callType === 'BILL' ? (
                      <Receipt className="w-5 h-5" />
                    ) : (
                      <BellRing className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold truncate">
                      {call.tableLabel} ·{' '}
                      {call.callType === 'BILL'
                        ? 'Addition demandée'
                        : 'Appel serveur'}
                    </p>
                    <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                      {formatTimeFr(call.createdAt)}
                      {call.note ? ` · ${call.note}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onAckCall(call.id)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#14B8A6] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Acquitter</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
          Détails des commandes reçues
        </h2>
        {waiterAlerts.length === 0 ? (
          <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-8 text-center text-sm text-[var(--rm-ink-muted)]">
            Aucune nouvelle alerte commande pour le moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {waiterAlerts.map((n) => {
              const d = n.orderDetails;
              const matchOrder = n.orderId
                ? orders.find((o) => o.id === n.orderId)
                : undefined;
              const canPayThis =
                matchOrder &&
                matchOrder.status !== 'CANCELLED' &&
                matchOrder.totalXof > matchOrder.paidXof;

              return (
                <div
                  key={n.id}
                  className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden"
                >
                  <div className="px-4 py-2.5 bg-[#182333] dark:bg-[#1E293B] text-white flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold truncate">
                      {n.title}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums opacity-85 shrink-0">
                      {formatTimeFr(n.createdAt)}
                    </span>
                  </div>
                  <div className="p-3.5 space-y-2.5">
                    {d ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-extrabold">
                            {d.orderNumber}
                            {d.tableLabel ? ` · ${d.tableLabel}` : ''}
                            {d.tableZone ? ` (${d.tableZone})` : ''}
                          </span>
                          <span className="text-[var(--rm-ink-muted)] font-semibold">
                            {getOrderStatusLabel(d.status)}
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {d.items.map((it, idx) => (
                            <li
                              key={`${n.id}-${idx}`}
                              className="rounded-lg bg-[var(--rm-surface-muted)] px-2.5 py-1.5 text-xs flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="font-bold">
                                  <span className="text-[#FF8738] mr-1.5 tabular-nums">
                                    {it.quantity}×
                                  </span>
                                  {it.name}
                                </span>
                                {it.optionsSummary && (
                                  <p className="text-[11px] text-[var(--rm-ink-muted)]">
                                    {it.optionsSummary}
                                  </p>
                                )}
                                {it.notes && (
                                  <p className="text-[11px] font-medium text-[#D97706] dark:text-[#FBBF24]">
                                    Note : {it.notes}
                                  </p>
                                )}
                              </div>
                              {it.lineTotalXof !== undefined && (
                                <span className="font-mono text-[11px] tabular-nums shrink-0">
                                  {formatFcfa(it.lineTotalXof)}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                        {d.notes && (
                          <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 px-2.5 py-1.5 text-xs">
                            <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#D97706]" />
                            <span>{d.notes}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-2 border-t border-[var(--rm-border-subtle)] text-xs font-extrabold tabular-nums">
                          <span className="inline-flex items-center gap-1 text-[var(--rm-ink-muted)] font-medium">
                            <User className="w-3.5 h-3.5" />
                            {d.customerName}
                          </span>
                          <span className="text-sm">
                            {formatFcfa(d.totalXof)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-[var(--rm-ink-muted)]">
                        {n.message}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      {canPayThis && matchOrder && (
                        <button
                          type="button"
                          onClick={() => onPayOrder(matchOrder)}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#FF8738] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CreditCard className="w-4 h-4" />
                          <span>Encaisser</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onAckNotification(n.id)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#14B8A6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        <span>Acquitter</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

interface WaiterPayTabProps {
  unpaidCount: number;
  filteredUnpaidOrders: Order[];
  paySearch: string;
  onChangePaySearch: (q: string) => void;
  lastReceipt: LastReceiptState | null;
  restaurantName?: string | null;
  restaurantLogoUrl?: string | null;
  onDismissReceipt: () => void;
  onPrintReceipt: () => void;
  onOpenPaySheet: (ord: Order) => void;
}

export function WaiterPayTab({
  unpaidCount,
  filteredUnpaidOrders,
  paySearch,
  onChangePaySearch,
  lastReceipt,
  restaurantName,
  restaurantLogoUrl,
  onDismissReceipt,
  onPrintReceipt,
  onOpenPaySheet,
}: WaiterPayTabProps) {
  return (
    <section data-testid="waiter-tab-pay" className="space-y-3">
      <div className="flex items-center justify-between gap-2 no-print">
        <div>
          <h1 className="text-base font-extrabold">Additions à encaisser</h1>
          <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
            {unpaidCount} commande(s) ouverte(s)
          </p>
        </div>
      </div>

      {lastReceipt && (
        <div
          data-testid="mobile-payment-receipt"
          className="rounded-2xl border border-[#14B8A6] bg-[#14B8A6]/10 p-4 space-y-2.5 receipt-print-sheet"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <RestaurantLogoAvatar
                logoUrl={restaurantLogoUrl}
                name={restaurantName}
                sizeClass="w-9 h-9"
                roundedClass="rounded-xl"
                textClass="text-xs"
                testId="receipt-restaurant-logo"
              />
              <div className="min-w-0">
                {restaurantName && (
                  <p className="text-xs font-extrabold text-[var(--rm-ink)] truncate">
                    {restaurantName}
                  </p>
                )}
                <div className="flex items-center gap-1.5 text-[#0D9488] dark:text-[#2DD4BF] font-extrabold text-sm">
                  <CheckCircle2 className="w-4 h-4 shrink-0 no-print" />
                  <span>Paiement validé · {lastReceipt.orderNumber}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissReceipt}
              className="p-1.5 text-[var(--rm-ink-muted)] cursor-pointer no-print"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {lastReceipt.items && lastReceipt.items.length > 0 && (
            <div className="border-t border-b border-dashed border-[var(--rm-border)] py-2 space-y-1 text-xs">
              {lastReceipt.items.map((item, idx) => (
                <div key={`${item.name}-${idx}`} className="flex justify-between gap-2">
                  <span>{item.quantity}× {item.name}</span>
                  <span className="tabular-nums font-semibold">
                    {formatFcfa(item.lineTotalXof)}
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(lastReceipt.paidAmount)} réglé en{' '}
            {getPaymentMethodLabel(lastReceipt.method)} · Réf.{' '}
            <span className="font-mono">{lastReceipt.reference}</span>
          </p>
          <button
            type="button"
            onClick={onPrintReceipt}
            className="min-h-[44px] w-full rounded-xl bg-[#182333] dark:bg-[#223044] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer no-print"
          >
            <Printer className="w-4 h-4" />
            <span>Imprimer le ticket</span>
          </button>
        </div>
      )}

      <div className="relative no-print">
        <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={paySearch}
          onChange={(e) => onChangePaySearch(e.target.value)}
          placeholder="Filtrer par table, n° de commande ou client…"
          className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-sm text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)]"
        />
      </div>

      {filteredUnpaidOrders.length === 0 ? (
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-8 text-center text-sm text-[var(--rm-ink-muted)] no-print">
          Aucune addition ouverte à encaisser.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 no-print">
          {filteredUnpaidOrders.map((ord) => {
            const remaining = Math.max(0, ord.totalXof - ord.paidXof);
            return (
              <div
                key={ord.id}
                data-testid={`mobile-pay-order-${ord.id}`}
                className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-extrabold">
                      {ord.orderNumber}
                    </span>
                    <span className="text-xs font-bold text-[#FF8738]">
                      {getOrderStatusLabel(ord.status)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--rm-ink-muted)] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {ord.tableLabel
                        ? `${ord.tableLabel}${ord.tableZone ? ` · ${ord.tableZone}` : ''}`
                        : 'À emporter'}{' '}
                      · {ord.customerName}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--rm-ink-muted)] truncate">
                    {ord.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </p>
                </div>

                <div className="pt-2 border-t border-[var(--rm-border-subtle)] flex items-center justify-between gap-3">
                  <div className="tabular-nums">
                    <p className="text-[11px] text-[var(--rm-ink-muted)]">
                      Reste à payer
                    </p>
                    <p className="text-base font-extrabold text-[var(--rm-ink)]">
                      {formatFcfa(remaining)}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid={`mobile-pay-open-${ord.id}`}
                    onClick={() => onOpenPaySheet(ord)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Encaisser</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface WaiterPaySheetProps {
  paySheetOrder: Order | null;
  onClose: () => void;
  payMethod: PaymentMethod;
  onChangePayMethod: (method: PaymentMethod) => void;
  payAmount: number;
  onChangePayAmount: (amount: number) => void;
  paying: boolean;
  onConfirmPayment: () => void;
}

export function WaiterPaySheet({
  paySheetOrder,
  onClose,
  payMethod,
  onChangePayMethod,
  payAmount,
  onChangePayAmount,
  paying,
  onConfirmPayment,
}: WaiterPaySheetProps) {
  if (!paySheetOrder) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        data-testid="mobile-pay-sheet"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[var(--rm-surface)] border-t sm:border border-[var(--rm-border)] p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-[var(--rm-border)] rounded-full mx-auto sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold font-mono">
              Encaisser {paySheetOrder.orderNumber}
            </h2>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {paySheetOrder.tableLabel || 'À emporter'} ·{' '}
              {paySheetOrder.customerName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[var(--rm-ink-muted)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-2xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] p-3.5 space-y-1 text-xs tabular-nums">
          <div className="flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">Total</span>
            <span className="font-bold">
              {formatFcfa(paySheetOrder.totalXof)}
            </span>
          </div>
          {paySheetOrder.paidXof > 0 && (
            <div className="flex justify-between">
              <span className="text-[var(--rm-ink-muted)]">Déjà réglé</span>
              <span className="font-bold text-[#14B8A6]">
                -{formatFcfa(paySheetOrder.paidXof)}
              </span>
            </div>
          )}
          <div className="flex justify-between text-sm font-extrabold pt-1 border-t border-[var(--rm-border)]">
            <span>Reste à encaisser</span>
            <span className="text-[#FF8738]">
              {formatFcfa(
                Math.max(0, paySheetOrder.totalXof - paySheetOrder.paidXof),
              )}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-bold text-[var(--rm-ink-muted)]">
            Mode de règlement
          </p>
          <div className="grid grid-cols-2 gap-2">
            {PAYMENT_METHODS.map((pm) => (
              <button
                key={pm.id}
                type="button"
                onClick={() => onChangePayMethod(pm.id)}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                  payMethod === pm.id
                    ? 'border-[#FF8738] bg-[#FF8738]/15 text-[#E6661D] dark:text-[#FF8738]'
                    : 'border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]'
                }`}
              >
                {pm.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-[var(--rm-ink-muted)]">
              Montant (FCFA)
            </span>
            <button
              type="button"
              onClick={() =>
                onChangePayAmount(
                  Math.max(0, paySheetOrder.totalXof - paySheetOrder.paidXof),
                )
              }
              className="text-[#FF8738] font-bold cursor-pointer"
            >
              Tout solder
            </button>
          </div>
          <input
            type="number"
            inputMode="numeric"
            step={1}
            min={1}
            value={payAmount || ''}
            onKeyDown={(e) => preventDecimalKeyDown(e)}
            onChange={(e) =>
              onChangePayAmount(parseIntInput(e.target.value, 0, 0))
            }
            className="w-full min-h-[48px] px-3.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-base font-extrabold tabular-nums"
          />
        </div>

        <button
          type="button"
          disabled={paying || payAmount <= 0}
          data-testid="mobile-confirm-pay-btn"
          onClick={onConfirmPayment}
          className="w-full min-h-[48px] rounded-2xl bg-[#14B8A6] hover:bg-[#0D9488] text-white text-sm font-extrabold cursor-pointer disabled:opacity-50"
        >
          {paying ? 'Validation…' : `Valider ${formatFcfa(payAmount)}`}
        </button>
      </div>
    </div>
  );
}
