import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { Express } from 'express';
import { createExpressApp } from '../server/app.ts';
import { superadminRepository } from '../server/repositories/superadminRepository.ts';
import { resolveAuthContext } from '../server/auth.ts';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  setKnexInstance,
  runWithSuperAdminContext,
  runWithBypassRls,
  withTransaction,
} from '../server/knex.ts';

const databaseUrl = process.env.RLS_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL || '';

test(
  'HTTP auth, membership lifecycle and waiter → kitchen/bar → cashier workflow run on least-privilege PostgreSQL role',
  { skip: !databaseUrl ? 'RLS_TEST_DATABASE_URL is not configured' : false },
  async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousJwtSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET ||= 'postgres-http-integration-secret-0123456789abcdef';

    const db = createKnexInstance({ postgresUrl: databaseUrl });
    setKnexInstance(db);
    let app: Express | undefined;

    const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
    const register = async (suffix: string) => {
      const response = await request(app!)
        .post('/api/auth/register-restaurant')
        .send({
          restaurantName: `Restaurant PostgreSQL ${suffix}`,
          ownerName: `Propriétaire ${suffix}`,
          city: 'Abidjan',
          email: `owner.${suffix.toLowerCase()}@restomax.invalid`,
          phone: '+2250700000099',
          password: 'OwnerPostgres2026!',
          planCode: 'ESSENTIEL',
        });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(typeof response.body.token, 'string');
      return { token: response.body.token as string, user: response.body.user };
    };
    const createStaff = async (
      ownerToken: string,
      body: Record<string, unknown>,
    ) => {
      const created = await request(app!)
        .post('/api/restaurant/staff')
        .set(auth(ownerToken))
        .send(body);
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const login = await request(app!)
        .post('/api/auth/login')
        .send({ identifier: body.username, password: body.password });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      return {
        id: created.body.id as string,
        userId: created.body.userId as string,
        token: login.body.token as string,
      };
    };

    try {
      await runKnexMigrationsWithLock(db);
      // Keep the fixture minimal: insert only the public plan catalog needed
      // for self-service registration, never seed demonstration accounts.
      await runWithSuperAdminContext(() => withTransaction(async (trx) => {
        const plan = await trx('plans').where({ code: 'ESSENTIEL' }).first();
        if (!plan) {
          await trx('plans').insert({
            id: 'plan_postgres_http_test',
            code: 'ESSENTIEL',
            name: 'Essentiel test',
            tagline: 'Plan réservé au banc d’intégration',
            price_monthly_xof: 25000,
            price_yearly_xof: 250000,
            trial_days: 14,
            max_tables: 15,
            max_staff: 6,
            max_menu_items: 80,
            is_demo_pricing: 0,
            is_featured: 0,
            features_json: '[]',
            active: 1,
            created_at: new Date().toISOString(),
          });
        }
      }, db));
      const role = await db.raw(
        'SELECT current_user AS role_name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      );
      const initialRoleName = String(role.rows?.[0]?.role_name || '');
      assert.ok(initialRoleName.length > 0, 'The HTTP application must connect with a valid PostgreSQL role');
      assert.equal(role.rows?.[0]?.rolsuper, false);
      assert.equal(role.rows?.[0]?.rolbypassrls, false);

      app = createExpressApp();
      const ownerA = await register('Tenant-A');
      const ownerB = await register('Tenant-B');

      // A hostile IP may exhaust its own account+IP bucket, but must not lock
      // the owner's account for a legitimate login from another network.
      const hostileIp = '198.51.100.40';
      for (let attempt = 0; attempt < 15; attempt += 1) {
        const rejected = await request(app!)
          .post('/api/auth/login')
          .set('X-Forwarded-For', hostileIp)
          .send({ identifier: ownerA.user.email, password: 'WrongPassword2026!' });
        assert.equal(rejected.status, 401);
      }
      const ownerLoginFromOtherIp = await request(app!)
        .post('/api/auth/login')
        .set('X-Forwarded-For', '198.51.100.41')
        .send({ identifier: ownerA.user.email, password: 'OwnerPostgres2026!' });
      assert.equal(ownerLoginFromOtherIp.status, 200, JSON.stringify(ownerLoginFromOtherIp.body));

      const knownReset = await request(app!)
        .post('/api/auth/forgot-password')
        .send({ email: ownerA.user.email });
      const unknownReset = await request(app!)
        .post('/api/auth/forgot-password')
        .send({ email: 'unknown.account@restomax.invalid' });
      assert.equal(knownReset.status, 200);
      assert.equal(unknownReset.status, 200);
      assert.deepEqual(
        Object.keys(knownReset.body).sort(),
        Object.keys(unknownReset.body).sort(),
      );

      const directAuthContext = await runWithBypassRls(() =>
        withTransaction((trx) => resolveAuthContext(trx, ownerA.token), db),
      );
      assert.ok(directAuthContext, 'New owner session must resolve through the PostgreSQL connection');
      const meA = await request(app!).get('/api/auth/me').set(auth(ownerA.token));
      const meB = await request(app!).get('/api/auth/me').set(auth(ownerB.token));
      assert.equal(meA.status, 200);
      assert.equal(meB.status, 200);
      const restaurantA = meA.body.user.restaurantId as string;
      const restaurantB = meB.body.user.restaurantId as string;
      assert.ok(restaurantA && restaurantB && restaurantA !== restaurantB);

      // Prove the Super Admin billing mutex is a real PostgreSQL row lock,
      // not merely SQLite's coarse write serialization.
      let releaseBillingLock!: () => void;
      let signalFirstLock!: () => void;
      let signalSecondStart!: () => void;
      const firstLockHeld = new Promise<void>((resolve) => {
        signalFirstLock = resolve;
      });
      const keepFirstLock = new Promise<void>((resolve) => {
        releaseBillingLock = resolve;
      });
      const secondStarted = new Promise<void>((resolve) => {
        signalSecondStart = resolve;
      });
      const firstBillingTransaction = runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          await superadminRepository.lockRestaurantForBilling(restaurantA, trx);
          signalFirstLock();
          await keepFirstLock;
        }, db),
      );
      await firstLockHeld;

      let secondLockAcquired = false;
      const secondBillingTransaction = runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          signalSecondStart();
          await superadminRepository.lockRestaurantForBilling(restaurantA, trx);
          secondLockAcquired = true;
        }, db),
      );
      await secondStarted;
      try {
        let observedWaitingLock = false;
        for (let attempt = 0; attempt < 40 && !observedWaitingLock && !secondLockAcquired; attempt += 1) {
          const lockState = await db.raw(
            'SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted',
          );
          observedWaitingLock = Number(lockState.rows?.[0]?.waiting || 0) > 0;
          if (!observedWaitingLock && !secondLockAcquired) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        assert.equal(
          observedWaitingLock,
          true,
          'PostgreSQL must report the second billing transaction waiting on a lock',
        );
        assert.equal(
          secondLockAcquired,
          false,
          'A second billing transaction must wait while the first holds the restaurant row lock',
        );
      } finally {
        // Never strand the first transaction if an assertion or diagnostic fails.
        releaseBillingLock();
      }
      await Promise.all([firstBillingTransaction, secondBillingTransaction]);
      assert.equal(secondLockAcquired, true);

      // Login, permission change, suspension, reactivation and credential rotation
      // are exercised through the real HTTP controllers, repositories and RLS.
      const cashier = await createStaff(ownerA.token, {
        fullName: 'Caissier PostgreSQL',
        username: 'pg.cashier.lifecycle',
        password: 'CashierPostgres2026!',
        role: 'CASHIER',
        customPermissions: ['orders:read', 'pos:use', 'pos:pay'],
      });
      const cashierMe = await request(app!).get('/api/auth/me').set(auth(cashier.token));
      assert.equal(cashierMe.status, 200);
      assert.ok(cashierMe.body.user.permissions.includes('pos:pay'));

      const changedPermissions = await request(app!)
        .patch(`/api/restaurant/staff/${cashier.id}`)
        .set(auth(ownerA.token))
        .send({ customPermissions: ['orders:read'] });
      assert.equal(changedPermissions.status, 200, JSON.stringify(changedPermissions.body));
      const revokedAfterPermissionChange = await request(app!)
        .get('/api/auth/me')
        .set(auth(cashier.token));
      assert.equal(revokedAfterPermissionChange.status, 401);
      const restrictedLogin = await request(app!)
        .post('/api/auth/login')
        .send({ identifier: 'pg.cashier.lifecycle', password: 'CashierPostgres2026!' });
      assert.equal(restrictedLogin.status, 200);
      assert.ok(!restrictedLogin.body.user.permissions.includes('pos:pay'));

      const suspended = await request(app!)
        .patch(`/api/restaurant/staff/${cashier.id}`)
        .set(auth(ownerA.token))
        .send({ status: 'SUSPENDED' });
      assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
      const blockedOldSession = await request(app!)
        .get('/api/auth/me')
        .set(auth(restrictedLogin.body.token));
      assert.equal(blockedOldSession.status, 401);
      const blockedLogin = await request(app!)
        .post('/api/auth/login')
        .send({ identifier: 'pg.cashier.lifecycle', password: 'CashierPostgres2026!' });
      assert.equal(blockedLogin.status, 403);

      const reactivated = await request(app!)
        .patch(`/api/restaurant/staff/${cashier.id}`)
        .set(auth(ownerA.token))
        .send({
          status: 'ACTIVE',
          username: 'pg.cashier.reactivated',
          newPassword: 'CashierReactivated2026!',
          customPermissions: ['orders:read', 'pos:use', 'pos:pay'],
        });
      assert.equal(reactivated.status, 200, JSON.stringify(reactivated.body));
      const oldCredentials = await request(app!)
        .post('/api/auth/login')
        .send({ identifier: 'pg.cashier.lifecycle', password: 'CashierPostgres2026!' });
      assert.equal(oldCredentials.status, 401);
      const activeCashierLogin = await request(app!)
        .post('/api/auth/login')
        .send({ identifier: 'pg.cashier.reactivated', password: 'CashierReactivated2026!' });
      assert.equal(activeCashierLogin.status, 200);
      const activeCashierToken = activeCashierLogin.body.token as string;

      // Tenant isolation is asserted through HTTP, not only by direct SQL/RLS probes.
      const foreignStaffLookup = await request(app!)
        .get('/api/restaurant/staff')
        .set(auth(ownerB.token));
      assert.equal(foreignStaffLookup.status, 200);
      assert.ok(!foreignStaffLookup.body.staff.some(
        (member: { id: string }) => member.id === cashier.id,
      ));
      const crossTenantMutation = await request(app!)
        .patch(`/api/restaurant/staff/${cashier.id}`)
        .set(auth(ownerB.token))
        .send({ status: 'SUSPENDED' });
      assert.equal(crossTenantMutation.status, 404);

      // Build distinct kitchen/bar stations and least-privilege employee accounts.
      const waiter = await createStaff(ownerA.token, {
        fullName: 'Serveur PostgreSQL',
        username: 'pg.waiter.workflow',
        password: 'WaiterPostgres2026!',
        role: 'WAITER',
        customPermissions: ['orders:read', 'orders:write', 'floor:read', 'menu:read'],
      });
      const cook = await createStaff(ownerA.token, {
        fullName: 'Cuisinier PostgreSQL',
        username: 'pg.cook.workflow',
        password: 'CookPostgres2026!',
        role: 'KITCHEN_BAR',
        customPermissions: ['orders:read', 'kitchen:write:KITCHEN'],
      });
      const bartender = await createStaff(ownerA.token, {
        fullName: 'Barman PostgreSQL',
        username: 'pg.bar.workflow',
        password: 'BarPostgres2026!',
        role: 'KITCHEN_BAR',
        customPermissions: ['orders:read', 'kitchen:write:BAR'],
      });

      const kitchenCategory = await request(app!)
        .post('/api/restaurant/menu/categories')
        .set(auth(ownerA.token))
        .send({ name: 'Cuisine PostgreSQL', station: 'KITCHEN' });
      assert.equal(kitchenCategory.status, 201, JSON.stringify(kitchenCategory.body));
      const barCategory = await request(app!)
        .post('/api/restaurant/menu/categories')
        .set(auth(ownerA.token))
        .send({ name: 'Bar PostgreSQL', station: 'BAR' });
      assert.equal(barCategory.status, 201, JSON.stringify(barCategory.body));

      const kitchenItem = await request(app!)
        .post('/api/restaurant/menu/items')
        .set(auth(ownerA.token))
        .send({
          categoryId: kitchenCategory.body.category.id,
          name: 'Plat HTTP PostgreSQL',
          priceXof: 2500,
          available: true,
        });
      assert.equal(kitchenItem.status, 201, JSON.stringify(kitchenItem.body));
      const barItem = await request(app!)
        .post('/api/restaurant/menu/items')
        .set(auth(ownerA.token))
        .send({
          categoryId: barCategory.body.category.id,
          name: 'Boisson HTTP PostgreSQL',
          priceXof: 1000,
          available: true,
        });
      assert.equal(barItem.status, 201, JSON.stringify(barItem.body));

      const table = await request(app!)
        .post('/api/restaurant/tables')
        .set(auth(ownerA.token))
        .send({
          zone: 'Salle PostgreSQL',
          label: 'Table HTTP PG',
          capacity: 4,
          assignedWaiterUserId: waiter.userId,
        });
      assert.equal(table.status, 201, JSON.stringify(table.body));

      const order = await request(app!)
        .post('/api/restaurant/orders')
        .set(auth(waiter.token))
        .send({
          orderType: 'DINE_IN',
          tableId: table.body.id,
          customerName: '=HYPERLINK("https://attacker.invalid","click")',
          items: [
            { menuItemId: kitchenItem.body.id, quantity: 1 },
            { menuItemId: barItem.body.id, quantity: 1 },
          ],
        });
      assert.equal(order.status, 201, JSON.stringify(order.body));
      const orderId = order.body.order.id as string;
      const totalXof = Number(order.body.order.totalXof);

      const csv = await request(app!)
        .get('/api/restaurant/reports/export')
        .set(auth(ownerA.token));
      assert.equal(csv.status, 200);
      assert.match(String(csv.text), /'=HYPERLINK/);
      assert.doesNotMatch(String(csv.text), /,"=HYPERLINK/);

      // Invalid requests are intentionally sent: the limiter must reject the
      // 13th request before validation or any storefront service side effect.
      const storefrontAttempts: Array<{ status: number }> = [];
      for (let attempt = 0; attempt < 13; attempt += 1) {
        storefrontAttempts.push(
          await request(app!).post(`/api/public/store/${meA.body.user.restaurantSlug}/orders`).send({}),
        );
      }
      assert.equal(storefrontAttempts.slice(0, 12).every((entry) => entry.status === 400), true);
      assert.equal(storefrontAttempts[12].status, 429);

      const kitchenQueue = await request(app!)
        .get('/api/restaurant/orders')
        .set(auth(cook.token));
      assert.equal(kitchenQueue.status, 200);
      const kitchenTicket = kitchenQueue.body.orders.find(
        (entry: { id: string }) => entry.id === orderId,
      );
      assert.ok(kitchenTicket);
      assert.deepEqual(
        kitchenTicket.items.map((line: { menuItemId: string }) => line.menuItemId),
        [kitchenItem.body.id],
      );

      const barQueue = await request(app!)
        .get('/api/restaurant/orders')
        .set(auth(bartender.token));
      assert.equal(barQueue.status, 200);
      const barTicket = barQueue.body.orders.find(
        (entry: { id: string }) => entry.id === orderId,
      );
      assert.ok(barTicket);
      assert.deepEqual(
        barTicket.items.map((line: { menuItemId: string }) => line.menuItemId),
        [barItem.body.id],
      );

      const waiterCannotPay = await request(app!)
        .post(`/api/restaurant/orders/${orderId}/pay`)
        .set(auth(waiter.token))
        .send({ method: 'CASH', amountXof: totalXof });
      assert.equal(waiterCannotPay.status, 403);
      const cookCannotPay = await request(app!)
        .post(`/api/restaurant/orders/${orderId}/pay`)
        .set(auth(cook.token))
        .send({ method: 'CASH', amountXof: totalXof });
      assert.equal(cookCannotPay.status, 403);
      const cashierCannotCreateOrder = await request(app!)
        .post('/api/restaurant/orders')
        .set(auth(activeCashierToken))
        .send({
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: kitchenItem.body.id, quantity: 1 }],
        });
      assert.equal(cashierCannotCreateOrder.status, 403);

      const kitchenPreparing = await request(app!)
        .patch(`/api/restaurant/orders/${orderId}/prep-status`)
        .set(auth(cook.token))
        .send({ prepStatus: 'PREPARING' });
      assert.equal(kitchenPreparing.status, 200, JSON.stringify(kitchenPreparing.body));
      const kitchenReady = await request(app!)
        .patch(`/api/restaurant/orders/${orderId}/prep-status`)
        .set(auth(cook.token))
        .send({ prepStatus: 'READY' });
      assert.equal(kitchenReady.status, 200, JSON.stringify(kitchenReady.body));
      assert.equal(kitchenReady.body.orderStatus, 'IN_PREPARATION');
      const cookCannotAdvanceBar = await request(app!)
        .patch(`/api/restaurant/orders/${orderId}/prep-status`)
        .set(auth(cook.token))
        .send({ prepStatus: 'READY' });
      assert.equal(cookCannotAdvanceBar.status, 409);

      const barPreparing = await request(app!)
        .patch(`/api/restaurant/orders/${orderId}/prep-status`)
        .set(auth(bartender.token))
        .send({ prepStatus: 'PREPARING' });
      assert.equal(barPreparing.status, 200, JSON.stringify(barPreparing.body));
      const barReady = await request(app!)
        .patch(`/api/restaurant/orders/${orderId}/prep-status`)
        .set(auth(bartender.token))
        .send({ prepStatus: 'READY' });
      assert.equal(barReady.status, 200, JSON.stringify(barReady.body));
      assert.equal(barReady.body.orderStatus, 'READY');

      const notifications = await request(app!)
        .get('/api/restaurant/notifications')
        .set(auth(waiter.token));
      assert.equal(notifications.status, 200);
      assert.ok(notifications.body.notifications.some(
        (entry: { type: string; orderId: string; targetUserId: string }) =>
          entry.type === 'WAITER_ORDER' &&
          entry.orderId === orderId &&
          entry.targetUserId === waiter.userId,
      ));

      // CASH is processed only in this disposable test database; no provider call is made.
      const paid = await request(app!)
        .post(`/api/restaurant/orders/${orderId}/pay`)
        .set(auth(activeCashierToken))
        .send({ method: 'CASH', amountXof: totalXof });
      assert.equal(paid.status, 201, JSON.stringify(paid.body));

      const finalOrderList = await request(app!)
        .get('/api/restaurant/orders')
        .set(auth(waiter.token));
      assert.equal(finalOrderList.status, 200);
      assert.ok(finalOrderList.body.orders.some(
        (entry: { id: string; status: string }) =>
          entry.id === orderId && entry.status === 'PAID',
      ));
      const finalTables = await request(app!)
        .get('/api/restaurant/tables')
        .set(auth(ownerA.token));
      assert.equal(finalTables.status, 200);
      assert.equal(
        finalTables.body.tables.find((entry: { id: string }) => entry.id === table.body.id)?.status,
        'AVAILABLE',
      );

      // Keep a direct assertion that the app connection remains the same least-privilege role.
      const afterWorkflowRole = await db.raw('SELECT current_user AS role_name');
      assert.equal(afterWorkflowRole.rows?.[0]?.role_name, initialRoleName);
      assert.ok(restaurantA !== restaurantB);
    } finally {
      await db.destroy();
      setKnexInstance(null);
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousJwtSecret;
    }
  },
);
