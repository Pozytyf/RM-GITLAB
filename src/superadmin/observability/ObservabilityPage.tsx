import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  Send,
  ServerCrash,
} from 'lucide-react';
import { SuperAdminLayout } from '../SuperAdminLayout';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { formatDateTimeFr } from '../../utils/format';

interface DomainStatSnapshot {
  successCount: number;
  failureCount: number;
  lastFailureAt: string | null;
  lastFailureMessage: string | null;
}

interface ObservabilitySnapshot {
  generatedAt: string;
  windowMs: number;
  http: {
    totalRequests: number;
    total5xx: number;
    errorRate5xxTotalPercent: number;
    requestsInWindow: number;
    errors5xxInWindow: number;
    errorRate5xxWindowPercent: number;
    latencyMs: {
      p50: number;
      p95: number;
      p99: number;
      max: number;
    };
  };
  domains: {
    payment_webhook: DomainStatSnapshot;
    fne_sync: DomainStatSnapshot;
    email_queue: DomainStatSnapshot;
    whatsapp_retry: DomainStatSnapshot;
    cron: DomainStatSnapshot;
  };
  exporters: {
    sentryConfigured: boolean;
    otlpConfigured: boolean;
    alertWebhookConfigured: boolean;
    alertEmailConfigured: boolean;
  };
}

interface CronRunRow {
  id: string;
  triggerSource: string;
  status: string;
  durationMs: number;
  summary: Record<string, unknown>;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
}

const DOMAIN_LABELS: Array<{
  key: keyof ObservabilitySnapshot['domains'];
  label: string;
}> = [
  { key: 'payment_webhook', label: 'Webhooks Paiement (IPN)' },
  { key: 'fne_sync', label: 'Synchronisation DGI / FNE' },
  { key: 'email_queue', label: 'File d’e-mails transactionnels' },
  { key: 'whatsapp_retry', label: 'Relances WhatsApp' },
  { key: 'cron', label: 'Exécuteur de tâches planifiées' },
];

function summarizeCronPayload(summary: Record<string, unknown>): string {
  const parts: string[] = [];
  const res = summary.reservations as
    | { expiredCount?: number; freedTablesCount?: number }
    | undefined;
  if (res) {
    parts.push(`Résa expirées : ${res.expiredCount ?? 0}`);
  }
  const subs = summary.subscriptionsAndTokens as
    | { pastDueCount?: number; suspendedCount?: number }
    | undefined;
  if (subs) {
    parts.push(
      `Abos impayés/susp. : ${subs.pastDueCount ?? 0}/${subs.suspendedCount ?? 0}`,
    );
  }
  const fne = summary.fneRetries as { synced?: number; processed?: number } | undefined;
  if (fne) {
    parts.push(`FNE relancées : ${fne.synced ?? 0}/${fne.processed ?? 0}`);
  }
  const email = summary.emailQueue as { sent?: number; processed?: number } | undefined;
  if (email) {
    parts.push(`E-mails : ${email.sent ?? 0}/${email.processed ?? 0}`);
  }
  const wa = summary.whatsappRetries as { sent?: number; processed?: number } | undefined;
  if (wa) {
    parts.push(`WhatsApp : ${wa.sent ?? 0}/${wa.processed ?? 0}`);
  }
  const arch = summary.accountingArchives as
    | { archivedCount?: number; periodMonth?: string }
    | undefined;
  if (arch && (arch.archivedCount ?? 0) > 0) {
    parts.push(`Archives (${arch.periodMonth || '—'}) : ${arch.archivedCount}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export function ObservabilityPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [snapshot, setSnapshot] = useState<ObservabilitySnapshot | null>(null);
  const [cronRuns, setCronRuns] = useState<CronRunRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flushing, setFlushing] = useState(false);
  const [runningCron, setRunningCron] = useState(false);
  const [forceRetryDue, setForceRetryDue] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    setLoading(true);
    try {
      const [obs, cron] = await Promise.all([
        apiFetch<ObservabilitySnapshot>('/api/superadmin/observability'),
        apiFetch<{ runs: CronRunRow[] }>('/api/superadmin/cron/runs?limit=30'),
      ]);
      setSnapshot(obs);
      setCronRuns(cron.runs || []);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger les métriques d’observabilité.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFlushMetrics = async () => {
    setFlushing(true);
    try {
      const res = await apiFetch<{
        flushedAt: string;
        sentry: { sent: boolean; skipped?: boolean; error?: string };
        otlp: { sent: boolean; skipped?: boolean; error?: string };
      }>('/api/superadmin/observability/flush', { method: 'POST' });

      const statusBits = [
        res.sentry.sent
          ? 'Sentry OK'
          : res.sentry.skipped
            ? 'Sentry non configuré'
            : `Sentry : ${res.sentry.error || 'échec'}`,
        res.otlp.sent
          ? 'OTLP OK'
          : res.otlp.skipped
            ? 'OTLP non configuré'
            : `OTLP : ${res.otlp.error || 'échec'}`,
      ];
      notify(`Export métriques exécuté (${statusBits.join(' · ')}).`, 'info');
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setFlushing(false);
    }
  };

  const handleRunCronNow = async () => {
    setRunningCron(true);
    try {
      const res = await apiFetch<{
        runId: string;
        status: string;
        durationMs: number;
      }>('/api/superadmin/cron/run', {
        method: 'POST',
        body: JSON.stringify({ forceRetryDue }),
      });
      notify(
        `Cycle cron exécuté (${res.status}) en ${res.durationMs} ms.`,
        'success',
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setRunningCron(false);
    }
  };

  const activeExporters = snapshot
    ? [
        snapshot.exporters.sentryConfigured && 'Sentry',
        snapshot.exporters.otlpConfigured && 'OTLP',
        snapshot.exporters.alertWebhookConfigured && 'Webhook',
        snapshot.exporters.alertEmailConfigured && 'E-mail',
      ].filter(Boolean)
    : [];

  return (
    <SuperAdminLayout
      title={t('superadmin.observabilityTitle')}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
          <button
            type="button"
            disabled={flushing}
            onClick={() => void handleFlushMetrics()}
            data-testid="observability-flush-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {flushing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>Exporter métriques</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {loadError && <LoadErrorBanner message={loadError} onRetry={() => void load()} />}

        {snapshot && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                  <span>Requêtes HTTP</span>
                  <Activity className="w-4 h-4 text-[#FF8738]" />
                </div>
                <p className="mt-2 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
                  {snapshot.http.requestsInWindow}
                </p>
                <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                  Sur fenêtre {Math.round(snapshot.windowMs / 60_000)} min · Total :{' '}
                  {snapshot.http.totalRequests}
                </p>
              </div>

              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                  <span>Latence P95</span>
                  <Clock className="w-4 h-4 text-[#14B8A6]" />
                </div>
                <p className="mt-2 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
                  {snapshot.http.latencyMs.p95} ms
                </p>
                <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                  P50 {snapshot.http.latencyMs.p50} ms · P99 {snapshot.http.latencyMs.p99} ms · Max{' '}
                  {snapshot.http.latencyMs.max} ms
                </p>
              </div>

              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                  <span>Taux d’erreur 5xx</span>
                  <ServerCrash className="w-4 h-4 text-[#D93F31]" />
                </div>
                <p
                  className={`mt-2 text-2xl font-bold tabular-nums ${
                    snapshot.http.errorRate5xxWindowPercent > 0
                      ? 'text-[#D93F31]'
                      : 'text-[var(--rm-ink)]'
                  }`}
                >
                  {snapshot.http.errorRate5xxWindowPercent}%
                </p>
                <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                  {snapshot.http.errors5xxInWindow} err. fenêtre · Total :{' '}
                  {snapshot.http.total5xx} ({snapshot.http.errorRate5xxTotalPercent}%)
                </p>
              </div>

              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4">
                <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                  <span>Exportateurs &amp; alertes</span>
                  {activeExporters.length > 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-[#14B8A6]" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#E5A32A]" />
                  )}
                </div>
                <p className="mt-2 text-2xl font-bold text-[var(--rm-ink)] tabular-nums">
                  {activeExporters.length}/4
                </p>
                <p className="mt-1 text-[11px] text-[var(--rm-ink-muted)]">
                  {activeExporters.length > 0
                    ? activeExporters.join(' · ')
                    : 'Aucun collecteur externe configuré'}
                </p>
              </div>
            </div>

            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--rm-border)] flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                  Santé des files &amp; connecteurs critiques
                </h2>
                <span className="text-[11px] font-mono text-[var(--rm-ink-muted)] tabular-nums">
                  Capture : {formatDateTimeFr(snapshot.generatedAt)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                    <tr>
                      <th className="px-5 py-2.5 font-semibold">Domaine</th>
                      <th className="px-5 py-2.5 font-semibold">Succès</th>
                      <th className="px-5 py-2.5 font-semibold">Échecs</th>
                      <th className="px-5 py-2.5 font-semibold">Dernier échec</th>
                      <th className="px-5 py-2.5 font-semibold">Diagnostic</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                    {DOMAIN_LABELS.map(({ key, label }) => {
                      const stat = snapshot.domains[key];
                      return (
                        <tr key={key}>
                          <td className="px-5 py-3 font-semibold text-[var(--rm-ink)]">
                            {label}
                          </td>
                          <td className="px-5 py-3 font-mono text-[#14B8A6] tabular-nums">
                            {stat.successCount}
                          </td>
                          <td
                            className={`px-5 py-3 font-mono tabular-nums ${
                              stat.failureCount > 0
                                ? 'text-[#D93F31] font-bold'
                                : 'text-[var(--rm-ink-muted)]'
                            }`}
                          >
                            {stat.failureCount}
                          </td>
                          <td className="px-5 py-3 text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                            {stat.lastFailureAt ? formatDateTimeFr(stat.lastFailureAt) : '—'}
                          </td>
                          <td className="px-5 py-3 text-[var(--rm-ink-muted)]">
                            {stat.lastFailureMessage || 'Nominal'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--rm-border)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                Historique &amp; exécution des tâches planifiées (Cron)
              </h2>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Expiration réservations/abonnements, reprise FNE/e-mails/WhatsApp, scellement comptable et purge tokens.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--rm-ink)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={forceRetryDue}
                  onChange={(e) => setForceRetryDue(e.target.checked)}
                  className="rounded border-[var(--rm-border-input)] accent-[#FF8738]"
                />
                <span>Forcer les relances différées</span>
              </label>
              <button
                type="button"
                disabled={runningCron}
                onClick={() => void handleRunCronNow()}
                data-testid="superadmin-cron-run-btn"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                {runningCron ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>Exécuter maintenant</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">Démarré le</th>
                  <th className="px-5 py-2.5 font-semibold">Déclencheur</th>
                  <th className="px-5 py-2.5 font-semibold">Statut</th>
                  <th className="px-5 py-2.5 font-semibold">Durée</th>
                  <th className="px-5 py-2.5 font-semibold">Bilan d’exécution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {cronRuns.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-8 text-center text-[var(--rm-ink-muted)]"
                    >
                      Aucune exécution cron enregistrée pour le moment.
                    </td>
                  </tr>
                ) : (
                  cronRuns.map((run) => (
                    <tr
                      key={run.id}
                      className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                    >
                      <td className="px-5 py-3 text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {formatDateTimeFr(run.startedAt)}
                      </td>
                      <td className="px-5 py-3 font-mono text-[var(--rm-ink)]">
                        {run.triggerSource}
                      </td>
                      <td className="px-5 py-3 font-semibold whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 ${
                            run.status === 'SUCCESS'
                              ? 'text-[#14B8A6]'
                              : 'text-[#D93F31]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              run.status === 'SUCCESS' ? 'bg-[#14B8A6]' : 'bg-[#D93F31]'
                            }`}
                          />
                          {run.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-[var(--rm-ink)] tabular-nums whitespace-nowrap">
                        {run.durationMs} ms
                      </td>
                      <td className="px-5 py-3 text-[var(--rm-ink)]">
                        {run.errorMessage ? (
                          <span className="text-[#D93F31] font-mono">{run.errorMessage}</span>
                        ) : (
                          summarizeCronPayload(run.summary)
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </SuperAdminLayout>
  );
}
