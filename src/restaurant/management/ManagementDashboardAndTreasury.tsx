import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Landmark,
  Pencil,
  Plus,
  Smartphone,
  Trash2,
  Vault,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatDateFr,
  formatFcfa,
  getPaymentMethodLabel,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type {
  ManagementOverview,
  StructuredExpense,
  Supplier,
  TreasuryAccount,
  TreasuryMovement,
} from '../../types';
import {
  PAYMENT_METHOD_OPTIONS,
  formatDateIso,
  inferPaymentMethodFromWallet,
  type ManagementSectionKey,
  type TreasuryPagination,
} from './managementTypes';

const EXPENSE_CATEGORIES = [
  'Approvisionnement',
  'Électricité & Eau',
  'Gaz & Charbon',
  'Loyer & Charges',
  'Salaires & Primes',
  'Livraison & Transport',
  'Maintenance & Équipement',
  'Marketing & Communication',
  'Divers',
];

function walletIcon(type: TreasuryAccount['accountType']) {
  if (type === 'SAFE') return Vault;
  if (type === 'BANK') return Landmark;
  if (type === 'MOBILE_MONEY') return Smartphone;
  return Wallet;
}

export function ManagementDashboardSection({
  overview,
  onNavigate,
}: {
  overview: ManagementOverview;
  onNavigate: (sec: ManagementSectionKey) => void;
}) {
  const p = overview.profitability;

  return (
    <div className="space-y-6" data-testid="mgmt-section-dashboard">
      {overview.anomalies.length > 0 && (
        <div className="rounded-xl border border-[#D93F31]/35 bg-[#D93F31]/5 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#D93F31]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {overview.anomalies.length} point(s) de vigilance détecté(s) sur la gestion
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('controls')}
              className="text-xs font-semibold text-[#D93F31] hover:underline cursor-pointer"
            >
              Ouvrir les contrôles →
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {overview.anomalies.slice(0, 3).map((ano) => (
              <button
                key={ano.id}
                type="button"
                onClick={() => onNavigate(ano.targetSection as ManagementSectionKey)}
                className="text-left rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3 hover:border-[#FF8738] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--rm-ink)] truncate">
                    {ano.title}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-[#D93F31] shrink-0">
                    {ano.severity}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--rm-ink-muted)] mt-1 line-clamp-2">
                  {ano.description}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs font-medium text-[var(--rm-ink-muted)]">
            Chiffre d’affaires net
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(p.netSalesXof)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {p.ordersCount} commande(s) · Panier moy. {formatFcfa(p.avgTicketXof)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('treasury')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#14B8A6] transition-colors cursor-pointer"
        >
          <p className="text-xs font-medium text-[var(--rm-ink-muted)]">
            Trésorerie disponible
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[#14B8A6] tabular-nums">
            {formatFcfa(overview.treasuryTotalXof)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {overview.treasuryAccounts.length} portefeuille(s) actif(s)
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('accounting')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs font-medium text-[var(--rm-ink-muted)]">
            Résultat net d’exploitation
          </p>
          <p
            className={`mt-1.5 text-2xl font-bold tabular-nums ${
              p.netOperatingProfitXof >= 0 ? 'text-[var(--rm-ink)]' : 'text-[#E05252]'
            }`}
          >
            {formatFcfa(p.netOperatingProfitXof)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            Marge nette {p.netMarginPercent}% · Prime Cost {p.primeCostPercent}%
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('stocks')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs font-medium text-[var(--rm-ink-muted)]">
            Valeur des stocks
          </p>
          <p className="mt-1.5 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(overview.stockValuationXof)}
          </p>
          <p
            className={`mt-1 text-[11px] font-semibold tabular-nums ${
              overview.lowStockCount > 0 ? 'text-[#E05252]' : 'text-[#14B8A6]'
            }`}
          >
            {overview.lowStockCount} alerte(s) seuil critique
          </p>
        </button>
      </div>

      {/* Connected Balances Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('customers')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs text-[var(--rm-ink-muted)]">Créances clients & B2B</p>
          <p className="mt-1 text-lg font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(overview.receivablesXof)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('suppliers')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs text-[var(--rm-ink-muted)]">Dettes fournisseurs & charges</p>
          <p className="mt-1 text-lg font-bold text-[#E05252] tabular-nums">
            {formatFcfa(overview.payablesXof)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('payroll')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#FF8738] transition-colors cursor-pointer"
        >
          <p className="text-xs text-[var(--rm-ink-muted)]">Masse salariale en attente</p>
          <p className="mt-1 text-lg font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(overview.payrollPendingXof)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('accounting')}
          className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 hover:border-[#14B8A6] transition-colors cursor-pointer"
        >
          <p className="text-xs text-[var(--rm-ink-muted)]">Écritures SYSCOHADA en file</p>
          <p className="mt-1 text-lg font-bold text-[var(--rm-ink)] tabular-nums">
            {overview.unsyncedOperationsEstimate} opération(s)
          </p>
        </button>
      </div>

      {/* Treasury Snapshot + Recent Integrated Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              Soldes par portefeuille
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('treasury')}
              className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
            >
              Gérer la trésorerie
            </button>
          </div>
          <div className="space-y-2">
            {overview.treasuryAccounts.map((acc) => {
              const Icon = walletIcon(acc.accountType);
              return (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)]/60 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 text-[#FF8738] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--rm-ink)] truncate">
                        {acc.label}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--rm-ink-muted)]">
                        Compte {acc.syscohadaCode}
                      </p>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-[var(--rm-ink)] tabular-nums shrink-0">
                    {formatFcfa(acc.balanceXof)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              Derniers flux financiers synchronisés
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('treasury')}
              className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
            >
              Journal complet
            </button>
          </div>
          {overview.recentMovements.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)] py-6 text-center">
              Aucun mouvement financier enregistré sur cette période.
            </p>
          ) : (
            <div className="divide-y divide-[var(--rm-border-subtle)] text-xs">
              {overview.recentMovements.slice(0, 8).map((mv) => (
                <div
                  key={mv.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {mv.direction === 'IN' ? (
                      <ArrowDownLeft className="w-4 h-4 text-[#14B8A6] shrink-0" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4 text-[#E05252] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--rm-ink)] truncate">
                        {mv.label}
                      </p>
                      <p className="text-[11px] text-[var(--rm-ink-muted)]">
                        {mv.accountLabel || mv.category} · {formatDateFr(mv.movementDate)}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-bold tabular-nums shrink-0 ${
                      mv.direction === 'IN' ? 'text-[#14B8A6]' : 'text-[#E05252]'
                    }`}
                  >
                    {mv.direction === 'IN' ? '+' : '-'}
                    {formatFcfa(mv.amountXof)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ManagementTreasurySection({
  accounts,
  movements,
  pagination,
  summaryTotals,
  loadingMore = false,
  onLoadMore,
  canWriteFinance,
  onReload,
}: {
  accounts: TreasuryAccount[];
  movements: TreasuryMovement[];
  pagination?: TreasuryPagination;
  summaryTotals?: { totalInflowXof: number; totalOutflowXof: number };
  loadingMore?: boolean;
  onLoadMore?: () => void;
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const [filterAccountId, setFilterAccountId] = useState('');
  const [filterDirection, setFilterDirection] = useState<'' | 'IN' | 'OUT'>('');
  const [showNewWallet, setShowNewWallet] = useState(false);
  const [walletForm, setWalletForm] = useState({
    label: '',
    accountType: 'BANK' as TreasuryAccount['accountType'],
    syscohadaCode: '521',
    initialBalanceXof: 0,
  });
  const [editingWallet, setEditingWallet] = useState<TreasuryAccount | null>(null);
  const [walletEditForm, setWalletEditForm] = useState({ label: '', active: true });
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferForm, setTransferForm] = useState({
    fromAccountId: activeAccounts[0]?.id || '',
    toAccountId: activeAccounts[1]?.id || activeAccounts[0]?.id || '',
    amountXof: 10000,
    reference: '',
    notes: '',
  });
  const [showMovement, setShowMovement] = useState(false);
  const [movementForm, setMovementForm] = useState({
    treasuryAccountId: activeAccounts[0]?.id || '',
    direction: 'IN' as 'IN' | 'OUT',
    amountXof: 5000,
    category: 'APPORT',
    label: '',
    reference: '',
    movementDate: formatDateIso(new Date()),
  });

  const filteredMovements = useMemo(
    () =>
      movements.filter((m) => {
        if (filterAccountId && m.treasuryAccountId !== filterAccountId) return false;
        if (filterDirection && m.direction !== filterDirection) return false;
        return true;
      }),
    [filterAccountId, filterDirection, movements],
  );

  const totalBalance = accounts.reduce((s, a) => s + a.balanceXof, 0);
  const useServerTotals = !filterAccountId && !filterDirection && summaryTotals;
  const totalIn = useServerTotals
    ? summaryTotals.totalInflowXof
    : filteredMovements.filter((m) => m.direction === 'IN').reduce((s, m) => s + m.amountXof, 0);
  const totalOut = useServerTotals
    ? summaryTotals.totalOutflowXof
    : filteredMovements.filter((m) => m.direction === 'OUT').reduce((s, m) => s + m.amountXof, 0);

  const handleCreateWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/treasury/accounts', {
        method: 'POST',
        body: JSON.stringify(walletForm),
      });
      notify('Compte de trésorerie créé.', 'success');
      setShowNewWallet(false);
      setWalletForm({ label: '', accountType: 'BANK', syscohadaCode: '521', initialBalanceXof: 0 });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création compte.', 'error');
    }
  };

  const handleUpdateWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWallet) return;
    try {
      await apiFetch(`/api/restaurant/management/treasury/accounts/${editingWallet.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          label: walletEditForm.label,
          active: editingWallet.isDefault ? true : walletEditForm.active,
        }),
      });
      notify('Portefeuille mis à jour.', 'success');
      setEditingWallet(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour portefeuille.', 'error');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/treasury/transfer', {
        method: 'POST',
        body: JSON.stringify(transferForm),
      });
      notify('Virement inter-comptes enregistré et comptabilisé.', 'success');
      setShowTransfer(false);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur virement.', 'error');
    }
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/treasury/movements', {
        method: 'POST',
        body: JSON.stringify(movementForm),
      });
      notify('Mouvement de trésorerie enregistré.', 'success');
      setShowMovement(false);
      setMovementForm((f) => ({ ...f, label: '', reference: '' }));
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mouvement.', 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="mgmt-section-treasury">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Trésorerie multi-comptes & flux en temps réel
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Synchronisée automatiquement avec le POS, les dépenses, les règlements fournisseurs, la paie et les ardoises clients.
          </p>
        </div>
        {canWriteFinance && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setTransferForm((prev) => {
                  const firstId = activeAccounts[0]?.id || '';
                  const fromId = activeAccounts.some((a) => a.id === prev.fromAccountId)
                    ? prev.fromAccountId
                    : firstId;
                  const toId =
                    prev.toAccountId &&
                    prev.toAccountId !== fromId &&
                    activeAccounts.some((a) => a.id === prev.toAccountId)
                      ? prev.toAccountId
                      : activeAccounts.find((a) => a.id !== fromId)?.id || firstId;
                  return { ...prev, fromAccountId: fromId, toAccountId: toId };
                });
                setShowTransfer((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#FF8738]" />
              <span>Virement interne</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMovementForm((prev) => ({
                  ...prev,
                  treasuryAccountId: activeAccounts.some((a) => a.id === prev.treasuryAccountId)
                    ? prev.treasuryAccountId
                    : activeAccounts[0]?.id || '',
                }));
                setShowMovement((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Entrée / Sortie manuelle</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNewWallet((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau compte</span>
            </button>
          </div>
        )}
      </div>

      {/* Wallet cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {accounts.map((acc) => {
          const Icon = walletIcon(acc.accountType);
          const selected = filterAccountId === acc.id;
          return (
            <div
              key={acc.id}
              className={`rounded-xl border p-4 transition-colors ${
                selected
                  ? 'border-[#FF8738] bg-[#FF8738]/5'
                  : 'border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738]'
              } ${!acc.active ? 'opacity-65' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setFilterAccountId(selected ? '' : acc.id)}
                  className="text-left flex-1 min-w-0 cursor-pointer"
                >
                  <span className="text-xs font-semibold text-[var(--rm-ink-muted)] truncate block">
                    {acc.label}
                  </span>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  {canWriteFinance && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWallet(acc);
                        setWalletEditForm({ label: acc.label, active: acc.active });
                      }}
                      className="p-1 rounded text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                      aria-label={`Modifier ${acc.label}`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                  <Icon className="w-4 h-4 text-[#FF8738]" />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFilterAccountId(selected ? '' : acc.id)}
                className="w-full text-left cursor-pointer"
              >
                <p className="mt-2 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
                  {formatFcfa(acc.balanceXof)}
                </p>
                <p className="mt-1 text-[11px] font-mono text-[var(--rm-ink-muted)]">
                  {acc.accountType} · SYSCOHADA {acc.syscohadaCode}
                  {!acc.active ? ' · Archivé' : ''}
                </p>
              </button>
            </div>
          );
        })}
      </div>

      {editingWallet && canWriteFinance && (
        <form
          onSubmit={(e) => void handleUpdateWallet(e)}
          className="rounded-xl border border-[#FF8738]/50 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Libellé du portefeuille
            <input
              required
              minLength={2}
              value={walletEditForm.label}
              onChange={(e) => setWalletEditForm({ ...walletEditForm, label: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] pb-2">
            <input
              type="checkbox"
              disabled={editingWallet.isDefault}
              checked={editingWallet.isDefault ? true : walletEditForm.active}
              onChange={(e) => setWalletEditForm({ ...walletEditForm, active: e.target.checked })}
              className="w-4 h-4 accent-[#FF8738]"
            />
            <span>
              {editingWallet.isDefault
                ? 'Actif (portefeuille principal)'
                : 'Portefeuille actif'}
            </span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingWallet(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer
            </button>
          </div>
        </form>
      )}

      {/* Totals strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <div>
          <p className="text-xs text-[var(--rm-ink-muted)]">Trésorerie consolidée</p>
          <p className="text-lg font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(totalBalance)}
          </p>
        </div>
        <div>
          <p className="text-xs text-[var(--rm-ink-muted)]">Encaissements (période / sélection)</p>
          <p className="text-lg font-bold text-[#14B8A6] tabular-nums">
            +{formatFcfa(totalIn)}
          </p>
        </div>
        <div>
          <p className="text-xs text-[var(--rm-ink-muted)]">Décaissements (période / sélection)</p>
          <p className="text-lg font-bold text-[#E05252] tabular-nums">
            -{formatFcfa(totalOut)}
          </p>
        </div>
      </div>

      {showNewWallet && canWriteFinance && (
        <form
          onSubmit={(e) => void handleCreateWallet(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Libellé du compte
            <input
              required
              value={walletForm.label}
              onChange={(e) => setWalletForm({ ...walletForm, label: e.target.value })}
              placeholder="Ex. Compte NSIA Banque"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Type
            <select
              value={walletForm.accountType}
              onChange={(e) => {
                const t = e.target.value as TreasuryAccount['accountType'];
                const code = t === 'CASH' ? '571' : t === 'SAFE' ? '5711' : t === 'MOBILE_MONEY' ? '531' : '521';
                setWalletForm({ ...walletForm, accountType: t, syscohadaCode: code });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="BANK">Banque (521)</option>
              <option value="CASH">Caisse espèces (571)</option>
              <option value="SAFE">Coffre (5711)</option>
              <option value="MOBILE_MONEY">Mobile Money (531)</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Solde initial (FCFA)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              value={walletForm.initialBalanceXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setWalletForm({
                  ...walletForm,
                  initialBalanceXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowNewWallet(false)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              Créer
            </button>
          </div>
        </form>
      )}

      {showTransfer && canWriteFinance && (
        <form
          onSubmit={(e) => void handleTransfer(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte source
            <select
              required
              value={transferForm.fromAccountId}
              onChange={(e) => setTransferForm({ ...transferForm, fromAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte destination
            <select
              required
              value={transferForm.toAccountId}
              onChange={(e) => setTransferForm({ ...transferForm, toAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={transferForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setTransferForm({
                  ...transferForm,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Motif / Référence
            <input
              value={transferForm.notes}
              onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })}
              placeholder="Remise en coffre ou banque"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
          >
            Valider le transfert
          </button>
        </form>
      )}

      {showMovement && canWriteFinance && (
        <form
          onSubmit={(e) => void handleRecordMovement(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Portefeuille
            <select
              required
              value={movementForm.treasuryAccountId}
              onChange={(e) => setMovementForm({ ...movementForm, treasuryAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Sens
            <select
              value={movementForm.direction}
              onChange={(e) => setMovementForm({ ...movementForm, direction: e.target.value as 'IN' | 'OUT' })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="IN">Entrée (+)</option>
              <option value="OUT">Sortie (-)</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={movementForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setMovementForm({
                  ...movementForm,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Libellé de l’opération
            <input
              required
              value={movementForm.label}
              onChange={(e) => setMovementForm({ ...movementForm, label: e.target.value })}
              placeholder="Apport fond de caisse, retrait gérant..."
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
          >
            Enregistrer
          </button>
        </form>
      )}

      {/* Movements Table */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--rm-border)] flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)]">
            Journal des mouvements ({filteredMovements.length}
            {!filterAccountId && !filterDirection && pagination && pagination.totalCount > filteredMovements.length
              ? ` / ${pagination.totalCount}`
              : ''}
            )
          </h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <select
              value={filterAccountId}
              onChange={(e) => setFilterAccountId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
            >
              <option value="">Tous les portefeuilles</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}{!a.active ? ' (Archivé)' : ''}
                </option>
              ))}
            </select>
            <select
              value={filterDirection}
              onChange={(e) => setFilterDirection(e.target.value as '' | 'IN' | 'OUT')}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
            >
              <option value="">Entrées & sorties</option>
              <option value="IN">Entrées uniquement</option>
              <option value="OUT">Sorties uniquement</option>
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">Compte</th>
                <th className="px-4 py-2.5 font-semibold">Source</th>
                <th className="px-4 py-2.5 font-semibold">Libellé</th>
                <th className="px-4 py-2.5 font-semibold text-right">Montant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {filteredMovements.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                    Aucun mouvement pour ces critères.
                  </td>
                </tr>
              ) : (
                filteredMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-[var(--rm-surface-hover)]">
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)] whitespace-nowrap">
                      {formatDateFr(m.movementDate)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--rm-ink)]">
                      {m.accountLabel || m.treasuryAccountId}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--rm-ink-muted)]">
                      {m.sourceType}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink)]">{m.label}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        m.direction === 'IN' ? 'text-[#14B8A6]' : 'text-[#E05252]'
                      }`}
                    >
                      {m.direction === 'IN' ? '+' : '-'}
                      {formatFcfa(m.amountXof)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {pagination?.hasMore && onLoadMore && (
          <div className="px-5 py-3 border-t border-[var(--rm-border)] flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="px-4 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] disabled:opacity-50 cursor-pointer"
            >
              {loadingMore
                ? 'Chargement…'
                : `Afficher plus (${Math.max(0, pagination.totalCount - movements.length)} restants)`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ManagementExpensesSection({
  expenses,
  accounts,
  suppliers,
  canWriteFinance,
  onReload,
}: {
  expenses: StructuredExpense[];
  accounts: TreasuryAccount[];
  suppliers: Supplier[];
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.active), [suppliers]);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({
    category: 'Approvisionnement',
    description: '',
    amountXof: 10000,
    expenseDate: formatDateIso(new Date()),
    chargeType: 'VARIABLE' as 'FIXED' | 'VARIABLE',
    status: 'PAID' as 'PAID' | 'PENDING',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    treasuryAccountId: activeAccounts[0]?.id || '',
    supplierId: '',
    reference: '',
    notes: '',
  });
  const [editing, setEditing] = useState<StructuredExpense | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const visibleExpenses = useMemo(
    () => expenses.filter((e) => !e.purchaseOrderId),
    [expenses],
  );
  const fixedTotal = visibleExpenses
    .filter((e) => e.chargeType === 'FIXED')
    .reduce((s, e) => s + e.amountXof, 0);
  const variableTotal = visibleExpenses
    .filter((e) => e.chargeType !== 'FIXED')
    .reduce((s, e) => s + e.amountXof, 0);
  const pendingTotal = visibleExpenses
    .filter((e) => e.status === 'PENDING')
    .reduce((s, e) => s + e.amountXof, 0);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/expenses', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          treasuryAccountId: form.status === 'PAID' ? form.treasuryAccountId || null : null,
          supplierId: form.supplierId || null,
        }),
      });
      notify(
        form.status === 'PAID'
          ? 'Dépense enregistrée, débitée de la trésorerie et comptabilisée.'
          : 'Charge à payer enregistrée en attente.',
        'success',
      );
      setShowAdd(false);
      setForm((f) => ({ ...f, description: '', reference: '', notes: '' }));
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création dépense.', 'error');
    }
  };

  const handleMarkPaid = async (ex: StructuredExpense) => {
    const resolvedWallet =
      activeAccounts.find((a) => a.id === ex.treasuryAccountId) || activeAccounts[0] || null;
    try {
      await apiFetch(`/api/restaurant/expenses/${ex.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'PAID',
          treasuryAccountId: resolvedWallet?.id || null,
          paymentMethod: ex.paymentMethod || inferPaymentMethodFromWallet(resolvedWallet),
        }),
      });
      notify('Charge réglée et débitée de la trésorerie.', 'success');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement charge.', 'error');
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await apiFetch(`/api/restaurant/expenses/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: editing.category,
          description: editing.description,
          amountXof: editing.amountXof,
          expenseDate: editing.expenseDate.slice(0, 10),
          chargeType: editing.chargeType || 'VARIABLE',
          status: editing.status || 'PAID',
          treasuryAccountId:
            (editing.status || 'PAID') === 'PAID'
              ? editing.treasuryAccountId || activeAccounts[0]?.id || null
              : null,
          paymentMethod: editing.paymentMethod || 'CASH',
          supplierId: editing.supplierId || null,
          reference: editing.reference || '',
          notes: editing.notes || '',
        }),
      });
      notify('Dépense mise à jour, trésorerie et comptabilité synchronisées.', 'success');
      setEditing(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification.', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/restaurant/expenses/${id}`, { method: 'DELETE' });
      notify('Dépense supprimée et contrepassée en trésorerie et comptabilité.', 'info');
      setConfirmDeleteId(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur suppression.', 'error');
    }
  };

  const editingCategoryOptions = editing && !EXPENSE_CATEGORIES.includes(editing.category)
    ? [editing.category, ...EXPENSE_CATEGORIES]
    : EXPENSE_CATEGORIES;

  return (
    <div className="space-y-5" data-testid="mgmt-section-expenses">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Dépenses & charges d’exploitation
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Chaque dépense payée débite le portefeuille sélectionné et génère automatiquement son écriture comptable (classe 6).
          </p>
        </div>
        {canWriteFinance && (
          <button
            type="button"
            onClick={() => {
              setForm((f) => {
                const wallet =
                  activeAccounts.find((a) => a.id === f.treasuryAccountId) || activeAccounts[0];
                return {
                  ...f,
                  treasuryAccountId: wallet?.id || '',
                  paymentMethod: f.treasuryAccountId
                    ? f.paymentMethod
                    : inferPaymentMethodFromWallet(wallet),
                };
              });
              setShowAdd((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nouvelle dépense / charge</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Charges fixes (loyer, abos…)</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(fixedTotal)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Charges variables</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(variableTotal)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">À payer (en attente)</p>
          <p className="mt-1 text-xl font-bold text-[#E05252] tabular-nums">
            {formatFcfa(pendingTotal)}
          </p>
        </div>
      </div>

      {showAdd && canWriteFinance && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Nature de charge
            <select
              value={form.chargeType}
              onChange={(e) => setForm({ ...form, chargeType: e.target.value as 'FIXED' | 'VARIABLE' })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="VARIABLE">Charge variable</option>
              <option value="FIXED">Charge fixe</option>
            </select>
          </label>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Libellé / Description
            <input
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Facture CIE, Loyer salle, Gaz cuisine..."
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={form.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setForm({
                  ...form,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Date
            <input
              required
              type="date"
              value={form.expenseDate}
              onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Statut de règlement
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as 'PAID' | 'PENDING' })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="PAID">Payée (débiter trésorerie)</option>
              <option value="PENDING">À payer ultérieurement</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte débité
            <select
              value={form.treasuryAccountId}
              disabled={form.status === 'PENDING'}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setForm({
                  ...form,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={form.paymentMethod}
              disabled={form.status === 'PENDING'}
              onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Fournisseur (optionnel)
            <select
              value={form.supplierId}
              onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="">Aucun fournisseur lié</option>
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence facture / reçu
            <input
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              placeholder="N° pièce"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex items-end justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer la charge
            </button>
          </div>
        </form>
      )}

      {editing && (
        <form
          onSubmit={(e) => void handleUpdate(e)}
          className="rounded-xl border border-[#FF8738]/50 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <select
              value={editing.category}
              onChange={(e) => setEditing({ ...editing, category: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {editingCategoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Nature de charge
            <select
              value={editing.chargeType || 'VARIABLE'}
              onChange={(e) =>
                setEditing({ ...editing, chargeType: e.target.value as 'FIXED' | 'VARIABLE' })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="VARIABLE">Charge variable</option>
              <option value="FIXED">Charge fixe</option>
            </select>
          </label>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Libellé
            <input
              required
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={editing.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Date
            <input
              required
              type="date"
              value={editing.expenseDate.slice(0, 10)}
              onChange={(e) => setEditing({ ...editing, expenseDate: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Statut de règlement
            <select
              value={editing.status || 'PAID'}
              onChange={(e) => {
                const nextStatus = e.target.value as 'PAID' | 'PENDING';
                setEditing({
                  ...editing,
                  status: nextStatus,
                  treasuryAccountId:
                    nextStatus === 'PAID'
                      ? editing.treasuryAccountId || activeAccounts[0]?.id || ''
                      : editing.treasuryAccountId,
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="PAID">Payée</option>
              <option value="PENDING">À payer ultérieurement</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte débité
            <select
              value={editing.treasuryAccountId || ''}
              disabled={(editing.status || 'PAID') === 'PENDING'}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setEditing({
                  ...editing,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              <option value="">Portefeuille par défaut</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}{!a.active ? ' (Archivé)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={editing.paymentMethod || 'CASH'}
              disabled={(editing.status || 'PAID') === 'PENDING'}
              onChange={(e) => setEditing({ ...editing, paymentMethod: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Fournisseur lié
            <select
              value={editing.supplierId || ''}
              onChange={(e) => setEditing({ ...editing, supplierId: e.target.value || null })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="">Aucun fournisseur lié</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}{!s.active ? ' (Archivé)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence / Notes
            <input
              value={editing.reference || ''}
              onChange={(e) => setEditing({ ...editing, reference: e.target.value })}
              placeholder="N° pièce"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Catégorie / Nature</th>
                <th className="px-4 py-3 font-semibold">Libellé</th>
                <th className="px-4 py-3 font-semibold">Règlement</th>
                <th className="px-4 py-3 font-semibold text-right">Montant</th>
                {canWriteFinance && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {visibleExpenses.length === 0 ? (
                <tr>
                  <td colSpan={canWriteFinance ? 6 : 5} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                    Aucune dépense directe enregistrée sur la période.
                  </td>
                </tr>
              ) : (
                visibleExpenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-[var(--rm-surface-hover)]">
                    <td className="px-4 py-3 text-[var(--rm-ink-muted)] whitespace-nowrap">
                      {formatDateFr(ex.expenseDate)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-[var(--rm-ink)]">{ex.category}</span>
                      <span className="block text-[11px] text-[var(--rm-ink-muted)]">
                        {ex.chargeType === 'FIXED' ? 'Fixe' : 'Variable'}
                        {ex.supplierName ? ` · ${ex.supplierName}` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--rm-ink)]">
                      {ex.description}
                      {ex.reference && (
                        <span className="block text-[11px] font-mono text-[var(--rm-ink-muted)]">
                          Réf. {ex.reference}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {ex.status === 'PENDING' ? (
                        <span className="font-semibold text-[#E5A32A]">À payer</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#14B8A6]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {ex.accountLabel
                              ? `${ex.accountLabel} (${getPaymentMethodLabel(ex.paymentMethod || 'CASH')})`
                              : getPaymentMethodLabel(ex.paymentMethod || 'CASH')}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-[#E05252]">
                      {formatFcfa(ex.amountXof)}
                    </td>
                    {canWriteFinance && (
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        {ex.status === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => void handleMarkPaid(ex)}
                            className="px-2.5 py-1 rounded-md bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Régler
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              ...ex,
                              treasuryAccountId: ex.treasuryAccountId || activeAccounts[0]?.id || '',
                              paymentMethod: ex.paymentMethod || 'CASH',
                              chargeType: ex.chargeType || 'VARIABLE',
                              status: ex.status || 'PAID',
                            })
                          }
                          className="inline-flex items-center text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                          aria-label="Modifier"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === ex.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(ex.id)}
                              className="px-2 py-0.5 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirmer
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-0.5 rounded border border-[var(--rm-border)] text-[11px] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(ex.id)}
                            className="inline-flex items-center text-[#E05252] hover:underline cursor-pointer"
                            aria-label="Supprimer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
