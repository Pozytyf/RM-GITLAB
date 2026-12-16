import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetch, getStoredToken } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatDateTimeFr,
  formatFcfa,
  getPaymentMethodLabel,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import { FinanceAccountingTab } from '../finance/FinanceAccountingTab';
import { AuditChainSettingsSection } from '../settings/AuditChainSettingsSection';
import type {
  ControlAnomaly,
  FinancialSettings,
  ProfitabilityMetrics,
} from '../../types';
import type { ManagementSectionKey } from './managementTypes';

export function ManagementAccountingProfitabilitySection({
  profitability,
  canWriteFinance,
  startDate,
  endDate,
}: {
  profitability: ProfitabilityMetrics;
  canWriteFinance: boolean;
  startDate: string;
  endDate: string;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-6" data-testid="mgmt-section-accounting">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('uiMenus.management.profitability.foodCostLabel')}
          </p>
          <p className="mt-1 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
            {profitability.foodCostPercent}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {t('uiMenus.management.profitability.cogsLabel', {
              amount: formatFcfa(profitability.cogsXof),
            })}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('uiMenus.management.profitability.laborCostLabel')}
          </p>
          <p className="mt-1 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
            {profitability.laborCostPercent}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {t('uiMenus.management.profitability.validatedPayrollLabel', {
              amount: formatFcfa(profitability.payrollCostXof),
            })}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('uiMenus.management.profitability.primeCostLabel')}
          </p>
          <p
            className={`mt-1 text-2xl font-bold tabular-nums ${
              profitability.primeCostPercent > 65 ? 'text-[#E05252]' : 'text-[#14B8A6]'
            }`}
          >
            {profitability.primeCostPercent}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {t('uiMenus.management.profitability.totalLabel', {
              amount: formatFcfa(profitability.primeCostXof),
            })}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('uiMenus.management.profitability.netOperatingMarginLabel')}
          </p>
          <p
            className={`mt-1 text-2xl font-bold tabular-nums ${
              profitability.netMarginPercent >= 0 ? 'text-[#14B8A6]' : 'text-[#E05252]'
            }`}
          >
            {profitability.netMarginPercent}%
          </p>
          <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            {formatFcfa(profitability.netOperatingProfitXof)}
          </p>
        </div>
      </div>

      {/* Profitability details: by channel + top margin items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)]">
            {t('uiMenus.management.profitability.byChannelTitle')}
          </h3>
          {profitability.byChannel.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {t('uiMenus.management.profitability.noSalesPeriod')}
            </p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {profitability.byChannel.map((ch) => (
                <div key={ch.orderType} className="space-y-1">
                  <div className="flex justify-between tabular-nums">
                    <span className="font-semibold text-[var(--rm-ink)]">
                      {ch.orderType} ({ch.ordersCount})
                    </span>
                    <span className="font-bold text-[var(--rm-ink)]">
                      {formatFcfa(ch.revenueXof)} · {ch.sharePercent}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--rm-surface-muted)] overflow-hidden">
                    <div
                      className="h-full bg-[#FF8738]"
                      style={{ width: `${Math.min(100, ch.sharePercent)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)]">
            {t('uiMenus.management.profitability.topMarginTitle')}
          </h3>
          {profitability.topMarginItems.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {t('uiMenus.management.profitability.noItemsSoldPeriod')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[var(--rm-ink-muted)] border-b border-[var(--rm-border)]">
                  <tr>
                    <th className="py-2">{t('uiMenus.management.profitability.itemCol')}</th>
                    <th className="py-2 text-right">{t('uiMenus.management.profitability.qtyCol')}</th>
                    <th className="py-2 text-right">{t('uiMenus.management.profitability.grossMarginCol')}</th>
                    <th className="py-2 text-right">{t('uiMenus.management.profitability.rateCol')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                  {profitability.topMarginItems.map((it) => (
                    <tr key={it.name}>
                      <td className="py-2 font-semibold text-[var(--rm-ink)]">{it.name}</td>
                      <td className="py-2 text-right">{it.qty}</td>
                      <td className="py-2 text-right font-bold text-[#14B8A6]">
                        {formatFcfa(it.marginXof)}
                      </td>
                      <td className="py-2 text-right">{it.marginPercent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Full SYSCOHADA Ledger & Journals */}
      <FinanceAccountingTab
        canWriteFinance={canWriteFinance}
        startDate={startDate}
        endDate={endDate}
      />
    </div>
  );
}

export function ManagementReportsSection({
  profitability,
  byMethod,
  startDate,
  endDate,
  canExportReports,
}: {
  profitability: ProfitabilityMetrics;
  byMethod: Array<{ method: string; amountXof: number; count: number }>;
  startDate: string;
  endDate: string;
  canExportReports: boolean;
}) {
  const { notify } = useToast();

  const downloadCsv = async (type: 'orders' | 'accounting') => {
    try {
      const token = getStoredToken();
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const url =
        type === 'orders'
          ? `/api/restaurant/reports/export${suffix}`
          : `/api/restaurant/accounting/export${suffix}`;
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Export CSV impossible.');
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download =
        type === 'orders'
          ? 'rapport-ventes-restomax.csv'
          : 'grand-journal-syscohada-restomax.csv';
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur export CSV.', 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="mgmt-section-reports">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Rapports financiers & statistiques comparatives
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Synthèse complète des revenus, coûts matière, charges et moyens d’encaissement sur la période active.
          </p>
        </div>
        {canExportReports && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void downloadCsv('orders')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Ventes (CSV)</span>
            </button>
            <button
              type="button"
              onClick={() => void downloadCsv('accounting')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Grand Journal (CSV)</span>
            </button>
          </div>
        )}
      </div>

      {/* Income statement cascade */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
        <h3 className="text-sm font-bold text-[var(--rm-ink)]">
          Cascade de rentabilité (Compte de résultat simplifié)
        </h3>
        <div className="divide-y divide-[var(--rm-border-subtle)] text-xs tabular-nums">
          <div className="py-2.5 flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">Ventes brutes encaissées / facturées</span>
            <span className="font-bold text-[var(--rm-ink)]">{formatFcfa(profitability.grossSalesXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">Remboursements clients</span>
            <span className="font-bold text-[#E05252]">-{formatFcfa(profitability.refundsXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="font-semibold text-[var(--rm-ink)]">Chiffre d’affaires net</span>
            <span className="font-bold text-[var(--rm-ink)]">{formatFcfa(profitability.netSalesXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">Coût matières premières (COGS — {profitability.foodCostPercent}%)</span>
            <span className="font-bold text-[#E05252]">-{formatFcfa(profitability.cogsXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="font-semibold text-[var(--rm-ink)]">Marge brute ({profitability.grossMarginPercent}%)</span>
            <span className="font-bold text-[#14B8A6]">{formatFcfa(profitability.grossMarginXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">
              Charges d’exploitation (Fixes : {formatFcfa(profitability.fixedExpensesXof)} · Variables : {formatFcfa(profitability.variableExpensesXof)})
            </span>
            <span className="font-bold text-[#E05252]">-{formatFcfa(profitability.operatingExpensesXof)}</span>
          </div>
          <div className="py-2.5 flex justify-between">
            <span className="text-[var(--rm-ink-muted)]">Masse salariale validée ({profitability.laborCostPercent}%)</span>
            <span className="font-bold text-[#E05252]">-{formatFcfa(profitability.payrollCostXof)}</span>
          </div>
          <div className="py-3 flex justify-between text-sm">
            <span className="font-bold text-[var(--rm-ink)]">
              Résultat net d’exploitation ({profitability.netMarginPercent}%)
            </span>
            <span
              className={`font-bold ${
                profitability.netOperatingProfitXof >= 0 ? 'text-[#14B8A6]' : 'text-[#E05252]'
              }`}
            >
              {formatFcfa(profitability.netOperatingProfitXof)}
            </span>
          </div>
        </div>
      </div>

      {/* Payment methods breakdown */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
        <h3 className="text-sm font-bold text-[var(--rm-ink)]">
          Répartition des encaissements par moyen de paiement
        </h3>
        {byMethod.length === 0 ? (
          <p className="text-xs text-[var(--rm-ink-muted)]">Aucun encaissement sur la période.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {byMethod.map((m) => (
              <div
                key={m.method}
                className="rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)]/50 p-3.5"
              >
                <p className="text-xs font-semibold text-[var(--rm-ink-muted)]">
                  {getPaymentMethodLabel(m.method)}
                </p>
                <p className="mt-1 text-lg font-bold text-[var(--rm-ink)] tabular-nums">
                  {formatFcfa(m.amountXof)}
                </p>
                <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                  {m.count} transaction(s)
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ManagementControlsSection({
  anomalies,
  onNavigate,
  onRefresh,
}: {
  anomalies: ControlAnomaly[];
  onNavigate: (sec: ManagementSectionKey) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="space-y-6" data-testid="mgmt-section-controls">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Contrôles automatisés & détection d’anomalies
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Surveillance continue des écarts de caisse, stocks négatifs ou démarques, factures fournisseurs échues et plafonds clients.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Relancer les contrôles</span>
        </button>
      </div>

      {anomalies.length === 0 ? (
        <div className="rounded-xl border border-[#14B8A6]/40 bg-[#14B8A6]/10 p-5 flex items-center gap-3 text-xs font-semibold text-[var(--rm-ink)]">
          <CheckCircle2 className="w-5 h-5 text-[#14B8A6] shrink-0" />
          <span>
            Aucune anomalie détectée : caisses, stocks, dettes fournisseurs et ardoises clients sont conformes aux seuils configurés.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {anomalies.map((ano) => (
            <div
              key={ano.id}
              className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--rm-ink)]">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 ${
                        ano.severity === 'HIGH' ? 'text-[#D93F31]' : 'text-[#E5A32A]'
                      }`}
                    />
                    {ano.title}
                  </span>
                  <span className="text-[11px] font-mono text-[var(--rm-ink-muted)]">
                    {ano.severity}
                  </span>
                </div>
                <p className="text-xs text-[var(--rm-ink-muted)]">{ano.description}</p>
              </div>
              <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--rm-border-subtle)]">
                <span className="text-[var(--rm-ink-muted)] tabular-nums">
                  {formatDateTimeFr(ano.detectedAt)}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate(ano.targetSection as ManagementSectionKey)}
                  className="inline-flex items-center gap-1 font-semibold text-[#FF8738] hover:underline cursor-pointer"
                >
                  <span>Traiter</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Immutable Audit Chain Verifier */}
      <AuditChainSettingsSection />
    </div>
  );
}

export function ManagementFinancialSettingsSection({
  settings,
  canWriteFinance,
  onUpdated,
}: {
  settings: FinancialSettings;
  canWriteFinance: boolean;
  onUpdated: (next: FinancialSettings) => void;
}) {
  const { notify } = useToast();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ settings: FinancialSettings }>(
        '/api/restaurant/management/settings',
        {
          method: 'PATCH',
          body: JSON.stringify({
            autoAccountingSync: form.autoAccountingSync,
            cashVarianceToleranceXof: form.cashVarianceToleranceXof,
            defaultCustomerCreditLimitXof: form.defaultCustomerCreditLimitXof,
            defaultSupplierTermsDays: form.defaultSupplierTermsDays,
            payrollOvertimeMultiplier: form.payrollOvertimeMultiplier,
            fiscalYearStartMonth: form.fiscalYearStartMonth,
            taxRatePercent: form.taxRatePercent,
            serviceFeePercent: form.serviceFeePercent,
          }),
        },
      );
      onUpdated(res.settings);
      notify('Paramètres financiers enregistrés.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur sauvegarde paramètres.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="mgmt-section-settings">
      <div>
        <h2 className="text-base font-bold text-[var(--rm-ink)]">
          Paramètres financiers & automatisation
        </h2>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          Pilotez la comptabilisation automatique en temps réel, les tolérances d’écart de caisse, les plafonds d’ardoise et les taux fiscaux.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSave(e)}
        className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-6 space-y-5"
      >
        <label className="flex items-start gap-3 p-4 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)]/40 cursor-pointer">
          <input
            type="checkbox"
            disabled={!canWriteFinance}
            checked={form.autoAccountingSync}
            onChange={(e) => setForm({ ...form, autoAccountingSync: e.target.checked })}
            className="mt-0.5 w-4 h-4 accent-[#FF8738]"
          />
          <div>
            <span className="text-xs font-bold text-[var(--rm-ink)]">
              Comptabilisation SYSCOHADA automatique en temps réel
            </span>
            <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
              Poste instantanément chaque vente POS, encaissement, remboursement, dépense, réception fournisseur, règlement, paie et mouvement de crédit client dans les journaux comptables.
            </p>
          </div>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Tolérance écart de caisse (FCFA)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              disabled={!canWriteFinance}
              value={form.cashVarianceToleranceXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setForm({
                  ...form,
                  cashVarianceToleranceXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Plafond crédit client par défaut (FCFA)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              disabled={!canWriteFinance}
              value={form.defaultCustomerCreditLimitXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultCustomerCreditLimitXof: parseIntInput(
                    e.target.value,
                    0,
                    0,
                  ),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai fournisseur par défaut (jours)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={365}
              disabled={!canWriteFinance}
              value={form.defaultSupplierTermsDays}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultSupplierTermsDays: parseIntInput(
                    e.target.value,
                    0,
                    0,
                    365,
                  ),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Majoration heures sup. paie (×)
            <input
              type="number"
              step="0.05"
              min="1"
              max="3"
              disabled={!canWriteFinance}
              value={form.payrollOvertimeMultiplier}
              onChange={(e) => setForm({ ...form, payrollOvertimeMultiplier: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            TVA applicable (%)
            <input
              type="number"
              step="0.5"
              min="0"
              max="30"
              disabled={!canWriteFinance}
              value={form.taxRatePercent}
              onChange={(e) => setForm({ ...form, taxRatePercent: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Frais de service (%)
            <input
              type="number"
              step="0.5"
              min="0"
              max="25"
              disabled={!canWriteFinance}
              value={form.serviceFeePercent}
              onChange={(e) => setForm({ ...form, serviceFeePercent: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mois d’ouverture exercice fiscal
            <select
              disabled={!canWriteFinance}
              value={form.fiscalYearStartMonth}
              onChange={(e) => setForm({ ...form, fiscalYearStartMonth: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                <option key={m} value={m}>
                  Mois {m}
                </option>
              ))}
            </select>
          </label>
        </div>

        {canWriteFinance && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Enregistrement…' : 'Enregistrer les paramètres financiers'}</span>
            </button>
          </div>
        )}
      </form>

      {/* Connected gateways summary (Universal Payments + FNE) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[var(--rm-ink)]">
              Passerelle de paiement en ligne universelle
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
              Fournisseur : {settings.paymentProvider} · Mode : {settings.paymentMode}
            </p>
          </div>
          <Link
            to="/app/settings"
            className="text-xs font-semibold text-[#FF8738] hover:underline shrink-0"
          >
            Configurer →
          </Link>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#14B8A6] shrink-0" />
            <div>
              <p className="text-xs font-bold text-[var(--rm-ink)]">
                Facture Normalisée Électronique (FNE)
              </p>
              <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                {settings.fneEnabled ? `Activée (${settings.fneMode})` : 'Désactivée'}
              </p>
            </div>
          </div>
          <Link
            to="/app/finance"
            className="text-xs font-semibold text-[#FF8738] hover:underline shrink-0"
          >
            Ouvrir FNE →
          </Link>
        </div>
      </div>
    </div>
  );
}
