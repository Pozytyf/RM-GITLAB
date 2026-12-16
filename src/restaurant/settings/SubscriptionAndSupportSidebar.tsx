import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Check,
  CreditCard,
  MessageCircle,
  Receipt,
} from 'lucide-react';
import { formatDateFr, formatDateTimeFr, formatFcfa } from '../../utils/format';
import type {
  BillingCycle,
  SubPayMethod,
  SubscriptionPortalData,
  SubscriptionSummary,
  SupportTicketRow,
  TicketFormState,
  WhatsappLogRow,
} from './settingsTypes';

interface SubscriptionAndSupportSidebarProps {
  sub: SubscriptionSummary | null;
  subPortal: SubscriptionPortalData | null;
  selectedPlanId: string;
  onSelectPlanId: (planId: string) => void;
  billingCycle: BillingCycle;
  onChangeBillingCycle: (cycle: BillingCycle) => void;
  subPayMethod: SubPayMethod;
  onChangeSubPayMethod: (method: SubPayMethod) => void;
  checkingOutSub: boolean;
  onCheckoutSubscription: () => void;
  whatsappLogs: WhatsappLogRow[];
  tickets: SupportTicketRow[];
  ticketForm: TicketFormState;
  onChangeTicketForm: (next: TicketFormState) => void;
  onCreateTicket: (e: FormEvent) => void;
}

export function SubscriptionAndSupportSidebar({
  sub,
  subPortal,
  selectedPlanId,
  onSelectPlanId,
  billingCycle,
  onChangeBillingCycle,
  subPayMethod,
  onChangeSubPayMethod,
  checkingOutSub,
  onCheckoutSubscription,
  whatsappLogs,
  tickets,
  ticketForm,
  onChangeTicketForm,
  onCreateTicket,
}: SubscriptionAndSupportSidebarProps) {
  const { t } = useTranslation();

  const selectedPlanObj =
    subPortal?.plans.find((p) => p.id === selectedPlanId) || null;
  const checkoutAmountXof = selectedPlanObj
    ? billingCycle === 'YEARLY'
      ? selectedPlanObj.priceYearlyXof
      : selectedPlanObj.priceMonthlyXof
    : 0;

  return (
    <div className="lg:col-span-5 space-y-6">
      {/* Self-Service SaaS Subscription & Billing Portal */}
      <div
        className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 space-y-4"
        data-testid="saas-subscription-portal"
      >
        {sub && (
          <div className="bg-[#182333] dark:bg-[var(--rm-surface-muted)] text-white dark:text-[var(--rm-ink)] rounded-xl p-4 space-y-1">
            <p className="text-xs text-[#FF8738] font-semibold">
              {t('settings.saasSubTitle')}
            </p>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-lg font-bold">{sub.planName}</h3>
              <span className="text-xs font-semibold text-[#14B8A6]">
                {sub.status}
              </span>
            </div>
            <p className="text-xs text-slate-300 dark:text-[var(--rm-ink-muted)] tabular-nums">
              {t('settings.perMonthStatus', {
                amount: formatFcfa(sub.priceMonthlyXof),
                status: sub.status,
              })}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-[var(--rm-ink-muted)]">
              {t('settings.currentPeriodEnd', {
                date: formatDateFr(sub.currentPeriodEnd),
              })}
            </p>
          </div>
        )}

        {subPortal && (
          <div className="space-y-3">
            <Link
              to="/app/subscription"
              className="w-full py-2 px-3 rounded-lg border border-[#FF8738]/40 bg-[#FF8738]/10 hover:bg-[#FF8738]/20 text-[#FF8738] text-xs font-bold inline-flex items-center justify-between gap-2 transition-colors"
            >
              <span>Ouvrir la page dédiée « Mon Abonnement »</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[var(--rm-ink)] flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-[#FF8738]" />
                <span>Renouveler ou changer de forfait</span>
              </h4>
              <div className="inline-flex rounded-lg border border-[var(--rm-border)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onChangeBillingCycle('MONTHLY')}
                  className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                    billingCycle === 'MONTHLY'
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)]'
                  }`}
                >
                  Mensuel
                </button>
                <button
                  type="button"
                  onClick={() => onChangeBillingCycle('YEARLY')}
                  className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                    billingCycle === 'YEARLY'
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)]'
                  }`}
                >
                  Annuel
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {subPortal.plans.map((pl) => {
                const active = selectedPlanId === pl.id;
                const price =
                  billingCycle === 'YEARLY'
                    ? pl.priceYearlyXof
                    : pl.priceMonthlyXof;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => onSelectPlanId(pl.id)}
                    className={`w-full p-3 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active
                        ? 'border-[#FF8738] bg-[#FF8738]/10'
                        : 'border-[var(--rm-border)] hover:border-[#FF8738]/50'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-bold text-[var(--rm-ink)] flex items-center gap-1.5">
                        {active && <Check className="w-3.5 h-3.5 text-[#FF8738]" />}
                        <span>{pl.name}</span>
                      </p>
                      <p className="text-[11px] text-[var(--rm-ink-muted)]">
                        {pl.maxTables} tables · {pl.maxStaff} équipiers
                      </p>
                    </div>
                    <span className="text-xs font-extrabold text-[var(--rm-ink)] tabular-nums">
                      {formatFcfa(price)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'WAVE', label: 'Wave' },
                  { id: 'ORANGE_MONEY', label: 'Orange Money' },
                  { id: 'MTN_MOMO', label: 'MTN MoMo' },
                  { id: 'CARD', label: 'Carte Bancaire' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeSubPayMethod(m.id)}
                  className={`py-2 px-2.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    subPayMethod === m.id
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                      : 'border-[var(--rm-border)] text-[var(--rm-ink)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="saas-checkout-btn"
              disabled={checkingOutSub || !selectedPlanId}
              onClick={onCheckoutSubscription}
              className="w-full py-2.5 px-4 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {checkingOutSub
                ? 'Validation du paiement...'
                : `Régler ${formatFcfa(checkoutAmountXof)} & Activer`}
            </button>

            {subPortal.invoices.length > 0 && (
              <div className="pt-3 border-t border-[var(--rm-border-subtle)] space-y-2">
                <p className="text-xs font-semibold text-[var(--rm-ink-muted)] flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5" />
                  <span>Factures SaaS récentes</span>
                </p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                  {subPortal.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between py-1 border-b border-[var(--rm-border-subtle)] last:border-0"
                    >
                      <div>
                        <span className="font-mono font-bold text-[var(--rm-ink)]">
                          {inv.invoiceNumber}
                        </span>
                        <span className="text-[11px] text-[var(--rm-ink-muted)] ml-2">
                          {inv.paymentMethod}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="font-semibold text-[var(--rm-ink)]">
                          {formatFcfa(inv.amountXof)}
                        </span>
                        <span className="text-[10px] font-bold text-[#14B8A6]">
                          {inv.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* WhatsApp recent logs */}
      {whatsappLogs.length > 0 && (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-[#25D366]" />
            <span>Journal des envois WhatsApp</span>
          </h3>
          <div className="space-y-2 max-h-48 overflow-y-auto text-xs">
            {whatsappLogs.map((log) => (
              <div
                key={log.id}
                className="p-2.5 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[var(--rm-ink)]">
                    +{log.recipientPhone} · {log.messageType}
                  </span>
                  <span
                    className={`text-[10px] font-bold ${
                      log.status === 'SENT'
                        ? 'text-[#14B8A6]'
                        : log.status === 'FAILED'
                          ? 'text-[#E05252]'
                          : 'text-[#FF8738]'
                    }`}
                  >
                    {log.status}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--rm-ink-muted)]">
                  {formatDateTimeFr(log.createdAt)}
                  {log.errorMessage ? ` · ${log.errorMessage}` : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 space-y-4">
        <h3 className="text-base font-bold text-[var(--rm-ink)]">
          {t('settings.supportSectionTitle')}
        </h3>
        <form onSubmit={onCreateTicket} className="space-y-3">
          <input
            required
            type="text"
            placeholder={t('settings.ticketSubjectPlaceholder')}
            value={ticketForm.subject}
            onChange={(e) =>
              onChangeTicketForm({ ...ticketForm, subject: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
          <textarea
            required
            rows={3}
            placeholder={t('settings.ticketMessagePlaceholder')}
            value={ticketForm.message}
            onChange={(e) =>
              onChangeTicketForm({ ...ticketForm, message: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
          <button
            type="submit"
            className="w-full py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer"
          >
            {t('settings.openTicketBtn')}
          </button>
        </form>

        {tickets.length > 0 && (
          <div className="pt-3 border-t border-[var(--rm-border-subtle)] space-y-2">
            <p className="text-xs font-semibold text-[var(--rm-ink-muted)]">
              {t('settings.recentTicketsTitle')}
            </p>
            {tickets.map((tk) => (
              <div
                key={tk.id}
                className="text-xs flex justify-between py-1"
              >
                <span className="truncate font-medium text-[var(--rm-ink)]">
                  {tk.subject}
                </span>
                <span className="text-[#FF8738] font-semibold shrink-0 ml-2">
                  {tk.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
