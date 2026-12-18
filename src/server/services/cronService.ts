import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { generateId, getKnex } from '../db.ts';
import { runWithBypassRls, withTransaction } from '../knex.ts';
import { recordAudit } from '../auth.ts';
import { logStructured } from '../logger.ts';
import { processPendingEmailQueue } from './emailQueueService.ts';
import { retryFailedWhatsappMessages } from './whatsappService.ts';
import { retryPendingFneInvoices } from './restaurant/fneService.ts';
import { sealAccountingArchiveTx } from './restaurant/accountingArchiveService.ts';
import {
  acquireDistributedLock,
  releaseDistributedLock,
} from './redisBrokerService.ts';
import {
  flushObservabilityMetrics,
  recordDomainFailure,
  recordDomainSuccess,
} from './observabilityService.ts';

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Fail-closed verification for `/api/cron/run`.
 * Supports authenticated scheduler calls using `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret`.
 */
export function verifyCronAuthorization(
  authorizationHeader?: string,
  cronHeader?: string,
): { ok: true } | { ok: false; status: number; error: string } {
  const secret = process.env.CRON_SECRET?.trim() || '';
  if (!secret) {
    return {
      ok: false,
      status: 503,
      error: 'CRON_SECRET non configuré : exécution cron bloquée (fail-closed).',
    };
  }

  let candidate = '';
  if (
    typeof authorizationHeader === 'string' &&
    authorizationHeader.trim().toLowerCase().startsWith('bearer ')
  ) {
    candidate = authorizationHeader.trim().slice(7).trim();
  } else if (typeof cronHeader === 'string' && cronHeader.trim()) {
    candidate = cronHeader.trim();
  }

  if (!candidate || !timingSafeTextEqual(candidate, secret)) {
    return {
      ok: false,
      status: 401,
      error: 'Jeton cron invalide ou manquant.',
    };
  }

  return { ok: true };
}

function resolveGraceDays(): number {
  const raw = Number(process.env.SUBSCRIPTION_GRACE_DAYS || 7);
  if (!Number.isFinite(raw) || raw < 0) return 7;
  return Math.min(90, Math.floor(raw));
}

export function resolvePreviousCalendarMonth(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-indexed current month -> previous month
  if (month === 0) {
    return `${year - 1}-12`;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

export async function expireOverdueReservations(
  nowMs = Date.now(),
  kx?: Knex,
): Promise<{ expiredCount: number; freedTablesCount: number }> {
  const conn = kx || getKnex();
  const nowIso = new Date(nowMs).toISOString();

  const candidates = (await conn('reservations')
    .select('id', 'restaurant_id', 'table_id', 'reserved_at', 'duration_minutes', 'status')
    .whereIn('status', ['PENDING', 'CONFIRMED'])) as Array<{
    id: string;
    restaurant_id: string;
    table_id: string | null;
    reserved_at: string;
    duration_minutes: number | string | null;
    status: string;
  }>;

  const overdue = candidates.filter((row) => {
    const startMs = new Date(String(row.reserved_at)).getTime();
    if (!Number.isFinite(startMs)) return false;
    const durationMin = Math.max(15, Number(row.duration_minutes || 90));
    return startMs + durationMin * 60_000 <= nowMs;
  });

  if (overdue.length === 0) {
    return { expiredCount: 0, freedTablesCount: 0 };
  }

  let expiredCount = 0;
  let freedTablesCount = 0;

  await withTransaction(async (trx) => {
    const touchedTables = new Set<string>();

    for (const row of overdue) {
      const updated = await trx('reservations')
        .where({ id: row.id, restaurant_id: row.restaurant_id })
        .whereIn('status', ['PENDING', 'CONFIRMED'])
        .update({ status: 'EXPIRED' });
      if (Number(updated) > 0) {
        expiredCount += Number(updated);
        if (row.table_id) {
          touchedTables.add(`${row.restaurant_id}::${row.table_id}`);
        }
      }
    }

    for (const compound of touchedTables) {
      const sepIdx = compound.indexOf('::');
      const rid = compound.slice(0, sepIdx);
      const tableId = compound.slice(sepIdx + 2);

      const tableRow = (await trx('dining_tables')
        .select('id', 'status')
        .where({ id: tableId, restaurant_id: rid })
        .first()) as { id: string; status: string } | undefined;

      if (!tableRow || tableRow.status !== 'RESERVED') continue;

      const otherActiveRes = (await trx('reservations')
        .where({ restaurant_id: rid, table_id: tableId })
        .whereIn('status', ['PENDING', 'CONFIRMED', 'SEATED'])
        .count('* as c')
        .first()) as { c: string | number };

      if (Number(otherActiveRes?.c || 0) > 0) continue;

      const activeOrder = (await trx('orders')
        .where({ restaurant_id: rid, table_id: tableId })
        .whereIn('status', ['PENDING', 'IN_PREPARATION', 'READY', 'SERVED'])
        .count('* as c')
        .first()) as { c: string | number };

      if (Number(activeOrder?.c || 0) > 0) continue;

      const released = await trx('dining_tables')
        .where({ id: tableId, restaurant_id: rid, status: 'RESERVED' })
        .update({ status: 'AVAILABLE' });
      freedTablesCount += Number(released);
    }

    if (expiredCount > 0) {
      const byRestaurant = new Map<string, number>();
      for (const row of overdue) {
        byRestaurant.set(
          row.restaurant_id,
          (byRestaurant.get(row.restaurant_id) || 0) + 1,
        );
      }
      for (const [rid, count] of byRestaurant.entries()) {
        await recordAudit(trx, {
          actorUserId: null,
          actorEmail: 'cron@restomax.ci',
          actorRole: 'SYSTEM',
          restaurantId: rid,
          action: 'RESERVATIONS_EXPIRED_BY_CRON',
          targetType: 'RESERVATION',
          targetId: rid,
          details: `${count} réservation(s) échue(s) passée(s) en EXPIRED à ${nowIso}`,
        });
      }
    }
  }, conn);

  return { expiredCount, freedTablesCount };
}

export async function expireOverdueSubscriptionsAndTokens(
  nowMs = Date.now(),
  kx?: Knex,
): Promise<{
  pastDueCount: number;
  suspendedCount: number;
  prunedAuthTokens: number;
  prunedQrSessions: number;
  prunedRateLimitBuckets: number;
}> {
  const conn = kx || getKnex();
  const nowIso = new Date(nowMs).toISOString();
  const graceMs = resolveGraceDays() * 86_400_000;

  let pastDueCount = 0;
  let suspendedCount = 0;

  const subs = (await conn('subscriptions')
    .select(
      'id',
      'restaurant_id',
      'status',
      'trial_ends_at',
      'current_period_end',
      'past_due_since',
    )
    .whereIn('status', ['TRIAL', 'ACTIVE', 'PAST_DUE'])) as Array<{
    id: string;
    restaurant_id: string;
    status: string;
    trial_ends_at: string | null;
    current_period_end: string | null;
    past_due_since: string | null;
  }>;

  const toPastDue: Array<{ id: string; restaurantId: string }> = [];
  const toSuspend: Array<{ id: string; restaurantId: string }> = [];

  for (const sub of subs) {
    if (sub.status === 'TRIAL' || sub.status === 'ACTIVE') {
      const deadlineRaw =
        sub.status === 'TRIAL'
          ? sub.trial_ends_at || sub.current_period_end
          : sub.current_period_end;
      if (!deadlineRaw) continue;
      const deadlineMs = new Date(deadlineRaw).getTime();
      if (!Number.isFinite(deadlineMs) || deadlineMs > nowMs) continue;

      if (graceMs <= 0) {
        toSuspend.push({ id: sub.id, restaurantId: sub.restaurant_id });
      } else {
        toPastDue.push({ id: sub.id, restaurantId: sub.restaurant_id });
      }
    } else if (sub.status === 'PAST_DUE') {
      const anchorRaw = sub.past_due_since || sub.current_period_end || sub.trial_ends_at;
      if (!anchorRaw) continue;
      const anchorMs = new Date(anchorRaw).getTime();
      if (!Number.isFinite(anchorMs)) continue;
      if (anchorMs + graceMs <= nowMs) {
        toSuspend.push({ id: sub.id, restaurantId: sub.restaurant_id });
      }
    }
  }

  if (toPastDue.length > 0 || toSuspend.length > 0) {
    await withTransaction(async (trx) => {
      for (const item of toPastDue) {
        const updated = await trx('subscriptions')
          .where({ id: item.id, restaurant_id: item.restaurantId })
          .whereIn('status', ['TRIAL', 'ACTIVE'])
          .update({
            status: 'PAST_DUE',
            past_due_since: nowIso,
          });
        if (Number(updated) > 0) {
          pastDueCount += Number(updated);
          await recordAudit(trx, {
            actorUserId: null,
            actorEmail: 'cron@restomax.ci',
            actorRole: 'SYSTEM',
            restaurantId: item.restaurantId,
            action: 'SUBSCRIPTION_MARKED_PAST_DUE',
            targetType: 'SUBSCRIPTION',
            targetId: item.id,
            details: `Échéance dépassée, période de grâce (${resolveGraceDays()}j) démarrée`,
          });
        }
      }

      for (const item of toSuspend) {
        const updated = await trx('subscriptions')
          .where({ id: item.id, restaurant_id: item.restaurantId })
          .whereIn('status', ['TRIAL', 'ACTIVE', 'PAST_DUE'])
          .update({
            status: 'SUSPENDED',
            expired_at: nowIso,
          });
        if (Number(updated) > 0) {
          suspendedCount += Number(updated);
          await trx('restaurants')
            .where('id', item.restaurantId)
            .whereNot('status', 'DELETED')
            .update({ status: 'SUSPENDED' });
          await trx('tenants')
            .where('id', item.restaurantId)
            .whereNot('status', 'DELETED')
            .update({ status: 'SUSPENDED' });

          const userRows = (await trx('restaurant_members')
            .select('user_id')
            .where('restaurant_id', item.restaurantId)) as Array<{ user_id: string }>;
          const userIds = userRows.map((u) => u.user_id).filter(Boolean);
          if (userIds.length > 0) {
            await trx('users')
              .whereIn('id', userIds)
              .increment('token_version', 1);
            await trx('sessions')
              .whereIn('user_id', userIds)
              .whereNull('revoked_at')
              .update({ revoked_at: nowIso });
          }

          await recordAudit(trx, {
            actorUserId: null,
            actorEmail: 'cron@restomax.ci',
            actorRole: 'SYSTEM',
            restaurantId: item.restaurantId,
            action: 'SUBSCRIPTION_EXPIRED_SUSPENDED',
            targetType: 'SUBSCRIPTION',
            targetId: item.id,
            details: 'Établissement suspendu automatiquement après expiration et délai de grâce',
          });
        }
      }
    }, conn);
  }

  const prunedAuthTokens = Number(
    await conn('auth_tokens').where('expires_at', '<', nowIso).del(),
  );
  const prunedQrSessions = Number(
    await conn('qr_table_sessions').where('expires_at', '<', nowIso).del(),
  );
  const prunedRateLimitBuckets = Number(
    await conn('rate_limit_buckets').where('reset_at_ms', '<', nowMs).del(),
  );

  return {
    pastDueCount,
    suspendedCount,
    prunedAuthTokens,
    prunedQrSessions,
    prunedRateLimitBuckets,
  };
}

export async function archiveClosedAccountingPeriods(
  now = new Date(),
  kx?: Knex,
): Promise<{
  periodMonth: string;
  archivedCount: number;
  skippedCount: number;
}> {
  const conn = kx || getKnex();
  const periodMonth = resolvePreviousCalendarMonth(now);

  const accountingRows = (await conn('accounting_entries')
    .distinct('restaurant_id')
    .whereRaw('substr(entry_date, 1, 7) = ?', [periodMonth])) as Array<{
    restaurant_id: string;
  }>;

  const fneRows = (await conn('fne_invoices')
    .distinct('restaurant_id')
    .whereRaw('substr(created_at, 1, 7) = ?', [periodMonth])) as Array<{
    restaurant_id: string;
  }>;

  const candidateIds = Array.from(
    new Set([
      ...accountingRows.map((r) => String(r.restaurant_id)),
      ...fneRows.map((r) => String(r.restaurant_id)),
    ]),
  ).filter(Boolean);

  if (candidateIds.length === 0) {
    return { periodMonth, archivedCount: 0, skippedCount: 0 };
  }

  const activeRestaurants = (await conn('restaurants')
    .select('id')
    .whereIn('id', candidateIds)
    .whereNot('status', 'DELETED')) as Array<{ id: string }>;

  let archivedCount = 0;
  let skippedCount = 0;

  for (const r of activeRestaurants) {
    const res = await withTransaction(
      (trx) =>
        sealAccountingArchiveTx({
          rid: String(r.id),
          periodMonth,
          actorUserId: null,
          actorEmail: 'cron@restomax.ci',
          actorRole: 'SYSTEM',
          triggerMode: 'CRON',
          trx,
        }),
      conn,
    );
    if (res.skipped) skippedCount += 1;
    else archivedCount += 1;
  }

  return { periodMonth, archivedCount, skippedCount };
}

export async function runScheduledJobs(
  triggerSource: 'HTTP' | 'INTERVAL' | 'MANUAL' | 'CRON' = 'CRON',
  options: { nowMs?: number; forceRetryDue?: boolean } = {},
) {
  const startedAt = new Date();
  const startedMs = startedAt.getTime();
  const nowMs = options.nowMs ?? startedMs;
  const runId = generateId('cron');

  const shouldLock = triggerSource === 'INTERVAL' || triggerSource === 'CRON';
  const cronLockToken = shouldLock
    ? await acquireDistributedLock('cron:maintenance', 120_000)
    : null;

  if (shouldLock && !cronLockToken) {
    logStructured('info', 'cron.maintenance_skipped_locked', {
      runId,
      triggerSource,
    });
    return {
      runId,
      triggerSource,
      status: 'SKIPPED_LOCKED' as const,
      durationMs: 0,
      startedAt: startedAt.toISOString(),
      finishedAt: startedAt.toISOString(),
      summary: null,
    };
  }

  try {
    return await runWithBypassRls(async () => {
      const conn = getKnex();
      try {
        const [reservations, subscriptionsAndTokens, accountingArchives, fneRetries, emailQueue, whatsappRetries] =
          await Promise.all([
            expireOverdueReservations(nowMs, conn),
            expireOverdueSubscriptionsAndTokens(nowMs, conn),
            archiveClosedAccountingPeriods(new Date(nowMs), conn),
            retryPendingFneInvoices({ forceDue: options.forceRetryDue, kx: conn }),
            processPendingEmailQueue({ forceDue: options.forceRetryDue, kx: conn }),
            retryFailedWhatsappMessages({ forceDue: options.forceRetryDue, kx: conn }),
          ]);

        const observability = await flushObservabilityMetrics();
        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - startedMs);

        const summary = {
          reservations,
          subscriptionsAndTokens,
          accountingArchives,
          fneRetries,
          emailQueue,
          whatsappRetries,
          observability: {
            flushedAt: observability.flushedAt,
            sentry: observability.sentry,
            otlp: observability.otlp,
          },
        };

        await conn('cron_job_runs').insert({
          id: runId,
          trigger_source: triggerSource,
          status: 'SUCCESS',
          duration_ms: durationMs,
          summary_json: JSON.stringify(summary),
          error_message: '',
          started_at: startedAt.toISOString(),
          finished_at: finishedAt.toISOString(),
        });

        recordDomainSuccess('cron');
        logStructured('info', 'cron.maintenance_completed', {
          runId,
          triggerSource,
          durationMs,
          summary,
        });

        return {
          runId,
          triggerSource,
          status: 'SUCCESS' as const,
          durationMs,
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          summary,
        };
      } catch (err) {
        const finishedAt = new Date();
        const durationMs = Math.max(0, finishedAt.getTime() - startedMs);
        const errMsg = err instanceof Error ? err.message : String(err);

        try {
          await conn('cron_job_runs').insert({
            id: runId,
            trigger_source: triggerSource,
            status: 'FAILED',
            duration_ms: durationMs,
            summary_json: '{}',
            error_message: errMsg.slice(0, 1000),
            started_at: startedAt.toISOString(),
            finished_at: finishedAt.toISOString(),
          });
        } catch {
          // Ignore logging failure if DB connection itself errored.
        }

        recordDomainFailure('cron', `Échec exécution cron (${triggerSource}): ${errMsg}`, {
          runId,
        });
        throw err;
      }
    });
  } finally {
    if (cronLockToken) {
      await releaseDistributedLock('cron:maintenance', cronLockToken);
    }
  }
}

export async function listRecentCronRuns(limit = 30) {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return runWithBypassRls(async () => {
    const rows = (await getKnex()('cron_job_runs')
      .select('*')
      .orderBy('started_at', 'desc')
      .limit(safeLimit)) as Array<Record<string, unknown>>;

    return rows.map((row) => {
      let summary: Record<string, unknown> = {};
      try {
        summary = JSON.parse(String(row.summary_json || '{}')) as Record<string, unknown>;
      } catch {
        summary = {};
      }
      return {
        id: String(row.id),
        triggerSource: String(row.trigger_source),
        status: String(row.status),
        durationMs: Number(row.duration_ms || 0),
        summary,
        errorMessage: row.error_message ? String(row.error_message) : null,
        startedAt: String(row.started_at),
        finishedAt: String(row.finished_at),
      };
    });
  });
}
