import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetch, getStoredToken } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatDateFr,
  formatDateTimeFr,
  formatFcfa,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type {
  AccountingAccount,
  AccountingArchive,
  AccountingEntry,
  AccountingIncomeStatement,
  AccountingJournalCode,
  AccountingLedgerMovement,
  AccountingTrialBalanceRow,
} from '../../types';

interface AccountingWorkspaceResponse {
  accounts: AccountingAccount[];
  entries: AccountingEntry[];
  trialBalance: AccountingTrialBalanceRow[];
  selectedAccountId: string;
  ledger: AccountingLedgerMovement[];
  incomeStatement: AccountingIncomeStatement;
}

interface ArchiveVerificationResult {
  archiveId: string;
  valid: boolean;
  sealValid: boolean;
  liveLedgerMatch: boolean;
  reasons: string[];
  verifiedAt: string;
}

type AccountingSubTab =
  | 'journal'
  | 'ledger'
  | 'trial'
  | 'statements'
  | 'chart'
  | 'archives';

interface FinanceAccountingTabProps {
  canWriteFinance: boolean;
  startDate: string;
  endDate: string;
}

export function FinanceAccountingTab({
  canWriteFinance,
  startDate,
  endDate,
}: FinanceAccountingTabProps) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [subTab, setSubTab] = useState<AccountingSubTab>('journal');
  const [journalFilter, setJournalFilter] = useState<'' | AccountingJournalCode>('');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [workspace, setWorkspace] = useState<AccountingWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [showNewEntry, setShowNewEntry] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);
  const [entryForm, setEntryForm] = useState({
    entryDate: new Date().toISOString().slice(0, 10),
    journalCode: 'OD' as AccountingJournalCode,
    reference: '',
    description: '',
  });
  const [entryLines, setEntryLines] = useState<
    Array<{ accountId: string; label: string; debitXof: number; creditXof: number }>
  >([
    { accountId: '', label: '', debitXof: 0, creditXof: 0 },
    { accountId: '', label: '', debitXof: 0, creditXof: 0 },
  ]);

  const [showNewAccount, setShowNewAccount] = useState(false);
  const [accountForm, setAccountForm] = useState({ code: '', label: '' });
  const [savingAccount, setSavingAccount] = useState(false);

  const [archives, setArchives] = useState<AccountingArchive[]>([]);
  const [loadingArchives, setLoadingArchives] = useState(false);
  const [archiveMonth, setArchiveMonth] = useState(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [sealingArchive, setSealingArchive] = useState(false);
  const [verifyingArchiveId, setVerifyingArchiveId] = useState<string | null>(null);
  const [archiveVerification, setArchiveVerification] =
    useState<ArchiveVerificationResult | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (journalFilter) qs.set('journalCode', journalFilter);
      if (selectedAccountId) qs.set('accountId', selectedAccountId);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiFetch<AccountingWorkspaceResponse>(
        `/api/restaurant/accounting${suffix}`,
      );
      setWorkspace(res);
      if (!selectedAccountId && res.selectedAccountId) {
        setSelectedAccountId(res.selectedAccountId);
      }
      if (res.accounts.length >= 2) {
        setEntryLines((prev) =>
          prev.every((l) => !l.accountId)
            ? [
                {
                  accountId: res.accounts[0].id,
                  label: '',
                  debitXof: 10000,
                  creditXof: 0,
                },
                {
                  accountId:
                    res.accounts.find((a) => a.code === '571')?.id || res.accounts[1].id,
                  label: '',
                  debitXof: 0,
                  creditXof: 10000,
                },
              ]
            : prev,
        );
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur chargement comptabilité.',
        'error',
      );
    } finally {
      setLoading(false);
    }
  }, [endDate, journalFilter, notify, selectedAccountId, startDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadArchives = useCallback(async () => {
    setLoadingArchives(true);
    try {
      const res = await apiFetch<{ archives: AccountingArchive[] }>(
        '/api/restaurant/accounting/archives',
      );
      setArchives(res.archives || []);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Erreur chargement des archives scellées.',
        'error',
      );
    } finally {
      setLoadingArchives(false);
    }
  }, [notify]);

  useEffect(() => {
    if (subTab === 'archives') {
      void loadArchives();
    }
  }, [subTab, loadArchives]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch<{ postedCount: number }>(
        '/api/restaurant/accounting/sync',
        { method: 'POST' },
      );
      if (res.postedCount > 0) {
        notify(
          `${res.postedCount} écriture(s) comptable(s) générée(s) depuis les opérations.`,
          'success',
        );
      } else {
        notify('Toutes les opérations sont déjà comptabilisées à jour.', 'info');
      }
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur synchronisation.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEntry(true);
    try {
      await apiFetch('/api/restaurant/accounting/entries', {
        method: 'POST',
        body: JSON.stringify({
          ...entryForm,
          lines: entryLines,
        }),
      });
      notify('Écriture comptable passée au journal.', 'success');
      setShowNewEntry(false);
      setEntryForm({
        entryDate: new Date().toISOString().slice(0, 10),
        journalCode: 'OD',
        reference: '',
        description: '',
      });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Écriture refusée.', 'error');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleReverseEntry = async (entryId: string) => {
    try {
      await apiFetch(`/api/restaurant/accounting/entries/${entryId}/reverse`, {
        method: 'POST',
      });
      notify('Écriture contre-passée avec succès.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur contre-passation.', 'error');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAccount(true);
    try {
      await apiFetch('/api/restaurant/accounting/accounts', {
        method: 'POST',
        body: JSON.stringify(accountForm),
      });
      notify('Compte ajouté au plan comptable SYSCOHADA.', 'success');
      setAccountForm({ code: '', label: '' });
      setShowNewAccount(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création compte.', 'error');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleToggleAccount = async (acc: AccountingAccount) => {
    try {
      await apiFetch(`/api/restaurant/accounting/accounts/${acc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !acc.active }),
      });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour compte.', 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      const token = getStoredToken();
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (journalFilter) qs.set('journalCode', journalFilter);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await fetch(`/api/restaurant/accounting/export${suffix}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        notify(
          errPayload?.error ||
            errPayload?.message ||
            'Impossible d’exporter le grand journal CSV.',
          'error',
        );
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `grand-journal-syscohada-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur réseau lors de l’export CSV.',
        'error',
      );
    }
  };

  const handleSealArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(archiveMonth)) {
      notify('Sélectionnez un mois valide (YYYY-MM).', 'error');
      return;
    }
    setSealingArchive(true);
    try {
      await apiFetch<{ archive: AccountingArchive }>(
        '/api/restaurant/accounting/archives',
        {
          method: 'POST',
          body: JSON.stringify({ periodMonth: archiveMonth }),
        },
      );
      notify(`Archive comptable ${archiveMonth} scellée et signée.`, 'success');
      await loadArchives();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible de sceller cette période.',
        'error',
      );
    } finally {
      setSealingArchive(false);
    }
  };

  const handleVerifyArchive = async (archiveId: string) => {
    setVerifyingArchiveId(archiveId);
    try {
      const res = await apiFetch<{
        valid: boolean;
        sealValid: boolean;
        liveLedgerMatch: boolean;
        reasons: string[];
        verifiedAt: string;
      }>(`/api/restaurant/accounting/archives/${archiveId}/verify`);
      setArchiveVerification({
        archiveId,
        valid: res.valid,
        sealValid: res.sealValid,
        liveLedgerMatch: res.liveLedgerMatch,
        reasons: res.reasons || [],
        verifiedAt: res.verifiedAt,
      });
      notify(
        res.valid
          ? 'Intégrité cryptographique vérifiée : archive conforme au grand livre.'
          : 'Divergence ou anomalie détectée lors de la vérification.',
        res.valid ? 'success' : 'error',
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors de la vérification.',
        'error',
      );
    } finally {
      setVerifyingArchiveId(null);
    }
  };

  const handleDownloadArchiveJson = async (archive: AccountingArchive) => {
    try {
      const token = getStoredToken();
      const res = await fetch(
        `/api/restaurant/accounting/archives/${archive.id}/export`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        },
      );
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        notify(
          errPayload?.error ||
            errPayload?.message ||
            'Impossible de télécharger l’archive JSON.',
          'error',
        );
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `archive-syscohada-fne-${archive.periodMonth}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur réseau lors du téléchargement.',
        'error',
      );
    }
  };

  const entryTotals = useMemo(() => {
    const debit = entryLines.reduce((s, l) => s + Math.max(0, Number(l.debitXof || 0)), 0);
    const credit = entryLines.reduce((s, l) => s + Math.max(0, Number(l.creditXof || 0)), 0);
    return { debit, credit, balanced: debit > 0 && debit === credit };
  }, [entryLines]);

  const trialTotals = useMemo(() => {
    const rows = workspace?.trialBalance || [];
    return rows.reduce(
      (acc, r) => ({
        debitTotal: acc.debitTotal + r.debitTotalXof,
        creditTotal: acc.creditTotal + r.creditTotalXof,
        debitBalance: acc.debitBalance + r.debitBalanceXof,
        creditBalance: acc.creditBalance + r.creditBalanceXof,
      }),
      { debitTotal: 0, creditTotal: 0, debitBalance: 0, creditBalance: 0 },
    );
  }, [workspace?.trialBalance]);

  if (loading && !workspace) {
    return (
      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-8 text-center text-xs text-[var(--rm-ink-muted)]">
        Chargement de la comptabilité générale SYSCOHADA...
      </div>
    );
  }

  const stmt = workspace?.incomeStatement;

  return (
    <div className="space-y-5" data-testid="finance-accounting-panel">
      {/* Top KPI Summary */}
      {stmt && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Produits comptabilisés (Cl. 7)
            </p>
            <p className="text-xl font-extrabold text-[var(--rm-ink)] mt-1 tabular-nums">
              {formatFcfa(stmt.totalRevenueXof)}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1 tabular-nums">
              {workspace?.entries.length || 0} pièce(s) au journal
            </p>
          </div>
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Charges comptabilisées (Cl. 6)
            </p>
            <p className="text-xl font-extrabold text-[var(--rm-ink)] mt-1 tabular-nums">
              {formatFcfa(stmt.totalExpenseXof)}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
              Achats, frais & salaires
            </p>
          </div>
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Résultat Net Comptable
            </p>
            <p
              className={`text-xl font-extrabold mt-1 tabular-nums ${
                stmt.netResultXof >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[#E05252]'
              }`}
            >
              {formatFcfa(stmt.netResultXof)}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
              {stmt.netResultXof >= 0 ? 'Excédent net' : 'Déficit net'}
            </p>
          </div>
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              TVA Nette à décaisser (4431 − 4452)
            </p>
            <p className="text-xl font-extrabold text-[#FF8738] mt-1 tabular-nums">
              {formatFcfa(stmt.vatPayableXof)}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-1 tabular-nums">
              Collectée {formatFcfa(stmt.vatCollectedXof)}
            </p>
          </div>
        </div>
      )}

      {/* Sub-navigation + Global Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
          {(
            [
              { id: 'journal', label: t('uiMenus.accountingSubtabs.journal'), icon: BookOpen },
              { id: 'ledger', label: t('uiMenus.accountingSubtabs.ledger'), icon: Layers },
              { id: 'trial', label: t('uiMenus.accountingSubtabs.trial'), icon: Scale },
              { id: 'statements', label: t('uiMenus.accountingSubtabs.statements'), icon: TrendingUp },
              { id: 'chart', label: t('uiMenus.accountingSubtabs.chart'), icon: FileSpreadsheet },
              { id: 'archives', label: t('uiMenus.accountingSubtabs.archives'), icon: Archive },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`accounting-subtab-${item.id}`}
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  subTab === item.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWriteFinance && (
            <>
              <button
                type="button"
                data-testid="accounting-sync-btn"
                disabled={syncing}
                onClick={() => void handleSync()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] hover:border-[#14B8A6] text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#14B8A6] ${syncing ? 'animate-spin' : ''}`}
                />
                <span>{syncing ? 'Synchronisation...' : 'Synchroniser POS / Dépenses'}</span>
              </button>
              <button
                type="button"
                data-testid="accounting-new-entry-btn"
                onClick={() => setShowNewEntry((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nouvelle écriture</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export FEC / CSV</span>
          </button>
        </div>
      </div>

      {/* New Journal Entry Form */}
      {showNewEntry && canWriteFinance && (
        <form
          onSubmit={handleCreateEntry}
          data-testid="accounting-entry-form"
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              Passer une écriture comptable en partie double
            </h3>
            <button
              type="button"
              onClick={() => setShowNewEntry(false)}
              className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                Date comptable *
              </label>
              <input
                required
                type="date"
                value={entryForm.entryDate}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, entryDate: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>
            <div>
              <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                Journal *
              </label>
              <select
                value={entryForm.journalCode}
                onChange={(e) =>
                  setEntryForm({
                    ...entryForm,
                    journalCode: e.target.value as AccountingJournalCode,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="OD">OD — Opérations Diverses</option>
                <option value="VE">VE — Ventes</option>
                <option value="AC">AC — Achats & Charges</option>
                <option value="TR">TR — Trésorerie</option>
                <option value="AN">AN — À-nouveaux</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                N° Pièce / Référence
              </label>
              <input
                type="text"
                placeholder="FAC-2026-01"
                value={entryForm.reference}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, reference: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>
            <div>
              <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                Libellé de l’écriture *
              </label>
              <input
                required
                type="text"
                placeholder="Virement banque vers caisse..."
                value={entryForm.description}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, description: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--rm-ink)]">
                Lignes d’imputation (Débit = Crédit obligatoire)
              </span>
              <button
                type="button"
                onClick={() =>
                  setEntryLines((prev) => [
                    ...prev,
                    {
                      accountId: workspace?.accounts[0]?.id || '',
                      label: '',
                      debitXof: 0,
                      creditXof: 0,
                    },
                  ])
                }
                className="font-semibold text-[#FF8738] hover:underline cursor-pointer"
              >
                + Ajouter une ligne
              </button>
            </div>

            {entryLines.map((ln, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  required
                  value={ln.accountId}
                  onChange={(e) =>
                    setEntryLines((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, accountId: e.target.value } : r,
                      ),
                    )
                  }
                  className="col-span-4 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                >
                  {(workspace?.accounts || [])
                    .filter((a) => a.active)
                    .map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.label}
                      </option>
                    ))}
                </select>
                <input
                  type="text"
                  placeholder="Libellé ligne (optionnel)"
                  value={ln.label}
                  onChange={(e) =>
                    setEntryLines((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, label: e.target.value } : r,
                      ),
                    )
                  }
                  className="col-span-3 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                />
                <input
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={0}
                  placeholder="Débit"
                  value={ln.debitXof}
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  onChange={(e) =>
                    setEntryLines((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, debitXof: parseIntInput(e.target.value, 0, 0) }
                          : r,
                      ),
                    )
                  }
                  className="col-span-2 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] tabular-nums"
                />
                <input
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={0}
                  placeholder="Crédit"
                  value={ln.creditXof}
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  onChange={(e) =>
                    setEntryLines((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, creditXof: parseIntInput(e.target.value, 0, 0) }
                          : r,
                      ),
                    )
                  }
                  className="col-span-2 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] tabular-nums"
                />
                {entryLines.length > 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setEntryLines((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="col-span-1 p-2 text-[#E05252] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between pt-2 border-t border-[var(--rm-border-subtle)] text-xs tabular-nums">
              <div className="space-x-4">
                <span>
                  Total Débit : <strong>{formatFcfa(entryTotals.debit)}</strong>
                </span>
                <span>
                  Total Crédit : <strong>{formatFcfa(entryTotals.credit)}</strong>
                </span>
                <span
                  className={
                    entryTotals.balanced
                      ? 'font-bold text-emerald-600 dark:text-emerald-400'
                      : 'font-bold text-[#E05252]'
                  }
                >
                  {entryTotals.balanced
                    ? 'Écriture équilibrée'
                    : `Écart : ${formatFcfa(Math.abs(entryTotals.debit - entryTotals.credit))}`}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewEntry(false)}
                  className="px-4 py-2 rounded-lg border border-[var(--rm-border)] font-semibold text-[var(--rm-ink)] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={!entryTotals.balanced || savingEntry}
                  className="px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingEntry ? 'Validation...' : 'Valider l’écriture'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* SUB-TAB 1: JOURNAL */}
      {subTab === 'journal' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--rm-ink-muted)]">Journal :</span>
            {(
              [
                { code: '', label: 'Tous' },
                { code: 'VE', label: 'VE · Ventes' },
                { code: 'AC', label: 'AC · Achats' },
                { code: 'TR', label: 'TR · Trésorerie' },
                { code: 'OD', label: 'OD · Opérations Diverses' },
              ] as const
            ).map((j) => (
              <button
                key={j.code || 'ALL'}
                type="button"
                onClick={() => setJournalFilter(j.code)}
                className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                  journalFilter === j.code
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                    : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                }`}
              >
                {j.label}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {(workspace?.entries || []).length === 0 ? (
              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-8 text-center text-xs text-[var(--rm-ink-muted)]">
                Aucune écriture comptable sur cette période. Cliquez sur « Synchroniser POS / Dépenses » pour générer automatiquement les écritures de caisse, ventes et charges.
              </div>
            ) : (
              (workspace?.entries || []).map((entry) => (
                <div
                  key={entry.id}
                  className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden"
                >
                  <div className="px-4 py-3 bg-[var(--rm-surface-muted)]/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-[#FF8738]">
                        {entry.entryNumber}
                      </span>
                      <span className="font-bold text-[var(--rm-ink)]">
                        · {entry.journalCode}
                      </span>
                      <span className="text-[var(--rm-ink-muted)] tabular-nums">
                        · {formatDateFr(entry.entryDate)}
                      </span>
                      <span className="font-semibold text-[var(--rm-ink)]">
                        · {entry.description}
                      </span>
                      {entry.status === 'REVERSED' && (
                        <span className="font-semibold text-[#E05252]">
                          · Contre-passée
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="font-extrabold text-[var(--rm-ink)]">
                        {formatFcfa(entry.totalDebitXof)}
                      </span>
                      {canWriteFinance && entry.status === 'POSTED' && (
                        <button
                          type="button"
                          onClick={() => void handleReverseEntry(entry.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] text-[11px] font-semibold text-[#E05252] hover:border-[#E05252] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Contre-passer</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                      {entry.lines.map((ln) => (
                        <tr key={ln.id}>
                          <td className="py-2 px-4 font-mono font-semibold text-[var(--rm-ink)] w-24">
                            {ln.accountCode}
                          </td>
                          <td className="py-2 px-4 text-[var(--rm-ink)]">
                            {ln.accountLabel}
                            {ln.label && ln.label !== entry.description && (
                              <span className="text-[var(--rm-ink-muted)]">
                                {' '}
                                — {ln.label}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold text-[var(--rm-ink)] w-32">
                            {ln.debitXof > 0 ? formatFcfa(ln.debitXof) : '—'}
                          </td>
                          <td className="py-2 px-4 text-right font-semibold text-[var(--rm-ink)] w-32">
                            {ln.creditXof > 0 ? formatFcfa(ln.creditXof) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: GRAND LIVRE */}
      {subTab === 'ledger' && (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Grand Livre Auxiliaire & Général
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Détail chronologique des mouvements et solde progressif par compte SYSCOHADA.
              </p>
            </div>
            <select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-semibold min-w-[260px]"
            >
              {(workspace?.accounts || []).map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.code} · {acc.label}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--rm-border)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Pièce</th>
                  <th className="py-2.5 px-3 font-semibold">Libellé</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Débit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Crédit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Solde progressif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {(workspace?.ledger || []).length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-6 text-center text-[var(--rm-ink-muted)]"
                    >
                      Aucun mouvement enregistré sur ce compte pour la période.
                    </td>
                  </tr>
                ) : (
                  (workspace?.ledger || []).map((mv, idx) => (
                    <tr key={`${mv.entryId}-${idx}`}>
                      <td className="py-2.5 px-3 text-[var(--rm-ink-muted)]">
                        {formatDateFr(mv.entryDate)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[var(--rm-ink)]">
                        {mv.entryNumber}
                      </td>
                      <td className="py-2.5 px-3 text-[var(--rm-ink)]">
                        {mv.lineLabel || mv.description}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {mv.debitXof > 0 ? formatFcfa(mv.debitXof) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {mv.creditXof > 0 ? formatFcfa(mv.creditXof) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-[var(--rm-ink)]">
                        {formatFcfa(mv.runningBalanceXof)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: BALANCE GENERALE */}
      {subTab === 'trial' && (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--rm-border)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="py-3 px-4 font-semibold">Compte</th>
                <th className="py-3 px-4 font-semibold">Intitulé SYSCOHADA</th>
                <th className="py-3 px-4 font-semibold text-right">Mvt Débit</th>
                <th className="py-3 px-4 font-semibold text-right">Mvt Crédit</th>
                <th className="py-3 px-4 font-semibold text-right">Solde Débiteur</th>
                <th className="py-3 px-4 font-semibold text-right">Solde Créditeur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {(workspace?.trialBalance || []).length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-8 text-center text-[var(--rm-ink-muted)]"
                  >
                    Aucun mouvement comptable sur la période.
                  </td>
                </tr>
              ) : (
                (workspace?.trialBalance || []).map((row) => (
                  <tr key={row.accountId} className="hover:bg-[var(--rm-surface-hover)]/50">
                    <td className="py-2.5 px-4 font-mono font-bold text-[var(--rm-ink)]">
                      {row.code}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--rm-ink)]">{row.label}</td>
                    <td className="py-2.5 px-4 text-right">
                      {formatFcfa(row.debitTotalXof)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {formatFcfa(row.creditTotalXof)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-semibold text-[var(--rm-ink)]">
                      {row.debitBalanceXof > 0 ? formatFcfa(row.debitBalanceXof) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-semibold text-[var(--rm-ink)]">
                      {row.creditBalanceXof > 0 ? formatFcfa(row.creditBalanceXof) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="border-t-2 border-[var(--rm-border)] bg-[var(--rm-surface-muted)]/60 font-extrabold tabular-nums">
              <tr>
                <td colSpan={2} className="py-3 px-4 text-[var(--rm-ink)]">
                  TOTAUX GÉNÉRAUX (Équilibre strict Débit = Crédit)
                </td>
                <td className="py-3 px-4 text-right text-[var(--rm-ink)]">
                  {formatFcfa(trialTotals.debitTotal)}
                </td>
                <td className="py-3 px-4 text-right text-[var(--rm-ink)]">
                  {formatFcfa(trialTotals.creditTotal)}
                </td>
                <td className="py-3 px-4 text-right text-[#14B8A6]">
                  {formatFcfa(trialTotals.debitBalance)}
                </td>
                <td className="py-3 px-4 text-right text-[#14B8A6]">
                  {formatFcfa(trialTotals.creditBalance)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* SUB-TAB 4: COMPTE DE RESULTAT, TVA & TRESORERIE */}
      {subTab === 'statements' && stmt && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4">
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              Compte de Résultat Synthétique (Classes 6 & 7)
            </h3>
            <div className="space-y-2 text-xs">
              <p className="font-bold text-[#14B8A6]">Produits d’exploitation (Classe 7)</p>
              {stmt.revenues.length === 0 ? (
                <p className="text-[var(--rm-ink-muted)]">Aucun produit enregistré.</p>
              ) : (
                stmt.revenues.map((r) => (
                  <div key={r.code} className="flex justify-between tabular-nums">
                    <span>
                      <span className="font-mono font-semibold">{r.code}</span> · {r.label}
                    </span>
                    <span className="font-semibold">{formatFcfa(r.amountXof)}</span>
                  </div>
                ))
              )}
              <div className="flex justify-between pt-2 border-t border-[var(--rm-border-subtle)] font-extrabold tabular-nums">
                <span>Total Produits</span>
                <span>{formatFcfa(stmt.totalRevenueXof)}</span>
              </div>
            </div>

            <div className="space-y-2 text-xs pt-2">
              <p className="font-bold text-[#E05252]">Charges d’exploitation (Classe 6)</p>
              {stmt.expenses.length === 0 ? (
                <p className="text-[var(--rm-ink-muted)]">Aucune charge enregistrée.</p>
              ) : (
                stmt.expenses.map((ex) => (
                  <div key={ex.code} className="flex justify-between tabular-nums">
                    <span>
                      <span className="font-mono font-semibold">{ex.code}</span> · {ex.label}
                    </span>
                    <span className="font-semibold">{formatFcfa(ex.amountXof)}</span>
                  </div>
                ))
              )}
              <div className="flex justify-between pt-2 border-t border-[var(--rm-border-subtle)] font-extrabold tabular-nums">
                <span>Total Charges</span>
                <span>{formatFcfa(stmt.totalExpenseXof)}</span>
              </div>
            </div>

            <div className="flex justify-between pt-3 border-t-2 border-[var(--rm-border)] text-sm font-extrabold tabular-nums">
              <span>Résultat Net (Produits − Charges)</span>
              <span
                className={
                  stmt.netResultXof >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#E05252]'
                }
              >
                {formatFcfa(stmt.netResultXof)}
              </span>
            </div>
          </div>

          <div className="space-y-5">
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Situation de TVA (UEMOA)
              </h3>
              <div className="flex justify-between tabular-nums">
                <span className="text-[var(--rm-ink-muted)]">
                  4431 · TVA facturée collectée sur ventes
                </span>
                <span className="font-bold text-[var(--rm-ink)]">
                  {formatFcfa(stmt.vatCollectedXof)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-[var(--rm-ink-muted)]">
                  4452 · TVA récupérable sur achats
                </span>
                <span className="font-bold text-[var(--rm-ink)]">
                  {formatFcfa(stmt.vatDeductibleXof)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[var(--rm-border)] text-sm font-extrabold tabular-nums">
                <span>TVA nette due à l’État</span>
                <span className="text-[#FF8738]">{formatFcfa(stmt.vatPayableXof)}</span>
              </div>
            </div>

            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Soldes de Trésorerie (Classe 5)
              </h3>
              {stmt.treasuryBalances.map((tr) => (
                <div key={tr.code} className="flex justify-between tabular-nums">
                  <span>
                    <span className="font-mono font-semibold">{tr.code}</span> · {tr.label}
                  </span>
                  <span className="font-bold text-[var(--rm-ink)]">
                    {formatFcfa(tr.balanceXof)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: PLAN COMPTABLE SYSCOHADA */}
      {subTab === 'chart' && (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Plan Comptable SYSCOHADA ({workspace?.accounts.length || 0} comptes)
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Comptes pré-paramétrés pour la restauration et comptes personnalisés.
              </p>
            </div>
            {canWriteFinance && (
              <button
                type="button"
                onClick={() => setShowNewAccount((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter un compte</span>
              </button>
            )}
          </div>

          {showNewAccount && canWriteFinance && (
            <form
              onSubmit={handleCreateAccount}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl bg-[var(--rm-surface-muted)] text-xs"
            >
              <input
                required
                type="text"
                pattern="\d{3,8}"
                placeholder="Code SYSCOHADA (ex: 604)"
                value={accountForm.code}
                onChange={(e) =>
                  setAccountForm({ ...accountForm, code: e.target.value })
                }
                className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] font-mono"
              />
              <input
                required
                type="text"
                placeholder="Intitulé du compte (ex: Emballages)"
                value={accountForm.label}
                onChange={(e) =>
                  setAccountForm({ ...accountForm, label: e.target.value })
                }
                className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={savingAccount}
                  className="flex-1 py-2 rounded-lg bg-[#FF8738] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingAccount ? 'Création...' : 'Créer le compte'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewAccount(false)}
                  className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--rm-border)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Code</th>
                  <th className="py-2.5 px-3 font-semibold">Intitulé</th>
                  <th className="py-2.5 px-3 font-semibold">Classe</th>
                  <th className="py-2.5 px-3 font-semibold">Nature</th>
                  <th className="py-2.5 px-3 font-semibold">Sens normal</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {(workspace?.accounts || []).map((acc) => (
                  <tr key={acc.id}>
                    <td className="py-2.5 px-3 font-mono font-bold text-[var(--rm-ink)]">
                      {acc.code}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--rm-ink)]">{acc.label}</td>
                    <td className="py-2.5 px-3 text-[var(--rm-ink-muted)] tabular-nums">
                      Classe {acc.accountClass}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--rm-ink-muted)]">
                      {acc.category}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--rm-ink-muted)]">
                      {acc.normalSide === 'DEBIT' ? 'Débiteur' : 'Créditeur'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {canWriteFinance && !acc.isSystem ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleAccount(acc)}
                          className={`text-xs font-semibold cursor-pointer ${
                            acc.active
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          {acc.active ? 'Actif' : 'Désactivé'}
                        </button>
                      ) : (
                        <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          {acc.active ? 'Actif' : 'Inactif'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 6: ARCHIVES MENSUELLES SCELLÉES SYSCOHADA / FNE */}
      {subTab === 'archives' && (
        <div
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-5"
          data-testid="accounting-archives-panel"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#14B8A6]" />
                <span>Archives mensuelles scellées SYSCOHADA & FNE</span>
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                Clôture mensuelle chaînée en SHA-256 et signée HMAC pour l’archivage fiscal.
              </p>
            </div>

            {canWriteFinance && (
              <form
                onSubmit={handleSealArchive}
                className="flex flex-wrap items-center gap-2 text-xs"
              >
                <input
                  type="month"
                  required
                  value={archiveMonth}
                  onChange={(e) => setArchiveMonth(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] font-mono tabular-nums"
                />
                <button
                  type="submit"
                  disabled={sealingArchive}
                  data-testid="seal-accounting-archive-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{sealingArchive ? 'Scellement...' : 'Sceller la période'}</span>
                </button>
              </form>
            )}
          </div>

          {archiveVerification && (
            <div
              className={`rounded-xl border p-4 text-xs space-y-1.5 ${
                archiveVerification.valid
                  ? 'border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                  : 'border-[#E05252]/40 bg-[#E05252]/5 text-[#E05252]'
              }`}
              data-testid="archive-verification-result"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <span className="inline-flex items-center gap-1.5">
                  {archiveVerification.valid ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )}
                  <span>
                    {archiveVerification.valid
                      ? 'Scellement et concordance grand livre valides'
                      : 'Anomalie détectée sur l’archive'}
                  </span>
                </span>
                <span className="font-mono font-normal text-[11px] opacity-80">
                  Vérifié le {formatDateTimeFr(archiveVerification.verifiedAt)}
                </span>
              </div>
              <p className="text-[11px] opacity-90">
                Scellement HMAC/SHA-256 :{' '}
                <strong>{archiveVerification.sealValid ? 'Valide' : 'Invalide'}</strong> ·
                Concordance écritures/FNE :{' '}
                <strong>
                  {archiveVerification.liveLedgerMatch ? 'Conforme' : 'Divergence'}
                </strong>
              </p>
              {archiveVerification.reasons.length > 0 && (
                <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                  {archiveVerification.reasons.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {loadingArchives ? (
            <div className="py-8 text-center text-xs text-[var(--rm-ink-muted)]">
              Chargement des archives scellées...
            </div>
          ) : archives.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--rm-ink-muted)]">
              Aucune archive mensuelle scellée pour cet établissement. Sélectionnez un mois ci-dessus pour sceller la période.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--rm-border)] text-[var(--rm-ink-muted)]">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Période</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Écritures</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Factures FNE</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Total Débit / Crédit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Total FNE TTC</th>
                    <th className="py-2.5 px-3 font-semibold">Empreinte SHA-256</th>
                    <th className="py-2.5 px-3 font-semibold">Origine</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                  {archives.map((arc) => (
                    <tr key={arc.id} className="hover:bg-[var(--rm-surface-hover)]/60">
                      <td className="py-2.5 px-3 font-mono font-bold text-[var(--rm-ink)] tabular-nums">
                        <div>{arc.periodMonth}</div>
                        <div className="text-[10px] font-normal text-[var(--rm-ink-muted)]">
                          {formatDateFr(arc.periodStart)} → {formatDateFr(arc.periodEnd)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--rm-ink)]">
                        {arc.entryCount}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--rm-ink)]">
                        {arc.fneCount}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[var(--rm-ink)]">
                        {formatFcfa(arc.totalDebitXof)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--rm-ink)]">
                        {formatFcfa(arc.totalFneTtcXof)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--rm-ink-muted)]">
                        <span title={arc.archiveHash}>
                          {arc.archiveHash.slice(0, 14)}…
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--rm-ink-muted)]">
                        <div>{arc.triggerMode === 'CRON' ? 'Auto (Cron)' : 'Manuel'}</div>
                        <div className="text-[10px] tabular-nums">
                          {formatDateTimeFr(arc.createdAt)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={verifyingArchiveId === arc.id}
                            onClick={() => void handleVerifyArchive(arc.id)}
                            data-testid={`verify-archive-btn-${arc.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold hover:border-[#14B8A6] cursor-pointer disabled:opacity-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#14B8A6]" />
                            <span>
                              {verifyingArchiveId === arc.id
                                ? 'Vérif...'
                                : 'Vérifier'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadArchiveJson(arc)}
                            data-testid={`export-archive-btn-${arc.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold hover:border-[#FF8738] cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-[#FF8738]" />
                            <span>JSON</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
