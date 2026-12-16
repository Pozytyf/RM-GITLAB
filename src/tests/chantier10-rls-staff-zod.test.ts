import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { down as rollbackStrictRlsMigration, up as applyStrictRlsMigration } from '../server/migrations/202612020012_strict_rls_and_staff_activation.ts';
import {
  assertSameTenant,
  createKnexInstance,
  forTenant,
  getDbScope,
  runKnexMigrationsWithLock,
  runWithBypassRls,
  runWithSuperAdminContext,
  runWithTenantContext,
} from '../server/knex.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  pathname: string,
  options: { method?: string; token?: string; body?: unknown } = {},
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

test('1. Fail-closed PostgreSQL RLS DDL & AsyncLocalStorage tenant scope propagation', async () => {
  const migrationSql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/server/migrations/202612020012_strict_rls_and_staff_activation.ts',
    ),
    'utf-8',
  );

  assert.match(migrationSql, /FORCE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /app_bypass_rls\(\)/);
  assert.match(migrationSql, /app_is_super_admin\(\)/);
  assert.match(migrationSql, /app_current_tenant_id\(\)\s+IS\s+NOT\s+NULL/);

  // Verify AsyncLocalStorage scopes propagate and reset cleanly
  assert.equal(getDbScope(), undefined);
  runWithTenantContext('rest_alpha_1', () => {
    const scope = getDbScope();
    assert.equal(scope?.tenantId, 'rest_alpha_1');
    assert.equal(scope?.globalRole, null);
    assert.equal(scope?.bypassRls, false);
  });
  runWithSuperAdminContext(() => {
    const scope = getDbScope();
    assert.equal(scope?.tenantId, null);
    assert.equal(scope?.globalRole, 'SUPER_ADMIN');
    assert.equal(scope?.bypassRls, false);
  });
  runWithBypassRls(() => {
    const scope = getDbScope();
    assert.equal(scope?.bypassRls, true);
  });
  assert.equal(getDbScope(), undefined);

  assert.throws(() => runWithTenantContext('', () => null), /obligatoire/i);
  assert.throws(() => assertSameTenant('rest_a', 'rest_b'), /inter-tenant/i);
});

test('2. Migration 202612020012 targeted down/up reversibility', async () => {
  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  try {
    await runKnexMigrationsWithLock(kx);
    assert.equal(await kx.schema.hasColumn('users', 'activation_pending'), true);
    assert.equal(await kx.schema.hasColumn('users', 'invited_at'), true);
    assert.equal(await kx.schema.hasColumn('users', 'activated_at'), true);

    // Roll back the exact migration under test; later migrations stay applied.
    await rollbackStrictRlsMigration(kx);
    assert.equal(await kx.schema.hasColumn('users', 'activation_pending'), false);
    assert.equal(await kx.schema.hasColumn('users', 'invited_at'), false);
    assert.equal(await kx.schema.hasColumn('users', 'activated_at'), false);

    // Re-apply the same migration directly.
    await applyStrictRlsMigration(kx);
    const appliedMigrations = await kx('knex_migrations').select('name');
    assert.ok(appliedMigrations.some((row: { name: string }) => row.name.includes('202612020013')));
    assert.ok(appliedMigrations.some((row: { name: string }) => row.name.includes('202612020014')));
    assert.equal(await kx.schema.hasColumn('users', 'activation_pending'), true);
    assert.equal(await kx.schema.hasColumn('users', 'invited_at'), true);
    assert.equal(await kx.schema.hasColumn('users', 'activated_at'), true);

    assert.throws(() => forTenant('users', '', 'tenant_id', kx), /tenant/i);
  } finally {
    await kx.destroy();
  }
});

test('3. Secure staff invite activation flow (no default password, 403 before activation, token rotation, replay protection)', async () => {
  // Login as Restaurant 1 owner
  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = ownerLogin.data.token as string;

  // Also login as Restaurant 2 owner for cross-tenant check
  const ownerR2Login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@terrasse.ci', password: 'RestoMax2026!' },
  });
  assert.equal(ownerR2Login.status, 200);
  const ownerR2Token = ownerR2Login.data.token as string;

  // Reject forbidden generic default password at creation
  const genericCreate = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Kouame Bad',
      email: 'kouame.bad@lesillage.ci',
      role: 'WAITER',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(genericCreate.status, 400);

  // Create staff without password (with initial PIN) -> invite flow
  const inviteCreate = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Aya Serveuse',
      email: 'aya.serveuse@lesillage.ci',
      phone: '+225 07 44 55 66 77',
      role: 'WAITER',
      pin: '4821',
    },
  });
  assert.equal(inviteCreate.status, 201);
  assert.equal(inviteCreate.data.activationRequired, true);
  assert.ok(inviteCreate.data.id);
  assert.ok(inviteCreate.data.userId);
  assert.ok(inviteCreate.data.previewInviteToken);

  const memberId = inviteCreate.data.id as string;
  const userId = inviteCreate.data.userId as string;
  const firstInviteToken = inviteCreate.data.previewInviteToken as string;

  // Cross-tenant resend-invite blocked
  const crossResend = await req(`/api/restaurant/staff/${memberId}/resend-invite`, {
    method: 'POST',
    token: ownerR2Token,
  });
  assert.equal(crossResend.status, 404);

  // Validate first invite token
  const validate1 = await req(
    `/api/auth/staff-invite/validate?token=${encodeURIComponent(firstInviteToken)}`,
  );
  assert.equal(validate1.status, 200);
  assert.equal(validate1.data.valid, true);
  assert.equal(validate1.data.employeeName, 'Aya Serveuse');
  assert.equal(validate1.data.role, 'WAITER');

  // Cannot log in with legacy default password (random hash -> 401) or PIN (pending -> 403)
  const preActivationLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'aya.serveuse@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(preActivationLogin.status, 401);

  const preActivationPinLogin = await req('/api/auth/pin-login', {
    method: 'POST',
    token: ownerToken,
    body: {
      userId,
      pin: '4821',
    },
  });
  assert.equal(preActivationPinLogin.status, 403);

  // Resend invite rotates token and invalidates first token
  const resendRes = await req(`/api/restaurant/staff/${memberId}/resend-invite`, {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(resendRes.status, 200);
  assert.equal(resendRes.data.ok, true);
  assert.ok(resendRes.data.previewInviteToken);
  const rotatedInviteToken = resendRes.data.previewInviteToken as string;
  assert.notEqual(rotatedInviteToken, firstInviteToken);

  const validateOldAfterRotate = await req(
    `/api/auth/staff-invite/validate?token=${encodeURIComponent(firstInviteToken)}`,
  );
  assert.equal(validateOldAfterRotate.status, 200);
  assert.equal(validateOldAfterRotate.data.valid, false);

  // Reject generic password on activation endpoint
  const activateGeneric = await req('/api/auth/staff-invite/activate', {
    method: 'POST',
    body: {
      token: rotatedInviteToken,
      newPassword: 'RestoMax2026!',
      pin: '4821',
    },
  });
  assert.equal(activateGeneric.status, 400);

  // Activate with personal password + PIN
  const activateOk = await req('/api/auth/staff-invite/activate', {
    method: 'POST',
    body: {
      token: rotatedInviteToken,
      newPassword: 'AyaSecure#2026',
      pin: '4821',
    },
  });
  assert.equal(activateOk.status, 200);
  assert.ok(activateOk.data.token);
  assert.equal(activateOk.data.user.email, 'aya.serveuse@lesillage.ci');
  assert.equal(activateOk.data.user.hasPin, true);

  // Replay of same token must fail (single-use)
  const activateReplay = await req('/api/auth/staff-invite/activate', {
    method: 'POST',
    body: {
      token: rotatedInviteToken,
      newPassword: 'AnotherPassword#2026',
    },
  });
  assert.equal(activateReplay.status, 400);

  // Resend on already activated member must fail
  const resendAfterActive = await req(`/api/restaurant/staff/${memberId}/resend-invite`, {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(resendAfterActive.status, 400);

  // Staff can log in with new password and with PIN
  const loginWithPassword = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'aya.serveuse@lesillage.ci',
      password: 'AyaSecure#2026',
    },
  });
  assert.equal(loginWithPassword.status, 200);
  assert.ok(loginWithPassword.data.token);

  const pinLoginRes = await req('/api/auth/pin-login', {
    method: 'POST',
    token: ownerToken,
    body: {
      userId,
      pin: '4821',
    },
  });
  assert.equal(pinLoginRes.status, 200);
  assert.equal(pinLoginRes.data.user.id, userId);
});

test('4. Generalized Zod validation across auth, public, restaurant & superadmin routes', async () => {
  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const ownerToken = ownerLogin.data.token as string;

  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  const saToken = saLogin.data.token as string;

  // Auth: invalid login email & extra unexpected property (strict schema)
  const badLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'not-an-email', password: '' },
  });
  assert.equal(badLogin.status, 400);
  assert.ok(typeof badLogin.data.error === 'string');
  assert.ok(Array.isArray(badLogin.data.details) && badLogin.data.details.length >= 1);

  const badActivate = await req('/api/auth/staff-invite/activate', {
    method: 'POST',
    body: { token: 'abc', newPassword: '123', pin: '12' },
  });
  assert.equal(badActivate.status, 400);
  assert.ok(Array.isArray(badActivate.data.details));

  // Public: empty order items rejected by Zod
  const badQrOrder = await req('/api/public/qr/sillage-table-01-v1/orders', {
    method: 'POST',
    body: { customerName: 'Test', items: [] },
  });
  assert.equal(badQrOrder.status, 400);
  assert.ok(Array.isArray(badQrOrder.data.details));

  // Public: invalid contact email rejected by Zod
  const badContact = await req('/api/public/contact', {
    method: 'POST',
    body: { fullName: 'A', email: 'invalid', message: 'Hi' },
  });
  assert.equal(badContact.status, 400);
  assert.ok(Array.isArray(badContact.data.details));

  // Restaurant: invalid staff role + invalid PIN
  const badStaff = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Bad Role',
      email: 'bad.role@lesillage.ci',
      role: 'SUPER_HACKER',
      pin: 'ab',
    },
  });
  assert.equal(badStaff.status, 400);
  assert.ok(Array.isArray(badStaff.data.details));

  // Restaurant: invalid POS order (empty items & negative discount)
  const badPosOrder = await req('/api/restaurant/orders', {
    method: 'POST',
    token: ownerToken,
    body: { orderType: 'DINE_IN', items: [], discountXof: -500 },
  });
  assert.equal(badPosOrder.status, 400);
  assert.ok(Array.isArray(badPosOrder.data.details));

  // Restaurant: negative expense amount rejected
  const badExpense = await req('/api/restaurant/expenses', {
    method: 'POST',
    token: ownerToken,
    body: { description: 'Achat glace', amountXof: -100 },
  });
  assert.equal(badExpense.status, 400);
  assert.ok(Array.isArray(badExpense.data.details));

  // Super-Admin: invalid status enum rejected by Zod
  const badSaStatus = await req('/api/superadmin/restaurants/rest_sillage_01/status', {
    method: 'PATCH',
    token: saToken,
    body: { status: 'INVALID_STATUS' },
  });
  assert.equal(badSaStatus.status, 400);
  assert.ok(Array.isArray(badSaStatus.data.details));

  // Super-Admin: invalid audit query date format rejected by Zod validateQuery
  const badSaAudit = await req('/api/superadmin/audit?from=not-a-date', {
    token: saToken,
  });
  assert.equal(badSaAudit.status, 400);
  assert.ok(Array.isArray(badSaAudit.data.details));
});

test('5. Frontend route lazy-loading & split page component modules exist', async () => {
  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf-8',
  );
  assert.match(appSource, /lazy\(/);
  assert.match(appSource, /Suspense/);
  assert.match(appSource, /\/activer-compte/);

  const expectedSplitModules = [
    'src/auth/ActivateStaffPage.tsx',
    'src/restaurant/menu/MenuCombosTab.tsx',
    'src/restaurant/menu/MenuPromotionsTab.tsx',
    'src/restaurant/menu/MenuCategoryAndRecipeModals.tsx',
    'src/restaurant/stocks/stockTypes.ts',
    'src/restaurant/stocks/StockUnitField.tsx',
    'src/restaurant/stocks/StockInventoryAuditSection.tsx',
    'src/restaurant/stocks/StockPurchasesSection.tsx',
    'src/restaurant/stocks/StockAlertsSection.tsx',
    'src/restaurant/stocks/StockModals.tsx',
    'src/restaurant/pos/posTypes.ts',
    'src/restaurant/pos/PosRegisterPanel.tsx',
    'src/restaurant/pos/PosCartAndCheckout.tsx',
    'src/restaurant/pos/PosModals.tsx',
    'src/restaurant/mobile/waiterTypes.ts',
    'src/restaurant/mobile/WaiterTablesTab.tsx',
    'src/restaurant/mobile/WaiterOrderTab.tsx',
    'src/restaurant/mobile/WaiterPayAndCallsTab.tsx',
    'src/restaurant/finance/financeTypes.ts',
    'src/restaurant/finance/FinanceOverviewTab.tsx',
    'src/restaurant/finance/FinanceB2bTab.tsx',
    'src/restaurant/finance/FinanceZReportsTab.tsx',
    'src/customer/storefront/storefrontTypes.ts',
    'src/customer/storefront/StorefrontCatalogSection.tsx',
    'src/customer/storefront/StorefrontItemOptionsModal.tsx',
    'src/customer/storefront/StorefrontCheckoutPanel.tsx',
    'src/customer/storefront/StorefrontReviewsModal.tsx',
    'src/restaurant/settings/settingsTypes.ts',
    'src/restaurant/settings/GeneralAndReservationSettingsSection.tsx',
    'src/restaurant/settings/DeliveryAndClickCollectSettingsSection.tsx',
    'src/restaurant/settings/PaymentsAndWhatsappSettingsSection.tsx',
    'src/restaurant/settings/PrinterEscposSettingsSection.tsx',
    'src/restaurant/settings/SubscriptionAndSupportSidebar.tsx',
    'src/server/services/restaurant/shared.ts',
    'src/server/services/restaurant/menuCatalogService.ts',
    'src/server/services/restaurant/tablesService.ts',
    'src/server/services/restaurant/stocksService.ts',
    'src/server/services/restaurant/ordersPosService.ts',
    'src/server/services/restaurant/staffCrmService.ts',
    'src/server/services/restaurant/financeService.ts',
    'src/server/services/restaurant/settingsSubscriptionService.ts',
    'src/server/services/public/shared.ts',
    'src/server/services/public/marketingLeadsService.ts',
    'src/server/services/public/qrOrderingService.ts',
    'src/server/services/public/storefrontOrderingService.ts',
    'src/server/services/public/publicReviewsService.ts',
    'src/server/services/public/paymentWebhookService.ts',
    'src/server/services/paymentGatewayService.ts',
  ];

  for (const relPath of expectedSplitModules) {
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), relPath)),
      true,
      `Expected refactored module missing: ${relPath}`,
    );
  }
});

test('6. Every Super-Admin operation is blocked for unauthenticated and restaurant users', async () => {
  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = ownerLogin.data.token as string;

  const protectedOperations: Array<{ method: string; path: string }> = [
    { method: 'GET', path: '/api/superadmin/dashboard' },
    { method: 'GET', path: '/api/superadmin/restaurants' },
    { method: 'GET', path: '/api/superadmin/restaurants/rest_sillage_01' },
    { method: 'POST', path: '/api/superadmin/restaurants' },
    { method: 'PATCH', path: '/api/superadmin/restaurants/rest_sillage_01' },
    { method: 'PATCH', path: '/api/superadmin/restaurants/rest_sillage_01/status' },
    { method: 'GET', path: '/api/superadmin/plans' },
    { method: 'POST', path: '/api/superadmin/plans' },
    { method: 'PATCH', path: '/api/superadmin/plans/plan_test' },
    { method: 'GET', path: '/api/superadmin/subscriptions' },
    { method: 'PATCH', path: '/api/superadmin/subscriptions/sub_test' },
    { method: 'GET', path: '/api/superadmin/billing' },
    { method: 'POST', path: '/api/superadmin/billing' },
    { method: 'POST', path: '/api/superadmin/billing/inv_test/mark-paid' },
    { method: 'PATCH', path: '/api/superadmin/billing/inv_test/status' },
    { method: 'GET', path: '/api/superadmin/users' },
    { method: 'POST', path: '/api/superadmin/users/superadmin' },
    { method: 'PATCH', path: '/api/superadmin/users/usr_test/status' },
    { method: 'POST', path: '/api/superadmin/users/usr_test/revoke-sessions' },
    { method: 'POST', path: '/api/superadmin/users/usr_test/verify-email' },
    { method: 'POST', path: '/api/superadmin/users/usr_test/reset-password' },
    { method: 'GET', path: '/api/superadmin/tickets' },
    { method: 'POST', path: '/api/superadmin/tickets' },
    { method: 'POST', path: '/api/superadmin/tickets/tkt_test/reply' },
    { method: 'PATCH', path: '/api/superadmin/leads/lead_test' },
    { method: 'POST', path: '/api/superadmin/leads/lead_test/convert' },
    { method: 'GET', path: '/api/superadmin/audit' },
    { method: 'GET', path: '/api/superadmin/settings' },
    { method: 'PATCH', path: '/api/superadmin/settings' },
    { method: 'POST', path: '/api/superadmin/settings/test-smtp' },
  ];

  for (const operation of protectedOperations) {
    const anonymous = await req(operation.path, { method: operation.method });
    assert.equal(anonymous.status, 401, `Anonymous access must be rejected: ${operation.method} ${operation.path}`);

    const restaurantUser = await req(operation.path, {
      method: operation.method,
      token: ownerToken,
    });
    assert.equal(restaurantUser.status, 403, `Restaurant user must be rejected: ${operation.method} ${operation.path}`);
  }
});
