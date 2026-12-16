import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('Paid manual invoices reactivate suspended restaurants and concurrent billing stays serialized', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;
  const restaurantId = 'rest_sillage_01';

  const suspended = await req(`/api/superadmin/restaurants/${restaurantId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'SUSPENDED', reason: 'Test de réactivation facturation' },
  });
  assert.equal(suspended.status, 200);

  const subscriptionCountBefore = await getKnex()('subscriptions')
    .where({ restaurant_id: restaurantId })
    .count('* as count')
    .first()
    .then((row) => Number(row?.count || 0));

  const createPaidInvoice = () => req('/api/superadmin/billing', {
    method: 'POST',
    token,
    body: {
      restaurantId,
      planId: 'plan_essentiel',
      amountXof: 15000,
      paymentMethod: 'CASH',
      status: 'PAID',
    },
  });
  const [invoiceA, invoiceB] = await Promise.all([
    createPaidInvoice(),
    createPaidInvoice(),
  ]);
  assert.equal(invoiceA.status, 201);
  assert.equal(invoiceB.status, 201);

  const invoiceIds = [String(invoiceA.data.id), String(invoiceB.data.id)];
  const paidRows = await getKnex()('platform_invoices')
    .whereIn('id', invoiceIds)
    .select('status');
  assert.equal(paidRows.length, 2);
  assert.ok(paidRows.every((row) => row.status === 'PAID'));

  const restaurant = await getKnex()('restaurants')
    .select('status')
    .where({ id: restaurantId })
    .first();
  assert.equal(restaurant?.status, 'ACTIVE');

  const subscriptionCountAfter = await getKnex()('subscriptions')
    .where({ restaurant_id: restaurantId })
    .count('* as count')
    .first()
    .then((row) => Number(row?.count || 0));
  assert.equal(
    subscriptionCountAfter,
    subscriptionCountBefore > 0 ? subscriptionCountBefore : 1,
    'Parallel paid invoices must not create duplicate subscription rows',
  );

  const subscription = await getKnex()('subscriptions')
    .where({ restaurant_id: restaurantId })
    .orderBy('created_at', 'desc')
    .first();
  assert.equal(subscription?.status, 'ACTIVE');
  const startPeriodEnd = new Date(String(subscription.current_period_end)).getTime();

  const extend = () => req(`/api/superadmin/subscriptions/${subscription.id}`, {
    method: 'PATCH',
    token,
    body: { extendDays: 30 },
  });
  const [extendA, extendB] = await Promise.all([extend(), extend()]);
  assert.equal(extendA.status, 200);
  assert.equal(extendB.status, 200);

  const extended = await getKnex()('subscriptions')
    .select('current_period_end')
    .where({ id: subscription.id })
    .first();
  const finalPeriodEnd = new Date(String(extended.current_period_end)).getTime();
  assert.ok(
    finalPeriodEnd >= startPeriodEnd + 59 * 86_400_000,
    'Concurrent 30-day extensions must both be applied against the latest locked period end',
  );
});
