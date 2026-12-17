import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../db.ts';
import { decryptSecret, isEncryptedSecret } from '../secrets.ts';
import type { Express } from 'express';

describe('Stock critical alerts & notifications (/api/restaurant/stocks & /notifications)', () => {
  let app: Express;
  let ownerToken: string;
  let secondRestaurantToken: string;
  let createdStockId: string;
  let previousEncryptionKey: string | undefined;

  beforeAll(async () => {
    previousEncryptionKey = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await initTestDatabase(':memory:');
    app = createExpressApp();

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'proprietaire@lesillage.ci',
        password: 'RestoMax2026!',
      });
    ownerToken = loginRes.body.token as string;

    const regRes = await request(app)
      .post('/api/auth/register-restaurant')
      .send({
        restaurantName: 'Maquis Plateau Test',
        city: 'Abidjan',
        ownerName: 'Kouadio Koffi',
        email: 'kouadio.plateau@test.ci',
        phone: '+225 07 00 11 22 33',
        password: 'Password123!',
        planCode: 'ESSENTIEL',
      });
    secondRestaurantToken = regRes.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
    if (previousEncryptionKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previousEncryptionKey;
  });

  it('returns default alert settings and resolved owner/manager emails', async () => {
    const res = await request(app)
      .get('/api/restaurant/stocks/alerts/config')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      inAppEnabled: true,
      emailEnabled: true,
      recipientEmails: '',
    });
    expect(Array.isArray(res.body.settings.resolvedRecipients)).toBe(true);
    expect(res.body.settings.resolvedRecipients).toContain('proprietaire@lesillage.ci');
    expect(res.body.settings.resolvedRecipients).toContain('manager@lesillage.ci');
  });

  it('updates stock alert settings and persists custom recipient emails', async () => {
    const patchRes = await request(app)
      .patch('/api/restaurant/stocks/alerts/config')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        inAppEnabled: true,
        emailEnabled: true,
        recipientEmails: 'achats@lesillage.ci, gerant@lesillage.ci',
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.settings).toMatchObject({
      inAppEnabled: true,
      emailEnabled: true,
      recipientEmails: 'achats@lesillage.ci, gerant@lesillage.ci',
      resolvedRecipients: ['achats@lesillage.ci', 'gerant@lesillage.ci'],
    });
  });

  it('stores SMTP credentials encrypted and decrypts them only for backend delivery', async () => {
    const previousKey = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const plainSecret = 'smtp-test-secret-not-plaintext';
    try {
      const response = await request(app)
        .patch('/api/restaurant/stocks/alerts/config')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          inAppEnabled: true,
          emailEnabled: true,
          recipientEmails: '',
          smtpHost: 'smtp.example.invalid',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'restomax-test',
          smtpPass: plainSecret,
          smtpFrom: 'noreply@example.invalid',
        });
      expect(response.status).toBe(200);
      expect(response.body.settings.smtpPassConfigured).toBe(true);
      expect(response.body.settings.smtpPass).toBeUndefined();

      const stored = await getKnex()('stock_alert_settings')
        .select('smtp_pass')
        .where('restaurant_id', 'rest_sillage_01')
        .first() as { smtp_pass: string };
      expect(isEncryptedSecret(stored.smtp_pass)).toBe(true);
      expect(stored.smtp_pass).not.toContain(plainSecret);
      expect(decryptSecret(stored.smtp_pass)).toBe(plainSecret);

      // Do not leave a network SMTP target active for subsequent alert tests.
      await request(app)
        .patch('/api/restaurant/stocks/alerts/config')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          inAppEnabled: true,
          emailEnabled: true,
          recipientEmails: 'achats@lesillage.ci, gerant@lesillage.ci',
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpFrom: '',
        });
    } finally {
      if (previousKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
      else process.env.APP_ENCRYPTION_KEY = previousKey;
    }
  });

  it('automatically dispatches an alert when a stock movement drops below minThreshold', async () => {
    const createRes = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Huile de palme rouge',
        unit: 'L',
        quantity: 20,
        minThreshold: 8,
        unitCostXof: 1200,
        supplierName: 'Marché Adjamé',
      });

    expect(createRes.status).toBe(201);
    createdStockId = createRes.body.id as string;

    const beforeNotifs = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    const initialCount = beforeNotifs.body.notifications.length as number;

    const moveRes = await request(app)
      .post(`/api/restaurant/stocks/${createdStockId}/move`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        movementType: 'OUT',
        quantity: 14,
        reason: 'Service du midi',
      });

    expect(moveRes.status).toBe(200);
    expect(moveRes.body).toMatchObject({
      quantity: 6,
      alertTriggered: true,
    });
    expect(['QUEUED_NO_SMTP', 'SENT']).toContain(moveRes.body.emailStatus);

    const afterNotifs = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(afterNotifs.status).toBe(200);
    expect(afterNotifs.body.notifications.length).toBe(initialCount + 1);
    expect(afterNotifs.body.unreadCount).toBeGreaterThanOrEqual(1);

    const latest = afterNotifs.body.notifications[0];
    expect(latest.type).toBe('STOCK_CRITICAL');
    expect(latest.stockId).toBe(createdStockId);
    expect(latest.title).toContain('Huile de palme rouge');
    expect(latest.message).toContain('6 L');
    expect(latest.emailRecipients).toContain('achats@lesillage.ci');
    expect(['QUEUED_NO_SMTP', 'SENT']).toContain(latest.emailStatus);
    expect(latest.isRead).toBe(false);
  });

  it('triggers an automatic alert when creating an ingredient already at or below threshold', async () => {
    const createRes = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Piment frais',
        unit: 'kg',
        quantity: 2,
        minThreshold: 5,
        unitCostXof: 2000,
        supplierName: 'Coopérative Bio',
      });

    expect(createRes.status).toBe(201);

    const notifsRes = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);

    const match = (notifsRes.body.notifications as Array<{ stockId: string; title: string }>).find(
      (n) => n.stockId === createRes.body.id,
    );
    expect(match).toBeDefined();
    expect(match?.title).toContain('Piment frais');
  });

  it('supports manual alert trigger and SKIPPED email status when emailEnabled is false', async () => {
    await request(app)
      .patch('/api/restaurant/stocks/alerts/config')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        inAppEnabled: true,
        emailEnabled: false,
      });

    const triggerRes = await request(app)
      .post(`/api/restaurant/stocks/${createdStockId}/alert-test`)
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(triggerRes.status).toBe(200);
    expect(triggerRes.body.emailStatus).toBe('SKIPPED');
    expect(triggerRes.body.notification).toBeDefined();
    expect(triggerRes.body.notification.stockId).toBe(createdStockId);
  });

  it('marks single and all notifications as read', async () => {
    const listBefore = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    const firstId = listBefore.body.notifications[0].id as string;
    const unreadBefore = listBefore.body.unreadCount as number;
    expect(unreadBefore).toBeGreaterThanOrEqual(2);

    const markOneRes = await request(app)
      .patch('/api/restaurant/notifications/read')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ id: firstId });
    expect(markOneRes.status).toBe(200);

    const listAfterOne = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listAfterOne.body.unreadCount).toBe(unreadBefore - 1);

    const markAllRes = await request(app)
      .patch('/api/restaurant/notifications/read')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(markAllRes.status).toBe(200);

    const listAfterAll = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listAfterAll.body.unreadCount).toBe(0);
  });

  it('enforces multi-tenant isolation for stock alerts and notifications', async () => {
    const otherNotifs = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${secondRestaurantToken}`);

    expect(otherNotifs.status).toBe(200);
    expect(otherNotifs.body.notifications).toEqual([]);
    expect(otherNotifs.body.unreadCount).toBe(0);

    const crossTrigger = await request(app)
      .post(`/api/restaurant/stocks/${createdStockId}/alert-test`)
      .set('Authorization', `Bearer ${secondRestaurantToken}`);
    expect(crossTrigger.status).toBe(404);
  });

  it('records manual component decreases and prevents cross-restaurant access', async () => {
    const financeBefore = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${ownerToken}`);
    const expensesBefore = Number(financeBefore.body.summary.expensesXof || 0);
    const created = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Piment suivi manuel test',
        unit: 'kg',
        quantity: 2,
        minThreshold: 1,
        unitCostXof: 1000,
        manualTracking: true,
        initialPurchase: true,
      });
    expect(created.status).toBe(201);
    const financeAfterInitialPurchase = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(Number(financeAfterInitialPurchase.body.summary.expensesXof) - expensesBefore).toBe(2000);

    const report = await request(app)
      .post(`/api/restaurant/stocks/${created.body.id}/report-decrease`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ quantity: 1, reason: 'Baisse observée pendant la préparation' });
    expect(report.status).toBe(200);
    expect(report.body.quantity).toBe(1);

    const otherTenantReport = await request(app)
      .post(`/api/restaurant/stocks/${created.body.id}/report-decrease`)
      .set('Authorization', `Bearer ${secondRestaurantToken}`)
      .send({ quantity: 1, reason: 'Tentative inter-restaurant' });
    expect(otherTenantReport.status).toBe(404);
  });

  it('records received component purchases once as financial expenses and adds stock once', async () => {
    const stock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Huile test achat', unit: 'L', quantity: 0, minThreshold: 0, unitCostXof: 1000, manualTracking: true });
    expect(stock.status).toBe(201);

    const before = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${ownerToken}`);
    const beforeExpenses = Number(before.body.summary.expensesXof || 0);

    const po = await request(app)
      .post('/api/restaurant/purchase-orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ supplierName: 'Fournisseur test', status: 'ORDERED', items: [{ stockId: stock.body.id, quantity: 1, unitCostXof: 1000 }] });
    expect(po.status).toBe(201);

    const received = await request(app)
      .patch(`/api/restaurant/purchase-orders/${po.body.purchaseOrder.id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'RECEIVED' });
    expect(received.status).toBe(200);

    const duplicate = await request(app)
      .patch(`/api/restaurant/purchase-orders/${po.body.purchaseOrder.id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'RECEIVED' });
    expect(duplicate.status).toBe(409);

    const inventory = await request(app)
      .get('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(inventory.body.stocks.find((item: { id: string }) => item.id === stock.body.id).quantity).toBe(1);

    const after = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(Number(after.body.summary.expensesXof) - beforeExpenses).toBe(1000);
  });

  it('increments finished menu item stock through the dedicated replenishment action', async () => {
    const menu = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const categoryId = menu.body.categories[0]?.id;
    expect(categoryId).toBeTruthy();

    const created = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ categoryId, name: 'Plat stock test', priceXof: 2500, available: true, stockTrackingEnabled: true, stockQuantity: 3, stockMinQuantity: 1 });
    expect(created.status).toBe(201);

    const restock = await request(app)
      .post(`/api/restaurant/menu/items/${created.body.id}/stock`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ quantity: 4, reason: 'Livraison cuisine test' });
    expect(restock.status).toBe(200);
    expect(restock.body.stockQuantity).toBe(7);

    const refreshed = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const item = refreshed.body.items.find((entry: { id: string }) => entry.id === created.body.id);
    expect(item.stockQuantity).toBe(7);
    expect(item.stockAdjustments).toHaveLength(2);
    expect(item.stockAdjustments[0].quantityDelta).toBe(4);
  });

  it('accepts fractional decimal stock quantities and rejects negative quantities or decimal FCFA amounts', async () => {
    const decimalStock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Stock décimal accepté',
        unit: 'kg',
        quantity: 2.5,
        minThreshold: 0.5,
        unitCostXof: 1000,
      });
    expect(decimalStock.status).toBe(201);
    const createdDecimalId = decimalStock.body.id as string;
    expect(createdDecimalId).toBeTruthy();

    const stocksRes = await request(app)
      .get('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`);
    const savedDecimalStock = stocksRes.body.stocks.find(
      (s: { id: string }) => s.id === createdDecimalId,
    );
    expect(savedDecimalStock.quantity).toBe(2.5);
    expect(savedDecimalStock.minThreshold).toBe(0.5);

    const decimalDecrease = await request(app)
      .post(`/api/restaurant/stocks/${createdDecimalId}/report-decrease`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ quantity: 0.5, reason: 'Test sortie décimale (demi-unité)' });
    expect(decimalDecrease.status).toBe(200);
    expect(decimalDecrease.body.quantity).toBe(2);

    const negativeStock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Stock négatif rejeté',
        unit: 'kg',
        quantity: -1.5,
        minThreshold: 0.5,
        unitCostXof: 1000,
      });
    expect(negativeStock.status).toBe(400);

    const decimalCostStock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Coût FCFA décimal rejeté',
        unit: 'kg',
        quantity: 3,
        minThreshold: 1,
        unitCostXof: 1000.5,
      });
    expect(decimalCostStock.status).toBe(400);

    const menu = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const categoryId = menu.body.categories[0]?.id;

    const decimalMenu = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId,
        name: 'Plat seuil décimal accepté',
        priceXof: 2000,
        stockTrackingEnabled: true,
        stockQuantity: 5.5,
        stockMinQuantity: 1.2,
      });
    expect(decimalMenu.status).toBe(201);
    const refreshedMenu = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const savedDecimalItem = refreshedMenu.body.items.find(
      (i: { id: string }) => i.id === decimalMenu.body.id,
    );
    expect(savedDecimalItem.stockQuantity).toBe(5.5);

    const decimalPriceMenu = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId,
        name: 'Plat prix FCFA décimal rejeté',
        priceXof: 2000.5,
        stockTrackingEnabled: true,
        stockQuantity: 5,
        stockMinQuantity: 1,
      });
    expect(decimalPriceMenu.status).toBe(400);
  });
});
