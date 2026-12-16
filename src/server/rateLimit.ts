import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { getKnex, withTransaction } from './knex.ts';
import { AppError } from './services/errors.ts';

let lastCleanupAtMs = 0;

const UPSTASH_CONSUME_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local maxAttempts = tonumber(ARGV[2])
if current >= maxAttempts then
  return {0, current}
end
local nextHits = redis.call('INCR', KEYS[1])
if nextHits == 1 or redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return {1, nextHits}
`.trim();

const UPSTASH_RECORD_HIT_LUA = `
local nextHits = redis.call('INCR', KEYS[1])
if nextHits == 1 or redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return nextHits
`.trim();

function getUpstashConfig(): { url: string; token: string; prefix: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  const prefix = (process.env.RATE_LIMIT_KEY_PREFIX || 'restomax:rl:').trim() || 'restomax:rl:';
  return { url, token, prefix };
}

export function isRedisRateLimitConfigured(): boolean {
  return getUpstashConfig() !== null;
}

function buildRedisBucketKey(prefix: string, key: string): string {
  return `${prefix}${key}`;
}

async function consumeRateLimitViaUpstash(
  key: string,
  maxAttempts: number,
  windowMs: number,
  errorMessage: string,
): Promise<boolean> {
  const cfg = getUpstashConfig();
  if (!cfg) return false;

  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        'EVAL',
        UPSTASH_CONSUME_LUA,
        '1',
        buildRedisBucketKey(cfg.prefix, key),
        String(Math.max(1000, Math.round(windowMs))),
        String(Math.max(1, Math.round(maxAttempts))),
      ]),
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });

    if (!res.ok) {
      console.warn(`[RateLimit] Repli PostgreSQL suite à réponse Redis HTTP ${res.status}.`);
      return false;
    }

    const payload = (await res.json().catch(() => null)) as {
      result?: unknown;
      error?: string;
    } | null;

    if (!payload || payload.error || !Array.isArray(payload.result)) {
      console.warn('[RateLimit] Repli PostgreSQL suite à payload Redis invalide.');
      return false;
    }

    const allowed = Number(payload.result[0] ?? 1);
    if (allowed === 0) {
      throw new AppError(429, errorMessage);
    }
    return true;
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.warn(
      '[RateLimit] Repli PostgreSQL suite à indisponibilité Redis:',
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

async function clearRateLimitViaUpstash(key: string): Promise<void> {
  const cfg = getUpstashConfig();
  if (!cfg) return;
  try {
    await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['DEL', buildRedisBucketKey(cfg.prefix, key)]),
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
  } catch (err) {
    console.warn(
      '[RateLimit] Suppression clé Redis ignorée:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

async function pruneExpiredBucketsIfNeeded(
  conn: Knex | Knex.Transaction,
  nowMs: number,
): Promise<void> {
  if (nowMs - lastCleanupAtMs < 60_000) return;
  lastCleanupAtMs = nowMs;
  try {
    await conn('rate_limit_buckets')
      .where('reset_at_ms', '<', nowMs - 60_000)
      .del();
  } catch (err) {
    console.warn(
      '[RateLimit] Nettoyage périodique des fenêtres expirées ignoré:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

async function assertWithinRateLimitViaUpstash(
  key: string,
  maxAttempts: number,
  errorMessage: string,
): Promise<boolean> {
  const cfg = getUpstashConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['GET', buildRedisBucketKey(cfg.prefix, key)]),
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return false;
    const payload = (await res.json().catch(() => null)) as {
      result?: unknown;
      error?: string;
    } | null;
    if (!payload || payload.error) return false;
    const hits = Number(payload.result ?? 0);
    if (Number.isFinite(hits) && hits >= maxAttempts) {
      throw new AppError(429, errorMessage);
    }
    return true;
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.warn(
      '[RateLimit] Repli base de données suite à indisponibilité Redis (check):',
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

async function recordRateLimitHitViaUpstash(
  key: string,
  windowMs: number,
): Promise<boolean> {
  const cfg = getUpstashConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        'EVAL',
        UPSTASH_RECORD_HIT_LUA,
        '1',
        buildRedisBucketKey(cfg.prefix, key),
        String(Math.max(1000, Math.round(windowMs))),
      ]),
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return false;
    const payload = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    return Boolean(payload && !payload.error);
  } catch (err) {
    console.warn(
      '[RateLimit] Repli base de données suite à indisponibilité Redis (hit):',
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

export async function assertWithinRateLimit(
  key: string,
  maxAttempts: number,
  _windowMs: number,
  errorMessage: string,
): Promise<void> {
  const handledByRedis = await assertWithinRateLimitViaUpstash(
    key,
    maxAttempts,
    errorMessage,
  );
  if (handledByRedis) return;

  const kx = getKnex();
  const nowMs = Date.now();
  const row = (await kx('rate_limit_buckets')
    .select('hits', 'reset_at_ms')
    .where('bucket_key', key)
    .first()) as { hits: number; reset_at_ms: number | string } | undefined;

  if (!row) return;
  const resetAtMs = Number(row.reset_at_ms);
  if (!Number.isFinite(resetAtMs) || nowMs >= resetAtMs) {
    await kx('rate_limit_buckets').where('bucket_key', key).del();
    return;
  }
  if (Number(row.hits) >= maxAttempts) {
    throw new AppError(429, errorMessage);
  }
}

export async function recordRateLimitHit(
  key: string,
  windowMs: number,
): Promise<void> {
  const handledByRedis = await recordRateLimitHitViaUpstash(key, windowMs);
  if (handledByRedis) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextResetMs = nowMs + windowMs;

  await withTransaction(async (trx) => {
    // Create then lock the bucket so concurrent failed logins/PIN attempts
    // cannot overwrite each other's counters.
    await trx('rate_limit_buckets')
      .insert({
        bucket_key: key,
        hits: 0,
        reset_at_ms: nextResetMs,
        updated_at: nowIso,
      })
      .onConflict('bucket_key')
      .ignore();

    const existing = (await trx('rate_limit_buckets')
      .select('hits', 'reset_at_ms')
      .where('bucket_key', key)
      .forUpdate()
      .first()) as { hits: number; reset_at_ms: number | string } | undefined;

    if (!existing) {
      throw new Error('Rate-limit bucket could not be initialized.');
    }

    if (!Number.isFinite(Number(existing.reset_at_ms)) || nowMs >= Number(existing.reset_at_ms)) {
      await trx('rate_limit_buckets')
        .where('bucket_key', key)
        .update({
          hits: 1,
          reset_at_ms: nextResetMs,
          updated_at: nowIso,
        });
    } else {
      await trx('rate_limit_buckets')
        .where('bucket_key', key)
        .update({
          hits: Number(existing.hits) + 1,
          updated_at: nowIso,
        });
    }

    await pruneExpiredBucketsIfNeeded(trx, nowMs);
  });
}

export async function consumeRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number,
  errorMessage: string,
): Promise<void> {
  const handledByRedis = await consumeRateLimitViaUpstash(
    key,
    maxAttempts,
    windowMs,
    errorMessage,
  );
  if (handledByRedis) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextResetMs = nowMs + windowMs;

  await withTransaction(async (trx) => {
    // Ensure a row exists before locking it. The unique-key conflict waits for
    // a concurrent insert, then SELECT FOR UPDATE serializes all increments.
    await trx('rate_limit_buckets')
      .insert({
        bucket_key: key,
        hits: 0,
        reset_at_ms: nextResetMs,
        updated_at: nowIso,
      })
      .onConflict('bucket_key')
      .ignore();

    const row = (await trx('rate_limit_buckets')
      .select('hits', 'reset_at_ms')
      .where('bucket_key', key)
      .forUpdate()
      .first()) as { hits: number; reset_at_ms: number | string } | undefined;

    if (!row) {
      throw new Error('Rate-limit bucket could not be initialized.');
    }

    const resetAtMs = Number(row.reset_at_ms);
    if (!Number.isFinite(resetAtMs) || nowMs >= resetAtMs) {
      await trx('rate_limit_buckets')
        .where('bucket_key', key)
        .update({
          hits: 1,
          reset_at_ms: nextResetMs,
          updated_at: nowIso,
        });
    } else {
      const hits = Number(row.hits);
      if (hits >= maxAttempts) {
        throw new AppError(429, errorMessage);
      }
      await trx('rate_limit_buckets')
        .where('bucket_key', key)
        .update({ hits: hits + 1, updated_at: nowIso });
    }

    await pruneExpiredBucketsIfNeeded(trx, nowMs);
  });
}

export async function clearRateLimit(key: string): Promise<void> {
  await clearRateLimitViaUpstash(key);
  await getKnex()('rate_limit_buckets').where('bucket_key', key).del();
}

/**
 * Distributed or database-backed limiter for public routes. Keys are hashed so raw IPs,
 * QR tokens and slugs are never persisted in the rate-limit store.
 */
export function publicRateLimit(options: {
  scope: string;
  maxAttempts: number;
  windowMs: number;
  message: string;
}): RequestHandler {
  return (req, res, next) => {
    const identity = `${options.scope}: ${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const key = `public:${createHash('sha256').update(identity).digest('hex')}`;
    void consumeRateLimit(key, options.maxAttempts, options.windowMs, options.message)
      .then(() => next())
      .catch(next);
  };
}
