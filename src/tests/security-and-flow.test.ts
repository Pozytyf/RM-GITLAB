import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { setupWebSocketServer } from '../server/ws.ts';
import {
  assertSameTenant,
  createKnexInstance,
  forTenant,
  runKnexMigrationsWithLock,
} from '../server/knex.ts';
import { BaseRepository } from '../server/repositories/BaseRepository.ts';
import { BaseService } from '../server/services/BaseService.ts';
import { isDisallowedInternalHost } from '../server/services/printerRelay.ts';
import {
  isPrivateOrDisallowedFneHost,
  validateFneApiUrl,
} from '../server/services/restaurant/fneService.ts';
import { normalizeEmailRecipients } from '../server/services/mailer.ts';
import {
  clearRateLimit,
  consumeRateLimit,
  isRedisRateLimitConfigured,
} from '../server/rateLimit.ts';
import knexConfig from '../server/db/knexfile.ts';

let server: http.Server;
let baseUrl: string;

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
  return { status: res.status, data };
}

test.before(async () => {
  // Use an isolated in-memory database so production/dev data is never touched
  await initTestDatabase(':memory:');

  const app = createExpressApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('1. Registration, Owner login, and Multi-tenant isolation', async () => {
  // Register a brand new restaurant
  const reg = await req('/api/auth/register-restaurant', {
    method: 'POST',
    body: {
      restaurantName: 'Maquis Test Lagune',
      city: 'Abidjan',
      ownerName: 'Tester Owner',
      email: 'owner.test@maquis.ci',
      phone: '+225 07 00 00 99 99',
      password: 'Password123!',
      planCode: 'PROFESSIONNEL',
    },
  });
  assert.equal(reg.status, 201);
  assert.ok(reg.data.token);
  const newOwnerToken = reg.data.token as string;

  // Login as Restaurant 1 Owner (seeded)
  const login1 = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(login1.status, 200);
  const r1Token = login1.data.token as string;

  // Cross-tenant isolation check: newOwnerToken must NOT see Le Sillage's items or orders
  const menuNew = await req('/api/restaurant/menu', { token: newOwnerToken });
  assert.equal(menuNew.status, 200);
  assert.equal(menuNew.data.items.length, 0);

  // Attempting to patch a Restaurant 1 item from Restaurant 2 token must fail with 404
  const crossPatch = await req('/api/restaurant/menu/items/itm_capitaine', {
    method: 'PATCH',
    token: newOwnerToken,
    body: { priceXof: 100 },
  });
  assert.equal(crossPatch.status, 404);

  // Attempting to pay Restaurant 1 order from Restaurant 2 token must fail with 404
  const crossPay = await req('/api/restaurant/orders/ord_live_1/pay', {
    method: 'POST',
    token: newOwnerToken,
    body: { amountXof: 1000, method: 'CASH' },
  });
  assert.equal(crossPay.status, 404);

  // R1 Owner can read R1 menu
  const menuR1 = await req('/api/restaurant/menu', { token: r1Token });
  assert.equal(menuR1.status, 200);
  assert.ok(menuR1.data.items.length >= 5);
});

test('2. RBAC bypass prevention & server-side pricing', async () => {
  // Login as Kitchen/Bar user
  const loginKds = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'cuisine@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(loginKds.status, 200);
  const kdsToken = loginKds.data.token as string;

  // Kitchen cannot read finance or access superadmin or pay orders
  const fin = await req('/api/restaurant/finance', { token: kdsToken });
  assert.equal(fin.status, 403);

  const sa = await req('/api/superadmin/dashboard', { token: kdsToken });
  assert.equal(sa.status, 403);

  const payTry = await req('/api/restaurant/orders/ord_live_1/pay', {
    method: 'POST',
    token: kdsToken,
    body: { amountXof: 1000, method: 'CASH' },
  });
  assert.equal(payTry.status, 403);

  // Server-side pricing check via Cashier POS order (attempting to send fake total/price)
  const loginCashier = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'caisse@lesillage.ci', password: 'RestoMax2026!' },
  });
  const cashierToken = loginCashier.data.token as string;

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token: cashierToken,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: 'itm_capitaine', quantity: 2, priceXof: 1 }],
    },
  });
  assert.equal(orderRes.status, 201);
  // 2 * 12500 FCFA = 25000 FCFA (fake client priceXof=1 is ignored!)
  assert.equal(orderRes.data.order.totalXof, 25000);
});

test('3. Payment double-charge & double-refund prevention', async () => {
  const loginCashier = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'caisse@lesillage.ci', password: 'RestoMax2026!' },
  });
  const cashierToken = loginCashier.data.token as string;

  const loginOwner = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const ownerToken = loginOwner.data.token as string;

  // Create order of 3000 FCFA (Bissap)
  const ord = await req('/api/restaurant/orders', {
    method: 'POST',
    token: cashierToken,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: 'itm_bissap', quantity: 1 }],
    },
  });
  assert.equal(ord.status, 201);
  const orderId = ord.data.order.id as string;

  // Pay 3000 FCFA
  const pay1 = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token: cashierToken,
    body: { amountXof: 3000, method: 'WAVE' },
  });
  assert.equal(pay1.status, 201);
  const paymentId = pay1.data.payment.id as string;

  // Attempt second payment on already paid order -> 409 Conflict
  const pay2 = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token: cashierToken,
    body: { amountXof: 3000, method: 'CASH' },
  });
  assert.equal(pay2.status, 409);

  // Refund once -> 200 OK
  const ref1 = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token: ownerToken,
    body: { idempotencyKey: 'security-flow-refund-001' },
  });
  assert.equal(ref1.status, 200);

  // Attempt double refund -> 409 Conflict
  const ref2 = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token: ownerToken,
    body: { idempotencyKey: 'security-flow-refund-002' },
  });
  assert.equal(ref2.status, 409);
});

test('4. QR Ordering, QR Revocation & Stock movement', async () => {
  const loginOwner = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const ownerToken = loginOwner.data.token as string;

  // Load QR Table 02
  const qrGet = await req('/api/public/qr/sillage-table-02-v1');
  assert.equal(qrGet.status, 200);
  const sessionId = qrGet.data.sessionId as string;

  // Submit QR order
  const qrOrd = await req('/api/public/qr/sillage-table-02-v1/orders', {
    method: 'POST',
    body: {
      sessionId,
      customerName: 'Convive QR',
      items: [{ menuItemId: 'itm_bissap', quantity: 2 }],
    },
  });
  assert.equal(qrOrd.status, 201);
  assert.equal(qrOrd.data.order.totalXof, 6000);

  // Regenerate QR code for tbl_2 -> old token must be revoked (410)
  const regen = await req('/api/restaurant/tables/tbl_2/qr-regenerate', {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(regen.status, 200);
  const newToken = regen.data.token as string;

  const oldQrCheck = await req('/api/public/qr/sillage-table-02-v1');
  assert.equal(oldQrCheck.status, 410);

  const newQrCheck = await req(`/api/public/qr/${newToken}`);
  assert.equal(newQrCheck.status, 200);

  // Stock movement
  const stkMove = await req('/api/restaurant/stocks/stk_1/move', {
    method: 'POST',
    token: ownerToken,
    body: { movementType: 'IN', quantity: 10, reason: 'Livraison port' },
  });
  assert.equal(stkMove.status, 200);
  // 4.5 initial - (2 * 0.35 auto-deducted in Test 2 for itm_capitaine) + 10 IN = 13.8
  assert.equal(stkMove.data.quantity, 13.8);
});

test('5. Session revocation & Restaurant suspension block old tokens', async () => {
  const loginSa = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  assert.equal(loginSa.status, 200);
  const saToken = loginSa.data.token as string;

  const loginR2 = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@terrasse.ci', password: 'RestoMax2026!' },
  });
  assert.equal(loginR2.status, 200);
  const r2Token = loginR2.data.token as string;

  // Super-admin suspends Restaurant 2 -> existing JWT token must immediately fail (401/403)!
  const susp = await req('/api/superadmin/restaurants/rest_plateau_02/status', {
    method: 'PATCH',
    token: saToken,
    body: { status: 'SUSPENDED', reason: 'Test suspension' },
  });
  assert.equal(susp.status, 200);

  const r2Blocked = await req('/api/restaurant/menu', { token: r2Token });
  assert.ok(r2Blocked.status === 401 || r2Blocked.status === 403);

  // Logout revokes session immediately
  const logoutSa = await req('/api/auth/logout', {
    method: 'POST',
    token: saToken,
  });
  assert.equal(logoutSa.status, 200);

  const saAfterLogout = await req('/api/superadmin/dashboard', {
    token: saToken,
  });
  assert.equal(saAfterLogout.status, 401);
});

test('6. Knex migration (tenants & users) + better-sqlite3 multi-tenant isolation', async () => {
  assert.equal(knexConfig.development.client, 'better-sqlite3');
  assert.equal(knexConfig.development.pool?.min, 1);
  assert.equal(knexConfig.development.pool?.max, 5);
  assert.equal(knexConfig.test.pool?.max, 1);

  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  try {
    const fkPragma = await kx.raw('PRAGMA foreign_keys;');
    assert.equal(fkPragma[0].foreign_keys, 1);

    await runKnexMigrationsWithLock(kx);

    const hasTenants = await kx.schema.hasTable('tenants');
    const hasUsers = await kx.schema.hasTable('users');
    const hasTenantIdCol = await kx.schema.hasColumn('users', 'tenant_id');
    const hasRoleCol = await kx.schema.hasColumn('users', 'role');
    const hasGlobalRoleCol = await kx.schema.hasColumn('users', 'global_role');
    const hasPermsCol = await kx.schema.hasColumn('users', 'permissions_json');
    const hasTokenVersionCol = await kx.schema.hasColumn('users', 'token_version');
    const hasLastLoginCol = await kx.schema.hasColumn('users', 'last_login_at');
    const hasUpdatedAtCol = await kx.schema.hasColumn('users', 'updated_at');

    assert.equal(hasTenants, true);
    assert.equal(hasUsers, true);
    assert.equal(hasTenantIdCol, true);
    assert.equal(hasRoleCol, true);
    assert.equal(hasGlobalRoleCol, true);
    assert.equal(hasPermsCol, true);
    assert.equal(hasTokenVersionCol, true);
    assert.equal(hasLastLoginCol, true);
    assert.equal(hasUpdatedAtCol, true);

    const now = new Date().toISOString();
    await kx('tenants').insert([
      {
        id: 't_alpha',
        name: 'Restaurant Alpha',
        slug: 'restaurant-alpha',
        email: 'alpha@restomax.ci',
        created_at: now,
      },
      {
        id: 't_beta',
        name: 'Restaurant Beta',
        slug: 'restaurant-beta',
        email: 'beta@restomax.ci',
        created_at: now,
      },
    ]);

    await kx('users').insert([
      {
        id: 'u_alpha_1',
        tenant_id: 't_alpha',
        email: 'chef@alpha.ci',
        password_hash: 'hash',
        full_name: 'Chef Alpha',
        role: 'OWNER',
        permissions_json: JSON.stringify(['*']),
        created_at: now,
      },
      {
        id: 'u_alpha_2',
        tenant_id: 't_alpha',
        email: 'caisse@alpha.ci',
        password_hash: 'hash',
        full_name: 'Caissier Alpha',
        role: 'CASHIER',
        permissions_json: JSON.stringify(['pos:read', 'pos:write']),
        created_at: now,
      },
      {
        id: 'u_beta_1',
        tenant_id: 't_beta',
        email: 'chef@beta.ci',
        password_hash: 'hash',
        full_name: 'Chef Beta',
        role: 'MANAGER',
        permissions_json: '[]',
        created_at: now,
      },
    ]);

    // Single-row insert omitting defaults should populate RBAC & auth defaults cleanly
    await kx('users').insert({
      id: 'u_beta_2',
      tenant_id: 't_beta',
      email: 'serveur@beta.ci',
      password_hash: 'hash',
      full_name: 'Serveur Beta',
      role: 'WAITER',
      created_at: now,
    });
    const waiterBeta = await kx('users').where({ id: 'u_beta_2', tenant_id: 't_beta' }).first();
    assert.equal(waiterBeta.permissions_json, '[]');
    assert.equal(waiterBeta.status, 'ACTIVE');
    assert.equal(waiterBeta.token_version, 1);
    assert.equal(waiterBeta.global_role, 'USER');

    // Multi-tenant scoped query must only return users of the specified tenant
    const alphaUsers = await forTenant('users', 't_alpha', 'tenant_id', kx);
    assert.equal(alphaUsers.length, 2);
    const alphaOwner = alphaUsers.find((u: Record<string, unknown>) => u.id === 'u_alpha_1');
    const alphaCashier = alphaUsers.find((u: Record<string, unknown>) => u.id === 'u_alpha_2');
    assert.equal(alphaOwner?.role, 'OWNER');
    assert.equal(alphaCashier?.role, 'CASHIER');
    assert.equal(alphaOwner?.token_version, 1);

    // Missing tenantId must fail fast with 403
    assert.throws(() => forTenant('users', '', 'tenant_id', kx), /tenant/i);
    assert.throws(() => assertSameTenant('t_alpha', 't_beta'), /inter-tenant/i);

    // Foreign key constraint rejects unknown tenant_id
    await assert.rejects(
      kx('users').insert({
        id: 'u_orphan',
        tenant_id: 't_inexistant',
        email: 'orphan@test.ci',
        password_hash: 'hash',
        full_name: 'Orphan',
        role: 'WAITER',
        created_at: now,
      }),
    );

    // CHECK constraint rejects non-SUPER_ADMIN user without tenant_id
    await assert.rejects(
      kx('users').insert({
        id: 'u_no_tenant',
        tenant_id: null,
        email: 'notenant@test.ci',
        password_hash: 'hash',
        full_name: 'No Tenant',
        role: 'OWNER',
        global_role: 'USER',
        created_at: now,
      }),
    );

    // CHECK constraint rejects invalid RBAC role
    await assert.rejects(
      kx('users').insert({
        id: 'u_bad_role',
        tenant_id: 't_alpha',
        email: 'badrole@alpha.ci',
        password_hash: 'hash',
        full_name: 'Bad Role',
        role: 'HACKER',
        created_at: now,
      }),
    );

    // CHECK constraint rejects invalid user status
    await assert.rejects(
      kx('users').insert({
        id: 'u_bad_status',
        tenant_id: 't_alpha',
        email: 'badstatus@alpha.ci',
        password_hash: 'hash',
        full_name: 'Bad Status',
        role: 'WAITER',
        status: 'INVALID_STATUS',
        created_at: now,
      }),
    );
  } finally {
    await kx.destroy();
  }
});

test('7. BaseRepository & BaseService default multi-tenant isolation', async () => {
  class CustomerScopedRepo extends BaseRepository {}
  class CustomerScopedService extends BaseService<CustomerScopedRepo> {}

  const repo = new CustomerScopedRepo({
    tableName: 'customers',
    tenantColumn: 'restaurant_id',
  });
  const service = new CustomerScopedService(repo);

  // Missing tenant context must fail with 403
  await assert.rejects(repo.findAllByTenant(''), /tenant/i);
  assert.throws(() => service.requireTenantContext(undefined), /multi-tenant/i);

  // Insert strictly scoped to rest_sillage_01 even if caller omits/spoofs restaurant_id
  const custId = 'cust_iso_test_1';
  await repo.insertForTenant('rest_sillage_01', {
    id: custId,
    restaurant_id: 'rest_plateau_02', // Attempted spoof must be overridden!
    full_name: 'Client Isolé',
    phone: '+225 07 11 22 33 44',
    email: 'isole@test.ci',
    loyalty_points: 10,
    total_spent_xof: 5000,
    visits_count: 1,
    preferences: '',
    created_at: new Date().toISOString(),
  });

  // Visible to rest_sillage_01, invisible and unmodifiable to rest_plateau_02
  const foundR1 = await repo.findByIdAndTenant(custId, 'rest_sillage_01');
  assert.ok(foundR1);
  assert.equal(foundR1.restaurant_id, 'rest_sillage_01');

  const foundR2 = await repo.findByIdAndTenant(custId, 'rest_plateau_02');
  assert.equal(foundR2, undefined);

  const crossUpdated = await repo.updateByIdAndTenant(custId, 'rest_plateau_02', {
    full_name: 'Hacked',
  });
  assert.equal(crossUpdated, 0);

  const crossDeleted = await repo.deleteByIdAndTenant(custId, 'rest_plateau_02');
  assert.equal(crossDeleted, 0);

  // Clean up from owning tenant
  const ownDeleted = await repo.deleteByIdAndTenant(custId, 'rest_sillage_01');
  assert.equal(ownDeleted, 1);
});

test('8. Security hardening: PIN tenant isolation, internal host blocking, WebSocket auth, and CSRF Origin check', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const ownerToken = login.data.token as string;
  const ownerId = login.data.user.id as string;

  // 1) Cross-tenant PIN switch attempt must be rejected with 403
  const crossPin = await req('/api/auth/pin-login', {
    method: 'POST',
    token: ownerToken,
    body: {
      restaurantId: 'rest_other_tenant',
      userId: ownerId,
      pin: '1234',
    },
  });
  assert.equal(crossPin.status, 403);

  // 2) Internal metadata / loopback host probing blocked on SMTP and Printer settings
  const badSmtp = await req('/api/restaurant/stocks/alerts/config', {
    method: 'PATCH',
    token: ownerToken,
    body: { smtpHost: '169.254.169.254' },
  });
  assert.equal(badSmtp.status, 400);

  const badPrinter = await req('/api/restaurant/print/escpos', {
    method: 'POST',
    token: ownerToken,
    body: {
      kind: 'RECEIPT',
      sendNetwork: true,
      printerHost: '127.0.0.1',
      printerPort: 5432,
    },
  });
  assert.equal(badPrinter.status, 400);

  // 3) Cookie-authenticated mutation with mismatched Origin header OR missing X-CSRF-Token rejected with 403
  const cookieCsrfRes = await fetch(`${baseUrl}/api/restaurant/tables`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}`,
      Origin: 'https://evil.example.com',
    },
    body: JSON.stringify({ label: 'CSRF-T1', capacity: 4 }),
  });
  assert.equal(cookieCsrfRes.status, 403);

  const csrfToken = 'a'.repeat(64);
  const missingHeaderRes = await fetch(`${baseUrl}/api/restaurant/tables`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}; restomax_csrf=${csrfToken}`,
      Origin: baseUrl,
    },
    body: JSON.stringify({ label: 'CSRF-T2', capacity: 4 }),
  });
  assert.equal(missingHeaderRes.status, 403);

  const validCsrfRes = await fetch(`${baseUrl}/api/restaurant/tables`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}; restomax_csrf=${csrfToken}`,
      Origin: baseUrl,
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ label: 'CSRF-T3', capacity: 4 }),
  });
  assert.equal(validCsrfRes.status, 201);

  // 4) WebSocket authorization on restaurant & superadmin rooms
  setupWebSocketServer(server);
  const addr = server.address() as { port: number };

  const unauthCloseCode = await new Promise<number>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?room=${encodeURIComponent('restaurant:rest_sillage_01')}`,
    );
    ws.on('close', (code) => resolve(code));
    ws.on('error', () => resolve(1006));
  });
  assert.equal(unauthCloseCode, 1008);

  const authReady = await new Promise<boolean>((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?room=${encodeURIComponent('restaurant:rest_sillage_01')}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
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
  assert.equal(authReady, true);
});

test('9. Canonical SSRF bypass prevention, email sanitization, and SEO Host validation', async () => {
  // 1) Printer/SMTP internal host blocking across trailing dots, zone IDs, decimal/hex & IPv6-mapped forms
  assert.equal(isDisallowedInternalHost('localhost.'), true);
  assert.equal(isDisallowedInternalHost('::1%eth0'), true);
  assert.equal(isDisallowedInternalHost('0:0:0:0:0:0:0:1'), true);
  assert.equal(isDisallowedInternalHost('::ffff:7f00:1'), true);
  assert.equal(isDisallowedInternalHost('::ffff:a9fe:a9fe'), true);
  assert.equal(isDisallowedInternalHost('0.0.0.0'), true);
  assert.equal(isDisallowedInternalHost('2130706433'), true);
  assert.equal(isDisallowedInternalHost('0177.0.0.1'), true);
  assert.equal(isDisallowedInternalHost('metadata.goog'), true);
  // Private RFC1918 LAN IPv4 is blocked against SSRF / internal network scanning; public IPv4 remains allowed
  assert.equal(isDisallowedInternalHost('192.168.1.50'), true);
  assert.equal(isDisallowedInternalHost('93.184.216.34'), false);

  // 2) FNE HTTPS URL validation blocks RFC1918, CGNAT, IPv6-mapped private IPs, and non-HTTPS
  assert.equal(isPrivateOrDisallowedFneHost('100.64.0.1'), true);
  assert.equal(isPrivateOrDisallowedFneHost('::ffff:10.0.0.1'), true);
  assert.equal(isPrivateOrDisallowedFneHost('::ffff:7f00:1'), true);
  assert.throws(() => validateFneApiUrl('https://10.0.0.5/sign'));
  assert.throws(() => validateFneApiUrl('http://services.fne.dgi.gouv.ci/sign'));
  assert.equal(
    validateFneApiUrl('https://services.fne.dgi.gouv.ci/ws/external/invoices/sign'),
    'https://services.fne.dgi.gouv.ci/ws/external/invoices/sign',
  );

  // 3) Mailer recipient sanitizer rejects internal whitespace and header injection characters
  assert.deepEqual(
    normalizeEmailRecipients([
      'Admin@Resto.CI',
      'bad recipient@example.com',
      'inject@example.com\r\nBcc:evil@example.com',
      'ok.user@example.ci',
    ]),
    ['admin@resto.ci', 'ok.user@example.ci'],
  );

  // 4) Sitemap & Permissions-Policy harden Host validation and allow self geolocation
  const prevAppUrl = process.env.APP_URL;
  delete process.env.APP_URL;
  try {
    const addr = server.address() as { port: number };
    const sitemapRes = await new Promise<{ status: number; permissionsPolicy: string; body: string }>(
      (resolve, reject) => {
        const request = http.request(
          {
            host: '127.0.0.1',
            port: addr.port,
            path: '/sitemap.xml',
            method: 'GET',
            headers: { Host: 'evil.example/<script>' },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(Buffer.from(c)));
            res.on('end', () =>
              resolve({
                status: res.statusCode || 0,
                permissionsPolicy: String(res.headers['permissions-policy'] || ''),
                body: Buffer.concat(chunks).toString('utf8'),
              }),
            );
          },
        );
        request.on('error', reject);
        request.end();
      },
    );
    assert.equal(sitemapRes.status, 200);
    assert.equal(sitemapRes.body.includes('<script>'), false);
    assert.equal(sitemapRes.body.includes('evil.example'), false);
    assert.equal(
      sitemapRes.body.includes('http://localhost:3000/') || sitemapRes.body.includes('https://restomax.ci/'),
      true,
    );
    assert.equal(sitemapRes.permissionsPolicy.includes('geolocation=(self)'), true);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('10. Server fingerprint hidden (no X-Powered-By), global CSP restrictions, and atomic distributed Upstash rate limit + DB fallback', async () => {
  // 1) Express hides its fingerprint and applies the global restrictive CSP to API responses.
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-powered-by'), null);
  const apiCsp = healthRes.headers.get('content-security-policy') || '';
  assert.ok(apiCsp.includes("default-src 'self'"));
  assert.ok(apiCsp.includes("base-uri 'self'"));
  assert.ok(apiCsp.includes("object-src 'none'"));
  assert.ok(apiCsp.includes("frame-ancestors 'none'"));
  assert.ok(apiCsp.includes("form-action 'self'"));
  assert.ok(apiCsp.includes("worker-src 'self' blob:"));
  assert.equal(apiCsp.includes('unsafe-eval'), false);

  // 2) Atomic Upstash Redis REST backend + clearRateLimit + automatic DB fallback on Redis 503
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevPrefix = process.env.RATE_LIMIT_KEY_PREFIX;
  const originalFetch = globalThis.fetch;

  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.upstash.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';
  process.env.RATE_LIMIT_KEY_PREFIX = 'test:rl:';
  assert.equal(isRedisRateLimitConfigured(), true);

  const commands: unknown[][] = [];
  let redisMode: 'ALLOW' | 'BLOCK' | 'FAIL' = 'ALLOW';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr === 'https://redis.upstash.test') {
      const cmd = JSON.parse(String(init?.body || '[]')) as unknown[];
      commands.push(cmd);
      if (redisMode === 'FAIL') {
        return new Response(JSON.stringify({ error: 'Redis unavailable' }), { status: 503 });
      }
      if (cmd[0] === 'DEL') {
        return new Response(JSON.stringify({ result: 1 }), { status: 200 });
      }
      if (cmd[0] === 'EVAL') {
        return new Response(
          JSON.stringify({ result: redisMode === 'BLOCK' ? [0, 3] : [1, 1] }),
          { status: 200 },
        );
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    await consumeRateLimit('sec-upstash-1', 2, 60_000, 'Trop de tentatives');
    assert.equal(commands.length, 1);
    assert.equal(commands[0][0], 'EVAL');
    assert.equal(commands[0][2], '1');
    assert.equal(commands[0][3], 'test:rl:sec-upstash-1');
    assert.equal(commands[0][4], '60000');
    assert.equal(commands[0][5], '2');

    redisMode = 'BLOCK';
    await assert.rejects(
      consumeRateLimit('sec-upstash-1', 2, 60_000, 'Trop de tentatives'),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'statusCode' in err &&
        (err as { statusCode: number }).statusCode === 429,
    );

    await clearRateLimit('sec-upstash-1');
    assert.deepEqual(commands[commands.length - 1], ['DEL', 'test:rl:sec-upstash-1']);

    // When Upstash returns 503, transactional SQL bucket still enforces atomic limit cleanly
    redisMode = 'FAIL';
    await consumeRateLimit('sec-fallback-1', 2, 60_000, 'Limite repli');
    await consumeRateLimit('sec-fallback-1', 2, 60_000, 'Limite repli');
    await assert.rejects(
      consumeRateLimit('sec-fallback-1', 2, 60_000, 'Limite repli'),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'statusCode' in err &&
        (err as { statusCode: number }).statusCode === 429,
    );
    await clearRateLimit('sec-fallback-1');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    if (prevPrefix === undefined) delete process.env.RATE_LIMIT_KEY_PREFIX;
    else process.env.RATE_LIMIT_KEY_PREFIX = prevPrefix;
  }
});



