import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('Standalone QR creation and deferred table assignment', () => {
  let app: Express;
  let ownerToken: string;
  let otherOwnerToken: string;
  let cashierToken: string;
  let managerToken: string;
  let waiterToken: string;
  let qrId: string;
  let qrToken: string;
  let tableId: string;
  let menuItemId: string;
  let sessionOpenedBeforeAssignment: string;

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();

    const owner = await request(app).post('/api/auth/login').send({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(owner.status).toBe(200);
    ownerToken = owner.body.token as string;

    const cashier = await request(app).post('/api/auth/login').send({
      email: 'caisse@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(cashier.status).toBe(200);
    cashierToken = cashier.body.token as string;

    const manager = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Gérant QR',
        username: 'manager.qr.test',
        password: 'MotDePasseManagerQR2026!',
        role: 'MANAGER',
      });
    expect(manager.status).toBe(201);
    const managerLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'manager.qr.test', password: 'MotDePasseManagerQR2026!' });
    expect(managerLogin.status).toBe(200);
    managerToken = managerLogin.body.token as string;

    const waiter = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Serveur QR', role: 'WAITER', pin: '4826' });
    expect(waiter.status).toBe(201);
    const waiterLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: waiter.body.userId, pin: '4826' });
    expect(waiterLogin.status).toBe(200);
    waiterToken = waiterLogin.body.token as string;

    const otherOwner = await request(app).post('/api/auth/register-restaurant').send({
      restaurantName: 'Restaurant QR Tenant Deux',
      ownerName: 'Gérant Tenant Deux',
      city: 'Abidjan',
      email: 'qr.owner.tenant2@example.ci',
      phone: '+2250700000003',
      password: 'StrongPassword2026!',
      planCode: 'ESSENTIEL',
    });
    expect(otherOwner.status).toBe(201);
    otherOwnerToken = otherOwner.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('creates an active QR without creating a table and makes the public menu context explicit', async () => {
    const created = await request(app)
      .post('/api/restaurant/tables/qr')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(created.status).toBe(201);
    expect(created.body.token).toBeTruthy();
    qrId = created.body.id as string;
    qrToken = created.body.token as string;

    const persistedQr = await getKnex()('qr_codes')
      .where({ id: qrId })
      .first() as { restaurant_id: string; table_id: string | null; token: string; status: string } | undefined;
    expect(persistedQr).toBeTruthy();
    expect(persistedQr?.token).toBe(qrToken);
    expect(persistedQr?.table_id).toBeNull();
    expect(persistedQr?.status).toBe('ACTIVE');

    const tables = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(tables.status).toBe(200);
    expect(tables.body.unassignedQrCodes).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: qrId, token: qrToken })]),
    );

    const category = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Catégorie QR autonome', station: 'KITCHEN' });
    expect(category.status).toBe(201);

    const item = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: category.body.category.id,
        name: 'Article QR autonome',
        description: 'Article de test',
        priceXof: 2500,
      });
    expect(item.status).toBe(201);
    menuItemId = item.body.id as string;

    const qrImage = await request(app).get(
      `/api/public/qr-image/${encodeURIComponent(qrToken)}`,
    );
    expect(qrImage.status).toBe(200);
    expect(qrImage.headers['content-type']).toContain('image/svg+xml');
    const qrSvg =
      qrImage.text ??
      (Buffer.isBuffer(qrImage.body)
        ? qrImage.body.toString('utf8')
        : String(qrImage.body));
    expect(qrSvg).toContain('<svg');
    expect(qrSvg).toMatch(/<path[^>]+d="[^"]{100,}"/);

    const publicContext = await request(app).get(
      `/api/public/qr/${encodeURIComponent(qrToken)}`,
    );
    expect(publicContext.status).toBe(200);
    expect(publicContext.body.table).toMatchObject({
      id: null,
      label: 'QR non affecté',
      zone: 'À affecter',
    });
    expect(publicContext.body.tableAssignmentRequired).toBe(true);
    sessionOpenedBeforeAssignment = publicContext.body.sessionId as string;

    const blockedOrder = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
      .send({
        sessionId: publicContext.body.sessionId,
        items: [{ menuItemId, quantity: 1 }],
      });
    expect(blockedOrder.status).toBe(409);

    const blockedCall = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/call`)
      .send({ callType: 'WAITER' });
    expect(blockedCall.status).toBe(409);

    const blockedRating = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/service-rating`)
      .send({ rating: 5 });
    expect(blockedRating.status).toBe(409);

    const blockedLoyaltyLookup = await request(app)
      .get(`/api/public/qr/${encodeURIComponent(qrToken)}/loyalty?phone=2250700000000`);
    expect(blockedLoyaltyLookup.status).toBe(409);
  });

  it('assigns the standalone QR to a table later and removes it from the unassigned list', async () => {
    const createdTable = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ zone: 'Salle principale', label: 'Table affectation différée', capacity: 4 });
    expect(createdTable.status).toBe(201);
    tableId = createdTable.body.id as string;

    const assigned = await request(app)
      .patch(`/api/restaurant/tables/${tableId}/qr-assign`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ qrId });
    expect(assigned.status).toBe(200);
    expect(assigned.body.ok).toBe(true);

    const tables = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(tables.body.unassignedQrCodes).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: qrId })]),
    );
    expect(tables.body.tables).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: tableId, qrToken }),
      ]),
    );

    const publicContext = await request(app).get(
      `/api/public/qr/${encodeURIComponent(qrToken)}`,
    );
    expect(publicContext.status).toBe(200);
    expect(publicContext.body.table).toMatchObject({ id: tableId });
    expect(publicContext.body.tableAssignmentRequired).toBe(false);

    // The customer session created before assignment must be upgraded in place;
    // the customer should not have to refresh/rescan the QR code.
    const placedOrder = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
      .send({
        sessionId: sessionOpenedBeforeAssignment,
        customerName: 'Client QR affecté',
        items: [{ menuItemId, quantity: 1 }],
      });
    if (placedOrder.status !== 201) {
      throw new Error(
        `Commande QR après affectation refusée: ${JSON.stringify(placedOrder.body)}; menuItemId=${menuItemId}; sessionId=${sessionOpenedBeforeAssignment}`,
      );
    }
    expect(placedOrder.body.order.tableLabel).toBe('Table affectation différée');
  });

  it('allows waiters to read QR codes but not create or assign them', async () => {
    const tables = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${waiterToken}`);
    expect(tables.status).toBe(200);
    expect(tables.body.tables).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: tableId, qrToken })]),
    );

    const deniedCreate = await request(app)
      .post('/api/restaurant/tables/qr')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({});
    expect(deniedCreate.status).toBe(403);
  });

  it('allows a manager to create a standalone QR and assign it later', async () => {
    const createdQr = await request(app)
      .post('/api/restaurant/tables/qr')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({});
    expect(createdQr.status).toBe(201);
    expect(createdQr.body.token).toBeTruthy();

    const createdTable = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ zone: 'Terrasse', label: 'Table du manager', capacity: 2 });
    expect(createdTable.status).toBe(201);

    const assigned = await request(app)
      .patch(`/api/restaurant/tables/${createdTable.body.id}/qr-assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ qrId: createdQr.body.id });
    expect(assigned.status).toBe(200);

    const context = await request(app).get(
      `/api/public/qr/${encodeURIComponent(createdQr.body.token)}`,
    );
    expect(context.status).toBe(200);
    expect(context.body.table).toMatchObject({ id: createdTable.body.id });
    expect(context.body.tableAssignmentRequired).toBe(false);
  });

  it('denies QR creation and assignment to a cashier without qr:manage', async () => {
    const tableListing = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(tableListing.status).toBe(200);
    expect(tableListing.body.unassignedQrCodes).toEqual([]);
    expect(tableListing.body.tables[0]).not.toHaveProperty('qrToken');

    const deniedCreate = await request(app)
      .post('/api/restaurant/tables/qr')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({});
    expect(deniedCreate.status).toBe(403);

    const deniedAssign = await request(app)
      .patch(`/api/restaurant/tables/${tableId}/qr-assign`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ qrId });
    expect(deniedAssign.status).toBe(403);
  });

  it('prevents another restaurant from assigning this QR code to its own table', async () => {
    const otherTable = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ zone: 'Salle', label: 'Table autre restaurant', capacity: 2 });
    expect(otherTable.status).toBe(201);

    const crossTenantAssignment = await request(app)
      .patch(`/api/restaurant/tables/${otherTable.body.id}/qr-assign`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ qrId });
    expect(crossTenantAssignment.status).toBe(409);
  });
});
