import React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  MessageCircle,
  Printer,
  Split,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/providers/AuthProvider';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatFcfa,
  getPaymentMethodLabel,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import { sanitizeExternalHref } from '../../utils/safeUrl';
import { executeThermalPrint } from '../../utils/thermalPrint';
import type { MixedPayPart, PayMode, ReceiptState } from './posTypes';
import type { Order, PaymentMethod } from '../../types';

interface PosModalsProps {
  payModalOrder: Order | null;
  onClosePayModal: () => void;
  isOnline: boolean;
  payMode: PayMode;
  setPayMode: (mode: PayMode) => void;
  payMethod: PaymentMethod;
  setPayMethod: (method: PaymentMethod) => void;
  payAmount: number;
  setPayAmount: (amount: number) => void;
  mixedParts: MixedPayPart[];
  setMixedParts: React.Dispatch<React.SetStateAction<MixedPayPart[]>>;
  splitCount: number;
  setSplitCount: (n: number) => void;
  splitItemIds: string[];
  setSplitItemIds: (ids: string[]) => void;
  busy: boolean;
  onPayOrder: () => void;
  receipt: ReceiptState | null;
  onCloseReceipt: () => void;
  waPhone: string;
  setWaPhone: (phone: string) => void;
  waLink: string | null;
  setWaLink: (link: string | null) => void;
  sendingWa: boolean;
  setSendingWa: (val: boolean) => void;
  printingThermal: boolean;
  setPrintingThermal: (val: boolean) => void;
}

export function PosModals({
  payModalOrder,
  onClosePayModal,
  isOnline,
  payMode,
  setPayMode,
  payMethod,
  setPayMethod,
  payAmount,
  setPayAmount,
  mixedParts,
  setMixedParts,
  splitCount,
  setSplitCount,
  splitItemIds,
  setSplitItemIds,
  busy,
  onPayOrder,
  receipt,
  onCloseReceipt,
  waPhone,
  setWaPhone,
  waLink,
  setWaLink,
  sendingWa,
  setSendingWa,
  printingThermal,
  setPrintingThermal,
}: PosModalsProps) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { user } = useAuth();

  return (
    <>
      {payModalOrder && (() => {
        const remainingDue = Math.max(0, payModalOrder.totalXof - payModalOrder.paidXof);
        const mixedTotal = mixedParts.reduce(
          (s, p) => s + Math.max(0, Number(p.amountXof) || 0),
          0,
        );
        const canSubmitPay =
          payMode === 'MIXED'
            ? mixedTotal > 0 && mixedTotal <= remainingDue
            : payAmount > 0 && payAmount <= remainingDue;
        const canSplitOnline = !payModalOrder.id.startsWith('offline-') && isOnline;

        return (
          <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4 no-print">
            <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-lg w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
              <div>
                <p className="text-xs font-semibold text-[#FF8738]">
                  {!canSplitOnline
                    ? t('pos.payModalOfflineSub')
                    : t('pos.payModalOnlineSub')}
                </p>
                <h3 className="text-lg font-bold text-[var(--rm-ink)] mt-1">
                  {t('pos.payModalOrderTitle', {
                    orderNumber: payModalOrder.orderNumber,
                  })}
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-1 tabular-nums">
                  {t('pos.payModalTotals', {
                    total: formatFcfa(payModalOrder.totalXof),
                    paid: formatFcfa(payModalOrder.paidXof),
                  })}{' '}
                  · Reste dû : <strong>{formatFcfa(remainingDue)}</strong>
                </p>
              </div>

              {canSplitOnline && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setPayMode('SINGLE');
                      setPayAmount(remainingDue);
                    }}
                    className={`py-1.5 px-2 rounded-lg cursor-pointer ${
                      payMode === 'SINGLE'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)]'
                    }`}
                  >
                    Simple
                  </button>
                  <button
                    type="button"
                    data-testid="pay-mode-mixed"
                    onClick={() => setPayMode('MIXED')}
                    className={`py-1.5 px-2 rounded-lg cursor-pointer inline-flex items-center justify-center gap-1 ${
                      payMode === 'MIXED'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)]'
                    }`}
                  >
                    <Split className="w-3 h-3" />
                    <span>Mixte</span>
                  </button>
                  <button
                    type="button"
                    data-testid="pay-mode-equal"
                    onClick={() => {
                      setPayMode('EQUAL_SPLIT');
                      const share = Math.max(100, Math.ceil(remainingDue / splitCount));
                      setPayAmount(Math.min(remainingDue, share));
                    }}
                    className={`py-1.5 px-2 rounded-lg cursor-pointer ${
                      payMode === 'EQUAL_SPLIT'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)]'
                    }`}
                  >
                    Parts égales
                  </button>
                  <button
                    type="button"
                    data-testid="pay-mode-items"
                    onClick={() => {
                      setPayMode('ITEMS_SPLIT');
                      setSplitItemIds([]);
                      setPayAmount(0);
                    }}
                    className={`py-1.5 px-2 rounded-lg cursor-pointer ${
                      payMode === 'ITEMS_SPLIT'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)]'
                    }`}
                  >
                    Par articles
                  </button>
                </div>
              )}

              {payMode === 'EQUAL_SPLIT' && (
                <div className="p-3 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold">Nombre de convives :</span>
                    <div className="flex items-center gap-2">
                      {[2, 3, 4, 5, 6].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            setSplitCount(n);
                            setPayAmount(Math.min(remainingDue, Math.ceil(remainingDue / n)));
                          }}
                          className={`w-7 h-7 rounded-lg font-bold cursor-pointer ${
                            splitCount === n
                              ? 'bg-[#FF8738] text-white'
                              : 'bg-[var(--rm-surface)] border border-[var(--rm-border)]'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                    Part conseillée par personne :{' '}
                    <strong>{formatFcfa(Math.ceil(remainingDue / splitCount))}</strong>
                  </p>
                </div>
              )}

              {payMode === 'ITEMS_SPLIT' && (
                <div className="p-3 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-2 max-h-44 overflow-y-auto text-xs">
                  <p className="font-semibold text-[var(--rm-ink)]">
                    Sélectionnez les articles réglés sur cette part :
                  </p>
                  {(payModalOrder.items || []).length === 0 ? (
                    <p className="text-[var(--rm-ink-muted)]">
                      Détail des articles indisponible. Saisissez le montant ci-dessous.
                    </p>
                  ) : (
                    (payModalOrder.items || []).map((it) => {
                      const checked = splitItemIds.includes(it.id);
                      return (
                        <label
                          key={it.id}
                          className="flex items-center justify-between gap-2 p-1.5 rounded hover:bg-[var(--rm-surface)] cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...splitItemIds, it.id]
                                  : splitItemIds.filter((x) => x !== it.id);
                                setSplitItemIds(next);
                                const sum = (payModalOrder.items || [])
                                  .filter((row) => next.includes(row.id))
                                  .reduce((s, row) => s + row.lineTotalXof, 0);
                                setPayAmount(Math.min(remainingDue, sum));
                              }}
                            />
                            <span>
                              {it.quantity}× {it.name}
                            </span>
                          </span>
                          <span className="font-semibold tabular-nums">
                            {formatFcfa(it.lineTotalXof)}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}

              {payMode === 'MIXED' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--rm-ink)]">
                      Ventilation multi-paiements
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setMixedParts((prev) => [
                          ...prev,
                          { id: `p-${Date.now()}`, method: 'CASH', amountXof: 0 },
                        ])
                      }
                      className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
                    >
                      + Ajouter un moyen
                    </button>
                  </div>
                  {mixedParts.map((part) => (
                    <div key={part.id} className="flex items-center gap-2">
                      <select
                        value={part.method}
                        onChange={(e) =>
                          setMixedParts((prev) =>
                            prev.map((row) =>
                              row.id === part.id
                                ? { ...row, method: e.target.value as PaymentMethod }
                                : row,
                            ),
                          )
                        }
                        className="flex-1 px-2.5 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-semibold"
                      >
                        {(['CASH', 'WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'] as PaymentMethod[]).map(
                          (m) => (
                            <option key={m} value={m}>
                              {getPaymentMethodLabel(m)}
                            </option>
                          ),
                        )}
                      </select>
                      <input
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        value={part.amountXof}
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        onChange={(e) =>
                          setMixedParts((prev) =>
                            prev.map((row) =>
                              row.id === part.id
                                ? {
                                    ...row,
                                    amountXof: parseIntInput(
                                      e.target.value,
                                      0,
                                      0,
                                    ),
                                  }
                                : row,
                            ),
                          )
                        }
                        className="w-32 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-bold text-right tabular-nums"
                      />
                      {mixedParts.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setMixedParts((prev) => prev.filter((row) => row.id !== part.id))
                          }
                          className="p-1.5 text-[#E05252] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--rm-border-subtle)] tabular-nums">
                    <span className="text-[var(--rm-ink-muted)]">Total ventilé :</span>
                    <span
                      className={`font-bold ${
                        mixedTotal > remainingDue ? 'text-[#E05252]' : 'text-[#14B8A6]'
                      }`}
                    >
                      {formatFcfa(mixedTotal)} / {formatFcfa(remainingDue)}
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('pos.payAmountLabel')}
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      step={1}
                      min={100}
                      max={remainingDue}
                      value={payAmount}
                      onKeyDown={(e) => preventDecimalKeyDown(e)}
                      onChange={(e) =>
                        setPayAmount(
                          parseIntInput(e.target.value, 0, 0, remainingDue),
                        )
                      }
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-base font-bold tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-2">
                      {t('pos.payMethodLabel')}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          'CASH',
                          'WAVE',
                          'ORANGE_MONEY',
                          'MTN_MOMO',
                          'CARD',
                        ] as PaymentMethod[]
                      ).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setPayMethod(m)}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                            payMethod === m
                              ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-[#182333] dark:border-[#FF8738]'
                              : 'bg-[var(--rm-surface)] text-[var(--rm-ink)] border-[var(--rm-border)] hover:bg-[var(--rm-surface-hover)]'
                          }`}
                        >
                          {getPaymentMethodLabel(m)}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClosePayModal}
                  className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  <span>{t('common.cancel')}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-[10px]">
                    F3
                  </kbd>
                </button>
                <button
                  type="button"
                  disabled={busy || !canSubmitPay}
                  onClick={onPayOrder}
                  className="flex-1 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  <span>{t('pos.confirmPaymentBtn')}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/20 font-mono text-[10px]">
                    F2
                  </kbd>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {receipt && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4 receipt-print-backdrop">
          <div
            data-testid="pos-receipt-card"
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-sm w-full p-6 space-y-4 receipt-print-sheet"
          >
            <div className="text-center space-y-1.5">
              <div className="flex flex-col items-center gap-1.5">
                <RestaurantLogoAvatar
                  logoUrl={user?.restaurantLogoUrl}
                  name={user?.restaurantName}
                  sizeClass="w-12 h-12"
                  roundedClass="rounded-xl"
                  textClass="text-sm"
                  testId="receipt-restaurant-logo"
                />
                {user?.restaurantName && (
                  <p className="text-sm font-extrabold text-[var(--rm-ink)]">
                    {user.restaurantName}
                  </p>
                )}
              </div>
              <CheckCircle2 className="w-6 h-6 text-[#14B8A6] mx-auto no-print" />
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                {t('pos.receiptTitle')}
              </h3>
              <p className="text-xs font-mono text-[var(--rm-ink-muted)]">
                {t('pos.receiptRef', { ref: receipt.reference })}
              </p>
              {receipt.offlinePending && (
                <p className="text-[11px] font-semibold text-[#FF8738]">
                  {t('pos.receiptOfflineNote')}
                </p>
              )}
            </div>
            {(receipt.tableLabel || receipt.customerName) && (
              <div className="text-[11px] text-[var(--rm-ink-muted)] text-center">
                {[receipt.tableLabel, receipt.customerName].filter(Boolean).join(' · ')}
              </div>
            )}
            {receipt.items && receipt.items.length > 0 && (
              <div className="border-t border-dashed border-[var(--rm-border-input)] pt-2.5 space-y-1 text-xs">
                {receipt.items.map((item, idx) => (
                  <div key={`${item.name}-${idx}`} className="flex justify-between gap-2">
                    <span className="text-[var(--rm-ink)] truncate">
                      {item.quantity}× {item.name}
                    </span>
                    {typeof item.lineTotalXof === 'number' && (
                      <span className="tabular-nums font-medium text-[var(--rm-ink)] shrink-0">
                        {formatFcfa(item.lineTotalXof)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="border-t border-b border-dashed border-[var(--rm-border-input)] py-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--rm-ink-muted)]">
                  {t('pos.receiptOrder')}
                </span>
                <span className="font-mono font-bold text-[var(--rm-ink)]">
                  {receipt.orderNumber}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--rm-ink-muted)]">
                  {t('pos.receiptMethod')}
                </span>
                <span className="text-[var(--rm-ink)]">
                  {getPaymentMethodLabel(receipt.method)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--rm-ink-muted)]">
                  {t('pos.receiptPaidAmount')}
                </span>
                <span className="font-bold text-[var(--rm-ink)] tabular-nums">
                  {formatFcfa(receipt.paidAmount)}
                </span>
              </div>
            </div>
            {receipt.orderId && !receipt.offlinePending && (
              <div className="pt-2 border-t border-[var(--rm-border-subtle)] space-y-2 no-print">
                <p className="text-xs font-semibold text-[var(--rm-ink)] flex items-center gap-1.5">
                  <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>Ticket digital WhatsApp</span>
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
                    onClick={async () => {
                      if (!receipt.orderId || !waPhone.trim()) return;
                      setSendingWa(true);
                      try {
                        const out = await apiFetch<{
                          dispatched: boolean;
                          waMeLink: string;
                        }>(`/api/restaurant/orders/${receipt.orderId}/whatsapp-receipt`, {
                          method: 'POST',
                          body: JSON.stringify({ phoneNumber: waPhone }),
                        });
                        setWaLink(out.waMeLink);
                        notify(
                          out.dispatched
                            ? 'Ticket digital envoyé par WhatsApp.'
                            : 'Lien WhatsApp généré — cliquez pour envoyer.',
                          out.dispatched ? 'success' : 'info',
                        );
                      } catch (err) {
                        notify(
                          err instanceof Error ? err.message : t('pos.paymentError'),
                          'error',
                        );
                      } finally {
                        setSendingWa(false);
                      }
                    }}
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
            )}
            <div className="flex flex-wrap gap-2 no-print">
              <button
                type="button"
                data-testid="pos-thermal-print-btn"
                disabled={printingThermal}
                onClick={async () => {
                  setPrintingThermal(true);
                  try {
                    const out = await executeThermalPrint({
                      kind: 'RECEIPT',
                      orderNumber: receipt.orderNumber,
                      tableLabel: receipt.tableLabel,
                      customerName: receipt.customerName,
                      paymentMethod: getPaymentMethodLabel(receipt.method),
                      paymentReference: receipt.reference,
                      paidAmountXof: receipt.paidAmount,
                      totalXof: receipt.totalXof,
                      items:
                        receipt.items && receipt.items.length > 0
                          ? receipt.items
                          : [
                              {
                                name: receipt.orderNumber,
                                quantity: 1,
                                lineTotalXof: receipt.totalXof,
                              },
                            ],
                    });
                    if (out.dispatchedVia === 'NETWORK') {
                      notify(
                        t('pos.thermalPrintNetworkSent', {
                          bytes: out.networkResult?.bytesSent || 0,
                        }),
                        'success',
                      );
                    } else if (out.dispatchedVia === 'WEB_SERIAL') {
                      notify(t('pos.thermalPrintUsbSent'), 'success');
                    } else {
                      notify(t('pos.thermalPrintBrowserFallback'), 'info');
                    }
                  } catch (err) {
                    notify(
                      err instanceof Error
                        ? err.message
                        : t('pos.thermalPrintError'),
                      'error',
                    );
                  } finally {
                    setPrintingThermal(false);
                  }
                }}
                className="flex-1 py-2 px-3 rounded-lg border border-[var(--rm-border-input)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5 text-[#FF8738]" />
                <span>{t('pos.thermalPrintBtn')}</span>
              </button>
              <button
                type="button"
                onClick={onCloseReceipt}
                className="flex-1 py-2 px-3 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
