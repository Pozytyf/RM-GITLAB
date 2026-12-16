import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import http from 'node:http';
import request from 'supertest';
import WebSocket from 'ws';
import { createExpressApp } from '../app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../db.ts';
import { setupWebSocketServer } from '../ws.ts';
import type { Express } from 'express';

describe('Customer QR journey (/api/public/qr & end-to-end table-menu-order-tracking)', () => {
  let app: Express;
  let ownerToken: string;
  let cashierToken: string;
  let kitchenToken: string;

  let createdTableId: string;
  let createdQrToken: string;
  let otherTableQrToken: string;
  let createdCategoryId: string;
  let createdBarCategoryId: string;
  let createdItemId: string;
  let createdBarItemId: string;
  let inactiveCategoryId: string;
  let inactiveCatItemId: string;
  let createdOptionIds: string[] = [];
  let createdBarOptionIds: string[] = [];
  let placedOrderId: string;
  let placedTrackingToken: string;
  let placedOrderSessionId: string;
  let initialQrSessionId: string;

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();

    // The seeded kitchen operator is explicitly assigned to KITCHEN only.
    const kitchenUser = await getKnex()('users')
      .select('id')
      .where({ email: 'cuisine@lesillage.ci' })
      .first() as { id: string } | undefined;
    expect(kitchenUser).toBeTruthy();
    await getKnex()('restaurant_members')
      .where({ user_id: kitchenUser!.id })
      .update({
        custom_permissions_json: JSON.stringify([
          'orders:read',
          'kitchen:read',
          'kitchen:write:KITCHEN',
          'menu:read',
          'stocks:read',
        ]),
      });

    const [ownerLogin, cashierLogin, kitchenLogin] = await Promise.all([
      request(app).post('/api/auth/login').send({
        email: 'proprietaire@lesillage.ci',
        password: 'RestoMax2026!',
      }),
      request(app).post('/api/auth/login').send({
        email: 'caisse@lesillage.ci',
        password: 'RestoMax2026!',
      }),
      request(app).post('/api/auth/login').send({
        email: 'cuisine@lesillage.ci',
        password: 'RestoMax2026!',
      }),
    ]);

    ownerToken = ownerLogin.body.token as string;
    cashierToken = cashierLogin.body.token as string;
    kitchenToken = kitchenLogin.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('links newly created table, active QR SVG image, and new menu items directly to customer QR menu', async () => {
    // 1. Create two tables
    const tblRes = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ zone: 'VIP Lagune', label: 'Table VIP 09', capacity: 6 });

    expect(tblRes.status).toBe(201);
    createdTableId = tblRes.body.id as string;
    createdQrToken = tblRes.body.qrToken as string;
    expect(createdQrToken).toBeTruthy();

    const persistedTableQr = await getKnex()('qr_codes')
      .where({
        token: createdQrToken,
        table_id: createdTableId,
        status: 'ACTIVE',
      })
      .first() as { id: string; restaurant_id: string } | undefined;
    expect(persistedTableQr).toBeTruthy();
    expect(persistedTableQr?.restaurant_id).toBeTruthy();

    const tbl2Res = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ zone: 'VIP Lagune', label: 'Table VIP 10', capacity: 4 });
    otherTableQrToken = tbl2Res.body.qrToken as string;

    // 2. Fetch QR SVG image with proxy headers
    const svgRes = await request(app)
      .get(`/api/public/qr-image/${encodeURIComponent(createdQrToken)}`)
      .set('X-Forwarded-Proto', 'https')
      .set('Host', 'restomax.example.ci');

    expect(svgRes.status).toBe(200);
    expect(svgRes.headers['content-type']).toContain('image/svg+xml');
    expect(svgRes.headers['cache-control']).toBe('no-store');
    const svgContent =
      svgRes.text ??
      (Buffer.isBuffer(svgRes.body)
        ? svgRes.body.toString('utf8')
        : String(svgRes.body));
    expect(svgContent).toContain('<svg');
    expect(svgContent).toMatch(/<path[^>]+d="[^"]{100,}"/);

    // 3. Unknown QR SVG returns 404
    const missingSvg = await request(app).get('/api/public/qr-image/unknown-qr-token');
    expect(missingSvg.status).toBe(404);

    // 4. Create active KITCHEN and BAR categories + items with options
    const catRes = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Spécialités Lagune', station: 'KITCHEN' });
    expect(catRes.status).toBe(201);
    createdCategoryId = catRes.body.category.id as string;

    const barCatRes = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Bar Lagune', station: 'BAR' });
    expect(barCatRes.status).toBe(201);
    createdBarCategoryId = barCatRes.body.category.id as string;

    const itemRes = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: createdCategoryId,
        name: 'Mérou Braisé Royal',
        description: 'Accompagné d’attiéké frais et alloco.',
        priceXof: 9500,
        options: [
          { label: 'Double alloco', priceDeltaXof: 1500 },
          { label: 'Sauce piment maison', priceDeltaXof: 0 },
        ],
      });
    expect(itemRes.status).toBe(201);
    createdItemId = itemRes.body.id as string;

    const barItemRes = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: createdBarCategoryId,
        name: 'Cocktail Lagune Passion',
        description: 'Jus de passion pressé, menthe fraîche et citron vert.',
        priceXof: 3500,
        options: [{ label: 'Glaçons pilés', priceDeltaXof: 0 }],
      });
    expect(barItemRes.status).toBe(201);
    createdBarItemId = barItemRes.body.id as string;

    // 5. Create an inactive category item and verify it does NOT leak to QR menu
    const inactiveCatRes = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Carte Privée Archive', station: 'KITCHEN' });
    inactiveCategoryId = inactiveCatRes.body.category.id as string;

    const hiddenItemRes = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: inactiveCategoryId,
        name: 'Plat Archivé',
        description: 'Ne doit pas apparaître',
        priceXof: 5000,
      });
    inactiveCatItemId = hiddenItemRes.body.id as string;

    await getKnex()('menu_categories')
      .where('id', inactiveCategoryId)
      .update({ active: 0 });

    // 6. Load QR customer menu context
    const menuRes = await request(app).get(
      `/api/public/qr/${encodeURIComponent(createdQrToken)}`,
    );
    expect(menuRes.status).toBe(200);
    expect(menuRes.body.sessionId).toBeTruthy();
    initialQrSessionId = menuRes.body.sessionId as string;
    expect(menuRes.body.table).toMatchObject({
      id: createdTableId,
      label: 'Table VIP 09',
      zone: 'VIP Lagune',
    });

    const catIds = (menuRes.body.categories as Array<{ id: string }>).map((c) => c.id);
    expect(catIds).toContain(createdCategoryId);
    expect(catIds).toContain(createdBarCategoryId);
    expect(catIds).not.toContain(inactiveCategoryId);

    const qrItems = menuRes.body.items as Array<{
      id: string;
      station: string;
      options: Array<{ id: string; label: string; priceDeltaXof: number }>;
    }>;
    const itemIds = qrItems.map((i) => i.id);
    expect(itemIds).toContain(createdItemId);
    expect(itemIds).toContain(createdBarItemId);
    expect(itemIds).not.toContain(inactiveCatItemId);

    const targetItem = qrItems.find((i) => i.id === createdItemId)!;
    const targetBarItem = qrItems.find((i) => i.id === createdBarItemId)!;
    expect(targetItem.station).toBe('KITCHEN');
    expect(targetBarItem.station).toBe('BAR');
    createdOptionIds = targetItem.options.map((o) => o.id);
    createdBarOptionIds = targetBarItem.options.map((o) => o.id);
    expect(createdOptionIds.length).toBe(2);
    expect(createdBarOptionIds.length).toBe(1);
  });

  it('rate limits repeated QR service calls from the same client', async () => {
    const responses = [];
    for (let i = 0; i < 6; i += 1) {
      responses.push(
        await request(app)
          .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/call`)
          .send({ callType: 'WAITER' }),
      );
    }
    expect(responses.slice(0, 5).every((response) => response.status === 201)).toBe(true);
    expect(responses[5].status).toBe(429);
  });

  it('rate limits QR loyalty enumeration and anonymous service-rating attempts', async () => {
    const loyaltyResponses = [];
    for (let i = 0; i < 8; i += 1) {
      loyaltyResponses.push(
        await request(app).get(
          `/api/public/qr/${encodeURIComponent(otherTableQrToken)}/loyalty?phone=2250700000000`,
        ),
      );
    }
    // Switching to another table QR must not reset the restaurant/IP bucket.
    loyaltyResponses.push(
      await request(app).get(
        `/api/public/qr/${encodeURIComponent(createdQrToken)}/loyalty?phone=2250700000000`,
      ),
    );
    expect(loyaltyResponses.slice(0, 8).every((response) => response.status !== 429)).toBe(true);
    expect(loyaltyResponses[8].status).toBe(429);

    const ratingResponses = [];
    for (let i = 0; i < 6; i += 1) {
      ratingResponses.push(
        await request(app)
          .post(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}/service-rating`)
          .send({ rating: 5 }),
      );
    }
    expect(ratingResponses.slice(0, 5).every((response) => response.status === 201)).toBe(true);
    expect(ratingResponses[5].status).toBe(429);
  });

  it('rejects unavailable/inactive-category items and enforces idempotency + server pricing on QR checkout', async () => {
    const qrCtx = await request(app).get(
      `/api/public/qr/${encodeURIComponent(createdQrToken)}`,
    );
    const sessionId = qrCtx.body.sessionId as string;

    // Reject item from inactive category
    const rejectedRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
      .send({
        sessionId,
        items: [{ menuItemId: inactiveCatItemId, quantity: 1 }],
      });
    expect(rejectedRes.status).toBe(400);

    // Reject invalid quantity (0)
    const badQtyRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
      .send({
        sessionId,
        items: [{ menuItemId: createdItemId, quantity: 0 }],
      });
    expect(badQtyRes.status).toBe(400);

    // Submit valid order combining KITCHEN + BAR items: (9500 + 1500) * 2 + 3500 * 1 = 25500 FCFA
    const idempotencyKey = `qr-test-idem-${Date.now()}`;
    const orderRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
      .send({
        sessionId,
        customerName: 'Aïcha Bamba',
        customerPhone: '2250700000000',
        notes: 'Servir chaud',
        idempotencyKey,
        items: [
          {
            menuItemId: createdItemId,
            optionIds: createdOptionIds,
            quantity: 2,
            notes: 'Bien grillé',
          },
          {
            menuItemId: createdBarItemId,
            optionIds: createdBarOptionIds,
            quantity: 1,
            notes: 'Bien frais',
          },
        ],
      });

    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.totalXof).toBe(25500);
    expect(orderRes.body.order.status).toBe('PENDING');
    placedOrderId = orderRes.body.order.id as string;
    placedTrackingToken = orderRes.body.order.trackingToken as string;
    placedOrderSessionId = sessionId;
    expect(typeof placedTrackingToken).toBe('string');

    // Retry with same idempotencyKey -> deduplicated (200)
    const retryRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
      .send({
        sessionId,
        customerName: 'Aïcha Bamba',
        customerPhone: '2250700000000',
        notes: 'Servir chaud',
        idempotencyKey,
        items: [
          { menuItemId: createdItemId, optionIds: createdOptionIds, quantity: 2, notes: 'Bien grillé' },
          { menuItemId: createdBarItemId, optionIds: createdBarOptionIds, quantity: 1, notes: 'Bien frais' },
        ],
      });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.deduplicated).toBe(true);
    expect(retryRes.body.order.id).toBe(placedOrderId);

    const conflictingReplay = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
      .send({
        sessionId,
        customerName: 'Aïcha Bamba',
        customerPhone: '2250700000000',
        notes: 'Servir chaud',
        idempotencyKey,
        items: [{ menuItemId: createdItemId, quantity: 1 }],
      });
    expect(conflictingReplay.status).toBe(409);

    // Table status switched to OCCUPIED automatically
    const tablesRes = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`);
    const tbl = (tablesRes.body.tables as Array<{ id: string; status: string }>).find(
      (t) => t.id === createdTableId,
    );
    expect(tbl?.status).toBe('OCCUPIED');
  });

  it('tracks QR order through kitchen preparation, delivery, and POS payment with live WebSocket updates', async () => {
    // Tracking without trackingToken must be rejected (403)
    const unauthTrack = await request(app).get(
      `/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`,
    );
    expect(unauthTrack.status).toBe(403);

    // Cannot track from a different table's QR token
    const crossTrack = await request(app)
      .get(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
      .set('X-Order-Tracking-Token', placedTrackingToken);
    expect(crossTrack.status).toBe(404);

    // Initial tracking & dual-station routing (KITCHEN + BAR)
    const track1 = await request(app)
      .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
      .set('X-Order-Tracking-Token', placedTrackingToken);
    expect(track1.status).toBe(200);
    expect(track1.body.order.status).toBe('PENDING');
    expect(track1.body.order.notes).toBe('Servir chaud');
    expect(track1.body.order.items.length).toBe(2);
    const kitchenLine = (track1.body.order.items as Array<Record<string, unknown>>).find(
      (i) => i.station === 'KITCHEN',
    );
    const barLine = (track1.body.order.items as Array<Record<string, unknown>>).find(
      (i) => i.station === 'BAR',
    );
    expect(kitchenLine).toBeTruthy();
    expect(barLine).toBeTruthy();
    expect(kitchenLine?.prep_status).toBe('PENDING');
    expect(barLine?.prep_status).toBe('PENDING');
    expect(kitchenLine?.options_summary).toContain('Double alloco');
    expect(kitchenLine?.notes).toBe('Bien grillé');

    // Verify order appears in Restaurant Orders/KDS API with both KITCHEN and BAR lines
    const kdsOrdersRes = await request(app)
      .get('/api/restaurant/orders')
      .set('Authorization', `Bearer ${kitchenToken}`);
    expect(kdsOrdersRes.status).toBe(200);
    const kdsOrder = (
      kdsOrdersRes.body.orders as Array<{
        id: string;
        totalXof: number;
        paidXof: number;
        customerPhone: string;
        items: Array<{
          station: string;
          name: string;
          unitPriceXof: number;
          lineTotalXof: number;
        }>;
      }>
    ).find((o) => o.id === placedOrderId);
    expect(kdsOrder).toBeTruthy();
    expect(kdsOrder?.items.map((i) => i.station).sort()).toEqual(['KITCHEN']);
    expect(kdsOrder?.customerPhone).toBe('');
    expect(kdsOrder?.totalXof).toBe(0);
    expect(kdsOrder?.paidXof).toBe(0);
    expect(kdsOrder?.items.every((item) => item.unitPriceXof === 0 && item.lineTotalXof === 0)).toBe(true);

    const cashierOrdersRes = await request(app)
      .get('/api/restaurant/orders')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashierOrdersRes.status).toBe(200);
    const cashierOrder = (
      cashierOrdersRes.body.orders as Array<{
        id: string;
        totalXof: number;
        customerPhone: string;
      }>
    ).find((order) => order.id === placedOrderId);
    expect(cashierOrder?.totalXof).toBeGreaterThan(0);
    expect(cashierOrder?.customerPhone).toBeTruthy();

    const kitchenPhoneSearch = await request(app)
      .get('/api/restaurant/orders?search=2250700000000')
      .set('Authorization', `Bearer ${kitchenToken}`);
    expect(kitchenPhoneSearch.status).toBe(200);
    expect(
      kitchenPhoneSearch.body.orders.some(
        (order: { id: string }) => order.id === placedOrderId,
      ),
    ).toBe(false);

    // Attach temporary HTTP + WebSocket server to verify automatic live push on order room
    const srv = http.createServer(app);
    setupWebSocketServer(srv);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as { port: number };

    const unauthWsCode = await new Promise<number>((resolve) => {
      const badWs = new WebSocket(
        `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${placedOrderId}`)}`,
      );
      badWs.on('close', (code) => resolve(code));
      badWs.on('error', () => resolve(1006));
    });
    expect(unauthWsCode).toBe(1008);

    const trackingToken = track1.body.order.trackingToken as string;
    expect(typeof trackingToken).toBe('string');

    const receivedEvents: Array<{ type: string; payload?: { status?: string } }> = [];
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?room=${encodeURIComponent(`order:${placedOrderId}`)}`,
    );
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token: trackingToken }));
        resolve();
      });
      ws.on('error', (err) => reject(err));
    });
    ws.on('message', (raw) => {
      try {
        receivedEvents.push(JSON.parse(String(raw)));
      } catch {
        // ignore
      }
    });

    try {
      // Kitchen may advance preparation, but cannot cancel or collect payment.
      const deniedKitchenCancel = await request(app)
        .patch(`/api/restaurant/orders/${placedOrderId}/status`)
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ status: 'CANCELLED' });
      expect(deniedKitchenCancel.status).toBe(403);

      const deniedKitchenPayment = await request(app)
        .post(`/api/restaurant/orders/${placedOrderId}/pay`)
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ method: 'CASH', amountXof: 25500 });
      expect(deniedKitchenPayment.status).toBe(403);

      // Kitchen can advance only its own line; the BAR line is rejected.
      const deniedOtherStation = await request(app)
        .patch(`/api/restaurant/orders/${placedOrderId}/items/${String(barLine!.id)}/prep-status`)
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ prepStatus: 'PREPARING' });
      expect(deniedOtherStation.status).toBe(403);

      const kitchenItemId = String(kitchenLine!.id);
      const barItemId = String(barLine!.id);

      // The kitchen starts first while the bar can independently finish its drink.
      const kitchenStarted = await request(app)
        .patch(`/api/restaurant/orders/${placedOrderId}/items/${kitchenItemId}/prep-status`)
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ prepStatus: 'PREPARING' });
      expect(kitchenStarted.status).toBe(200);
      for (const prepStatus of ['PREPARING', 'READY', 'SERVED'] as const) {
        const upd = await request(app)
          .patch(`/api/restaurant/orders/${placedOrderId}/items/${barItemId}/prep-status`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ prepStatus });
        expect(upd.status).toBe(200);
      }

      // Record a partial POS payment in test mode before the customer adds
      // another item. The later invoice update must preserve this paid amount.
      const partialPayment = await request(app)
        .post(`/api/restaurant/orders/${placedOrderId}/pay`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ amountXof: 5000, method: 'CASH' });
      expect(partialPayment.status).toBe(201);
      expect(partialPayment.body.payment.fullyPaid).toBe(false);

      // A second drink is added while the kitchen is still preparing. It must
      // append to the same order, refresh the invoice and create a fresh BAR line.
      const addDrinkKey = `qr-addition-${Date.now()}`;
      const addDrinkPayload = {
        sessionId: placedOrderSessionId,
        idempotencyKey: addDrinkKey,
        items: [{ menuItemId: createdBarItemId, optionIds: createdBarOptionIds, quantity: 1, notes: 'Deuxième boisson' }],
      };
      const addDrink = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
        .send(addDrinkPayload);
      expect(addDrink.status).toBe(201);
      expect(addDrink.body.order.id).toBe(placedOrderId);
      expect(addDrink.body.order.totalXof).toBe(29000);
      const afterAddition = await request(app)
        .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
        .set('X-Order-Tracking-Token', placedTrackingToken);
      expect(afterAddition.status).toBe(200);
      expect(afterAddition.body.order.items).toHaveLength(3);
      const addedBarLine = (afterAddition.body.order.items as Array<{ id: string; station: string; prep_status: string; notes: string }>).find((line) => line.notes === 'Deuxième boisson');
      const firstBarNow = (afterAddition.body.order.items as Array<{ id: string; prep_status: string }>).find((line) => line.id === barItemId);
      const kitchenNow = (afterAddition.body.order.items as Array<{ id: string; prep_status: string }>).find((line) => line.id === kitchenItemId);
      expect(addedBarLine).toMatchObject({ station: 'BAR', prep_status: 'PENDING' });
      expect(firstBarNow?.prep_status).toBe('SERVED');
      expect(kitchenNow?.prep_status).toBe('PREPARING');
      expect(afterAddition.body.order.status).toBe('PENDING');
      expect(afterAddition.body.order.paidXof).toBe(5000);

      const addDrinkRetry = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
        .send(addDrinkPayload);
      expect(addDrinkRetry.status).toBe(200);
      expect(addDrinkRetry.body.deduplicated).toBe(true);
      const afterAdditionRetry = await request(app)
        .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
        .set('X-Order-Tracking-Token', placedTrackingToken);
      expect(afterAdditionRetry.body.order.items).toHaveLength(3);
      expect(afterAdditionRetry.body.order.totalXof).toBe(29000);

      // Kitchen continues its own line; the new drink remains pending until BAR acts.
      for (const prepStatus of ['READY', 'SERVED'] as const) {
        const upd = await request(app)
          .patch(`/api/restaurant/orders/${placedOrderId}/items/${kitchenItemId}/prep-status`)
          .set('Authorization', `Bearer ${kitchenToken}`)
          .send({ prepStatus });
        expect(upd.status).toBe(200);
      }
      const newBarItemId = String(addedBarLine!.id);
      for (const prepStatus of ['PREPARING', 'READY', 'SERVED'] as const) {
        const upd = await request(app)
          .patch(`/api/restaurant/orders/${placedOrderId}/items/${newBarItemId}/prep-status`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ prepStatus });
        expect(upd.status).toBe(200);
      }
      const fullyServed = await request(app)
        .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
        .set('X-Order-Tracking-Token', placedTrackingToken);
      expect(fullyServed.body.order.status).toBe('SERVED');
      expect(fullyServed.body.order.totalXof).toBe(29000);

      // A served line cannot move backwards.
      const rejectedRollback = await request(app)
        .patch(`/api/restaurant/orders/${placedOrderId}/items/${kitchenItemId}/prep-status`)
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ prepStatus: 'READY' });
      expect(rejectedRollback.status).toBe(409);

      const cashRequestKey = `qr-cash-${placedOrderId}`;
      const cashRequest = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}/pay`)
        .set('X-Order-Tracking-Token', placedTrackingToken)
        .send({ method: 'CASH', amountXof: 24000, idempotencyKey: cashRequestKey });
      expect(cashRequest.status).toBe(201);
      expect(cashRequest.body.cashPaymentRequested).toBe(true);
      expect(cashRequest.body.requiresConfirmation).toBe(true);
      expect(cashRequest.body.payment).toMatchObject({ method: 'CASH', status: 'PENDING' });
      const conflictingCashRetry = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}/pay`)
        .set('X-Order-Tracking-Token', placedTrackingToken)
        .send({ method: 'CASH', amountXof: 20500, idempotencyKey: cashRequestKey });
      expect(conflictingCashRetry.status).toBe(409);
      const cashRequestRetry = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}/pay`)
        .set('X-Order-Tracking-Token', placedTrackingToken)
        .send({ method: 'CASH', amountXof: 24000, idempotencyKey: cashRequestKey });
      expect(cashRequestRetry.status).toBe(200);
      expect(cashRequestRetry.body.deduplicated).toBe(true);
      const stillUnpaid = await request(app)
        .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
        .set('X-Order-Tracking-Token', placedTrackingToken);
      expect(stillUnpaid.body.order.status).toBe('SERVED');
      expect(stillUnpaid.body.order.paidXof).toBe(5000);
      expect(stillUnpaid.body.order.totalXof).toBe(29000);

      const payRes = await request(app)
        .post(`/api/restaurant/orders/${placedOrderId}/pay`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ amountXof: 24000, method: 'ORANGE_MONEY' });
      expect(payRes.status).toBe(201);
      expect(payRes.body.payment.fullyPaid).toBe(true);

      const trackPaid = await request(app)
        .get(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders/${encodeURIComponent(placedOrderId)}`)
        .set('X-Order-Tracking-Token', placedTrackingToken);
      expect(trackPaid.status).toBe(200);
      expect(trackPaid.body.order.status).toBe('PAID');
      expect(trackPaid.body.order.paidXof).toBe(29000);

      // A paid ticket cannot be reopened by an old QR table session.
      const rejectedAfterSettlement = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
        .send({
          sessionId: placedOrderSessionId,
          items: [{ menuItemId: createdItemId, quantity: 1 }],
        });
      expect(rejectedAfterSettlement.status).toBe(409);

      // Parallel submissions from the SAME QR session serialize on the table row
      // and converge on one active ticket; a different session cannot append (403).
      const [parallelContextA, parallelContextB] = await Promise.all([
        request(app).get(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}`),
        request(app).get(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}`),
      ]);
      expect(parallelContextA.status).toBe(200);
      expect(parallelContextB.status).toBe(200);
      const [parallelA, parallelB] = await Promise.all([
        request(app)
          .post(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}/orders`)
          .send({
            sessionId: parallelContextA.body.sessionId,
            idempotencyKey: `qr-parallel-a-${Date.now()}`,
            items: [{ menuItemId: createdItemId, quantity: 1 }],
          }),
        request(app)
          .post(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}/orders`)
          .send({
            sessionId: parallelContextA.body.sessionId,
            idempotencyKey: `qr-parallel-b-${Date.now()}`,
            items: [{ menuItemId: createdBarItemId, quantity: 1 }],
          }),
      ]);
      expect(parallelA.status).toBe(201);
      expect(parallelB.status).toBe(201);
      expect(parallelA.body.order.id).toBe(parallelB.body.order.id);
      const parallelOrderId = String(parallelA.body.order.id);

      const otherSessionHijack = await request(app)
        .post(`/api/public/qr/${encodeURIComponent(otherTableQrToken)}/orders`)
        .send({
          sessionId: parallelContextB.body.sessionId,
          idempotencyKey: `qr-parallel-hijack-${Date.now()}`,
          items: [{ menuItemId: createdItemId, quantity: 1 }],
        });
      expect(otherSessionHijack.status).toBe(403);
      const parallelOrderCount = await getKnex()('orders')
        .where({ id: parallelOrderId, order_type: 'QR_TABLE' })
        .count('* as count')
        .first() as { count: string | number };
      const parallelLines = await getKnex()('order_items')
        .where({ order_id: parallelOrderId })
        .select('id', 'station');
      expect(Number(parallelOrderCount.count)).toBe(1);
      expect(parallelLines).toHaveLength(2);
      expect(parallelLines.map((line: { station: string }) => line.station).sort()).toEqual(['BAR', 'KITCHEN']);

      const cleanupParallelOrder = await request(app)
        .patch(`/api/restaurant/orders/${parallelOrderId}/status`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ status: 'CANCELLED' });
      expect(cleanupParallelOrder.status).toBe(200);

      const closedCashRequest = await getKnex()('payments')
        .where({ id: cashRequest.body.payment.id })
        .first() as { status: string } | undefined;
      expect(closedCashRequest?.status).toBe('CANCELLED');

      // Verify table returned to AVAILABLE after full settlement
      const tablesAfterPay = await request(app)
        .get('/api/restaurant/tables')
        .set('Authorization', `Bearer ${ownerToken}`);
      const freedTbl = (
        tablesAfterPay.body.tables as Array<{ id: string; status: string }>
      ).find((t) => t.id === createdTableId);
      expect(freedTbl?.status).toBe('AVAILABLE');

      // Allow WebSocket messages to flush
      await new Promise((r) => setTimeout(r, 100));
      const pushedStatuses = receivedEvents
        .filter((e) => e.type === 'order:updated')
        .map((e) => e.payload?.status);
      expect(pushedStatuses).toContain('IN_PREPARATION');
      expect(pushedStatuses).toContain('READY');
      expect(pushedStatuses).toContain('SERVED');
      expect(pushedStatuses[pushedStatuses.length - 1]).toBe('PAID');
    } finally {
      ws.close();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('immediately revokes old QR token and SVG image when regenerated, and activates new token', async () => {
    const regenRes = await request(app)
      .post(`/api/restaurant/tables/${createdTableId}/qr-regenerate`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(regenRes.status).toBe(200);
    const newToken = regenRes.body.token as string;
    expect(newToken).not.toBe(createdQrToken);

    const [oldMenu, oldSvg, oldOrder] = await Promise.all([
      request(app).get(`/api/public/qr/${encodeURIComponent(createdQrToken)}`),
      request(app).get(`/api/public/qr-image/${encodeURIComponent(createdQrToken)}`),
      request(app)
        .post(`/api/public/qr/${encodeURIComponent(createdQrToken)}/orders`)
        .send({ sessionId: initialQrSessionId, items: [{ menuItemId: createdItemId, quantity: 1 }] }),
    ]);

    expect(oldMenu.status).toBe(410);
    expect(oldSvg.status).toBe(410);
    expect(oldOrder.status).toBe(410);

    const newMenu = await request(app).get(
      `/api/public/qr/${encodeURIComponent(newToken)}`,
    );
    expect(newMenu.status).toBe(200);
    expect(newMenu.body.table.id).toBe(createdTableId);

    // A session from a revoked QR must not be reusable with the replacement
    // token, even though both QR codes point to the same table.
    const staleSessionCheckout = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(newToken)}/orders`)
      .send({
        sessionId: initialQrSessionId,
        items: [{ menuItemId: createdItemId, quantity: 1 }],
      });
    expect(staleSessionCheckout.status).toBe(403);
  });
  it('expires QR table sessions and rejects new work after QR revocation', async () => {
    const table = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ zone: 'Test expiration', label: 'Table session expiry', capacity: 4 });
    expect(table.status).toBe(201);
    const token = table.body.qrToken as string;

    const menu = await request(app).get(`/api/public/qr/${encodeURIComponent(token)}`);
    expect(menu.status).toBe(200);
    const expiredSessionId = String(menu.body.sessionId);

    await getKnex()('qr_table_sessions')
      .where({ id: expiredSessionId })
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() });

    const expiredOrder = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(token)}/orders`)
      .send({
        sessionId: expiredSessionId,
        items: [{ menuItemId: createdItemId, quantity: 1 }],
      });
    expect(expiredOrder.status).toBe(403);

    const freshMenu = await request(app).get(`/api/public/qr/${encodeURIComponent(token)}`);
    expect(freshMenu.status).toBe(200);
    const freshSessionId = String(freshMenu.body.sessionId);

    await getKnex()('qr_codes')
      .where({ token })
      .update({ status: 'REVOKED' });

    const revokedMenu = await request(app).get(`/api/public/qr/${encodeURIComponent(token)}`);
    expect(revokedMenu.status).toBe(410);

    const revokedOrder = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(token)}/orders`)
      .send({
        sessionId: freshSessionId,
        items: [{ menuItemId: createdItemId, quantity: 1 }],
      });
    expect(revokedOrder.status).toBe(410);
  });

  it('hides menu cost and recipe details from cashier and kitchen read-only roles', async () => {
    const stock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Ingrédient confidentiel',
        unit: 'kg',
        stockSection: 'KITCHEN',
        quantity: 5,
        minThreshold: 1,
        unitCostXof: 3000,
        supplierName: 'Fournisseur confidentiel',
      });
    expect(stock.status).toBe(201);

    const itemUpdate = await request(app)
      .patch(`/api/restaurant/menu/items/${createdItemId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ costPriceXof: 4500 });
    expect(itemUpdate.status).toBe(200);

    const recipe = await request(app)
      .put(`/api/restaurant/menu/items/${createdItemId}/recipe`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        lines: [{ stockId: stock.body.id, quantityPerUnit: 0.15, recipeUnit: 'kg' }],
      });
    expect(recipe.status).toBe(200);

    const ownerMenu = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const ownerItem = ownerMenu.body.items.find((item: { id: string }) => item.id === createdItemId);
    // Recipe cost is derived from 0.15 kg × 3,000 XOF/kg = 450 XOF per portion.
    expect(ownerItem.costPriceXof).toBe(450);
    expect(ownerItem.recipeLines).toHaveLength(1);

    for (const token of [cashierToken, kitchenToken]) {
      const readOnlyMenu = await request(app)
        .get('/api/restaurant/menu')
        .set('Authorization', `Bearer ${token}`);
      expect(readOnlyMenu.status).toBe(200);
      const item = readOnlyMenu.body.items.find((row: { id: string }) => row.id === createdItemId);
      expect(item.costPriceXof).toBe(0);
      expect(item.recipeLines).toEqual([]);
    }

    const deniedRecipes = await request(app)
      .get('/api/restaurant/recipes')
      .set('Authorization', `Bearer ${kitchenToken}`);
    expect(deniedRecipes.status).toBe(403);
  });

  it('rate limits public storefront loyalty lookups per restaurant and client IP', async () => {
    const responses = [];
    for (let i = 0; i < 8; i += 1) {
      responses.push(
        await request(app).get(
          '/api/public/store/le-sillage-lagune/loyalty?phone=2250700000000',
        ),
      );
    }
    expect(responses.every((response) => response.status !== 429)).toBe(true);

    const blocked = await request(app).get(
      '/api/public/store/le-sillage-lagune/loyalty?phone=2250700000000',
    );
    expect(blocked.status).toBe(429);
  });


  it('rejects reuse of a public reservation idempotency key with a different payload', async () => {
    const owner = await getKnex()('users')
      .select('id')
      .where({ email: 'proprietaire@lesillage.ci' })
      .first() as { id: string } | undefined;
    expect(owner).toBeTruthy();
    const membership = await getKnex()('restaurant_members')
      .select('restaurant_id')
      .where({ user_id: owner!.id })
      .first() as { restaurant_id: string } | undefined;
    expect(membership).toBeTruthy();

    const restaurant = await getKnex()('restaurants')
      .select('id', 'slug')
      .where({ id: membership!.restaurant_id })
      .first() as { id: string; slug: string } | undefined;
    expect(restaurant).toBeTruthy();
    await getKnex()('restaurants')
      .where({ id: restaurant!.id })
      .update({ reservation_enabled: 1, reservation_deposit_xof: 0 });

    const idempotencyKey = `public-reservation-idem-${Date.now()}`;
    const payload = {
      slug: restaurant!.slug,
      idempotencyKey,
      customerName: 'Aïcha Bamba',
      customerPhone: '+2250700000000',
      customerEmail: 'aicha@example.ci',
      partySize: 3,
      reservedAt: new Date(Date.now() + 48 * 60 * 60_000).toISOString(),
      notes: 'Près de la fenêtre',
      acceptedConditions: true,
    };

    const first = await request(app).post('/api/public/reservations').send(payload);
    expect(first.status).toBe(201);
    expect(first.body.ok).toBe(true);

    const sameReplay = await request(app).post('/api/public/reservations').send(payload);
    expect(sameReplay.status).toBe(200);
    expect(sameReplay.body.deduplicated).toBe(true);

    const conflictingReplay = await request(app)
      .post('/api/public/reservations')
      .send({ ...payload, partySize: 4 });
    expect(conflictingReplay.status).toBe(409);

    const rows = await getKnex()('reservations')
      .where({ restaurant_id: restaurant!.id, idempotency_key: idempotencyKey });
    expect(rows).toHaveLength(1);
    expect(rows[0].party_size).toBe(3);
  });
});
