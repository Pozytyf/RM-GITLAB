import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { createKnexInstance, runKnexMigrationsWithLock } from '../server/knex.ts';
import {
  down as rollbackStaffUsernameMigration,
  up as applyStaffUsernameMigration,
} from '../server/migrations/202612050015_staff_username_login.ts';
import { loginSchema } from '../server/validation/authSchemas.ts';
import { createStaffSchema, updateStaffSchema } from '../server/validation/restaurantSchemas.ts';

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

test('1. Migration 202612050015 reversibility and username index support', async () => {
  const migrationSource = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/server/migrations/202612050015_staff_username_login.ts',
    ),
    'utf-8',
  );

  assert.match(migrationSource, /ALTER COLUMN email DROP NOT NULL/);
  assert.match(migrationSource, /uq_users_username_ci/);

  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  try {
    await runKnexMigrationsWithLock(kx);
    assert.equal(await kx.schema.hasColumn('users', 'username'), true);

    const nowIso = new Date().toISOString();
    await kx('tenants').insert({
      id: 'rest_mig_1',
      name: 'Migration Test Resto',
      slug: 'migration-test-resto',
      email: 'contact@migration-test.ci',
      city: 'Abidjan',
      status: 'TRIAL',
      created_at: nowIso,
    });

    // Confirm email is nullable on SQLite after migration
    await kx('users').insert({
      id: 'usr_mig_test_1',
      tenant_id: 'rest_mig_1',
      email: null,
      username: 'mig.waiter',
      password_hash: 'hash_placeholder',
      full_name: 'Test Waiter',
      role: 'WAITER',
      global_role: 'USER',
      status: 'ACTIVE',
      email_verified: 0,
      activation_pending: 0,
      created_at: nowIso,
    });
    const inserted = await kx('users').where({ id: 'usr_mig_test_1' }).first();
    assert.equal(inserted.email, null);
    assert.equal(inserted.username, 'mig.waiter');

    // Roll back and clean up null-email row first (mimicking production prerequisite)
    await kx('users').where({ id: 'usr_mig_test_1' }).del();
    await rollbackStaffUsernameMigration(kx);
    assert.equal(await kx.schema.hasColumn('users', 'username'), false);

    // Re-apply cleanly
    await applyStaffUsernameMigration(kx);
    assert.equal(await kx.schema.hasColumn('users', 'username'), true);
  } finally {
    await kx.destroy();
  }
});

test('2. Zod schemas support simple username login & staff creation without email while keeping strict guards', () => {
  // loginSchema accepts identifier, username, or email
  assert.equal(
    loginSchema.safeParse({ identifier: 'aya.serveur', password: 'Password#2026' }).success,
    true,
  );
  assert.equal(
    loginSchema.safeParse({ username: 'ibrahim.cuisine', password: 'Password#2026' }).success,
    true,
  );
  assert.equal(
    loginSchema.safeParse({ email: 'owner@lesillage.ci', password: 'Password#2026' }).success,
    true,
  );

  // Rejects invalid username characters & mass-assignment properties
  assert.equal(
    loginSchema.safeParse({ identifier: 'aya serveur!', password: 'Password#2026' }).success,
    false,
  );
  assert.equal(
    loginSchema.safeParse({
      identifier: 'aya.serveur',
      password: 'Password#2026',
      globalRole: 'SUPER_ADMIN',
    }).success,
    false,
  );

  // createStaffSchema accepts WAITER/KITCHEN_BAR with username + password and NO email
  const validWaiter = createStaffSchema.safeParse({
    fullName: 'Aya Serveuse',
    username: 'aya.serveuse',
    role: 'WAITER',
    password: 'AyaPassword#2026',
    pin: '4821',
  });
  assert.equal(validWaiter.success, true);

  // Rejects staff without both email and username
  assert.equal(
    createStaffSchema.safeParse({
      fullName: 'Sans Identifiant',
      role: 'WAITER',
      password: 'AyaPassword#2026',
    }).success,
    false,
  );

  // Rejects username-only staff without password (cannot receive email invite)
  assert.equal(
    createStaffSchema.safeParse({
      fullName: 'Aya Serveuse',
      username: 'aya.serveuse',
      role: 'WAITER',
    }).success,
    false,
  );

  // Rejects invalid username characters on schema level
  assert.equal(
    createStaffSchema.safeParse({
      fullName: 'Aya Serveuse',
      username: 'aya serveur!',
      role: 'WAITER',
      password: 'AyaPassword#2026',
    }).success,
    false,
  );

  // updateStaffSchema allows setting username & clearing email
  assert.equal(
    updateStaffSchema.safeParse({
      username: 'aya.nouveau',
      email: '',
    }).success,
    true,
  );
});

test('3. End-to-end WAITER & KITCHEN_BAR simple username login without email, RBAC & tenant isolation', async () => {
  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(ownerLogin.status, 200);
  const ownerToken = ownerLogin.data.token as string;

  const ownerR2Login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@terrasse.ci', password: 'RestoMax2026!' },
  });
  assert.equal(ownerR2Login.status, 200);
  const ownerR2Token = ownerR2Login.data.token as string;

  // Reject too-short password and forbidden generic demo password at API service level even without email
  const shortWaiterRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Koffi Short',
      username: 'koffi.short',
      role: 'WAITER',
      password: 'short',
    },
  });
  assert.equal(shortWaiterRes.status, 400);

  const genericWaiterRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Koffi Generic',
      username: 'koffi.generic',
      role: 'WAITER',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(genericWaiterRes.status, 400);

  // Create WAITER without email
  const waiterRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Koffi Serveur',
      username: 'koffi.serveur',
      role: 'WAITER',
      password: 'KoffiPassword#2026',
      pin: '5511',
    },
  });
  assert.equal(waiterRes.status, 201);
  assert.equal(waiterRes.data.activationRequired, false);
  const waiterMemberId = waiterRes.data.id as string;

  // Create KITCHEN_BAR without email
  const cookRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Ibrahim Cuisinier',
      username: 'ibrahim.cuisine',
      role: 'KITCHEN_BAR',
      password: 'IbrahimPassword#2026',
    },
  });
  assert.equal(cookRes.status, 201);
  assert.equal(cookRes.data.activationRequired, false);

  // Case-insensitive duplicate username rejected (both same & other restaurant)
  const dupSameRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Koffi Bis',
      username: 'KOFFI.SERVEUR',
      role: 'WAITER',
      password: 'AnotherPassword#2026',
    },
  });
  assert.equal(dupSameRes.status, 409);

  const dupOtherRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerR2Token,
    body: {
      fullName: 'Koffi Autre Resto',
      username: 'koffi.serveur',
      role: 'WAITER',
      password: 'AnotherPassword#2026',
    },
  });
  assert.equal(dupOtherRes.status, 409);

  // Waiter logs in using simple identifier (case-insensitive) + password
  const waiterLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      identifier: 'Koffi.Serveur',
      password: 'KoffiPassword#2026',
    },
  });
  assert.equal(waiterLogin.status, 200);
  assert.equal(waiterLogin.data.user.email, null);
  assert.equal(waiterLogin.data.user.username, 'koffi.serveur');
  assert.equal(waiterLogin.data.user.emailVerified, true);
  const waiterToken = waiterLogin.data.token as string;

  // /api/auth/me exposes nullable email and username cleanly
  const waiterMe = await req('/api/auth/me', { token: waiterToken });
  assert.equal(waiterMe.status, 200);
  assert.equal(waiterMe.data.user.email, null);
  assert.equal(waiterMe.data.user.username, 'koffi.serveur');
  assert.equal(waiterMe.data.user.emailVerified, true);

  // Waiter can access tables & orders (and trigger audit log insert with actorEmail fallback)
  const tablesRes = await req('/api/restaurant/tables', { token: waiterToken });
  assert.equal(tablesRes.status, 200);

  const ordersRes = await req('/api/restaurant/orders', { token: waiterToken });
  assert.equal(ordersRes.status, 200);

  // Waiter is blocked from finance & superadmin routes
  const waiterFinance = await req('/api/restaurant/finance', { token: waiterToken });
  assert.equal(waiterFinance.status, 403);
  const waiterSuperAdmin = await req('/api/superadmin/dashboard', { token: waiterToken });
  assert.equal(waiterSuperAdmin.status, 403);

  // Send-verification handles null-email user cleanly without errors
  const verifyEmailRes = await req('/api/auth/send-verification', {
    method: 'POST',
    token: waiterToken,
  });
  assert.equal(verifyEmailRes.status, 200);
  assert.equal(verifyEmailRes.data.alreadyVerified, true);

  // Resend-invite for username-only staff returns 400
  const resendNoEmail = await req(`/api/restaurant/staff/${waiterMemberId}/resend-invite`, {
    method: 'POST',
    token: ownerToken,
  });
  assert.equal(resendNoEmail.status, 400);

  // Cook logs in using username field + accesses orders while blocked from finance
  const cookLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      username: 'ibrahim.cuisine',
      password: 'IbrahimPassword#2026',
    },
  });
  assert.equal(cookLogin.status, 200);
  assert.equal(cookLogin.data.user.email, null);
  assert.equal(cookLogin.data.user.username, 'ibrahim.cuisine');
  const cookToken = cookLogin.data.token as string;

  const cookOrdersRes = await req('/api/restaurant/orders', { token: cookToken });
  assert.equal(cookOrdersRes.status, 200);
  const cookFinance = await req('/api/restaurant/finance', { token: cookToken });
  assert.equal(cookFinance.status, 403);

  // Updating waiter username & trying to clear both email and username
  const clearBothRes = await req(`/api/restaurant/staff/${waiterMemberId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { username: '', email: '' },
  });
  assert.equal(clearBothRes.status, 400);

  const collisionUpdateRes = await req(`/api/restaurant/staff/${waiterMemberId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { username: 'ibrahim.cuisine' },
  });
  assert.equal(collisionUpdateRes.status, 409);

  const validRenameRes = await req(`/api/restaurant/staff/${waiterMemberId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { username: 'koffi.salle' },
  });
  assert.equal(validRenameRes.status, 200);

  const loginRenamed = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'koffi.salle', password: 'KoffiPassword#2026' },
  });
  assert.equal(loginRenamed.status, 200);
  assert.equal(loginRenamed.data.user.username, 'koffi.salle');
});
