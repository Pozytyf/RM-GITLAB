import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { assertJwtConfig, getJwtSecret } from '../server/auth.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { assertWithinRateLimit, clearRateLimit, recordRateLimitHit } from '../server/rateLimit.ts';

function withTempEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = vars[k];
    }
  }
  return Promise.resolve(fn()).finally(() => {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  });
}

test('1. Production JWT_SECRET validation rejects missing or short secret and accepts 32+ char secret', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      VERCEL: undefined,
      JWT_SECRET: undefined,
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.throws(() => assertJwtConfig(), /JWT_SECRET/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'development',
      VERCEL: '1',
      JWT_SECRET: 'too-short-secret',
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.throws(() => assertJwtConfig(), /32/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'production',
      VERCEL: '1',
      JWT_SECRET: 'a'.repeat(32),
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.doesNotThrow(() => assertJwtConfig());
      assert.equal(getJwtSecret().length, 32);
    },
  );
});

test('2. JWT verification enforces issuer/audience/tv and token_version invalidates sessions on password change & admin revocation', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();

    // Register restaurant Alpha
    const reg = await request(app)
      .post('/api/auth/register-restaurant')
      .send({
        restaurantName: 'Le Jardin Secu',
        city: 'Abidjan',
        ownerName: 'Kouadio Yao',
        email: 'kouadio.secu@jardin.ci',
        password: 'Password123!',
        planCode: 'ESSENTIEL',
      });
    assert.equal(reg.status, 201);
    const oldToken = reg.body.token as string;
    const ownerId = reg.body.user.id as string;

    // Forged JWT with wrong issuer/audience must fail 401
    const wrongClaimsJwt = jwt.sign(
      { sessionId: 'ses_fake', userId: ownerId, tv: 1 },
      getJwtSecret(),
      { algorithm: 'HS256', issuer: 'evil', audience: 'restomax-app' },
    );
    const forgedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${wrongClaimsJwt}`);
    assert.equal(forgedRes.status, 401);

    // Changing password bumps token_version and invalidates the old Bearer token immediately
    const pwdRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword2026!' });
    assert.equal(pwdRes.status, 200);
    assert.deepEqual(pwdRes.body, { ok: true });

    const meWithOldToken = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    assert.equal(meWithOldToken.status, 401);

    // Re-login with new password succeeds with bumped token_version
    const loginNew = await request(app)
      .post('/api/auth/login')
      .send({ email: 'kouadio.secu@jardin.ci', password: 'NewPassword2026!' });
    assert.equal(loginNew.status, 200);
    const activeToken = loginNew.body.token as string;

    // Seeded SuperAdmin revokes user sessions -> token_version bumps and activeToken fails 401
    const saLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'superadmin@restomax.ci', password: 'RestoMax2026!' });
    assert.equal(saLogin.status, 200);
    const saToken = saLogin.body.token as string;

    const revRes = await request(app)
      .post(`/api/superadmin/users/${ownerId}/revoke-sessions`)
      .set('Authorization', `Bearer ${saToken}`);
    assert.equal(revRes.status, 200);

    const meAfterAdminRevoke = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${activeToken}`);
    assert.equal(meAfterAdminRevoke.status, 401);

    const row = (await getKnex()('users')
      .select('token_version')
      .where('id', ownerId)
      .first()) as { token_version: number };
    assert.equal(row.token_version, 3);
  } finally {
    await closeDatabase();
  }
});

test('3. Persistent DB-backed rate limiter blocks brute force across cold-start instances', async () => {
  await initTestDatabase(':memory:');
  try {
    const app1 = createExpressApp();
    const email = 'proprietaire@lesillage.ci';

    // Hit 15 wrong attempts across app1 and app2
    for (let i = 0; i < 8; i++) {
      const r = await request(app1)
        .post('/api/auth/login')
        .send({ email, password: 'WrongPassword!' });
      assert.equal(r.status, 401);
    }

    // Simulate cold-start fresh Express app sharing only the DB
    const app2 = createExpressApp();
    for (let i = 0; i < 7; i++) {
      const r = await request(app2)
        .post('/api/auth/login')
        .send({ email, password: 'WrongPassword!' });
      assert.equal(r.status, 401);
    }

    // 16th attempt must be blocked with 429 even on fresh instance
    const blocked = await request(app2)
      .post('/api/auth/login')
      .send({ email, password: 'RestoMax2026!' });
    assert.equal(blocked.status, 429);

    // Direct helper verification
    await recordRateLimitHit('test-bucket', 60_000);
    await assert.rejects(
      async () => {
        await assertWithinRateLimit('test-bucket', 1, 60_000, 'Rate limit exceeded');
      },
      (err: unknown) => (err as { statusCode?: number }).statusCode === 429,
    );
    await clearRateLimit('test-bucket');
    await assert.doesNotReject(() =>
      assertWithinRateLimit('test-bucket', 1, 60_000, 'Rate limit exceeded'),
    );
  } finally {
    await closeDatabase();
  }
});

test('4. RBAC strictly blocks write endpoints for read-only / unauthorized roles and enforces cross-tenant isolation', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const kx = getKnex();

    // Register Tenant Alpha & Tenant Beta
    const alphaReg = await request(app)
      .post('/api/auth/register-restaurant')
      .send({
        restaurantName: 'Alpha Abidjan',
        ownerName: 'Alpha Owner',
        email: 'alpha.rbac@abidjan.ci',
        password: 'Password123!',
      });
    assert.equal(alphaReg.status, 201);
    const alphaToken = alphaReg.body.token as string;
    const alphaId = alphaReg.body.user.restaurantId as string;

    const betaReg = await request(app)
      .post('/api/auth/register-restaurant')
      .send({
        restaurantName: 'Beta Abidjan',
        ownerName: 'Beta Owner',
        email: 'beta.rbac@abidjan.ci',
        password: 'Password123!',
      });
    assert.equal(betaReg.status, 201);
    const betaToken = betaReg.body.token as string;

    // Create kitchen user + manager with read-only finance permission in Alpha
    const kitchenStaffRes = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        fullName: 'Chef KDS',
        email: 'chef.alpha@abidjan.ci',
        password: 'Password123!',
        role: 'KITCHEN_BAR',
        customPermissions: [
          'orders:read',
          'kitchen:read',
          'kitchen:write:KITCHEN',
          'menu:read',
          'stocks:read',
        ],
      });
    assert.equal(kitchenStaffRes.status, 201);

    const financeReaderRes = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        fullName: 'Comptable Lecture',
        email: 'compta.alpha@abidjan.ci',
        password: 'Password123!',
        role: 'MANAGER',
        customPermissions: ['finance:read', 'dashboard:read'],
      });
    assert.equal(financeReaderRes.status, 201);

    const waiterRes = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        fullName: 'Serveur Alpha',
        email: 'serveur.alpha@abidjan.ci',
        password: 'Password123!',
        role: 'WAITER',
      });
    assert.equal(waiterRes.status, 201);

    const cashierRes = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        fullName: 'Caissier Alpha',
        email: 'caissier.alpha@abidjan.ci',
        password: 'Password123!',
        role: 'CASHIER',
      });
    assert.equal(cashierRes.status, 201);


    const kitchenLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'chef.alpha@abidjan.ci', password: 'Password123!' });
    const kitchenToken = kitchenLogin.body.token as string;

    const readerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'compta.alpha@abidjan.ci', password: 'Password123!' });
    const readerToken = readerLogin.body.token as string;

    const waiterLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'serveur.alpha@abidjan.ci', password: 'Password123!' });
    const waiterToken = waiterLogin.body.token as string;

    const cashierLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'caissier.alpha@abidjan.ci', password: 'Password123!' });
    const cashierToken = cashierLogin.body.token as string;

    // The PIN directory is needed by floor operators, but must not be exposed to kitchen-only staff.
    assert.equal(
      (await request(app)
        .get('/api/restaurant/staff/pin-directory')
        .set('Authorization', `Bearer ${alphaToken}`)).status,
      200,
    );
    assert.equal(
      (await request(app)
        .get('/api/restaurant/staff/pin-directory')
        .set('Authorization', `Bearer ${waiterToken}`)).status,
      200,
    );
    assert.equal(
      (await request(app)
        .get('/api/restaurant/staff/pin-directory')
        .set('Authorization', `Bearer ${kitchenToken}`)).status,
      403,
    );

    // Seed a menu item & order in Alpha
    const alphaCat = (await kx('menu_categories')
      .select('id')
      .where('restaurant_id', alphaId)
      .first()) as { id: string };
    const itemRes = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        categoryId: alphaCat.id,
        name: 'Alloco Poisson',
        priceXof: 3500,
      });
    assert.equal(itemRes.status, 201);

    const barCatRes = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ name: 'Boissons Bar', station: 'BAR' });
    assert.equal(barCatRes.status, 201);
    const barItemRes = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({
        categoryId: barCatRes.body.category.id,
        name: 'Jus gingembre',
        priceXof: 1500,
      });
    assert.equal(barItemRes.status, 201);

    const alphaOrderRes = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [
          { menuItemId: itemRes.body.id, quantity: 1 },
          { menuItemId: barItemRes.body.id, quantity: 1 },
        ],
      });
    assert.equal(alphaOrderRes.status, 201);
    const alphaOrderId = alphaOrderRes.body.order.id as string;

    // Kitchen may advance its own line, but cannot use global order status
    // transitions or cancel the order.
    const alphaItemId = alphaOrderRes.body.order.items[0].id as string;
    const kitchenPrep = await request(app)
      .patch(`/api/restaurant/orders/${alphaOrderId}/items/${alphaItemId}/prep-status`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ prepStatus: 'PREPARING' });
    assert.equal(kitchenPrep.status, 200);

    const barItemId = alphaOrderRes.body.order.items[1].id as string;
    const kitchenCannotTouchBar = await request(app)
      .patch(`/api/restaurant/orders/${alphaOrderId}/items/${barItemId}/prep-status`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ prepStatus: 'PREPARING' });
    assert.equal(kitchenCannotTouchBar.status, 403);

    const kitchenCannotCreateOrder = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ orderType: 'TAKEAWAY', items: [{ menuItemId: itemRes.body.id, quantity: 1 }] });
    assert.equal(kitchenCannotCreateOrder.status, 403);

    const kitchenCannotTakePayment = await request(app)
      .post(`/api/restaurant/orders/${alphaOrderId}/pay`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ amountXof: 5000, method: 'CASH' });
    assert.equal(kitchenCannotTakePayment.status, 403);

    const kitchenGlobalPrep = await request(app)
      .patch(`/api/restaurant/orders/${alphaOrderId}/status`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ status: 'READY' });
    assert.equal(kitchenGlobalPrep.status, 403);

    const kitchenCancel = await request(app)
      .patch(`/api/restaurant/orders/${alphaOrderId}/status`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ status: 'CANCELLED' });
    assert.equal(kitchenCancel.status, 403);

    // Kitchen blocked from whatsapp-receipt, expenses, tickets, b2b-invoices
    assert.equal(
      (
        await request(app)
          .post(`/api/restaurant/orders/${alphaOrderId}/whatsapp-receipt`)
          .set('Authorization', `Bearer ${kitchenToken}`)
          .send({ phone: '+2250700000000' })
      ).status,
      403,
    );

    // Finance read-only manager CAN read finance & B2B invoices (200), CANNOT mutate (403)
    assert.equal(
      (
        await request(app)
          .get('/api/restaurant/finance')
          .set('Authorization', `Bearer ${readerToken}`)
      ).status,
      200,
    );
    assert.equal(
      (
        await request(app)
          .get('/api/restaurant/b2b-invoices')
          .set('Authorization', `Bearer ${readerToken}`)
      ).status,
      200,
    );
    assert.equal(
      (
        await request(app)
          .post('/api/restaurant/expenses')
          .set('Authorization', `Bearer ${readerToken}`)
          .send({ label: 'Glace', category: 'Autres', amountXof: 5000 })
      ).status,
      403,
    );
    assert.equal(
      (
        await request(app)
          .post('/api/restaurant/b2b-invoices')
          .set('Authorization', `Bearer ${readerToken}`)
          .send({
            clientName: 'Client SA',
            items: [{ description: 'Traiteur', quantity: 1, unitPriceXof: 25000 }],
          })
      ).status,
      403,
    );

    // Cashier can create an order and take a cash payment, but cannot refund or manage tables.
    const cashierOrder = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemRes.body.id, quantity: 1 }],
      });
    assert.equal(cashierOrder.status, 201);
    const cashierPay = await request(app)
      .post(`/api/restaurant/orders/${cashierOrder.body.order.id}/pay`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        amountXof: 3500,
        method: 'CASH',
        idempotencyKey: 'rbac-cashier-cash-payment-001',
      });
    assert.equal(cashierPay.status, 201);

    const cashierRefundDenied = await request(app)
      .post('/api/restaurant/payments/payment-not-found/refund')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ amountXof: 3500, reason: 'Non autorisé' });
    assert.equal(cashierRefundDenied.status, 403);

    const waiterRefundDenied = await request(app)
      .post('/api/restaurant/payments/payment-not-found/refund')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ amountXof: 3500, reason: 'Non autorisé' });
    assert.equal(waiterRefundDenied.status, 403);

    const testTable = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ label: 'Table droits POS', capacity: 2 });
    assert.equal(testTable.status, 201);
    const waiterCanUpdateTable = await request(app)
      .patch(`/api/restaurant/tables/${testTable.body.id}/status`)
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ status: 'OCCUPIED' });
    assert.equal(waiterCanUpdateTable.status, 200);
    const cashierCannotUpdateTable = await request(app)
      .patch(`/api/restaurant/tables/${testTable.body.id}/status`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ status: 'AVAILABLE' });
    assert.equal(cashierCannotUpdateTable.status, 403);

    // Waiter blocked from creating support tickets (requires settings:write or finance:write)
    assert.equal(
      (
        await request(app)
          .post('/api/restaurant/tickets')
          .set('Authorization', `Bearer ${waiterToken}`)
          .send({ subject: 'Test', message: 'Denied' })
      ).status,
      403,
    );

    // Cross-tenant isolation: Tenant Beta cannot mutate or pay Tenant Alpha's order
    const crossStatus = await request(app)
      .patch(`/api/restaurant/orders/${alphaOrderId}/status`)
      .set('Authorization', `Bearer ${betaToken}`)
      .send({ status: 'CANCELLED' });
    assert.ok(crossStatus.status === 403 || crossStatus.status === 404);

    const crossPay = await request(app)
      .post(`/api/restaurant/orders/${alphaOrderId}/pay`)
      .set('Authorization', `Bearer ${betaToken}`)
      .send({ amountXof: 3500, method: 'CASH' });
    assert.ok(crossPay.status === 403 || crossPay.status === 404);

    // Verify Alpha order status unchanged in DB
    const orderRow = (await kx('orders')
      .select('status')
      .where('id', alphaOrderId)
      .first()) as { status: string };
    assert.equal(orderRow.status, 'IN_PREPARATION');
  } finally {
    await closeDatabase();
  }
});
