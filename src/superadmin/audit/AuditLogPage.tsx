import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { SuperAdminLayout } from '../SuperAdminLayout';
import { apiFetch } from '../../services/api';
import { downloadCsv } from '../csvExport';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { useToast } from '../../components/Toast';
import { formatDateTimeFr } from '../../utils/format';
import type { AuditChainVerificationResult, AuditLog } from '../../types';

const PAGE_SIZE = 50;

export function AuditLogPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState('');
  const [targetType, setTargetType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainReport, setChainReport] =
    useState<AuditChainVerificationResult | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    const params = new URLSearchParams();
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    if (q.trim()) params.set('q', q.trim());
    if (targetType) params.set('targetType', targetType);
    if (from) params.set('from', from);
    if (to) params.set('to', to);

    apiFetch<{ logs: AuditLog[]; total?: number }>(
      `/api/superadmin/audit?${params.toString()}`,
    )
      .then((res) => {
        setLogs(res.logs);
        setTotal(Number(res.total ?? res.logs.length));
      })
      .catch((err) => {
        console.warn('[SuperAdmin Audit] Failed to load audit logs:', err);
        setLoadError(err instanceof Error ? err.message : t('menu.errorGeneric'));
      });
  }, [offset, q, targetType, from, to, t]);

  useEffect(() => {
    load();
  }, [load]);

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    try {
      const report = await apiFetch<AuditChainVerificationResult>(
        '/api/superadmin/audit/verify?scope=ALL',
      );
      setChainReport(report);
      if (report.valid) {
        notify(
          `Chaîne d'audit intègre (${report.checkedCount} entrée(s) vérifiée(s)).`,
          'success',
        );
      } else {
        notify(
          `Rupture de chaîne détectée (${report.brokenLinks.length} anomalie(s)).`,
          'error',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `restomax-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Acteur', 'Rôle', 'Action', 'Cible', 'Restaurant', 'Séquence', 'Détails'],
      logs.map((l) => [
        l.createdAt,
        l.actorEmail,
        l.actorRole,
        l.action,
        `${l.targetType}:${l.targetId}`,
        l.restaurantId || '',
        l.chainSeq != null ? `#${l.chainSeq}` : '',
        l.details || '',
      ]),
    );
  };

  return (
    <SuperAdminLayout
      title={t('superadmin.auditTitle')}
      onRealtimeEvent={load}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={verifyingChain}
            onClick={() => void handleVerifyChain()}
            data-testid="superadmin-audit-verify-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {verifyingChain ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            <span>Vérifier l’intégrité</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
        {chainReport && (
          <div
            data-testid="superadmin-audit-verify-report"
            className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
              chainReport.valid
                ? 'border-[#14B8A6]/40 bg-[#14B8A6]/10 text-[var(--rm-ink)]'
                : 'border-[#D93F31]/40 bg-[#D93F31]/10 text-[var(--rm-ink)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {chainReport.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-[#14B8A6] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#D93F31] shrink-0" />
                )}
                <span>
                  {chainReport.valid
                    ? 'Intégrité cryptographique SHA-256 & HMAC confirmée'
                    : `Anomalie détectée sur ${chainReport.brokenLinks.length} maillon(s)`}
                </span>
              </div>
              <span className="text-[11px] font-mono text-[var(--rm-ink-muted)] tabular-nums">
                Vérifié le {formatDateTimeFr(chainReport.verifiedAt)}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
              <span>Entrées chaînées contrôlées : <strong className="text-[var(--rm-ink)]">{chainReport.checkedCount}</strong></span>
              <span>Périmètres : <strong className="text-[var(--rm-ink)]">{chainReport.scopesChecked.length}</strong></span>
              {chainReport.legacyCount > 0 && (
                <span>Entrées historiques non chaînées : <strong className="text-[var(--rm-ink)]">{chainReport.legacyCount}</strong></span>
              )}
            </div>
            {chainReport.brokenLinks.length > 0 && (
              <ul className="space-y-1 pt-1 border-t border-[var(--rm-border)] text-[11px]">
                {chainReport.brokenLinks.slice(0, 8).map((link, idx) => (
                  <li key={`${link.id}-${idx}`} className="font-mono text-[#D93F31]">
                    [{link.chainScope} #{link.chainSeq ?? '?'}] {link.id} — {link.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
          <div className="lg:col-span-2">
            <label className="block font-semibold text-[var(--rm-ink)] mb-1">
              Recherche (acteur, action, cible, détails)
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setOffset(0);
                  setQ(e.target.value);
                }}
                placeholder="Ex. LOGIN, INVOICE, email..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[var(--rm-ink)] mb-1">
              Type de cible
            </label>
            <select
              value={targetType}
              onChange={(e) => {
                setOffset(0);
                setTargetType(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
            >
              <option value="">Tous</option>
              <option value="RESTAURANT">RESTAURANT</option>
              <option value="USER">USER</option>
              <option value="SESSION">SESSION</option>
              <option value="INVOICE">INVOICE</option>
              <option value="SUBSCRIPTION">SUBSCRIPTION</option>
              <option value="PLAN">PLAN</option>
              <option value="LEAD">LEAD</option>
              <option value="SETTINGS">SETTINGS</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-[var(--rm-ink)] mb-1">
              Du
            </label>
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setOffset(0);
                setFrom(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
            />
          </div>

          <div>
            <label className="block font-semibold text-[var(--rm-ink)] mb-1">
              Au
            </label>
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setOffset(0);
                setTo(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
            />
          </div>
        </div>

        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colDate')}
                  </th>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colActor')}
                  </th>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colRole')}
                  </th>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colAction')}
                  </th>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colTarget')}
                  </th>
                  <th className="px-5 py-3 font-semibold">
                    {t('superadminPages.audit.colDetails')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-8 text-center text-[var(--rm-ink-muted)]"
                    >
                      Aucun événement d’audit pour ces critères.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr
                      key={l.id}
                      className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                    >
                      <td className="px-5 py-3 text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {formatDateTimeFr(l.createdAt)}
                      </td>
                      <td className="px-5 py-3 font-mono text-[var(--rm-ink)]">
                        {l.actorEmail}
                      </td>
                      <td className="px-5 py-3 font-semibold text-[var(--rm-ink)]">
                        {l.actorRole}
                      </td>
                      <td className="px-5 py-3 font-mono font-bold text-[#FF8738]">
                        {l.action}
                      </td>
                      <td className="px-5 py-3 font-mono text-[var(--rm-ink-muted)]">
                        {l.targetType}:{l.targetId}
                      </td>
                      <td className="px-5 py-3 text-[var(--rm-ink)]">
                        {l.details || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 border-t border-[var(--rm-border)] flex items-center justify-between text-xs text-[var(--rm-ink-muted)] tabular-nums">
            <span>
              Affichage {logs.length === 0 ? 0 : offset + 1}–
              {offset + logs.length} sur {total} événement(s)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Précédent</span>
              </button>
              <button
                type="button"
                disabled={offset + logs.length >= total}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] disabled:opacity-40 cursor-pointer"
              >
                <span>Suivant</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </SuperAdminLayout>
  );
}
