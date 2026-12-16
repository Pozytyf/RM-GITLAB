import crypto from 'node:crypto';
import { Redis, type RedisOptions } from 'ioredis';
import { logStructured } from '../logger.ts';

export interface RedisWsEnvelope {
  originInstanceId: string;
  room: string;
  event: string;
  payload: unknown;
  timestamp: string;
}

export interface EmailBrokerJobNotice {
  queueId: string;
  restaurantId: string | null;
  jobType: string;
  enqueuedAt: string;
}

export interface RedisBrokerTestAdapter {
  publishWs: (channel: string, payload: string) => Promise<void>;
  subscribeWs?: (handler: (payload: string) => void) => void;
  acquireLock: (key: string, token: string, ttlMs: number) => Promise<boolean>;
  releaseLock: (key: string, token: string) => Promise<void>;
  pushEmailJob: (queueKey: string, channel: string, payload: string) => Promise<void>;
}

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

let cmdClient: Redis | null = null;
let pubClient: Redis | null = null;
let subClient: Redis | null = null;
let wsEnvelopeHandler: ((envelope: RedisWsEnvelope) => void) | null = null;
let emailJobHandler: ((notice: EmailBrokerJobNotice) => void) | null = null;
let subscribedWsChannel: string | null = null;
let subscribedEmailChannel: string | null = null;
let messageDispatcherAttached = false;
let testAdapter: RedisBrokerTestAdapter | null = null;
let closingBroker = false;
let reconnectCount = 0;
let failoverCount = 0;
let failoverActive = false;
let lastDisconnectedAt: string | null = null;
let lastReadyAt: string | null = null;

// Fallback process-local lock map when Redis is not configured
const localLocks = new Map<string, { token: string; expiresAt: number }>();

export function resolveRedisUrl(): string {
  const raw = (process.env.REDIS_URL || '').trim();
  if (!raw) return '';
  if (!raw.startsWith('redis://') && !raw.startsWith('rediss://')) {
    return '';
  }
  return raw;
}

export function resolveRedisKeyPrefix(): string {
  const raw = (process.env.REDIS_KEY_PREFIX || 'restomax:').trim();
  return raw || 'restomax:';
}

export function resolveWsChannelName(): string {
  const explicit = (process.env.REDIS_WS_CHANNEL || '').trim();
  return explicit || `${resolveRedisKeyPrefix()}ws:events`;
}

export function resolveEmailChannelName(): string {
  const explicit = (process.env.REDIS_EMAIL_CHANNEL || '').trim();
  return explicit || `${resolveRedisKeyPrefix()}email:notify`;
}

export function resolveEmailQueueListKey(): string {
  return `${resolveRedisKeyPrefix()}email:queue`;
}

export function isRedisClusterEnabled(): boolean {
  if (testAdapter) return true;
  if (Boolean(process.env.VERCEL)) return false;
  if (process.env.ENABLE_REDIS_PUBSUB === 'false') return false;
  return Boolean(resolveRedisUrl());
}

function buildRedisOptions(rawUrl: string): RedisOptions {
  const useTls = rawUrl.startsWith('rediss://');
  return {
    lazyConnect: true,
    enableReadyCheck: true,
    autoResubscribe: true,
    maxRetriesPerRequest: 2,
    connectTimeout: 5000,
    retryStrategy: (times: number) => {
      if (closingBroker) return null;
      return Math.min(5000, Math.max(150, times * 250));
    },
    ...(useTls
      ? {
          tls: {
            rejectUnauthorized:
              process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
          },
        }
      : {}),
  };
}

function attachRedisErrorListener(client: Redis, role: string): void {
  let hadReady = false;
  client.on('ready', () => {
    const recovered = hadReady && failoverActive;
    hadReady = true;
    failoverActive = false;
    lastReadyAt = new Date().toISOString();
    if (recovered) {
      reconnectCount += 1;
      logStructured('info', 'redis.reconnected', {
        role,
        reconnectCount,
        failoverCount,
      });
    }
  });
  client.on('reconnecting', () => {
    if (!closingBroker && hadReady && !failoverActive) {
      failoverActive = true;
      failoverCount += 1;
      lastDisconnectedAt = new Date().toISOString();
      logStructured('warn', 'redis.failover_reconnecting', {
        role,
        failoverCount,
      });
    }
  });
  client.on('close', () => {
    if (!closingBroker && hadReady && !failoverActive) {
      failoverActive = true;
      failoverCount += 1;
      lastDisconnectedAt = new Date().toISOString();
      logStructured('warn', 'redis.connection_closed', {
        role,
        failoverCount,
      });
    }
  });
  client.on('error', (err) => {
    logStructured('warn', 'redis.client_error', {
      role,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

function attachSharedSubscriberRouter(): void {
  if (!subClient || messageDispatcherAttached) return;
  messageDispatcherAttached = true;

  subClient.on('message', (channel, message) => {
    if (channel === subscribedWsChannel && wsEnvelopeHandler) {
      try {
        const parsed = JSON.parse(message) as Partial<RedisWsEnvelope>;
        if (
          typeof parsed.originInstanceId === 'string' &&
          typeof parsed.room === 'string' &&
          typeof parsed.event === 'string' &&
          typeof parsed.timestamp === 'string'
        ) {
          wsEnvelopeHandler({
            originInstanceId: parsed.originInstanceId,
            room: parsed.room,
            event: parsed.event,
            payload: parsed.payload,
            timestamp: parsed.timestamp,
          });
        }
      } catch (err) {
        logStructured('warn', 'redis.ws_pubsub_invalid_payload', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (channel === subscribedEmailChannel && emailJobHandler) {
      try {
        const parsed = JSON.parse(message) as Partial<EmailBrokerJobNotice>;
        if (typeof parsed.queueId === 'string' && parsed.queueId) {
          emailJobHandler({
            queueId: parsed.queueId,
            restaurantId:
              typeof parsed.restaurantId === 'string'
                ? parsed.restaurantId
                : null,
            jobType: typeof parsed.jobType === 'string' ? parsed.jobType : 'UNKNOWN',
            enqueuedAt:
              typeof parsed.enqueuedAt === 'string'
                ? parsed.enqueuedAt
                : new Date().toISOString(),
          });
        }
      } catch (err) {
        logStructured('warn', 'redis.email_pubsub_invalid_payload', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });
}

async function ensureRedisConnections(): Promise<boolean> {
  if (testAdapter) return true;
  if (!isRedisClusterEnabled()) return false;

  const url = resolveRedisUrl();
  if (!url) return false;
  closingBroker = false;

  try {
    if (!cmdClient) {
      cmdClient = new Redis(url, buildRedisOptions(url));
      attachRedisErrorListener(cmdClient, 'command');
      await cmdClient.connect();
    }
    if (!pubClient) {
      pubClient = new Redis(url, buildRedisOptions(url));
      attachRedisErrorListener(pubClient, 'publisher');
      await pubClient.connect();
    }
    if (!subClient) {
      subClient = new Redis(url, buildRedisOptions(url));
      attachRedisErrorListener(subClient, 'subscriber');
      await subClient.connect();
    }
    attachSharedSubscriberRouter();
    return true;
  } catch (err) {
    logStructured('warn', 'redis.connect_failed', {
      tls: url.startsWith('rediss://'),
      error: err instanceof Error ? err.message : String(err),
    });
    await closeRedisBroker();
    return false;
  }
}

export function setRedisBrokerTestAdapter(
  adapter: RedisBrokerTestAdapter | null,
): void {
  testAdapter = adapter;
  if (!adapter) {
    localLocks.clear();
  }
}

export function getRedisBrokerStatus() {
  if (testAdapter) {
    return {
      configured: true,
      connected: true,
      pubsubReady: Boolean(wsEnvelopeHandler),
      emailWorkerReady: Boolean(emailJobHandler),
      failoverActive: false,
      reconnectCount,
      failoverCount,
      lastDisconnectedAt,
      lastReadyAt,
      keyPrefix: resolveRedisKeyPrefix(),
    };
  }
  const configured = isRedisClusterEnabled();
  const cmdReady = Boolean(cmdClient && cmdClient.status === 'ready');
  const pubReady = Boolean(pubClient && pubClient.status === 'ready');
  const subReady = Boolean(subClient && subClient.status === 'ready');
  return {
    configured,
    connected: cmdReady && pubReady && subReady,
    pubsubReady: Boolean(pubReady && subReady && subscribedWsChannel),
    emailWorkerReady: Boolean(subReady && subscribedEmailChannel),
    failoverActive,
    reconnectCount,
    failoverCount,
    lastDisconnectedAt,
    lastReadyAt,
    keyPrefix: resolveRedisKeyPrefix(),
  };
}

export async function initRedisWsBroker(
  onEnvelope: (envelope: RedisWsEnvelope) => void,
): Promise<boolean> {
  wsEnvelopeHandler = onEnvelope;

  if (testAdapter) {
    subscribedWsChannel = resolveWsChannelName();
    testAdapter.subscribeWs?.((raw) => {
      try {
        const parsed = JSON.parse(raw) as RedisWsEnvelope;
        if (parsed?.originInstanceId && parsed?.room && parsed?.event) {
          wsEnvelopeHandler?.(parsed);
        }
      } catch {
        // Ignore malformed test envelope
      }
    });
    return true;
  }

  const ready = await ensureRedisConnections();
  if (!ready || !subClient) {
    return false;
  }

  const channel = resolveWsChannelName();
  try {
    if (subscribedWsChannel !== channel) {
      await subClient.subscribe(channel);
      subscribedWsChannel = channel;
    }
    logStructured('info', 'redis.ws_pubsub_ready', {
      channel,
      keyPrefix: resolveRedisKeyPrefix(),
    });
    return true;
  } catch (err) {
    logStructured('warn', 'redis.ws_subscribe_failed', {
      channel,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function publishWsEnvelopeToRedis(
  envelope: RedisWsEnvelope,
): Promise<void> {
  const channel = resolveWsChannelName();
  const serialized = JSON.stringify(envelope);

  if (testAdapter) {
    await testAdapter.publishWs(channel, serialized);
    return;
  }

  if (!pubClient || pubClient.status !== 'ready') {
    throw new Error('Redis WebSocket publisher non connecté.');
  }
  await pubClient.publish(channel, serialized);
}

export async function subscribeEmailQueueNotifications(
  onNotice: (notice: EmailBrokerJobNotice) => void,
): Promise<boolean> {
  emailJobHandler = onNotice;
  if (testAdapter) {
    subscribedEmailChannel = resolveEmailChannelName();
    return true;
  }

  const ready = await ensureRedisConnections();
  if (!ready || !subClient) {
    return false;
  }

  const channel = resolveEmailChannelName();
  try {
    if (subscribedEmailChannel !== channel) {
      await subClient.subscribe(channel);
      subscribedEmailChannel = channel;
    }
    logStructured('info', 'redis.email_worker_subscribed', {
      channel,
      queueKey: resolveEmailQueueListKey(),
    });
    return true;
  } catch (err) {
    logStructured('warn', 'redis.email_subscribe_failed', {
      channel,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function notifyEmailQueued(
  notice: Omit<EmailBrokerJobNotice, 'enqueuedAt'>,
): Promise<boolean> {
  const payload: EmailBrokerJobNotice = {
    ...notice,
    enqueuedAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(payload);
  const queueKey = resolveEmailQueueListKey();
  const channel = resolveEmailChannelName();

  if (testAdapter) {
    await testAdapter.pushEmailJob(queueKey, channel, serialized);
    return true;
  }

  if (!isRedisClusterEnabled()) {
    return false;
  }

  try {
    if (!cmdClient || !pubClient) {
      const ok = await ensureRedisConnections();
      if (!ok) return false;
    }
    if (cmdClient && cmdClient.status === 'ready') {
      await cmdClient
        .multi()
        .lpush(queueKey, notice.queueId)
        .ltrim(queueKey, 0, 9999)
        .exec();
    }
    if (pubClient && pubClient.status === 'ready') {
      await pubClient.publish(channel, serialized);
      return true;
    }
    return false;
  } catch (err) {
    logStructured('warn', 'redis.email_notify_failed', {
      queueId: notice.queueId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function acquireDistributedLock(
  lockName: string,
  ttlMs: number,
  explicitToken?: string,
): Promise<string | null> {
  const safeTtl = Math.max(1000, Math.floor(ttlMs));
  const token = explicitToken || crypto.randomUUID();
  const key = `${resolveRedisKeyPrefix()}lock:${lockName}`;

  if (testAdapter) {
    const acquired = await testAdapter.acquireLock(key, token, safeTtl);
    return acquired ? token : null;
  }

  if (isRedisClusterEnabled()) {
    if (!cmdClient) {
      await ensureRedisConnections();
    }
    if (cmdClient && cmdClient.status === 'ready') {
      try {
        const res = await cmdClient.set(key, token, 'PX', safeTtl, 'NX');
        return res === 'OK' ? token : null;
      } catch (err) {
        logStructured('warn', 'redis.lock_acquire_error', {
          lockName,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // Fallback process-local lock
  const now = Date.now();
  const current = localLocks.get(key);
  if (current && current.expiresAt > now) {
    return null;
  }
  localLocks.set(key, { token, expiresAt: now + safeTtl });
  return token;
}

export async function releaseDistributedLock(
  lockName: string,
  token: string | null,
): Promise<void> {
  if (!token) return;
  const key = `${resolveRedisKeyPrefix()}lock:${lockName}`;

  if (testAdapter) {
    await testAdapter.releaseLock(key, token);
    return;
  }

  const local = localLocks.get(key);
  if (local && local.token === token) {
    localLocks.delete(key);
  }

  if (cmdClient && cmdClient.status === 'ready') {
    try {
      await cmdClient.eval(RELEASE_LOCK_LUA, 1, key, token);
    } catch (err) {
      logStructured('warn', 'redis.lock_release_error', {
        lockName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export async function closeRedisBroker(): Promise<void> {
  closingBroker = true;
  const clientsToClose = [subClient, pubClient, cmdClient];
  subClient = null;
  pubClient = null;
  cmdClient = null;
  subscribedWsChannel = null;
  subscribedEmailChannel = null;
  messageDispatcherAttached = false;
  wsEnvelopeHandler = null;
  emailJobHandler = null;
  failoverActive = false;
  reconnectCount = 0;
  failoverCount = 0;
  lastDisconnectedAt = null;
  lastReadyAt = null;
  localLocks.clear();

  await Promise.all(
    clientsToClose.map(async (client) => {
      if (!client) return;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }),
  );
  closingBroker = false;
}
