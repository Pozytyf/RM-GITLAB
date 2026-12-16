import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { probeTcpPort } from '../server/services/printerRelay.ts';

let server: http.Server;
let baseUrl: string;
let ownerToken = '';
let superadminToken = '';
let cashierToken = '';
let restaurantId = '';

async function req(
  pathname: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  const app = createExpressApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(ownerLogin.status, 200);
  ownerToken = String(ownerLogin.data.token);
  restaurantId = String(ownerLogin.data.user?.restaurantId || '');

  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'superadmin@restomax.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(saLogin.status, 200);
  superadminToken = String(saLogin.data.token);

  const cashierRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Caissier Diagnostic',
      username: 'cashier.diag',
      password: 'StrongPassword123!',
      role: 'CASHIER',
      pin: '1357',
    },
  });
  assert.equal(cashierRes.status, 201);

  const cashierLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      identifier: 'cashier.diag',
      password: 'StrongPassword123!',
    },
  });
  assert.equal(cashierLogin.status, 200);
  cashierToken = String(cashierLogin.data.token);
});

test.after(async () => {
  await closeDatabase();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Diagnostic routes enforce authentication and strict RBAC', async () => {
  const anonResto = await req('/api/restaurant/diagnostic/run', { method: 'POST', body: {} });
  assert.equal(anonResto.status, 401);

  const anonAdmin = await req('/api/superadmin/diagnostic/run', { method: 'POST', body: {} });
  assert.equal(anonAdmin.status, 401);

  const cashierResto = await req('/api/restaurant/diagnostic/run', {
    method: 'POST',
    token: cashierToken,
    body: {},
  });
  assert.equal(cashierResto.status, 403);

  const ownerAdmin = await req('/api/superadmin/diagnostic/run', {
    method: 'POST',
    token: ownerToken,
    body: {},
  });
  assert.equal(ownerAdmin.status, 403);
});

test('2. Owner diagnostic returns all 4 backend subsystems without leaking secrets', async () => {
  const secretToken = 'sk_live_SUPER_SECRET_NEVER_EXPOSE_987654';
  const webhookSecret = 'whsec_SUPER_SECRET_WEBHOOK_123456';

  const patchSettings = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token: ownerToken,
    body: {
      paymentProvider: 'STRIPE',
      paymentGatewayUrl: 'https://api.stripe.com/v1',
      paymentPublicKey: 'pk_test_visible_ok',
      paymentSecretKey: secretToken,
      paymentWebhookSecret: webhookSecret,
      printerSettings: {
        paperWidth: '80mm',
        connectionType: 'BROWSER',
      },
    },
  });
  assert.equal(patchSettings.status, 200);

  const res = await req('/api/restaurant/diagnostic/run', {
    method: 'POST',
    token: ownerToken,
    body: { probeNetwork: false },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.scope, 'RESTAURANT');
  assert.equal(res.data.restaurantId, restaurantId);
  assert.ok(['OK', 'WARN', 'ERROR'].includes(res.data.overallStatus));

  const subs = res.data.subsystems;
  assert.ok(subs.database);
  assert.ok(subs.paymentGateway);
  assert.ok(subs.printers);
  assert.ok(subs.apiAndRealtime);

  assert.equal(subs.database.metrics.auditValid, true);
  assert.equal(subs.paymentGateway.metrics.configured, true);
  assert.equal(subs.paymentGateway.metrics.hasSecretKey, true);
  assert.equal(subs.paymentGateway.metrics.hasWebhookSecret, true);
  assert.equal(subs.paymentGateway.metrics.gatewayHost, 'api.stripe.com');
  assert.equal(subs.printers.metrics.connectionType, 'BROWSER');

  const serialized = JSON.stringify(res.data);
  assert.equal(serialized.includes(secretToken), false);
  assert.equal(serialized.includes(webhookSecret), false);
});

test('3. probeTcpPort blocks loopback and cloud metadata targets (SSRF guard)', async () => {
  const loopbackProbe = await probeTcpPort('127.0.0.1', 9100);
  assert.equal(loopbackProbe.ok, false);
  assert.match(String(loopbackProbe.error), /refusé|sécurité/i);

  const metadataProbe = await probeTcpPort('169.254.169.254', 9100);
  assert.equal(metadataProbe.ok, false);
  assert.match(String(metadataProbe.error), /refusé|sécurité/i);

  const nonPrinterPortProbe = await probeTcpPort('93.184.216.34', 80);
  assert.equal(nonPrinterPortProbe.ok, false);
  assert.match(String(nonPrinterPortProbe.error), /9100|autorisé/i);

  const emptyProbe = await probeTcpPort('', 9100);
  assert.equal(emptyProbe.ok, false);

  // Even if a disallowed printer host is persisted directly in DB, diagnostic rejects it cleanly
  await getKnex()('restaurants')
    .where('id', restaurantId)
    .update({
      printer_settings_json: JSON.stringify({
        paperWidth: '80mm',
        connectionType: 'NETWORK_ESCPOS',
        printerHost: '127.0.0.1',
        printerPort: 9100,
      }),
    });

  const res = await req('/api/restaurant/diagnostic/run', {
    method: 'POST',
    token: ownerToken,
    body: { probeNetwork: true },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.subsystems.printers.status, 'ERROR');
});

test('4. Super-admin diagnostic returns platform-wide report without leaking platform secrets', async () => {
  const saSecret = 'sk_platform_secret_do_not_leak_0001';
  const saWebhook = 'whsec_platform_secret_do_not_leak_0002';

  const patchRes = await req('/api/superadmin/settings', {
    method: 'PATCH',
    token: superadminToken,
    body: {
      payment_mode: 'TEST',
      payment_gateway_provider: 'CINETPAY',
      payment_secret_key: saSecret,
      payment_webhook_secret: saWebhook,
    },
  });
  assert.equal(patchRes.status, 200);

  const res = await req('/api/superadmin/diagnostic/run', {
    method: 'POST',
    token: superadminToken,
    body: { probeNetwork: false },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.scope, 'PLATFORM');
  assert.ok(res.data.subsystems.database.metrics.restaurantsCount >= 1);
  assert.equal(res.data.subsystems.database.metrics.auditValid, true);
  assert.equal(res.data.subsystems.paymentGateway.metrics.configured, true);
  assert.ok(res.data.subsystems.apiAndRealtime.metrics.brokerBackend);

  const serialized = JSON.stringify(res.data);
  assert.equal(serialized.includes(saSecret), false);
  assert.equal(serialized.includes(saWebhook), false);
});

async function snapshotDbCounts() {
  const kx = getKnex();
  const tables = [
    'orders',
    'order_items',
    'stocks',
    'stock_movements',
    'payments',
    'payment_refunds',
    'menu_categories',
    'menu_items',
    'menu_item_recipes',
    'audit_logs',
  ] as const;

  const counts: Record<string, number> = {};
  for (const tbl of tables) {
    const row = (await kx(tbl).count('* as c').first()) as { c?: number | string } | undefined;
    counts[tbl] = Number(row?.c || 0);
  }
  const counterRow = (await kx('restaurant_counters')
    .select('order_seq')
    .where('restaurant_id', restaurantId)
    .first()) as { order_seq?: number | string } | undefined;
  counts.orderSeq = Number(counterRow?.order_seq || 0);
  return counts;
}

test('5. Integrity test routes enforce RBAC and simulate POS, KDS, Stocks, Payments without mutating DB', async () => {
  assert.equal(
    (await req('/api/restaurant/diagnostic/integrity-tests', { method: 'POST', body: {} })).status,
    401,
  );
  assert.equal(
    (await req('/api/superadmin/diagnostic/integrity-tests', { method: 'POST', body: {} })).status,
    401,
  );
  assert.equal(
    (
      await req('/api/restaurant/diagnostic/integrity-tests', {
        method: 'POST',
        token: cashierToken,
        body: {},
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await req('/api/superadmin/diagnostic/integrity-tests', {
        method: 'POST',
        token: ownerToken,
        body: {},
      })
    ).status,
    403,
  );

  const beforeCounts = await snapshotDbCounts();

  const ownerRun = await req('/api/restaurant/diagnostic/integrity-tests', {
    method: 'POST',
    token: ownerToken,
    body: {},
  });
  assert.equal(ownerRun.status, 200);
  assert.equal(ownerRun.data.scope, 'RESTAURANT');
  assert.equal(ownerRun.data.overallStatus, 'PASS');
  assert.equal(ownerRun.data.rolledBackCleanly, true);
  assert.equal(ownerRun.data.summary.totalModules, 4);
  assert.equal(ownerRun.data.summary.failedModules, 0);
  assert.equal(ownerRun.data.summary.failedAssertions, 0);
  assert.deepEqual(
    (ownerRun.data.modules as Array<{ id: string }>).map((m) => m.id),
    ['pos', 'kds', 'stocks', 'payments'],
  );

  const afterOwnerCounts = await snapshotDbCounts();
  assert.deepEqual(afterOwnerCounts, beforeCounts);
});

test('6. Super-admin integrity tests run against target restaurant and roll back cleanly', async () => {
  const beforeCounts = await snapshotDbCounts();

  const saRun = await req('/api/superadmin/diagnostic/integrity-tests', {
    method: 'POST',
    token: superadminToken,
    body: { restaurantId },
  });
  assert.equal(saRun.status, 200);
  assert.equal(saRun.data.scope, 'PLATFORM');
  assert.equal(saRun.data.restaurantId, restaurantId);
  assert.equal(saRun.data.overallStatus, 'PASS');
  assert.equal(saRun.data.rolledBackCleanly, true);
  assert.equal(saRun.data.summary.passedModules, 4);
  assert.equal(saRun.data.summary.failedAssertions, 0);

  const afterSaCounts = await snapshotDbCounts();
  assert.deepEqual(afterSaCounts, beforeCounts);
});

