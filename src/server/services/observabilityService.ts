import dns from 'node:dns/promises';
import net from 'node:net';
import {
  extractEmbeddedIpv4,
  isDisallowedInternalHost,
  isPrivateOrReservedIpv4,
  normalizeNetworkHost,
} from './printerRelay.ts';
import { logStructured } from '../logger.ts';
import {
  normalizeEmailRecipients,
  sendObservabilityAlertEmail,
} from './mailer.ts';

export type ObservabilityDomain =
  | 'payment_webhook'
  | 'fne_sync'
  | 'email_queue'
  | 'whatsapp_retry'
  | 'cron';

interface HttpMetricSample {
  ts: number;
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
}

interface DomainStats {
  successCount: number;
  failureCount: number;
  lastFailureAt: string | null;
  lastFailureMessage: string | null;
}

const MAX_SAMPLES = 1500;
const samples: HttpMetricSample[] = [];
let totalRequests = 0;
let total5xx = 0;

const domainStats: Record<ObservabilityDomain, DomainStats> = {
  payment_webhook: { successCount: 0, failureCount: 0, lastFailureAt: null, lastFailureMessage: null },
  fne_sync: { successCount: 0, failureCount: 0, lastFailureAt: null, lastFailureMessage: null },
  email_queue: { successCount: 0, failureCount: 0, lastFailureAt: null, lastFailureMessage: null },
  whatsapp_retry: { successCount: 0, failureCount: 0, lastFailureAt: null, lastFailureMessage: null },
  cron: { successCount: 0, failureCount: 0, lastFailureAt: null, lastFailureMessage: null },
};

const alertCooldowns = new Map<string, number>();

const ALL_DOMAINS: ObservabilityDomain[] = [
  'payment_webhook',
  'fne_sync',
  'email_queue',
  'whatsapp_retry',
  'cron',
];

function getUpstashObsConfig(): { url: string; token: string; prefix: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  const prefix = (process.env.OBSERVABILITY_REDIS_PREFIX || 'restomax:obs:').trim() || 'restomax:obs:';
  return { url, token, prefix };
}

export function isRedisObservabilityConfigured(): boolean {
  return getUpstashObsConfig() !== null;
}

async function runUpstashPipeline(
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown; error?: string }> | null> {
  const cfg = getUpstashObsConfig();
  if (!cfg || commands.length === 0) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as
      | Array<{ result?: unknown; error?: string }>
      | null;
    return Array.isArray(json) ? json : null;
  } catch {
    return null;
  }
}

function getWindowMs(): number {
  const raw = Number(process.env.OBSERVABILITY_WINDOW_MS || 15 * 60_000);
  return Number.isFinite(raw) && raw >= 10_000 ? raw : 15 * 60_000;
}

function getAlertCooldownMs(): number {
  const raw = Number(process.env.OBSERVABILITY_ALERT_COOLDOWN_MS || 5 * 60_000);
  return Number.isFinite(raw) && raw >= 0 ? raw : 5 * 60_000;
}

function pruneOldSamples(nowMs: number) {
  const cutoff = nowMs - getWindowMs();
  while (samples.length > 0 && samples[0].ts < cutoff) {
    samples.shift();
  }
  while (samples.length > MAX_SAMPLES) {
    samples.shift();
  }
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return Math.round(sortedAsc[idx] * 100) / 100;
}

export function isDisallowedExternalTargetHost(hostname: string): boolean {
  const host = normalizeNetworkHost(hostname);
  if (!host) return true;
  if (isDisallowedInternalHost(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host.endsWith('.home')
  ) {
    return true;
  }
  const v4 = extractEmbeddedIpv4(host);
  if (v4) {
    return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

export async function validateExternalHttpsTarget(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL externe vide.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL externe malformée.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Protocole HTTPS requis pour les exportateurs et webhooks.' };
  }
  if (parsed.username || parsed.password) {
    // Allow Sentry DSN public key username ONLY when parsed explicitly via parseSentryDsn,
    // not for generic webhook or OTLP URLs.
    return { ok: false, reason: 'Identifiants intégrés dans URL refusés.' };
  }
  if (isDisallowedExternalTargetHost(parsed.hostname)) {
    return { ok: false, reason: 'Hôte interne ou réservé refusé (protection SSRF).' };
  }
  const host = normalizeNetworkHost(parsed.hostname);
  if (net.isIP(host) === 0) {
    try {
      const resolved = await dns.lookup(host, { all: true });
      if (
        !resolved.length ||
        resolved.some((entry) => isDisallowedExternalTargetHost(entry.address))
      ) {
        return { ok: false, reason: 'Résolution DNS interne ou privée refusée.' };
      }
    } catch {
      return { ok: false, reason: 'Résolution DNS impossible pour la cible externe.' };
    }
  }
  return { ok: true, url: parsed };
}

export async function parseAndValidateSentryDsn(rawDsn: string): Promise<{
  envelopeUrl: string;
  publicKey: string;
  projectId: string;
  host: string;
} | null> {
  const clean = String(rawDsn || '').trim();
  if (!clean) return null;
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const publicKey = parsed.username;
  const projectId = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;

  const baseTarget = new URL(`https://${parsed.host}/api/${projectId}/envelope/`);
  const check = await validateExternalHttpsTarget(baseTarget.toString());
  if (!check.ok) return null;

  return {
    envelopeUrl: check.url.toString(),
    publicKey,
    projectId,
    host: parsed.host,
  };
}

export function getObservabilitySnapshot() {
  const nowMs = Date.now();
  pruneOldSamples(nowMs);

  const durations = samples.map((s) => s.durationMs).sort((a, b) => a - b);
  const reqWindow = samples.length;
  const err5xxWindow = samples.filter((s) => s.statusCode >= 500).length;
  const errorRate5xxWindowPercent =
    reqWindow > 0 ? Math.round((err5xxWindow / reqWindow) * 10000) / 100 : 0;
  const errorRate5xxTotalPercent =
    totalRequests > 0 ? Math.round((total5xx / totalRequests) * 10000) / 100 : 0;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    windowMs: getWindowMs(),
    storageMode: isRedisObservabilityConfigured() ? ('UPSTASH_REDIS' as const) : ('MEMORY' as const),
    http: {
      totalRequests,
      total5xx,
      errorRate5xxTotalPercent,
      requestsInWindow: reqWindow,
      errors5xxInWindow: err5xxWindow,
      errorRate5xxWindowPercent,
      latencyMs: {
        p50: percentile(durations, 50),
        p95: percentile(durations, 95),
        p99: percentile(durations, 99),
        max: durations.length > 0 ? durations[durations.length - 1] : 0,
      },
    },
    domains: {
      payment_webhook: { ...domainStats.payment_webhook },
      fne_sync: { ...domainStats.fne_sync },
      email_queue: { ...domainStats.email_queue },
      whatsapp_retry: { ...domainStats.whatsapp_retry },
      cron: { ...domainStats.cron },
    },
    exporters: {
      sentryConfigured: Boolean(process.env.SENTRY_DSN?.trim()),
      otlpConfigured: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()),
      alertWebhookConfigured: Boolean(
        process.env.OBSERVABILITY_ALERT_WEBHOOK_URL?.trim(),
      ),
      alertEmailConfigured: Boolean(
        process.env.OBSERVABILITY_ALERT_EMAIL?.trim(),
      ),
      redisConfigured: isRedisObservabilityConfigured(),
    },
  };
}

export async function getDistributedObservabilitySnapshot() {
  const local = getObservabilitySnapshot();
  const cfg = getUpstashObsConfig();
  if (!cfg) return local;

  const nowMs = Date.now();
  const windowMs = getWindowMs();
  const cutoff = nowMs - windowMs;
  const p = cfg.prefix;

  const commands: Array<Array<string | number>> = [
    ['GET', `${p}http:total_requests`],
    ['GET', `${p}http:total_5xx`],
    ['ZREMRANGEBYSCORE', `${p}http:samples`, '-inf', cutoff],
    ['ZRANGEBYSCORE', `${p}http:samples`, cutoff, '+inf'],
    ...ALL_DOMAINS.map((d) => ['HGETALL', `${p}domain:${d}`]),
  ];

  const results = await runUpstashPipeline(commands);
  if (!results || results.length < 4 + ALL_DOMAINS.length) {
    return { ...local, storageMode: 'MEMORY' as const };
  }

  const remoteTotalRequests = Number(results[0]?.result ?? 0);
  const remoteTotal5xx = Number(results[1]?.result ?? 0);
  const rawSamples = Array.isArray(results[3]?.result)
    ? (results[3].result as unknown[])
    : [];

  const parsedDurations: number[] = [];
  let err5xxWindow = 0;
  for (const item of rawSamples) {
    const parts = String(item || '').split(':');
    const dur = Number(parts[1] ?? 0);
    const code = Number(parts[2] ?? 200);
    if (Number.isFinite(dur) && dur >= 0) {
      parsedDurations.push(dur);
    }
    if (Number.isFinite(code) && code >= 500) {
      err5xxWindow += 1;
    }
  }
  parsedDurations.sort((a, b) => a - b);

  const reqWindow = parsedDurations.length;
  const effectiveTotalReq = Number.isFinite(remoteTotalRequests)
    ? Math.max(local.http.totalRequests, remoteTotalRequests)
    : local.http.totalRequests;
  const effectiveTotal5xx = Number.isFinite(remoteTotal5xx)
    ? Math.max(local.http.total5xx, remoteTotal5xx)
    : local.http.total5xx;

  const mergedDomains = { ...local.domains };
  ALL_DOMAINS.forEach((dom, idx) => {
    const rawHash = results[4 + idx]?.result;
    const obj: Record<string, string> = {};
    if (Array.isArray(rawHash)) {
      for (let i = 0; i < rawHash.length; i += 2) {
        obj[String(rawHash[i])] = String(rawHash[i + 1] ?? '');
      }
    } else if (rawHash && typeof rawHash === 'object') {
      for (const [k, v] of Object.entries(rawHash as Record<string, unknown>)) {
        obj[k] = String(v ?? '');
      }
    }
    if (Object.keys(obj).length > 0) {
      mergedDomains[dom] = {
        successCount: Math.max(
          local.domains[dom].successCount,
          Number(obj.successCount || 0),
        ),
        failureCount: Math.max(
          local.domains[dom].failureCount,
          Number(obj.failureCount || 0),
        ),
        lastFailureAt: obj.lastFailureAt || local.domains[dom].lastFailureAt,
        lastFailureMessage:
          obj.lastFailureMessage || local.domains[dom].lastFailureMessage,
      };
    }
  });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    windowMs,
    storageMode: 'UPSTASH_REDIS' as const,
    http: {
      totalRequests: effectiveTotalReq,
      total5xx: effectiveTotal5xx,
      errorRate5xxTotalPercent:
        effectiveTotalReq > 0
          ? Math.round((effectiveTotal5xx / effectiveTotalReq) * 10000) / 100
          : 0,
      requestsInWindow: reqWindow > 0 ? reqWindow : local.http.requestsInWindow,
      errors5xxInWindow: reqWindow > 0 ? err5xxWindow : local.http.errors5xxInWindow,
      errorRate5xxWindowPercent:
        reqWindow > 0
          ? Math.round((err5xxWindow / reqWindow) * 10000) / 100
          : local.http.errorRate5xxWindowPercent,
      latencyMs:
        reqWindow > 0
          ? {
              p50: percentile(parsedDurations, 50),
              p95: percentile(parsedDurations, 95),
              p99: percentile(parsedDurations, 99),
              max: parsedDurations[parsedDurations.length - 1],
            }
          : local.http.latencyMs,
    },
    domains: mergedDomains,
    exporters: local.exporters,
  };
}

export function recordHttpMetric(params: {
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
}): void {
  const nowMs = Date.now();
  const durationMs = Math.max(0, Math.round(Number(params.durationMs || 0)));
  const statusCode = Math.round(Number(params.statusCode || 200));

  totalRequests += 1;
  if (statusCode >= 500) {
    total5xx += 1;
  }

  samples.push({
    ts: nowMs,
    method: params.method,
    path: params.path,
    statusCode,
    durationMs,
  });
  pruneOldSamples(nowMs);

  const redisCfg = getUpstashObsConfig();
  if (redisCfg) {
    const p = redisCfg.prefix;
    const windowMs = getWindowMs();
    const member = `${nowMs}:${durationMs}:${statusCode}:${Math.random().toString(36).slice(2, 8)}`;
    const cmds: Array<Array<string | number>> = [
      ['INCR', `${p}http:total_requests`],
      ['ZADD', `${p}http:samples`, nowMs, member],
      ['ZREMRANGEBYSCORE', `${p}http:samples`, '-inf', nowMs - windowMs],
      ['PEXPIRE', `${p}http:samples`, windowMs],
    ];
    if (statusCode >= 500) {
      cmds.push(['INCR', `${p}http:total_5xx`]);
    }
    void runUpstashPipeline(cmds);
  }

  const p95Threshold = Number(process.env.OBSERVABILITY_P95_THRESHOLD_MS || 2000);
  const errThresholdPercent = Number(process.env.OBSERVABILITY_5XX_THRESHOLD || 5);

  if (statusCode >= 500) {
    const snap = getObservabilitySnapshot();
    if (
      snap.http.requestsInWindow >= 10 &&
      snap.http.errorRate5xxWindowPercent >= errThresholdPercent
    ) {
      void sendRealtimeAlert({
        key: 'http_5xx_spike',
        severity: 'CRITICAL',
        title: `Pic d'erreurs HTTP 5xx (${snap.http.errorRate5xxWindowPercent}%)`,
        message: `${snap.http.errors5xxInWindow} erreurs 5xx sur ${snap.http.requestsInWindow} requêtes dans la fenêtre glissante (seuil ${errThresholdPercent}%).`,
        meta: {
          path: params.path,
          method: params.method,
          statusCode,
          p95Ms: snap.http.latencyMs.p95,
        },
      });
    }
  } else if (samples.length >= 20) {
    const durations = samples.map((s) => s.durationMs).sort((a, b) => a - b);
    const p95 = percentile(durations, 95);
    if (p95 >= p95Threshold) {
      void sendRealtimeAlert({
        key: 'http_p95_high',
        severity: 'WARNING',
        title: `Latence HTTP P95 élevée (${p95} ms)`,
        message: `La latence P95 atteint ${p95} ms (seuil configuré : ${p95Threshold} ms).`,
        meta: { path: params.path, p95Ms: p95 },
      });
    }
  }
}

export function recordDomainFailure(
  domain: ObservabilityDomain,
  message: string,
  meta?: Record<string, unknown>,
): void {
  const bucket = domainStats[domain];
  bucket.failureCount += 1;
  const nowIso = new Date().toISOString();
  const cleanMsg = message.slice(0, 500);
  bucket.lastFailureAt = nowIso;
  bucket.lastFailureMessage = cleanMsg;

  const redisCfg = getUpstashObsConfig();
  if (redisCfg) {
    const k = `${redisCfg.prefix}domain:${domain}`;
    void runUpstashPipeline([
      ['HINCRBY', k, 'failureCount', 1],
      ['HSET', k, 'lastFailureAt', nowIso, 'lastFailureMessage', cleanMsg],
    ]);
  }

  logStructured('error', `observability.${domain}_failure`, {
    domain,
    message,
    ...meta,
  });

  const severity: 'WARNING' | 'CRITICAL' =
    domain === 'payment_webhook' || domain === 'cron' ? 'CRITICAL' : 'WARNING';

  void sendRealtimeAlert({
    key: `domain_failure:${domain}`,
    severity,
    title: `Échec opérationnel : ${domain}`,
    message,
    meta: { domain, failureCount: bucket.failureCount, ...meta },
  });
}

export function recordDomainSuccess(domain: ObservabilityDomain): void {
  domainStats[domain].successCount += 1;
  const redisCfg = getUpstashObsConfig();
  if (redisCfg) {
    void runUpstashPipeline([
      ['HINCRBY', `${redisCfg.prefix}domain:${domain}`, 'successCount', 1],
    ]);
  }
}

export async function sendRealtimeAlert(params: {
  key: string;
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  meta?: Record<string, unknown>;
}): Promise<{ webhookSent: boolean; emailSent: boolean; deduplicated: boolean }> {
  const nowMs = Date.now();
  const cooldownMs = getAlertCooldownMs();
  const lastAt = alertCooldowns.get(params.key) || 0;
  if (cooldownMs > 0 && nowMs - lastAt < cooldownMs) {
    return { webhookSent: false, emailSent: false, deduplicated: true };
  }

  const redisCfg = getUpstashObsConfig();
  if (redisCfg && cooldownMs > 0) {
    const dedupRes = await runUpstashPipeline([
      ['SET', `${redisCfg.prefix}cooldown:${params.key}`, '1', 'NX', 'PX', cooldownMs],
    ]);
    if (dedupRes && dedupRes[0] && dedupRes[0].result === null) {
      alertCooldowns.set(params.key, nowMs);
      return { webhookSent: false, emailSent: false, deduplicated: true };
    }
  }
  alertCooldowns.set(params.key, nowMs);

  let webhookSent = false;
  const webhookUrl = process.env.OBSERVABILITY_ALERT_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    const validated = await validateExternalHttpsTarget(webhookUrl);
    if (!('reason' in validated)) {
      try {
        const res = await fetch(validated.url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service: 'restomax',
            severity: params.severity,
            key: params.key,
            title: params.title,
            message: params.message,
            meta: params.meta || {},
            timestamp: new Date(nowMs).toISOString(),
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        webhookSent = res.ok;
      } catch (err) {
        logStructured('warn', 'observability.alert_webhook_error', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      logStructured('warn', 'observability.alert_webhook_blocked', {
        reason: validated.reason,
      });
    }
  }

  let emailSent = false;
  const rawEmails = process.env.OBSERVABILITY_ALERT_EMAIL?.trim();
  if (rawEmails) {
    const recipients = normalizeEmailRecipients(rawEmails.split(/[,;]/));
    if (recipients.length > 0) {
      const mailRes = await sendObservabilityAlertEmail({
        severity: params.severity,
        title: params.title,
        summary: params.message,
        details: params.meta,
        recipients,
      });
      emailSent = mailRes.dispatched;
      if (!mailRes.dispatched && mailRes.status === 'FAILED') {
        try {
          const { enqueueFailedEmail } = await import('./emailQueueService.ts');
          await enqueueFailedEmail({
            jobType: 'OBSERVABILITY_ALERT',
            recipientEmail: recipients.join(', '),
            subject: `[Resto’MAX] ${params.title}`,
            payload: {
              severity: params.severity,
              title: params.title,
              summary: params.message,
              details: params.meta,
              recipients,
            },
            errorMessage: mailRes.errorMessage || 'SMTP failure',
          });
        } catch {
          // Best effort when queuing observability alert mail fallback.
        }
      }
    }
  }

  return { webhookSent, emailSent, deduplicated: false };
}

async function exportToSentry(
  snapshot: ReturnType<typeof getObservabilitySnapshot>,
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const rawDsn = process.env.SENTRY_DSN?.trim();
  if (!rawDsn) return { sent: false, skipped: true };

  const dsn = await parseAndValidateSentryDsn(rawDsn);
  if (!dsn) {
    return { sent: false, error: 'SENTRY_DSN invalide ou bloqué par SSRF.' };
  }

  const eventId = crypto.randomUUID().replace(/-/g, '');
  const nowSec = Math.floor(Date.now() / 1000);
  const envHeader = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: `https://${dsn.publicKey}@${dsn.host}/${dsn.projectId}`,
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  const eventPayload = JSON.stringify({
    event_id: eventId,
    timestamp: nowSec,
    platform: 'node',
    level: snapshot.http.errors5xxInWindow > 0 ? 'warning' : 'info',
    logger: 'restomax.observability',
    message: {
      formatted: `Resto'MAX metrics snapshot: p95=${snapshot.http.latencyMs.p95}ms 5xx=${snapshot.http.errorRate5xxWindowPercent}%`,
    },
    extra: snapshot,
  });
  const envelopeBody = `${envHeader}\n${itemHeader}\n${eventPayload}`;

  try {
    const res = await fetch(dsn.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=restomax/1.0, sentry_key=${dsn.publicKey}`,
      },
      body: envelopeBody,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { sent: false, error: `Sentry HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Erreur réseau Sentry',
    };
  }
}

function parseOtlpHeaders(raw?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && v && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
      out[k] = v;
    }
  }
  return out;
}

async function exportToOtlp(
  snapshot: ReturnType<typeof getObservabilitySnapshot>,
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const baseEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!baseEndpoint) return { sent: false, skipped: true };

  const targetUrl = baseEndpoint.endsWith('/v1/metrics')
    ? baseEndpoint
    : `${baseEndpoint.replace(/\/+$/, '')}/v1/metrics`;

  const validated = await validateExternalHttpsTarget(targetUrl);
  if ('reason' in validated) {
    return { sent: false, error: validated.reason };
  }

  const timeNano = String(BigInt(Date.now()) * 1_000_000n);
  const otlpPayload = {
    resourceMetrics: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'restomax-api' } },
          ],
        },
        scopeMetrics: [
          {
            scope: { name: 'restomax.observability', version: '1.0.0' },
            metrics: [
              {
                name: 'restomax.http.p95_ms',
                unit: 'ms',
                gauge: {
                  dataPoints: [
                    {
                      timeUnixNano: timeNano,
                      asDouble: snapshot.http.latencyMs.p95,
                    },
                  ],
                },
              },
              {
                name: 'restomax.http.error_5xx_rate_percent',
                unit: '%',
                gauge: {
                  dataPoints: [
                    {
                      timeUnixNano: timeNano,
                      asDouble: snapshot.http.errorRate5xxWindowPercent,
                    },
                  ],
                },
              },
              {
                name: 'restomax.payment_webhook.failures',
                unit: '1',
                sum: {
                  isMonotonic: true,
                  aggregationTemporality: 2,
                  dataPoints: [
                    {
                      timeUnixNano: timeNano,
                      asInt: String(snapshot.domains.payment_webhook.failureCount),
                    },
                  ],
                },
              },
              {
                name: 'restomax.fne_sync.failures',
                unit: '1',
                sum: {
                  isMonotonic: true,
                  aggregationTemporality: 2,
                  dataPoints: [
                    {
                      timeUnixNano: timeNano,
                      asInt: String(snapshot.domains.fne_sync.failureCount),
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  };

  try {
    const extraHeaders = parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS);
    const res = await fetch(validated.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(otlpPayload),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { sent: false, error: `OTLP HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Erreur réseau OTLP',
    };
  }
}

export async function flushObservabilityMetrics() {
  const snapshot = await getDistributedObservabilitySnapshot();
  const [sentry, otlp] = await Promise.all([
    exportToSentry(snapshot),
    exportToOtlp(snapshot),
  ]);
  return {
    snapshot,
    sentry,
    otlp,
    flushedAt: new Date().toISOString(),
  };
}

export function resetObservabilityForTests(): void {
  samples.length = 0;
  totalRequests = 0;
  total5xx = 0;
  alertCooldowns.clear();
  for (const key of Object.keys(domainStats) as ObservabilityDomain[]) {
    domainStats[key] = {
      successCount: 0,
      failureCount: 0,
      lastFailureAt: null,
      lastFailureMessage: null,
    };
  }
}
