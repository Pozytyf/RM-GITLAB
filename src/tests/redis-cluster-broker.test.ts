import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { createExpressApp } from '../server/app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import {
  INSTANCE_ID,
  broadcastRestaurantEvent,
  closeClusterPubSub,
  getWebSocketStats,
  initClusterPubSub,
  setupWebSocketServer,
} from '../server/ws.ts';
import {
  enqueueFailedEmail,
  processPendingEmailQueue,
} from '../server/services/emailQueueService.ts';
import { runScheduledJobs } from '../server/services/cronService.ts';
import {
  acquireDistributedLock,
  releaseDistributedLock,
  setRedisBrokerTestAdapter,
} from '../server/services/redisBrokerService.ts';

let server: http.Server;
let baseUrl: string;
let wsBaseUrl: string;
let prevEncryptionKey: string | undefined;

const publishedWsMessages: Array<{ channel: string; payload: string }> = [];
const publishedEmailJobs: Array<{
  queueKey: string;
  channel: string;
  payload: string;
}> = [];
const lockStore = new Map<string, string>();
let injectIncomingWsMessage: ((raw: string) => void) | null = null;

test.before(async () => {
  prevEncryptionKey = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  setRedisBrokerTestAdapter({
    publishWs: async (channel, payload) => {
      publishedWsMessages.push({ channel, payload });
    },
    subscribeWs: (handler) => {
      injectIncomingWsMessage = handler;
    },
    acquireLock: async (key, token) => {
      if (lockStore.has(key)) return false;
      lockStore.set(key, token);
      return true;
    },
    releaseLock: async (key, token) => {
      if (lockStore.get(key) === token) {
        lockStore.delete(key);
      }
    },
    pushEmailJob: async (queueKey, channel, payload) => {
      publishedEmailJobs.push({ queueKey, channel, payload });
    },
  });

  await initTestDatabase(':memory:');
  const app = createExpressApp();
  server = http.createServer(app);
  setupWebSocketServer(server);
  const backend = await initClusterPubSub();
  assert.equal(backend, 'REDIS_PUBSUB');

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
  wsBaseUrl = `ws://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeClusterPubSub();
  setRedisBrokerTestAdapter(null);
  lockStore.clear();
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  if (prevEncryptionKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = prevEncryptionKey;
});

test('1. WebSocket rooms publish to Redis broker, deliver remote instance events, and suppress self-echo', async () => {
  const stats = getWebSocketStats();
  assert.equal(stats.pubsubMode, 'CLUSTER_PUBSUB');
  assert.equal(stats.brokerBackend, 'REDIS_PUBSUB');
  assert.equal(stats.redis.pubsubReady, true);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    }),
  });
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as { token: string };
  const ownerToken = loginJson.token;

  const received: Array<{ type: string; payload?: unknown; instanceId?: string }> =
    [];

  const ws = new WebSocket(
    `${wsBaseUrl}/ws?room=restaurant:rest_sillage_01`,
  );

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('WS ready timeout')), 4000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token: ownerToken }));
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        payload?: unknown;
        instanceId?: string;
      };
      received.push(msg);
      if (msg.type === 'connection:ready') {
        clearTimeout(timeout);
        resolve();
      }
    });
    ws.on('error', reject);
  });

  publishedWsMessages.length = 0;

  // Broadcast locally -> reaches local WS client AND publishes once to Redis channel
  broadcastRestaurantEvent('rest_sillage_01', 'order.updated', {
    orderId: 'ord_redis_test',
    status: 'READY',
  });

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(publishedWsMessages.length, 1);
  assert.equal(publishedWsMessages[0].channel, 'restomax:ws:events');
  const envelope = JSON.parse(publishedWsMessages[0].payload) as {
    originInstanceId: string;
    room: string;
    event: string;
  };
  assert.equal(envelope.originInstanceId, INSTANCE_ID);
  assert.equal(envelope.room, 'restaurant:rest_sillage_01');
  assert.equal(envelope.event, 'order.updated');

  // Self-echo from Redis with same originInstanceId must NOT duplicate delivery
  injectIncomingWsMessage?.(publishedWsMessages[0].payload);

  // Remote instance event from Redis MUST deliver to room client
  injectIncomingWsMessage?.(
    JSON.stringify({
      originInstanceId: 'node-remote-2',
      room: 'restaurant:rest_sillage_01',
      event: 'management.sync',
      payload: { source: 'TREASURY', deltaXof: 25000 },
      timestamp: new Date().toISOString(),
    }),
  );

  await new Promise((r) => setTimeout(r, 50));
  const eventTypes = received.map((m) => m.type);
  assert.deepEqual(eventTypes, [
    'connection:ready',
    'order.updated',
    'management.sync',
  ]);

  ws.close();
});

test('2. Email retry queue emits Redis job notice and distributed lock prevents duplicate multi-instance dispatch', async () => {
  publishedEmailJobs.length = 0;
  lockStore.clear();

  const queueId = await enqueueFailedEmail({
    restaurantId: 'rest_sillage_01',
    jobType: 'CRITICAL_STOCK_ALERT',
    recipientEmail: 'gerant@lesillage.ci',
    subject: 'Stock critique multi-instance',
    payload: {
      restaurantName: 'Le Sillage Lagune',
      stockName: 'Huile végétale',
      unit: 'L',
      quantity: 1,
      minThreshold: 5,
      recipients: ['gerant@lesillage.ci'],
    },
    errorMessage: 'Timeout SMTP temporaire',
    immediate: true,
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(publishedEmailJobs.length, 1);
  assert.equal(publishedEmailJobs[0].queueKey, 'restomax:email:queue');
  assert.equal(publishedEmailJobs[0].channel, 'restomax:email:notify');

  // Simulate another cluster instance holding the distributed lock for this email job
  const remoteLock = await acquireDistributedLock(`email-job:${queueId}`, 60_000, 'remote-node-2');
  assert.ok(remoteLock);

  const blockedPass = await processPendingEmailQueue({
    queueIds: [queueId],
    forceDue: true,
  });
  assert.equal(blockedPass.processed, 0);
  assert.equal(blockedPass.skippedLocked, 1);

  await releaseDistributedLock(`email-job:${queueId}`, remoteLock);

  // Once released, local worker claims the job exclusively and increments retry_count once
  const activePass = await processPendingEmailQueue({
    queueIds: [queueId],
    forceDue: true,
  });
  assert.equal(activePass.processed, 1);
  assert.equal(activePass.rescheduled, 1);

  const row = (await getKnex()('email_retry_queue')
    .select('retry_count', 'status')
    .where('id', queueId)
    .first()) as { retry_count: number; status: string };
  assert.equal(Number(row.retry_count), 1);
  assert.equal(row.status, 'PENDING');
});

test('3. Distributed cron lock skips concurrent periodic maintenance across instances', async () => {
  lockStore.clear();
  const token = await acquireDistributedLock('cron:maintenance', 120_000, 'other-node');
  assert.ok(token);

  const skipped = await runScheduledJobs('INTERVAL');
  assert.equal(skipped.status, 'SKIPPED_LOCKED');

  await releaseDistributedLock('cron:maintenance', token);
});
