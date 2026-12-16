import React from 'react';
import { Calendar, Pencil, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatDateFr,
  formatFcfa,
  getPaymentMethodLabel,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import {
  EXPENSE_CATEGORY_SUGGESTIONS,
  type ExpenseRow,
  type FinanceData,
} from './financeTypes';
import type { PaymentRecord } from '../../types';

interface FinanceOverviewTabProps {
  data: FinanceData;
  payments: PaymentRecord[];
  startDate: string;
  endDate: string;
  onChangeStartDate: (val: string) => void;
  onChangeEndDate: (val: string) => void;
  onApplyPreset: (preset: 'ALL' | 'TODAY' | '7D' | '30D' | 'MONTH') => void;
  showExp: boolean;
  expForm: {
    category: string;
    description: string;
    amountXof: number;
    expenseDate: string;
  };
  setExpForm: React.Dispatch<
    React.SetStateAction<{
      category: string;
      description: string;
      amountXof: number;
      expenseDate: string;
    }>
  >;
  onAddExpense: (e: React.FormEvent) => void;
  onRefundPayment: (id: string) => void;
  canRefundPayments: boolean;
  onOpenEditExp: (ex: ExpenseRow) => void;
  confirmDeleteExpId: string | null;
  setConfirmDeleteExpId: (id: string | null) => void;
  onDeleteExpense: (id: string) => void;
  editingExp: ExpenseRow | null;
  onCloseEditExp: () => void;
  editExpForm: {
    category: string;
    description: string;
    amountXof: number;
    expenseDate: string;
  };
  setEditExpForm: React.Dispatch<
    React.SetStateAction<{
      category: string;
      description: string;
      amountXof: number;
      expenseDate: string;
    }>
  >;
  onUpdateExpense: (e: React.FormEvent) => void;
}

export function FinanceOverviewTab({
  data,
  payments,
  startDate,
  endDate,
  onChangeStartDate,
  onChangeEndDate,
  onApplyPreset,
  showExp,
  expForm,
  setExpForm,
  onAddExpense,
  onRefundPayment,
  canRefundPayments,
  onOpenEditExp,
  confirmDeleteExpId,
  setConfirmDeleteExpId,
  onDeleteExpense,
  editingExp,
  onCloseEditExp,
  editExpForm,
  setEditExpForm,
  onUpdateExpense,
}: FinanceOverviewTabProps) {
  const { t } = useTranslation();

  return (
    <>
      <div
        data-testid="finance-period-bar"
        className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--rm-ink-muted)] mr-1">
            <Calendar className="w-3.5 h-3.5 text-[#FF8738]" />
            <span>Période :</span>
          </span>
          {(
            [
              { id: 'ALL', label: 'Tout' },
              { id: 'TODAY', label: 'Aujourd’hui' },
              { id: '7D', label: '7 jours' },
              { id: '30D', label: '30 jours' },
              { id: 'MONTH', label: 'Ce mois' },
            ] as const
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset(preset.id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                preset.id === 'ALL' && !startDate && !endDate
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                  : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="text-[var(--rm-ink-muted)] font-semibold">
            Du
          </label>
          <input
            type="date"
            data-testid="finance-start-date"
            value={startDate}
            onChange={(e) => onChangeStartDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
          />
          <label className="text-[var(--rm-ink-muted)] font-semibold">
            Au
          </label>
          <input
            type="date"
            data-testid="finance-end-date"
            value={endDate}
            onChange={(e) => onChangeEndDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
          />
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => onApplyPreset('ALL')}
              className="px-2 py-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[#E05252] font-semibold cursor-pointer"
            >
              Réinitialiser
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
        {data.today && (
          <div
            data-testid="finance-today-ca-card"
            className="bg-[var(--rm-surface)] rounded-xl border border-[#14B8A6]/45 p-5"
          >
            <p className="text-xs font-semibold text-[#14B8A6]">
              CA journalier (Aujourd’hui)
            </p>
            <p className="mt-1 text-xl font-extrabold text-[var(--rm-ink)] tabular-nums">
              {formatFcfa(data.today.collectedXof)}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1 tabular-nums">
              {data.today.ordersCount} cmd · Ventes{' '}
              {formatFcfa(data.today.revenueXof)}
            </p>
          </div>
        )}
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('finance.grossSalesLabel')}
          </p>
          <p className="mt-1 text-xl font-extrabold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(data.summary.grossSalesXof)}
          </p>
          <p className="text-xs text-[var(--rm-ink-muted)] mt-1 tabular-nums">
            {t('finance.vatIncludedLabel', {
              amount: formatFcfa(data.summary.taxCollectedXof),
            })}
          </p>
        </div>
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('finance.collectedLabel')}
          </p>
          <p className="mt-1 text-xl font-extrabold text-[#14B8A6] tabular-nums">
            {formatFcfa(data.summary.collectedXof)}
          </p>
        </div>
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
          <p className="text-xs text-[var(--rm-ink-muted)]">Remboursements</p>
          <p className="mt-1 text-xl font-extrabold text-[#E05252] tabular-nums">
            {formatFcfa(data.summary.refundsXof)}
          </p>
        </div>
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('finance.cogsAndExpensesLabel')}
          </p>
          <p className="mt-1 text-xl font-extrabold text-[#E05252] tabular-nums">
            {formatFcfa(data.summary.cogsXof + data.summary.expensesXof)}
          </p>
          {data.summary.cogsEstimatedLegacyLines > 0 && (
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
              {data.summary.cogsEstimatedLegacyLines} ligne(s) ancienne(s) estimée(s)
            </p>
          )}
        </div>
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('finance.netMarginLabel')}
          </p>
          <p className="mt-1 text-xl font-extrabold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(data.summary.netEstimatedMarginXof)}
          </p>
        </div>
      </div>

      {showExp && (
        <form
          onSubmit={onAddExpense}
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
              {t('finance.categoryLabel')}
            </label>
            <input
              required
              type="text"
              list="expense-category-suggestions"
              value={expForm.category}
              onChange={(e) =>
                setExpForm({ ...expForm, category: e.target.value })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
              {t('finance.descriptionLabel')}
            </label>
            <input
              required
              type="text"
              value={expForm.description}
              onChange={(e) =>
                setExpForm({ ...expForm, description: e.target.value })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
              {t('finance.amountLabel')}
            </label>
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={100}
              value={expForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setExpForm({
                  ...expForm,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
              Date de la dépense
            </label>
            <input
              required
              type="date"
              data-testid="create-expense-date"
              value={expForm.expenseDate}
              onChange={(e) =>
                setExpForm({ ...expForm, expenseDate: e.target.value })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
            />
          </div>
          <button
            type="submit"
            className="py-2.5 px-4 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
          >
            {t('finance.addExpenseBtn')}
          </button>
        </form>
      )}
      <datalist id="expense-category-suggestions">
        {EXPENSE_CATEGORY_SUGGESTIONS.map((cat) => (
          <option key={cat} value={cat} />
        ))}
      </datalist>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6">
          <h2 className="text-base font-bold text-[var(--rm-ink)] mb-4">
            {t('finance.transactionsTitle')}
          </h2>
          <div className="space-y-2.5 max-h-80 overflow-y-auto text-xs">
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between py-2 border-b border-[var(--rm-border-subtle)] last:border-0"
              >
                <div>
                  <p className="font-mono font-bold text-[var(--rm-ink)]">
                    {p.orderNumber} · {getPaymentMethodLabel(p.method)}
                  </p>
                  <p className="text-[var(--rm-ink-muted)]">
                    {p.reference} · {p.mode}
                  </p>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <div className="text-right">
                    <span
                      className={`font-bold ${
                        p.status === 'REFUNDED'
                          ? 'line-through text-[#E05252]'
                          : p.status === 'PENDING'
                            ? 'text-[#FF8738]'
                            : 'text-[var(--rm-ink)]'
                      }`}
                    >
                      {formatFcfa(p.amountXof)}
                    </span>
                    {p.status === 'PARTIALLY_REFUNDED' &&
                      (p.refundedAmountXof || 0) > 0 && (
                        <p className="text-[10px] text-[#E05252]">
                          Remboursé : -{formatFcfa(p.refundedAmountXof || 0)}
                        </p>
                      )}
                    {p.status === 'PENDING' && (
                      <p className="text-[10px] text-[#FF8738]">En attente</p>
                    )}
                  </div>
                  {canRefundPayments && (p.status === 'PAID' ||
                    p.status === 'PARTIALLY_REFUNDED') && (
                    <button
                      type="button"
                      onClick={() => onRefundPayment(p.id)}
                      className="text-[#E05252] hover:underline font-semibold cursor-pointer"
                    >
                      {t('finance.refundBtn')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6">
          <h2 className="text-base font-bold text-[var(--rm-ink)] mb-4">
            {t('finance.expensesJournalTitle')}
          </h2>
          <div className="space-y-2.5 max-h-80 overflow-y-auto text-xs">
            {data.expenses.map((ex) => (
              <div
                key={ex.id}
                className="flex items-center justify-between py-2 border-b border-[var(--rm-border-subtle)] last:border-0 gap-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--rm-ink)] truncate">
                    {ex.description}
                  </p>
                  <p className="text-[var(--rm-ink-muted)]">
                    {ex.category} · {formatDateFr(ex.expenseDate)}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-bold text-[#E05252] tabular-nums">
                    -{formatFcfa(ex.amountXof)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenEditExp(ex)}
                    aria-label={`Modifier ${ex.description}`}
                    className="p-1 text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {confirmDeleteExpId === ex.id ? (
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDeleteExpense(ex.id)}
                        className="px-1.5 py-0.5 rounded bg-[#E05252] text-white text-[10px] font-semibold cursor-pointer"
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteExpId(null)}
                        className="px-1.5 py-0.5 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[10px] cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteExpId(ex.id)}
                      aria-label={`Supprimer ${ex.description}`}
                      className="p-1 text-[#E05252] hover:opacity-80 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {editingExp && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onUpdateExpense}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Modifier la dépense
              </h3>
              <button
                type="button"
                onClick={onCloseEditExp}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('finance.categoryLabel')}
              </label>
              <input
                required
                type="text"
                list="expense-category-suggestions"
                value={editExpForm.category}
                onChange={(e) =>
                  setEditExpForm({ ...editExpForm, category: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('finance.descriptionLabel')}
              </label>
              <input
                required
                type="text"
                value={editExpForm.description}
                onChange={(e) =>
                  setEditExpForm({
                    ...editExpForm,
                    description: e.target.value,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('finance.amountLabel')}
                </label>
                <input
                  required
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={100}
                  value={editExpForm.amountXof}
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  onChange={(e) =>
                    setEditExpForm({
                      ...editExpForm,
                      amountXof: parseIntInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Date
                </label>
                <input
                  required
                  type="date"
                  value={editExpForm.expenseDate}
                  onChange={(e) =>
                    setEditExpForm({
                      ...editExpForm,
                      expenseDate: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseEditExp}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                {t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
