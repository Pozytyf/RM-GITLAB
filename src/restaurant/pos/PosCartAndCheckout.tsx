import React from 'react';
import { Award, BellRing, Check, Minus, Plus, Receipt, Tag, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatFcfa,
  formatTimeFr,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type { CartLine } from './posTypes';
import type { CustomerProfile, DiningTable, Order, TableCall } from '../../types';

interface PosCartAndCheckoutProps {
  orderType: 'DINE_IN' | 'TAKEAWAY';
  setOrderType: (t: 'DINE_IN' | 'TAKEAWAY') => void;
  tableId: string;
  setTableId: (id: string) => void;
  tables: DiningTable[];
  customerInputRef: React.RefObject<HTMLInputElement | null>;
  customerName: string;
  setCustomerName: (val: string) => void;
  customerPhone: string;
  onChangeCustomerPhone: (val: string) => void;
  promoCode: string;
  setPromoCode: (val: string) => void;
  matchedLoyaltyCustomer: CustomerProfile | null;
  useLoyaltyPoints: boolean;
  setUseLoyaltyPoints: (checked: boolean) => void;
  cart: CartLine[];
  onClearCart: () => void;
  onUpdateQty: (key: string, delta: number) => void;
  discountXof: number;
  setDiscountXof: (val: number) => void;
  netTotal: number;
  busy: boolean;
  isOnline: boolean;
  onSubmitOrder: (payImmediately: boolean) => void;
}

export function PosCartAndCheckout({
  orderType,
  setOrderType,
  tableId,
  setTableId,
  tables,
  customerInputRef,
  customerName,
  setCustomerName,
  customerPhone,
  onChangeCustomerPhone,
  promoCode,
  setPromoCode,
  matchedLoyaltyCustomer,
  useLoyaltyPoints,
  setUseLoyaltyPoints,
  cart,
  onClearCart,
  onUpdateQty,
  discountXof,
  setDiscountXof,
  netTotal,
  busy,
  isOnline,
  onSubmitOrder,
}: PosCartAndCheckoutProps) {
  const { t } = useTranslation();

  return (
    <div className="lg:col-span-4">
      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 sticky top-20 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            {t('pos.newTicketTitle')}
          </h2>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={onClearCart}
              className="text-xs text-[#E05252] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('pos.clearCart')}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setOrderType('DINE_IN')}
            className={`py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              orderType === 'DINE_IN'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            {t('common.dineIn')}
          </button>
          <button
            type="button"
            onClick={() => setOrderType('TAKEAWAY')}
            className={`py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              orderType === 'TAKEAWAY'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            {t('common.takeaway')}
          </button>
        </div>

        {orderType === 'DINE_IN' && (
          <select
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          >
            <option value="">{t('pos.selectTableOptional')}</option>
            {tables.map((tbl) => (
              <option key={tbl.id} value={tbl.id}>
                {tbl.label} ({tbl.zone})
              </option>
            ))}
          </select>
        )}

        <div className="grid grid-cols-1 gap-2">
          <input
            ref={customerInputRef}
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder={t('pos.customerNameOptional')}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => onChangeCustomerPhone(e.target.value)}
              placeholder="Tél. fidélité (optionnel)"
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
            />
            <div className="relative">
              <Tag className="w-3 h-3 text-[var(--rm-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="Code promo"
                className="w-full pl-7 pr-2.5 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs font-mono uppercase"
              />
            </div>
          </div>
          {matchedLoyaltyCustomer && (
            <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#14B8A6]/40 bg-[#14B8A6]/10 text-[11px] cursor-pointer">
              <span className="flex items-center gap-1.5 font-semibold text-[#14B8A6]">
                <Award className="w-3.5 h-3.5" />
                <span>
                  {matchedLoyaltyCustomer.fullName} ·{' '}
                  {matchedLoyaltyCustomer.loyaltyPoints} pts
                </span>
              </span>
              {matchedLoyaltyCustomer.loyaltyPoints > 0 && (
                <span className="inline-flex items-center gap-1 font-bold text-[var(--rm-ink)]">
                  <input
                    type="checkbox"
                    checked={useLoyaltyPoints}
                    onChange={(e) => setUseLoyaltyPoints(e.target.checked)}
                  />
                  <span>Utiliser</span>
                </span>
              )}
            </label>
          )}
        </div>

        <div className="border-t border-b border-[var(--rm-border-subtle)] py-3 max-h-64 overflow-y-auto space-y-2.5">
          {cart.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)] text-center py-6">
              {t('pos.cartEmptyHint')}
            </p>
          ) : (
            cart.map((c) => (
              <div
                key={c.key}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-[var(--rm-ink)] truncate">
                    {c.displayName}
                  </p>
                  {c.optionsLabel && (
                    <p className="text-[11px] text-[#14B8A6] truncate">
                      {c.optionsLabel}
                    </p>
                  )}
                  {c.notes && (
                    <p className="text-[11px] text-[var(--rm-ink-muted)] italic truncate">
                      Note: {c.notes}
                    </p>
                  )}
                  <p className="text-[var(--rm-ink-muted)] tabular-nums">
                    {formatFcfa(c.unitPriceXof + c.optionsDeltaXof)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateQty(c.key, -1)}
                    className="w-6 h-6 rounded border border-[var(--rm-border)] flex items-center justify-center hover:bg-[var(--rm-surface-hover)] text-[var(--rm-ink)] cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-5 text-center font-bold text-[var(--rm-ink)] tabular-nums">
                    {c.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty(c.key, 1)}
                    className="w-6 h-6 rounded border border-[var(--rm-border)] flex items-center justify-center hover:bg-[var(--rm-surface-hover)] text-[var(--rm-ink)] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--rm-ink-muted)]">
              {t('pos.discountLabel')}
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={discountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setDiscountXof(parseIntInput(e.target.value, 0, 0))
              }
              className="w-28 px-2 py-1 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-right tabular-nums"
            />
          </div>
          <div className="flex items-center justify-between text-base font-extrabold text-[var(--rm-ink)] pt-2 border-t border-[var(--rm-border-subtle)]">
            <span>{t('common.totalTtc')}</span>
            <span className="tabular-nums">{formatFcfa(netTotal)}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 pt-1">
          <button
            type="button"
            disabled={busy || cart.length === 0}
            onClick={() => onSubmitOrder(true)}
            className="w-full py-2.5 px-3 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <span>
              {isOnline
                ? t('pos.sendAndPayOnline')
                : t('pos.saveAndPayOffline')}
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-white/20 font-mono text-[10px]">
              F2
            </kbd>
          </button>
          <button
            type="button"
            disabled={busy || cart.length === 0}
            onClick={() => onSubmitOrder(false)}
            className="w-full py-2.5 px-3 rounded-lg bg-[#182333] hover:bg-[#223044] dark:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <span>
              {isOnline
                ? t('pos.sendToKitchenOnline')
                : t('pos.saveOfflineOpenTab')}
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-white/15 font-mono text-[10px]">
              F4
            </kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

interface PosOpenBillsSectionProps {
  openBillsRef: React.RefObject<HTMLDivElement | null>;
  openOrders: Order[];
  billCalls?: TableCall[];
  focusCheckout: boolean;
  pendingPayTotalsByOrderId: Map<string, number>;
  onOpenPayModal: (ord: Order, due: number) => void;
  onAckBillCall?: (callId: string) => void;
}

export function PosOpenBillsSection({
  openBillsRef,
  openOrders,
  billCalls = [],
  focusCheckout,
  pendingPayTotalsByOrderId,
  onOpenPayModal,
  onAckBillCall,
}: PosOpenBillsSectionProps) {
  const { t } = useTranslation();
  const hasAlerts = billCalls.length > 0 || openOrders.length > 0;

  return (
    <div
      ref={openBillsRef}
      id="pos-open-bills"
      data-testid="pos-collection-alerts"
      className={`mb-4 bg-[var(--rm-surface)] rounded-xl border transition-shadow ${
        focusCheckout
          ? 'border-[#14B8A6] ring-2 ring-[#14B8A6]/25'
          : hasAlerts
            ? 'border-[#FF8738]/50'
            : 'border-[var(--rm-border)]'
      } ${hasAlerts ? 'p-4 space-y-3' : 'px-4 py-2.5'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-[var(--rm-ink)]">
          {billCalls.length > 0 ? (
            <BellRing className="w-4 h-4 text-[#FF8738] animate-pulse shrink-0" />
          ) : (
            <Receipt className="w-4 h-4 text-[#14B8A6] shrink-0" />
          )}
          <span>Alertes d’encaissement</span>
          <span className="font-normal text-[var(--rm-ink-muted)] tabular-nums">
            · {billCalls.length} demande(s) d’addition · {openOrders.length}{' '}
            addition(s) en cours
          </span>
        </div>
        {!hasAlerts && (
          <span className="text-xs text-[var(--rm-ink-muted)]">
            Aucun encaissement en attente
          </span>
        )}
      </div>

      {billCalls.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {billCalls.map((call) => {
            const matchingOrder = openOrders.find(
              (o) =>
                o.tableId === call.tableId &&
                o.totalXof - o.paidXof - (pendingPayTotalsByOrderId.get(o.id) || 0) > 0,
            );
            const queuedPay = matchingOrder
              ? pendingPayTotalsByOrderId.get(matchingOrder.id) || 0
              : 0;
            const due = matchingOrder
              ? Math.max(
                  0,
                  matchingOrder.totalXof - matchingOrder.paidXof - queuedPay,
                )
              : 0;

            return (
              <div
                key={call.id}
                className="p-3 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/25 flex items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--rm-ink)] truncate">
                    {call.tableLabel} · Demande d’addition
                  </p>
                  <p className="text-[11px] text-[var(--rm-ink-muted)] truncate tabular-nums">
                    {formatTimeFr(call.createdAt)}
                    {call.note ? ` · ${call.note}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {matchingOrder && due > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPayModal(
                          {
                            ...matchingOrder,
                            paidXof: matchingOrder.paidXof + queuedPay,
                          },
                          due,
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Encaisser
                    </button>
                  )}
                  {onAckBillCall && (
                    <button
                      type="button"
                      onClick={() => onAckBillCall(call.id)}
                      title="Acquitter la demande"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Check className="w-3 h-3" />
                      <span>OK</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {openOrders.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {openOrders.map((ord) => {
            const queuedPay = pendingPayTotalsByOrderId.get(ord.id) || 0;
            const due = Math.max(0, ord.totalXof - ord.paidXof - queuedPay);
            return (
              <div
                key={ord.id}
                className="p-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="font-mono text-xs font-bold text-[var(--rm-ink)] truncate">
                    {ord.orderNumber} · {ord.tableLabel || ord.customerName}
                  </p>
                  <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 tabular-nums">
                    {t('pos.remainingDue')}
                    <strong>{formatFcfa(due)}</strong> / {formatFcfa(ord.totalXof)}
                  </p>
                  {queuedPay > 0 && (
                    <p className="text-[11px] text-[#14B8A6] font-semibold mt-0.5">
                      {t('pos.queuedPayNotice', {
                        amount: formatFcfa(queuedPay),
                      })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={due <= 0}
                  onClick={() =>
                    onOpenPayModal(
                      {
                        ...ord,
                        paidXof: ord.paidXof + queuedPay,
                      },
                      due,
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] dark:hover:bg-[#FF8738] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 disabled:opacity-40 whitespace-nowrap"
                >
                  {due <= 0 ? t('pos.pendingWaitBtn') : t('pos.collectBtn')}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
