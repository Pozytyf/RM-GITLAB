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

test('Finance uses order-time cost snapshots and dates refunds by their actual cash-out date', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Abidjan',
  }).format(new Date());

  const finance = async (date = today) =>
    req(`/api/restaurant/finance?startDate=${date}&endDate=${date}`, { token });

  const beforeOrder = await finance();
  assert.equal(beforeOrder.status, 200);
  const baselineCogs = Number(beforeOrder.data.summary.cogsXof || 0);

  const menuItem = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat coût historique test',
      priceXof: 7000,
      costPriceXof: 1250,
      available: true,
    },
  });
  assert.equal(menuItem.status, 201);

  const order = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: menuItem.data.id, quantity: 2 }],
    },
  });
  assert.equal(order.status, 201);
  const orderId = order.data.order.id as string;

  const afterOrder = await finance();
  assert.equal(afterOrder.status, 200);
  assert.equal(Number(afterOrder.data.summary.cogsXof) - baselineCogs, 2500);

  await getKnex()('menu_items')
    .where({ id: menuItem.data.id })
    .update({ cost_price_xof: 8000 });

  const afterCostChange = await finance();
  assert.equal(Number(afterCostChange.data.summary.cogsXof), Number(afterOrder.data.summary.cogsXof));
  assert.ok(Number(afterCostChange.data.summary.cogsEstimatedLegacyLines) >= 0);

  const payment = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token,
    body: {
      method: 'CASH',
      amountXof: 2000,
      idempotencyKey: 'finance-cashflow-payment-01',
    },
  });
  assert.equal(payment.status, 201);
  const paymentId = payment.data.payment.id as string;

  const yesterdayDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Abidjan',
  }).format(new Date(Date.now() - 86_400_000));
  const yesterday = new Date(`${yesterdayDate}T12:00:00.000Z`).toISOString();
  await getKnex()('payments').where({ id: paymentId }).update({ created_at: yesterday });
  await getKnex()('orders').where({ id: orderId }).update({ created_at: yesterday });

  const beforeRefund = await finance();
  const beforeRefundYesterday = await finance(yesterdayDate);
  const collectedBeforeRefund = Number(beforeRefund.data.summary.collectedXof || 0);
  const cashBeforeRefund = Number(
    beforeRefund.data.byMethod.find((x: { method: string }) => x.method === 'CASH')?.amountXof || 0,
  );

  const refund = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token,
    body: {
      amountXof: 500,
      reason: 'Test de date de remboursement',
      idempotencyKey: 'finance-cashflow-refund-01',
    },
  });
  assert.equal(refund.status, 200);

  const afterRefund = await finance();
  assert.equal(Number(afterRefund.data.summary.refundsXof) - Number(beforeRefund.data.summary.refundsXof), 500);
  assert.equal(Number(afterRefund.data.summary.collectedXof) - collectedBeforeRefund, -500);

  // The refund occurred today, but it belongs to yesterday's sale. Cash-flow
  // reporting stays on the actual refund date while sales margin follows the
  // original order date.
  const afterRefundYesterday = await finance(yesterdayDate);
  assert.equal(
    Number(afterRefundYesterday.data.summary.refundsXof),
    Number(beforeRefundYesterday.data.summary.refundsXof),
  );
  assert.equal(
    Number(afterRefundYesterday.data.summary.salesRefundsXof) -
      Number(beforeRefundYesterday.data.summary.salesRefundsXof),
    500,
  );
  assert.equal(
    Number(afterRefundYesterday.data.summary.netSalesXof) -
      Number(beforeRefundYesterday.data.summary.netSalesXof),
    -500,
  );
  assert.equal(
    Number(afterRefundYesterday.data.summary.collectedXof),
    Number(beforeRefundYesterday.data.summary.collectedXof),
  );
  const cashAfterRefund = Number(
    afterRefund.data.byMethod.find((x: { method: string }) => x.method === 'CASH')?.amountXof || 0,
  );
  assert.equal(cashAfterRefund - cashBeforeRefund, -500);
});
