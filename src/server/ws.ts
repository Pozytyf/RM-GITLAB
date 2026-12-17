import type { Server as HttpServer } from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  parseCookieHeader,
  resolveAuthContext,
  verifyOrderTrackingToken,
} from './auth.ts';
import { getDbClientType, getKnex } from './db.ts';
import {
  resolvePostgresConnectionUrl,
  resolvePostgresSslConfig,
} from './db/knexfile.ts';
import { logStructured } from './logger.ts';
import { evaluateTrustedOrigin } from './origin.ts';
import {
  closeRedisBroker,
  getRedisBrokerStatus,
  initRedisWsBroker,
  isRedisClusterEnabled,
  publishWsEnvelopeToRedis,
} from './services/redisBrokerService.ts';

interface ClientMeta {
  ws: WebSocket;
  room: string;
  isAlive: boolean;
}

export interface ClusterEnvelope {
  originInstanceId: string;
  room: string;
  event: string;
  payload: unknown;
  timestamp: string;
}

export type ExternalPubSubPublisher = (
  envelope: ClusterEnvelope,
) => Promise<void> | void;

export type PubSubBackend =
  | 'REDIS_PUBSUB'
  | 'PG_LISTEN_NOTIFY'
  | 'CUSTOM'
  | 'SINGLE_NODE';

export const INSTANCE_ID =
  process.env.INSTANCE_ID?.trim() ||
  process.env.RAILWAY_REPLICA_ID?.trim() ||
  `node-${crypto.randomBytes(4).toString('hex')}`;

const MAX_WS_BUFFERED_BYTES = 1024 * 1024;
const WS_HEARTBEAT_INTERVAL_MS = 25_000;
const PG_NOTIFY_CHANNEL = 'restomax_ws_events';

const clients = new Set<ClientMeta>();
let externalPublisher: ExternalPubSubPublisher | null = null;
let fallbackPublisher: ExternalPubSubPublisher | null = null;
let pubsubBackend: PubSubBackend = 'SINGLE_NODE';
let fallbackBackend: PubSubBackend | null = null;
let failoverTransitions = 0;
let pgListenerClient: { end: () => Promise<void> } | null = null;

export function registerClusterPublisher(
  fn: ExternalPubSubPublisher | null,
  backend?: PubSubBackend,
): void {
  externalPublisher = fn;
  pubsubBackend = fn ? backend || 'CUSTOM' : 'SINGLE_NODE';
}

export function registerFallbackClusterPublisher(
  fn: ExternalPubSubPublisher | null,
  backend?: PubSubBackend | null,
): void {
  fallbackPublisher = fn;
  fallbackBackend = fn ? backend || 'CUSTOM' : null;
}

export function getWebSocketStats() {
  return {
    instanceId: INSTANCE_ID,
    connectedClients: clients.size,
    pubsubMode: externalPublisher ? 'CLUSTER_PUBSUB' : 'SINGLE_NODE',
    brokerBackend: pubsubBackend,
    fallbackBackend,
    failoverTransitions,
    redis: getRedisBrokerStatus(),
  };
}

export function deliverLocalRoomEvent(
  room: string,
  event: string,
  payload: unknown,
  timestamp = new Date().toISOString(),
): void {
  const message = JSON.stringify({
    type: event,
    payload,
    timestamp,
    instanceId: INSTANCE_ID,
  });
  for (const client of clients) {
    if (client.room !== room || client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }
    if (client.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
      client.ws.terminate();
      clients.delete(client);
      continue;
    }
    client.ws.send(message);
  }
}

export function handleIncomingClusterEnvelope(envelope: ClusterEnvelope): void {
  if (envelope.originInstanceId === INSTANCE_ID) return;
  deliverLocalRoomEvent(
    envelope.room,
    envelope.event,
    envelope.payload,
    envelope.timestamp,
  );
}

async function authorizeWebSocketRoom(
  room: string,
  token: string | null,
): Promise<boolean> {
  if (!token) {
    return false;
  }

  if (/^order:[a-zA-Z0-9_-]+$/.test(room)) {
    const targetOrderId = room.slice('order:'.length);
    const tracked = verifyOrderTrackingToken(token);
    if (tracked) {
      if (tracked.orderId !== targetOrderId) {
        return false;
      }
      const orderRow = (await getKnex()('orders')
        .select('id')
        .where({ id: targetOrderId, restaurant_id: tracked.restaurantId })
        .first()) as { id: string } | undefined;
      return Boolean(orderRow);
    }

    const auth = await resolveAuthContext(getKnex(), token);
    if (!auth) {
      return false;
    }
    if (auth.role === 'SUPER_ADMIN') {
      return true;
    }
    if (!auth.restaurantId) {
      return false;
    }
    const orderRow = (await getKnex()('orders')
      .select('id')
      .where({ id: targetOrderId, restaurant_id: auth.restaurantId })
      .first()) as { id: string } | undefined;
    return Boolean(orderRow);
  }

  const auth = await resolveAuthContext(getKnex(), token);
  if (!auth) {
    return false;
  }
  if (room === 'superadmin') {
    return auth.role === 'SUPER_ADMIN';
  }
  if (room.startsWith('restaurant:')) {
    const targetRid = room.slice('restaurant:'.length);
    return (
      Boolean(targetRid) &&
      (auth.role === 'SUPER_ADMIN' || auth.restaurantId === targetRid)
    );
  }
  return false;
}

export async function initPostgresClusterPubSub(
  options: { asFallback?: boolean } = {},
): Promise<boolean> {
  if (
    getDbClientType() !== 'pg' ||
    process.env.ENABLE_PG_WS_PUBSUB === 'false'
  ) {
    return false;
  }

  const pgUrl = resolvePostgresConnectionUrl();
  if (!pgUrl) {
    return false;
  }

  // Transaction poolers (ex: port 6543) do not reliably support session-level LISTEN
  if (pgUrl.includes(':6543/')) {
    logStructured('info', 'ws.pg_pubsub_skipped_tx_pooler', {
      reason: 'Transaction poolers do not support session-level LISTEN/NOTIFY',
    });
    return false;
  }

  try {
    const pgMod = await import('pg');
    const Client = pgMod.Client || pgMod.default?.Client;
    const { shouldEnablePostgresSsl } = await import('./db/knexfile.ts');
    const useSsl = shouldEnablePostgresSsl(pgUrl);
    const pgSsl = resolvePostgresSslConfig(useSsl);
    const listener = new Client({
      connectionString: pgUrl,
      ...(pgSsl ? { ssl: pgSsl } : {}),
    });

    listener.on('error', (err) => {
      logStructured('warn', 'ws.pg_pubsub_listener_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

    listener.on('notification', (msg) => {
      if (msg.channel !== PG_NOTIFY_CHANNEL || !msg.payload) return;
      try {
        const envelope = JSON.parse(msg.payload) as ClusterEnvelope;
        handleIncomingClusterEnvelope(envelope);
      } catch (err) {
        logStructured('warn', 'ws.pg_pubsub_invalid_payload', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    await listener.connect();
    await listener.query(`LISTEN ${PG_NOTIFY_CHANNEL}`);
    pgListenerClient = listener;

    const pgPublisher: ExternalPubSubPublisher = async (envelope) => {
      const serialized = JSON.stringify(envelope);
      if (Buffer.byteLength(serialized, 'utf8') > 7500) {
        logStructured('warn', 'ws.pg_pubsub_payload_too_large', {
          room: envelope.room,
          event: envelope.event,
        });
        return;
      }
      await getKnex().raw('SELECT pg_notify(?, ?)', [
        PG_NOTIFY_CHANNEL,
        serialized,
      ]);
    };

    if (options.asFallback) {
      registerFallbackClusterPublisher(pgPublisher, 'PG_LISTEN_NOTIFY');
    } else {
      registerClusterPublisher(pgPublisher, 'PG_LISTEN_NOTIFY');
    }

    logStructured('info', 'ws.pg_pubsub_ready', {
      channel: PG_NOTIFY_CHANNEL,
      instanceId: INSTANCE_ID,
      role: options.asFallback ? 'STANDBY_FALLBACK' : 'PRIMARY',
    });
    return true;
  } catch (err) {
    logStructured('warn', 'ws.pg_pubsub_init_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function initRedisClusterPubSub(): Promise<boolean> {
  if (!isRedisClusterEnabled()) {
    return false;
  }

  const ready = await initRedisWsBroker((envelope) => {
    handleIncomingClusterEnvelope(envelope);
  });
  if (!ready) {
    return false;
  }

  registerClusterPublisher(
    async (envelope) => {
      await publishWsEnvelopeToRedis(envelope);
    },
    'REDIS_PUBSUB',
  );

  logStructured('info', 'ws.redis_pubsub_ready', {
    instanceId: INSTANCE_ID,
  });
  return true;
}

export async function initClusterPubSub(): Promise<PubSubBackend> {
  if (await initRedisClusterPubSub()) {
    // When PostgreSQL is available alongside Redis, attach PG LISTEN/NOTIFY as standby failover
    await initPostgresClusterPubSub({ asFallback: true });
    return 'REDIS_PUBSUB';
  }
  if (await initPostgresClusterPubSub()) {
    return 'PG_LISTEN_NOTIFY';
  }
  return 'SINGLE_NODE';
}

export async function closePostgresClusterPubSub(): Promise<void> {
  if (pgListenerClient) {
    try {
      await pgListenerClient.end();
    } catch (err) {
      logStructured('warn', 'ws.pg_pubsub_close_error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      pgListenerClient = null;
    }
  }
  if (pubsubBackend === 'PG_LISTEN_NOTIFY') {
    registerClusterPublisher(null);
  }
  if (fallbackBackend === 'PG_LISTEN_NOTIFY') {
    registerFallbackClusterPublisher(null);
  }
}

export async function closeClusterPubSub(): Promise<void> {
  await closePostgresClusterPubSub();
  await closeRedisBroker();
  registerFallbackClusterPublisher(null);
  registerClusterPublisher(null);
  failoverTransitions = 0;
}

export function authorizeWebSocketOrigin(req: {
  headers: Record<string, string | string[] | undefined>;
  secure?: boolean;
  socket?: { encrypted?: boolean } | object | null;
}): boolean {
  const rawOrigin = req.headers.origin;
  if (rawOrigin === undefined) {
    // Non-browser WebSocket clients (CLI, server tests, relays) omit Origin
    return true;
  }
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  return evaluateTrustedOrigin(origin, req).ok;
}

export function setupWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const upgradeAttempts = new Map<string, number[]>();
  const MAX_WS_UPGRADES_PER_IP_PER_MINUTE = 30;

  const heartbeatTimer = setInterval(() => {
    for (const meta of clients) {
      if (!meta.isAlive || meta.ws.readyState !== WebSocket.OPEN) {
        meta.ws.terminate();
        clients.delete(meta);
        continue;
      }
      meta.isAlive = false;
      meta.ws.ping();
    }
  }, WS_HEARTBEAT_INTERVAL_MS);
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  wss.on('close', () => {
    clearInterval(heartbeatTimer);
    for (const meta of clients) {
      meta.ws.terminate();
    }
    clients.clear();
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const clientIp = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recentAttempts = (upgradeAttempts.get(clientIp) || []).filter((time) => now - time < 60_000);
    if (recentAttempts.length >= MAX_WS_UPGRADES_PER_IP_PER_MINUTE || clients.size >= 1000) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    recentAttempts.push(now);
    upgradeAttempts.set(clientIp, recentAttempts);
    if (upgradeAttempts.size > 5000) {
      for (const [ip, attempts] of upgradeAttempts) {
        if (attempts.every((time) => now - time >= 60_000)) upgradeAttempts.delete(ip);
      }
    }
    if (!authorizeWebSocketOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  const registerAuthorizedClient = (ws: WebSocket, room: string) => {
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const meta: ClientMeta = { ws, room, isAlive: true };
    clients.add(meta);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.send(
      JSON.stringify({
        type: 'connection:ready',
        room,
        instanceId: INSTANCE_ID,
        timestamp: new Date().toISOString(),
      }),
    );

    ws.on('close', () => {
      clients.delete(meta);
    });

    ws.on('error', () => {
      clients.delete(meta);
    });
  };

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const room = url.searchParams.get('room') || '';
      const authHeader = req.headers.authorization;
      const bearer =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;
      const cookies = parseCookieHeader(req.headers.cookie);
      const initialToken = bearer || cookies.restomax_token || null;

      if (initialToken) {
        const authorized = await authorizeWebSocketRoom(room, initialToken);
        if (!authorized || ws.readyState !== WebSocket.OPEN) {
          if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
          ) {
            ws.close(1008, 'Accès WebSocket non autorisé.');
          }
          return;
        }
        registerAuthorizedClient(ws, room);
        return;
      }

      let authHandled = false;
      const authTimeout = setTimeout(() => {
        if (!authHandled && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          authHandled = true;
          ws.close(1008, 'Authentification WebSocket requise.');
        }
      }, 1200);
      if (typeof authTimeout.unref === 'function') {
        authTimeout.unref();
      }

      const clearAuthTimeout = () => {
        clearTimeout(authTimeout);
      };

      ws.once('close', clearAuthTimeout);
      ws.once('error', clearAuthTimeout);

      const onAuthMessage = async (raw: unknown) => {
        if (authHandled) return;
        authHandled = true;
        clearAuthTimeout();
        ws.off('message', onAuthMessage);

        let parsed: { type?: unknown; token?: unknown } | null = null;
        try {
          parsed = JSON.parse(String(raw)) as { type?: unknown; token?: unknown };
        } catch {
          parsed = null;
        }

        const frameToken =
          parsed?.type === 'auth' && typeof parsed.token === 'string'
            ? parsed.token.trim()
            : '';
        if (!frameToken) {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1008, 'Authentification WebSocket requise.');
          }
          return;
        }

        try {
          const authorized = await authorizeWebSocketRoom(room, frameToken);
          if (!authorized || ws.readyState !== WebSocket.OPEN) {
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
              ws.close(1008, 'Accès WebSocket non autorisé.');
            }
            return;
          }
          registerAuthorizedClient(ws, room);
        } catch (err) {
          logStructured('error', 'ws.connection_auth_error', {
            error: err instanceof Error ? err.message : String(err),
          });
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1011, 'Erreur interne WebSocket.');
          }
        }
      };

      ws.on('message', onAuthMessage);
    } catch (err) {
      logStructured('error', 'ws.connection_auth_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close(1011, 'Erreur interne WebSocket.');
      }
    }
  });

  return wss;
}

export function broadcastToRoom(
  room: string,
  event: string,
  payload: unknown,
): void {
  const timestamp = new Date().toISOString();
  deliverLocalRoomEvent(room, event, payload, timestamp);

  if (externalPublisher) {
    const envelope: ClusterEnvelope = {
      originInstanceId: INSTANCE_ID,
      room,
      event,
      payload,
      timestamp,
    };
    Promise.resolve(externalPublisher(envelope)).catch(async (err) => {
      if (fallbackPublisher) {
        failoverTransitions += 1;
        logStructured('warn', 'ws.cluster_failover_fallback', {
          room,
          event,
          fromBackend: pubsubBackend,
          toBackend: fallbackBackend,
          failoverTransitions,
          error: err instanceof Error ? err.message : String(err),
        });
        try {
          await fallbackPublisher(envelope);
          return;
        } catch (fallbackErr) {
          logStructured('error', 'ws.cluster_fallback_publish_error', {
            room,
            event,
            error:
              fallbackErr instanceof Error
                ? fallbackErr.message
                : String(fallbackErr),
          });
          return;
        }
      }
      logStructured('warn', 'ws.cluster_publish_error', {
        room,
        event,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }
}

export function broadcastRestaurantEvent(
  restaurantId: string,
  event: string,
  payload: unknown,
): void {
  broadcastToRoom(`restaurant:${restaurantId}`, event, payload);
}

export function broadcastOrderTrackerEvent(
  orderId: string,
  event: string,
  payload: unknown,
): void {
  broadcastToRoom(`order:${orderId}`, event, payload);
}

export function broadcastSuperAdminEvent(
  event: string,
  payload: unknown,
): void {
  broadcastToRoom('superadmin', event, payload);
}
