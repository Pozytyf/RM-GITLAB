import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';

async function setupChantier4Fixture(app: ReturnType<typeof createExpressApp>) {
  const reg = await request(app)
    .post('/api/auth/register-restaurant')
    .send({
      restaurantName: 'Maquis Concurrence',
      city: 'Abidjan',
      ownerName: 'Sékou Touré',
      email: `sekou.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@maquis.ci`,
      password: 'Password123!',
      planCode: 'ESSENTIEL',
    });
  assert.equal(reg.status, 201);
  const token = reg.body.token as string;
  const restaurantId = reg.body.user.restaurantId as string;

  const menuRes = await request(app)
    .get('/api/restaurant/menu')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(menuRes.status, 200);
  const categoryId = menuRes.body.categories[0].id as string;

  const itemRes = await request(app)
    .post('/api/restaurant/menu/items')
    .set('Authorization', `Bearer ${token}`)
    .send({
      categoryId,
      name: 'Garba Thon',
      priceXof: 2500,
      available: true,
    });
  assert.equal(itemRes.status, 201);
  const itemId = itemRes.body.id as string;

  const tablesRes = await request(app)
    .get('/api/restaurant/tables')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(tablesRes.status, 200);
  let tables = tablesRes.body.tables as Array<{ id: string; label: string; qrToken: string }>;
  while (tables.length < 2) {
    const tCreate = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${token}`)
      .send({ zone: 'Terrasse', label: `T-${tables.length + 1}`, capacity: 4 });
    assert.equal(tCreate.status, 201);
    const tReload = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${token}`);
    tables = tReload.body.tables;
  }

  return {
    token,
    restaurantId,
    itemId,
    tableA: tables[0],
    tableB: tables[1],
  };
}

test('1. Parallel POS & QR order creation yields unique sequential CMD-* numbers and respects concurrent idempotency', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId } =
      await setupChantier4Fixture(app);

    for (let i = 0; i < 2; i++) {
      const extraTable = await request(app)
        .post('/api/restaurant/tables')
        .set('Authorization', `Bearer ${token}`)
        .send({ zone: 'Terrasse', label: `T-Extra-${i + 1}`, capacity: 4 });
      assert.equal(extraTable.status, 201);
    }
    const allTablesRes = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(allTablesRes.status, 200);
    const qrTables = allTablesRes.body.tables as Array<{ id: string; qrToken: string }>;
    assert.ok(qrTables.length >= 4);
    const qrSessions = await Promise.all(
      qrTables.slice(0, 4).map(async (t) => {
        const res = await request(app).get(`/api/public/qr/${encodeURIComponent(t.qrToken)}`);
        assert.equal(res.status, 200);
        return res.body.sessionId as string;
      }),
    );

    const parallelReqs = Array.from({ length: 8 }, (_, idx) =>
      idx % 2 === 0
        ? request(app)
            .post('/api/restaurant/orders')
            .set('Authorization', `Bearer ${token}`)
            .send({
              orderType: 'TAKEAWAY',
              customerName: `Client POS ${idx}`,
              items: [{ menuItemId: itemId, quantity: 1 }],
            })
        : request(app)
            .post(`/api/public/qr/${encodeURIComponent(qrTables[Math.floor(idx / 2)].qrToken)}/orders`)
            .send({
              sessionId: qrSessions[Math.floor(idx / 2)],
              customerName: `Client QR ${idx}`,
              items: [{ menuItemId: itemId, quantity: 1 }],
            }),
    );

    const responses = await Promise.all(parallelReqs);
    for (const res of responses) {
      assert.equal(res.status, 201);
    }

    const orderNumbers = responses.map((r) => String(r.body.order.orderNumber));
    const uniqueNumbers = new Set(orderNumbers);
    assert.equal(uniqueNumbers.size, 8);

    const counterRow = (await getKnex()('restaurant_counters')
      .where('restaurant_id', restaurantId)
      .first()) as { order_seq: number };
    assert.equal(Number(counterRow.order_seq), 1008);

    // Concurrent idempotent POS & QR retries with identical key must create only 1 order
    const [idemA, idemB] = await Promise.all([
      request(app)
        .post('/api/restaurant/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: itemId, quantity: 2 }],
          idempotencyKey: 'idem-pos-concurrent-1',
        }),
      request(app)
        .post('/api/restaurant/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          orderType: 'TAKEAWAY',
          items: [{ menuItemId: itemId, quantity: 2 }],
          idempotencyKey: 'idem-pos-concurrent-1',
        }),
    ]);
    assert.ok([200, 201].includes(idemA.status));
    assert.ok([200, 201].includes(idemB.status));
    const countSame = (await getKnex()('orders')
      .where({ restaurant_id: restaurantId, idempotency_key: 'idem-pos-concurrent-1' })
      .count<{ c: number | string }>('* as c')
      .first());
    assert.equal(Number(countSame?.c || 0), 1);
  } finally {
    await closeDatabase();
  }
});

test('2. Table stays OCCUPIED while another active order remains on the table and frees only when all are settled or cancelled', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, itemId, tableA } = await setupChantier4Fixture(app);

    const ord1 = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: tableA.id,
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(ord1.status, 201);

    const ord2 = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: tableA.id,
        items: [{ menuItemId: itemId, quantity: 2 }],
      });
    assert.equal(ord2.status, 201);

    // Paying ord1 completely must NOT free tableA while ord2 is still active
    const pay1 = await request(app)
      .post(`/api/restaurant/orders/${ord1.body.order.id}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'CASH', amountXof: 2500 });
    assert.equal(pay1.status, 201);

    const tblMid = (await getKnex()('dining_tables')
      .select('status')
      .where('id', tableA.id)
      .first()) as { status: string };
    assert.equal(tblMid.status, 'OCCUPIED');

    // Cannot cancel an already PAID order (409)
    const cancelPaid = await request(app)
      .patch(`/api/restaurant/orders/${ord1.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });
    assert.equal(cancelPaid.status, 409);

    // Order status transitions are forward-only: READY cannot move back to preparation.
    const markReady = await request(app)
      .patch(`/api/restaurant/orders/${ord2.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'READY' });
    assert.equal(markReady.status, 200);

    const moveBackwards = await request(app)
      .patch(`/api/restaurant/orders/${ord2.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'IN_PREPARATION' });
    assert.equal(moveBackwards.status, 409);

    // Cancelling ord2 (now zero active orders remain) releases tableA -> AVAILABLE
    const cancel2 = await request(app)
      .patch(`/api/restaurant/orders/${ord2.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'CANCELLED' });
    assert.equal(cancel2.status, 200);

    const tblEnd = (await getKnex()('dining_tables')
      .select('status')
      .where('id', tableA.id)
      .first()) as { status: string };
    assert.equal(tblEnd.status, 'AVAILABLE');

    // Cannot reactivate a cancelled order (409)
    const reopen = await request(app)
      .patch(`/api/restaurant/orders/${ord2.body.order.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'PENDING' });
    assert.equal(reopen.status, 409);
  } finally {
    await closeDatabase();
  }
});

test('2b. A table with an active order cannot be manually freed or reserved', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, itemId, tableA } = await setupChantier4Fixture(app);
    const order = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: tableA.id,
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(order.status, 201);

    for (const status of ['AVAILABLE', 'RESERVED']) {
      const update = await request(app)
        .patch(`/api/restaurant/tables/${tableA.id}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status });
      assert.equal(update.status, 409);
    }

    const stored = await getKnex()('dining_tables')
      .select('status')
      .where({ id: tableA.id })
      .first() as { status: string };
    assert.equal(stored.status, 'OCCUPIED');
  } finally {
    await closeDatabase();
  }
});

test('3. Table transfer conflicts on busy target, merge consolidates totals, and register prevents concurrent double-open', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId, tableA, tableB } =
      await setupChantier4Fixture(app);

    const oA = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: tableA.id,
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(oA.status, 201);

    const oB = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: tableB.id,
        items: [{ menuItemId: itemId, quantity: 2 }],
      });
    assert.equal(oB.status, 201);

    // Transfer from A -> B fails 409 when B already has an active order
    const xferBusy = await request(app)
      .post(`/api/restaurant/tables/${tableA.id}/transfer`)
      .set('Authorization', `Bearer ${token}`)
      .send({ targetTableId: tableB.id });
    assert.equal(xferBusy.status, 409);

    // Merge A into B combines items & totals on table B and frees table A
    const mergeRes = await request(app)
      .post(`/api/restaurant/tables/${tableB.id}/merge`)
      .set('Authorization', `Bearer ${token}`)
      .send({ sourceTableId: tableA.id });
    assert.equal(mergeRes.status, 200);

    const tblA = (await getKnex()('dining_tables')
      .select('status')
      .where('id', tableA.id)
      .first()) as { status: string };
    assert.equal(tblA.status, 'AVAILABLE');

    const mergedOrder = (await getKnex()('orders')
      .where('id', oB.body.order.id)
      .first()) as { total_xof: number };
    assert.equal(Number(mergedOrder.total_xof), 7500);

    // Concurrent double open register -> one 201 and one 409
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/restaurant/pos/register/open')
        .set('Authorization', `Bearer ${token}`)
        .send({ openingFloatXof: 10000 }),
      request(app)
        .post('/api/restaurant/pos/register/open')
        .set('Authorization', `Bearer ${token}`)
        .send({ openingFloatXof: 10000 }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [201, 409]);

    // Close register 1 -> Z-YYYYMMDD-001, open & close register 2 -> Z-YYYYMMDD-002
    const c1 = await request(app)
      .post('/api/restaurant/pos/register/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ countedCashXof: 10000, countedMobileXof: 0, countedCardXof: 0 });
    assert.equal(c1.status, 200);
    assert.match(String(c1.body.report.zNumber), /^Z-\d{8}-001$/);

    const open2 = await request(app)
      .post('/api/restaurant/pos/register/open')
      .set('Authorization', `Bearer ${token}`)
      .send({ openingFloatXof: 5000 });
    assert.equal(open2.status, 201);

    const c2 = await request(app)
      .post('/api/restaurant/pos/register/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ countedCashXof: 5000, countedMobileXof: 0, countedCardXof: 0 });
    assert.equal(c2.status, 200);
    assert.match(String(c2.body.report.zNumber), /^Z-\d{8}-002$/);

    const openCount = (await getKnex()('cash_register_sessions')
      .where({ restaurant_id: restaurantId, status: 'OPEN' })
      .count<{ c: number | string }>('* as c')
      .first());
    assert.equal(Number(openCount?.c || 0), 0);
  } finally {
    await closeDatabase();
  }
});

test('4. Server-side pagination, filtering, sorting & tenant-scoped audit logs work on orders, payments, and audit-logs', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, itemId } = await setupChantier4Fixture(app);

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/api/restaurant/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          orderType: i <= 3 ? 'TAKEAWAY' : 'DELIVERY',
          customerName: i === 3 ? 'Koffi Spécial' : `Client ${i}`,
          items: [{ menuItemId: itemId, quantity: i }],
        });
      assert.equal(res.status, 201);
      if (i <= 2) {
        const pay = await request(app)
          .post(`/api/restaurant/orders/${res.body.order.id}/pay`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            method: i === 1 ? 'CASH' : 'WAVE',
            amountXof: 2500 * i,
          });
        assert.equal(pay.status, 201);
      }
    }

    // Orders pagination: page 2, limit 2 sorted by totalXof desc
    const page2 = await request(app)
      .get('/api/restaurant/orders?page=2&limit=2&sortBy=totalXof&sortDir=desc')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(page2.status, 200);
    assert.equal(page2.body.orders.length, 2);
    assert.equal(page2.body.pagination.total, 5);
    assert.equal(page2.body.pagination.page, 2);
    assert.equal(page2.body.pagination.totalPages, 3);
    assert.ok(page2.body.orders[0].totalXof >= page2.body.orders[1].totalXof);

    // Search filter by customerName
    const searchOrders = await request(app)
      .get('/api/restaurant/orders?search=Koffi')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(searchOrders.status, 200);
    assert.equal(searchOrders.body.orders.length, 1);
    assert.equal(searchOrders.body.orders[0].customerName, 'Koffi Spécial');

    // Payments filtering by method=WAVE & pagination
    const wavePayments = await request(app)
      .get('/api/restaurant/payments?method=WAVE&page=1&limit=1')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(wavePayments.status, 200);
    assert.equal(wavePayments.body.payments.length, 1);
    assert.equal(wavePayments.body.payments[0].method, 'WAVE');
    assert.equal(wavePayments.body.pagination.total, 1);

    // Tenant-scoped audit logs
    const auditRes = await request(app)
      .get('/api/restaurant/audit-logs?action=PAYMENT_RECORDED&page=1&limit=10')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.body.logs.length, 2);
    assert.equal(auditRes.body.pagination.total, 2);
  } finally {
    await closeDatabase();
  }
});


test('5. Replaying a mixed POS payment returns every part and rejects reuse on another order', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId } = await setupChantier4Fixture(app);

    const orderRes = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.order.id as string;
    const idempotencyKey = 'idem-pos-mixed-replay-1';
    const paymentPayload = {
      payments: [
        { method: 'WAVE', amountXof: 1000 },
        { method: 'CASH', amountXof: 1500 },
      ],
      idempotencyKey,
    };

    const first = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send(paymentPayload);
    assert.equal(first.status, 201);
    assert.equal(first.body.payments.length, 2);
    assert.equal(first.body.payments.reduce((sum: number, p: { amountXof: number }) => sum + p.amountXof, 0), 2500);

    const replay = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send(paymentPayload);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.deduplicated, true);
    assert.equal(replay.body.payments.length, 2);
    assert.deepEqual(
      replay.body.payments.map((p: { reference: string; amountXof: number; method: string }) => ({
        reference: p.reference,
        amountXof: p.amountXof,
        method: p.method,
      })),
      first.body.payments.map((p: { reference: string; amountXof: number; method: string }) => ({
        reference: p.reference,
        amountXof: p.amountXof,
        method: p.method,
      })),
    );

    const secondOrder = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(secondOrder.status, 201);

    const reusedKey = await request(app)
      .post(`/api/restaurant/orders/${secondOrder.body.order.id}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send(paymentPayload);
    assert.equal(reusedKey.status, 409);

    const changedShapeReplay = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'CASH', amountXof: 2500, idempotencyKey });
    assert.equal(changedShapeReplay.status, 409);

    const storedParts = await getKnex()('payments')
      .where({ restaurant_id: restaurantId, order_id: orderId })
      .whereIn('idempotency_key', [`${idempotencyKey}#0`, `${idempotencyKey}#1`]);
    assert.equal(storedParts.length, 2);
  } finally {
    await closeDatabase();
  }
});
