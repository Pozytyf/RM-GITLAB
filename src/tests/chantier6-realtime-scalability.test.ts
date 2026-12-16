import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import {
  createOrderTrackingToken,
  verifyOrderTrackingToken,
} from '../server/auth.ts';
import { redactSensitiveData } from '../server/logger.ts';
import {
  INSTANCE_ID,
  handleIncomingClusterEnvelope,
  registerClusterPublisher,
  setupWebSocketServer,
} from '../server/ws.ts';

let server: http.Server;
let baseUrl: string;
let port: number;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  const app = createExpressApp();
  server = http.createServer(app);
  setupWebSocketServer(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  port = addr.port;
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  registerClusterPublisher(null);
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('1. Order tracking WebSocket room enforces signed trackingToken & tenant isolation', async () => {
  const loginR1 = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(loginR1.status, 200);
  const r1Token = loginR1.data.token as string;

  const loginR2 = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@terrasse.ci', password: 'RestoMax2026!' },
  });
  assert.equal(loginR2.status, 200);
  const r2Token = loginR2.data.token as string;

  // Create order via QR on Le Sillage
  const qrRes = await req('/api/public/qr/sillage-table-01-v1');
  assert.equal(qrRes.status, 200);
  const ordRes = await req('/api/public/qr/sillage-table-01-v1/orders', {
    method: 'POST',
    body: {
      sessionId: qrRes.data.sessionId,
      customerName: 'WS Security Guest',
      items: [{ menuItemId: 'itm_capitaine', quantity: 1 }],
    },
  });
  assert.equal(ordRes.status, 201);
  const orderId = ordRes.data.order.id as string;
  const trackingToken = ordRes.data.order.trackingToken as string;
  assert.ok(trackingToken);

  const verified = verifyOrderTrackingToken(trackingToken);
  assert.equal(verified?.orderId, orderId);

  // 1) No token -> rejected 1008
  const noTokCode = await new Promise<number>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}`,
    );
    ws.on('close', (c) => resolve(c));
    ws.on('error', () => resolve(1006));
  });
  assert.equal(noTokCode, 1008);

  // 2) Token signed for a different order -> rejected 1008
  const wrongOrderToken = createOrderTrackingToken('ord_other', 'rest_sillage_01');
  const wrongOrdCode = await new Promise<number>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}`,
    );
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: wrongOrderToken })));
    ws.on('close', (c) => resolve(c));
    ws.on('error', () => resolve(1006));
  });
  assert.equal(wrongOrdCode, 1008);

  // 3) Tenant 2 staff JWT -> rejected 1008
  const crossTenantCode = await new Promise<number>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}`,
    );
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: r2Token })));
    ws.on('close', (c) => resolve(c));
    ws.on('error', () => resolve(1006));
  });
  assert.equal(crossTenantCode, 1008);

  // 3b) Query-string ?token= alone is never trusted for WS auth -> rejected 1008
  const urlQueryTokenCode = await new Promise<number>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}&token=${encodeURIComponent(trackingToken)}`,
    );
    ws.on('close', (c) => resolve(c));
    ws.on('error', () => resolve(1006));
  });
  assert.equal(urlQueryTokenCode, 1008);

  // 4) Valid trackingToken connects via post-connect auth frame and receives cluster + live events (while ignoring local echo)
  const wsEvents: Array<{ type: string; payload?: Record<string, unknown> }> = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}`,
    );
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token: trackingToken }));
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as {
        type: string;
        payload?: Record<string, unknown>;
      };
      wsEvents.push(msg);
      if (msg.type === 'connection:ready') {
        // Echo from own INSTANCE_ID must be ignored
        handleIncomingClusterEnvelope({
          originInstanceId: INSTANCE_ID,
          room: `order:${orderId}`,
          event: 'order:updated',
          payload: { ignored: true },
          timestamp: new Date().toISOString(),
        });
        // Remote instance envelope must be delivered
        handleIncomingClusterEnvelope({
          originInstanceId: 'remote-node-xyz',
          room: `order:${orderId}`,
          event: 'order:updated',
          payload: { remoteRelay: true },
          timestamp: new Date().toISOString(),
        });
      }
      if (msg.type === 'order:updated') {
        ws.close();
        resolve();
      }
    });
    ws.on('error', reject);
  });

  const relayed = wsEvents.filter((e) => e.type === 'order:updated');
  assert.equal(relayed.length, 1);
  assert.equal(relayed[0].payload?.remoteRelay, true);

  // 5) Tenant 1 staff token can also inspect its own order room
  const staffReady = await new Promise<boolean>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${orderId}`)}`,
      { headers: { Authorization: `Bearer ${r1Token}` } },
    );
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as { type?: string };
      if (msg.type === 'connection:ready') {
        ws.close();
        resolve(true);
      }
    });
    ws.on('close', () => resolve(false));
  });
  assert.equal(staffReady, true);
});

test('2. Structured logger redacts secrets/tokens & API responses include X-Request-Id', async () => {
  const redacted = redactSensitiveData({
    user: 'owner@lesillage.ci',
    password: 'MySecretPassword!',
    pinCode: '1234',
    paymentSecretKey: 'live_private_abc',
    nested: {
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb',
      jwtValue: 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxIn0.sig123',
      safeAmount: 15000,
    },
  }) as Record<string, unknown>;

  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.pinCode, '[REDACTED]');
  assert.equal(redacted.paymentSecretKey, '[REDACTED]');
  const nested = redacted.nested as Record<string, unknown>;
  assert.equal(nested.authorization, '[REDACTED]');
  assert.equal(nested.jwtValue, '[REDACTED_JWT]');
  assert.equal(nested.safeAmount, 15000);

  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.ok(health.headers.get('x-request-id'));
});
