import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { formatDateTimeFr } from '../../utils/format';
import type { AuditChainVerificationResult, AuditLog } from '../../types';

const PAGE_SIZE = 15;

export function AuditChainSettingsSection() {
  const { notify } = useToast();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [targetType, setTargetType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [report, setReport] = useState<AuditChainVerificationResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(PAGE_SIZE));
      if (search.trim()) params.set('search', search.trim());
      if (targetType) params.set('targetType', targetType);

      const res = await apiFetch<{
        logs: AuditLog[];
        pagination: { total: number; page: number; limit: number; totalPages: number };
      }>(`/api/restaurant/audit-logs?${params.toString()}`);

      setLogs(res.logs || []);
      setTotal(Number(res.pagination?.total || 0));
      setTotalPages(Math.max(1, Number(res.pagination?.totalPages || 1)));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger le journal d’audit.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, search, targetType]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const verification = await apiFetch<AuditChainVerificationResult>(
        '/api/restaurant/audit-logs/verify',
      );
      setReport(verification);
      if (verification.valid) {
        notify(
          `Journal d'audit vérifié : ${verification.checkedCount} entrée(s) intègre(s).`,
          'success',
        );
      } else {
        notify(
          `Rupture d'intégrité détectée (${verification.brokenLinks.length} anomalie(s)).`,
          'error',
        );
      }
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la vérification du journal d’audit.',
        'error',
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <section
      data-testid="restaurant-audit-logs-section"
      className="mt-6 bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-[var(--rm-ink)]">
            Journal d’audit &amp; chaîne d’intégrité
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
            Historique immuable chaîné (SHA-256 + signature HMAC) des opérations sensibles de votre établissement.
          </p>
        </div>
        <button
          type="button"
          disabled={verifying}
          onClick={() => void handleVerify()}
          data-testid="restaurant-audit-verify-btn"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          {verifying ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5" />
          )}
          <span>Vérifier l’intégrité du journal</span>
        </button>
      </div>

      {report && (
        <div
          data-testid="restaurant-audit-verify-report"
          className={`rounded-xl border px-4 py-3 text-xs space-y-1.5 ${
            report.valid
              ? 'border-[#14B8A6]/40 bg-[#14B8A6]/10 text-[var(--rm-ink)]'
              : 'border-[#D93F31]/40 bg-[#D93F31]/10 text-[var(--rm-ink)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {report.valid ? (
                <CheckCircle2 className="w-4 h-4 text-[#14B8A6] shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#D93F31] shrink-0" />
              )}
              <span>
                {report.valid
                  ? 'Chaîne cryptographique intègre — aucune altération détectée'
                  : `${report.brokenLinks.length} rupture(s) détectée(s) dans le journal`}
              </span>
            </div>
            <span className="text-[11px] font-mono text-[var(--rm-ink-muted)] tabular-nums">
              {formatDateTimeFr(report.verifiedAt)}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
            <span>
              Entrées chaînées vérifiées :{' '}
              <strong className="text-[var(--rm-ink)]">{report.checkedCount}</strong>
            </span>
            {report.legacyCount > 0 && (
              <span>
                Entrées historiques antérieures :{' '}
                <strong className="text-[var(--rm-ink)]">{report.legacyCount}</strong>
              </span>
            )}
          </div>
          {report.brokenLinks.length > 0 && (
            <ul className="space-y-1 pt-1 border-t border-[var(--rm-border)] text-[11px]">
              {report.brokenLinks.slice(0, 6).map((link, idx) => (
                <li key={`${link.id}-${idx}`} className="font-mono text-[#D93F31]">
                  [#{link.chainSeq ?? '?'}] {link.id} — {link.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="sm:col-span-2 relative">
          <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Rechercher par action, acteur ou détail..."
            className="w-full pl-8 pr-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          />
        </div>
        <select
          value={targetType}
          onChange={(e) => {
            setPage(1);
            setTargetType(e.target.value);
          }}
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
        >
          <option value="">Tous les types d’objet</option>
          <option value="ORDER">ORDER</option>
          <option value="PAYMENT">PAYMENT</option>
          <option value="FNE_INVOICE">FNE_INVOICE</option>
          <option value="ACCOUNTING_ARCHIVE">ACCOUNTING_ARCHIVE</option>
          <option value="RESERVATION">RESERVATION</option>
          <option value="SETTINGS">SETTINGS</option>
          <option value="STAFF">STAFF</option>
          <option value="STOCK">STOCK</option>
        </select>
      </div>

      {error ? (
        <div className="rounded-lg border border-[#D93F31]/40 bg-[#D93F31]/10 px-4 py-3 text-xs text-[#D93F31] flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="px-2.5 py-1 rounded border border-[#D93F31]/40 font-semibold cursor-pointer"
          >
            Réessayer
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--rm-border)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 font-semibold">Seq</th>
                  <th className="px-4 py-2.5 font-semibold">Acteur</th>
                  <th className="px-4 py-2.5 font-semibold">Action</th>
                  <th className="px-4 py-2.5 font-semibold">Cible</th>
                  <th className="px-4 py-2.5 font-semibold">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {loading && logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-[var(--rm-ink-muted)]"
                    >
                      Chargement du journal d’audit...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-[var(--rm-ink-muted)]"
                    >
                      Aucun événement enregistré pour ces critères.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr
                      key={l.id}
                      className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                    >
                      <td className="px-4 py-2.5 text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {formatDateTimeFr(l.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {l.chainSeq != null ? `#${l.chainSeq}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--rm-ink)]">
                        <span className="font-mono">{l.actorEmail}</span>
                        <span className="ml-1.5 text-[10px] text-[var(--rm-ink-muted)]">
                          ({l.actorRole})
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono font-bold text-[#FF8738]">
                        {l.action}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[var(--rm-ink-muted)]">
                        {l.targetType}:{l.targetId}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--rm-ink)] max-w-md truncate" title={l.details || ''}>
                        {l.details || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-[var(--rm-border)] flex items-center justify-between text-xs text-[var(--rm-ink-muted)] tabular-nums">
            <span>
              Page {page} / {totalPages} · {total} événement(s)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Précédent</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] disabled:opacity-40 cursor-pointer"
              >
                <span>Suivant</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
