import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('Owner workspace write-permission boundaries', () => {
  let app: Express;
  let kitchenToken: string;
  let ownerToken: string;
  let waiterToken: string;
  let managerToken: string;
  let cashierToken: string;

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();
    const ownerLogin = await request(app).post('/api/auth/login').send({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(ownerLogin.status).toBe(200);
    ownerToken = ownerLogin.body.token as string;

    const cashier = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Caissier Lecture', role: 'CASHIER', pin: '4828' });
    expect(cashier.status).toBe(201);
    const cashierLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: cashier.body.userId, pin: '4828' });
    expect(cashierLogin.status).toBe(200);
    cashierToken = cashierLogin.body.token as string;

    const manager = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Gérant Droits Salle',
        username: 'manager.droits.salle',
        password: 'MotDePasseManagerSalle2026!',
        role: 'MANAGER',
      });
    expect(manager.status).toBe(201);
    const managerLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'manager.droits.salle', password: 'MotDePasseManagerSalle2026!' });
    expect(managerLogin.status).toBe(200);
    managerToken = managerLogin.body.token as string;

    const waiter = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Serveur Droits Salle', role: 'WAITER', pin: '4826' });
    expect(waiter.status).toBe(201);
    const waiterLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: waiter.body.userId, pin: '4826' });
    expect(waiterLogin.status).toBe(200);
    waiterToken = waiterLogin.body.token as string;

    const login = await request(app).post('/api/auth/login').send({
      email: 'cuisine@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(login.status).toBe(200);
    kitchenToken = login.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  const kitchen = () => ({ Authorization: `Bearer ${kitchenToken}` });

  it('redacts dashboard financial metrics for cashiers without finance:read', async () => {
    const dashboard = await request(app)
      .get('/api/restaurant/dashboard')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.kpis).toMatchObject({
      totalRevenueXof: 0,
      collectedXof: 0,
      expensesXof: 0,
      avgBasketXof: 0,
    });
    expect(dashboard.body.revenueSeries).toEqual([]);
    expect(dashboard.body.topItems).toEqual([]);
    expect(dashboard.body.paymentBreakdown).toEqual([]);
    expect(dashboard.body.lowStocks).toEqual([]);
    expect(dashboard.body.staffActivity).toEqual([]);
  });

  it('uses audit:read independently from settings:read', async () => {
    const auditReader = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Gérant Lecture Audit',
        username: 'manager.audit.reader',
        password: 'MotDePasseAuditReader2026!',
        role: 'MANAGER',
        customPermissions: ['audit:read'],
      });
    expect(auditReader.status).toBe(201);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'manager.audit.reader', password: 'MotDePasseAuditReader2026!' });
    expect(login.status).toBe(200);
    const auditToken = login.body.token as string;

    const audit = await request(app)
      .get('/api/restaurant/audit-logs')
      .set('Authorization', `Bearer ${auditToken}`);
    expect(audit.status).toBe(200);

    const settings = await request(app)
      .get('/api/restaurant/settings')
      .set('Authorization', `Bearer ${auditToken}`);
    expect(settings.status).toBe(403);

    const cashierAudit = await request(app)
      .get('/api/restaurant/audit-logs')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashierAudit.status).toBe(403);
  });

  it('lets waiters operate table status but reserves table layout changes for owners and managers', async () => {
    const managerTable = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ zone: 'Salle', label: 'Table du gérant', capacity: 4 });
    expect(managerTable.status).toBe(201);

    const table = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ zone: 'Salle', label: 'Table contrôlée', capacity: 4 });
    expect(table.status).toBe(201);

    const createDenied = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ zone: 'Salle', label: 'Table non autorisée', capacity: 2 });
    expect(createDenied.status).toBe(403);

    const editDenied = await request(app)
      .patch(`/api/restaurant/tables/${table.body.id}`)
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ label: 'Renommage interdit' });
    expect(editDenied.status).toBe(403);

    const deleteDenied = await request(app)
      .delete(`/api/restaurant/tables/${table.body.id}`)
      .set('Authorization', `Bearer ${waiterToken}`);
    expect(deleteDenied.status).toBe(403);

    const statusAllowed = await request(app)
      .patch(`/api/restaurant/tables/${table.body.id}/status`)
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ status: 'OCCUPIED' });
    expect(statusAllowed.status).toBe(200);
  });

  it('persists manager reservations and owner finance/settings changes through their APIs', async () => {
    const managerFinance = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerFinance.status).toBe(200);

    const managerSettingsWrite = await request(app)
      .patch('/api/restaurant/settings')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Modification interdite au gérant' });
    expect(managerSettingsWrite.status).toBe(403);

    const managerSubscriptionWrite = await request(app)
      .patch('/api/restaurant/subscription/auto-renew')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ autoRenew: false });
    expect(managerSubscriptionWrite.status).toBe(403);

    const waiterFinance = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${waiterToken}`);
    expect(waiterFinance.status).toBe(403);

    const createdReservation = await request(app)
      .post('/api/restaurant/reservations')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        customerName: 'Client Réservation Test',
        customerPhone: '+2250700000000',
        partySize: 3,
        reservedAt: '2026-12-05T19:00:00.000Z',
        notes: 'Test de persistance manager',
      });
    expect(createdReservation.status).toBe(201);
    expect(createdReservation.body.id).toBeTruthy();

    const reservations = await request(app)
      .get('/api/restaurant/reservations')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(reservations.status).toBe(200);
    expect(reservations.body.reservations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: createdReservation.body.id,
          customerName: 'Client Réservation Test',
        }),
      ]),
    );

    const createdExpense = await request(app)
      .post('/api/restaurant/expenses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        label: 'Dépense libellé de compatibilité',
        amountXof: 12500,
        expenseDate: '2026-12-04',
      });
    expect(createdExpense.status).toBe(201);
    expect(createdExpense.body.id).toBeTruthy();

    const finance = await request(app)
      .get('/api/restaurant/finance')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(finance.status).toBe(200);
    expect(finance.body.expenses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: createdExpense.body.id,
          description: 'Dépense libellé de compatibilité',
          amountXof: 12500,
        }),
      ]),
    );

    const settingsBefore = await request(app)
      .get('/api/restaurant/settings')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(settingsBefore.status).toBe(200);
    const updatedName = 'Restaurant Paramètres Test';
    const updateSettings = await request(app)
      .patch('/api/restaurant/settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: updatedName });
    expect(updateSettings.status).toBe(200);

    const settingsAfter = await request(app)
      .get('/api/restaurant/settings')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(settingsAfter.body.restaurant.name).toBe(updatedName);

    const subscription = await request(app)
      .get('/api/restaurant/subscription')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(subscription.status).toBe(200);
  });

  it('blocks QR creation, reservation writes, and settings changes for kitchen staff', async () => {
    const qr = await request(app)
      .post('/api/restaurant/tables/qr')
      .set(kitchen())
      .send({});
    expect(qr.status).toBe(403);

    const reservation = await request(app)
      .post('/api/restaurant/reservations')
      .set(kitchen())
      .send({});
    expect(reservation.status).toBe(403);

    const settings = await request(app)
      .patch('/api/restaurant/settings')
      .set(kitchen())
      .send({});
    expect(settings.status).toBe(403);
  });

  it('allows kitchen stock visibility while redacting supplier and valuation fields', async () => {
    const created = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Stock confidentiel cuisine',
        unit: 'kg',
        stockSection: 'KITCHEN',
        quantity: 12,
        minThreshold: 2,
        unitCostXof: 2750,
        supplierName: 'Fournisseur privé',
      });
    expect(created.status).toBe(201);

    const ownerStocks = await request(app)
      .get('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerStocks.status).toBe(200);
    const ownerStock = ownerStocks.body.stocks.find(
      (stock: { id: string }) => stock.id === created.body.id,
    );
    expect(ownerStock.unitCostXof).toBe(2750);
    expect(ownerStock.supplierName).toBe('Fournisseur privé');

    const kitchenStocks = await request(app)
      .get('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${kitchenToken}`);
    expect(kitchenStocks.status).toBe(200);
    const kitchenStock = kitchenStocks.body.stocks.find(
      (stock: { id: string }) => stock.id === created.body.id,
    );
    expect(kitchenStock.unitCostXof).toBe(0);
    expect(kitchenStock.supplierName).toBe('');
  });

  it('runs a real waiter → kitchen → waiter notification → cashier payment workflow with least-privilege permissions', async () => {
    const createStaff = async (body: Record<string, unknown>) => {
      const created = await request(app)
        .post('/api/restaurant/staff')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send(body);
      expect(created.status).toBe(201);
      const login = await request(app)
        .post('/api/auth/login')
        .send({ identifier: body.username, password: body.password });
      expect(login.status).toBe(200);
      return { userId: created.body.userId as string, token: login.body.token as string };
    };

    const waiter = await createStaff({
      fullName: 'Serveur Parcours Réel',
      username: 'serveur.workflow.01',
      password: 'ServeurWorkflow2026!',
      role: 'WAITER',
      customPermissions: ['orders:read', 'orders:write', 'floor:read', 'menu:read'],
    });
    const cashier = await createStaff({
      fullName: 'Caissier Parcours Réel',
      username: 'caissier.workflow.01',
      password: 'CaissierWorkflow2026!',
      role: 'CASHIER',
      customPermissions: ['orders:read', 'pos:use', 'pos:pay'],
    });
    const cook = await createStaff({
      fullName: 'Cuisinier Parcours Réel',
      username: 'cuisinier.workflow.01',
      password: 'CuisinierWorkflow2026!',
      role: 'KITCHEN_BAR',
      customPermissions: ['orders:read', 'kitchen:write:KITCHEN'],
    });
    const bartender = await createStaff({
      fullName: 'Barman Parcours Réel',
      username: 'barman.workflow.01',
      password: 'BarmanWorkflow2026!',
      role: 'KITCHEN_BAR',
      customPermissions: ['orders:read', 'kitchen:write:BAR'],
    });

    const kitchenCategory = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Workflow Cuisine', station: 'KITCHEN' });
    expect(kitchenCategory.status).toBe(201);
    const barCategory = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Workflow Bar', station: 'BAR' });
    expect(barCategory.status).toBe(201);

    const kitchenItem = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ categoryId: kitchenCategory.body.category.id, name: 'Plat Workflow', priceXof: 2500, available: true });
    expect(kitchenItem.status).toBe(201);
    const barItem = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ categoryId: barCategory.body.category.id, name: 'Boisson Workflow', priceXof: 1000, available: true });
    expect(barItem.status).toBe(201);

    const table = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        zone: 'Salle Workflow',
        label: 'Table Workflow',
        capacity: 4,
        assignedWaiterUserId: waiter.userId,
      });
    expect(table.status).toBe(201);

    const order = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${waiter.token}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table.body.id,
        customerName: 'Client Parcours Réel',
        items: [
          { menuItemId: kitchenItem.body.id, quantity: 1 },
          { menuItemId: barItem.body.id, quantity: 1 },
        ],
      });
    expect(order.status).toBe(201);
    const orderId = order.body.order.id as string;

    const kitchenQueue = await request(app)
      .get('/api/restaurant/orders')
      .set('Authorization', `Bearer ${cook.token}`);
    expect(kitchenQueue.status).toBe(200);
    const kitchenTicket = kitchenQueue.body.orders.find((row: { id: string }) => row.id === orderId);
    expect(kitchenTicket.items.map((line: { menuItemId: string }) => line.menuItemId)).toEqual([kitchenItem.body.id]);
    const barQueue = await request(app)
      .get('/api/restaurant/orders')
      .set('Authorization', `Bearer ${bartender.token}`);
    expect(barQueue.status).toBe(200);
    const barTicket = barQueue.body.orders.find((row: { id: string }) => row.id === orderId);
    expect(barTicket.items.map((line: { menuItemId: string }) => line.menuItemId)).toEqual([barItem.body.id]);

    const waiterCannotPay = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${waiter.token}`)
      .send({ method: 'CASH', amountXof: Number(order.body.order.totalXof) });
    expect(waiterCannotPay.status).toBe(403);

    const cashierCannotCreateOrder = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: kitchenItem.body.id, quantity: 1 }],
      });
    expect(cashierCannotCreateOrder.status).toBe(403);

    const cookCannotPay = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${cook.token}`)
      .send({ method: 'CASH', amountXof: Number(order.body.order.totalXof) });
    expect(cookCannotPay.status).toBe(403);

    const preparing = await request(app)
      .patch(`/api/restaurant/orders/${orderId}/prep-status`)
      .set('Authorization', `Bearer ${cook.token}`)
      .send({ prepStatus: 'PREPARING' });
    expect(preparing.status).toBe(200);
    expect(preparing.body.changedCount).toBeGreaterThan(0);

    const ready = await request(app)
      .patch(`/api/restaurant/orders/${orderId}/prep-status`)
      .set('Authorization', `Bearer ${cook.token}`)
      .send({ prepStatus: 'READY' });
    expect(ready.status).toBe(200);
    expect(ready.body.changedCount).toBe(1);
    expect(ready.body.orderStatus).toBe('IN_PREPARATION');

    const kitchenCannotAdvanceBar = await request(app)
      .patch(`/api/restaurant/orders/${orderId}/prep-status`)
      .set('Authorization', `Bearer ${cook.token}`)
      .send({ prepStatus: 'READY' });
    expect(kitchenCannotAdvanceBar.status).toBe(409);

    const barPreparing = await request(app)
      .patch(`/api/restaurant/orders/${orderId}/prep-status`)
      .set('Authorization', `Bearer ${bartender.token}`)
      .send({ prepStatus: 'PREPARING' });
    expect(barPreparing.status).toBe(200);
    expect(barPreparing.body.changedCount).toBe(1);
    const barReady = await request(app)
      .patch(`/api/restaurant/orders/${orderId}/prep-status`)
      .set('Authorization', `Bearer ${bartender.token}`)
      .send({ prepStatus: 'READY' });
    expect(barReady.status).toBe(200);
    expect(barReady.body.orderStatus).toBe('READY');

    const waiterNotifications = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${waiter.token}`);
    expect(waiterNotifications.status).toBe(200);
    expect(waiterNotifications.body.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'WAITER_ORDER',
          orderId,
          targetUserId: waiter.userId,
        }),
      ]),
    );

    const paid = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({ method: 'CASH', amountXof: Number(order.body.order.totalXof) });
    expect(paid.status).toBe(201);

    const ordersAfterPayment = await request(app)
      .get('/api/restaurant/orders')
      .set('Authorization', `Bearer ${waiter.token}`);
    expect(ordersAfterPayment.status).toBe(200);
    expect(ordersAfterPayment.body.orders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: orderId, status: 'PAID' }),
      ]),
    );
    const finalTables = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(finalTables.status).toBe(200);
    expect(finalTables.body.tables.find((row: { id: string }) => row.id === table.body.id).status).toBe('AVAILABLE');
  });

  it('redacts stock-alert recipient email addresses from kitchen notifications', async () => {
    const stock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Stock alerte confidentialité',
        unit: 'kg',
        stockSection: 'KITCHEN',
        quantity: 0,
        minThreshold: 5,
        unitCostXof: 3000,
        supplierName: 'Fournisseur privé notification',
      });
    expect(stock.status).toBe(201);

    const ownerNotifications = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerNotifications.status).toBe(200);
    const stockAlert = ownerNotifications.body.notifications.find(
      (notification: { stockId: string; type: string }) =>
        notification.stockId === stock.body.id && notification.type === 'STOCK_CRITICAL',
    );
    expect(stockAlert).toBeTruthy();

    const kitchenNotifications = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${kitchenToken}`);
    expect(kitchenNotifications.status).toBe(200);
    const kitchenAlert = kitchenNotifications.body.notifications.find(
      (notification: { id: string }) => notification.id === stockAlert.id,
    );
    expect(kitchenAlert).toBeTruthy();
    expect(kitchenAlert.emailRecipients).toBe('');

    const secondStock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Deuxième stock alerte notification',
        unit: 'kg',
        stockSection: 'KITCHEN',
        quantity: 0,
        minThreshold: 5,
      });
    expect(secondStock.status).toBe(201);

    const waiterBefore = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${waiterToken}`);
    const firstWaiterAlert = waiterBefore.body.notifications.find(
      (notification: { stockId: string }) => notification.stockId === stock.body.id,
    );
    const secondWaiterAlert = waiterBefore.body.notifications.find(
      (notification: { stockId: string }) => notification.stockId === secondStock.body.id,
    );
    expect(firstWaiterAlert).toBeTruthy();
    expect(secondWaiterAlert).toBeTruthy();

    const acknowledgeOne = await request(app)
      .patch('/api/restaurant/notifications/read')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ id: firstWaiterAlert.id });
    expect(acknowledgeOne.status).toBe(200);

    const waiterAfter = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${waiterToken}`);
    expect(
      waiterAfter.body.notifications.find(
        (notification: { id: string }) => notification.id === firstWaiterAlert.id,
      ).isRead,
    ).toBe(false);
    expect(
      waiterAfter.body.notifications.find(
        (notification: { id: string }) => notification.id === secondWaiterAlert.id,
      ).isRead,
    ).toBe(false);

    const ownerAcknowledgeOne = await request(app)
      .patch('/api/restaurant/notifications/read')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ id: firstWaiterAlert.id });
    expect(ownerAcknowledgeOne.status).toBe(200);
    const ownerAfter = await request(app)
      .get('/api/restaurant/notifications')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(
      ownerAfter.body.notifications.find(
        (notification: { id: string }) => notification.id === firstWaiterAlert.id,
      ).isRead,
    ).toBe(true);
    expect(
      ownerAfter.body.notifications.find(
        (notification: { id: string }) => notification.id === secondWaiterAlert.id,
      ).isRead,
    ).toBe(false);
  });

  it('blocks stock purchases, expenses, and subscription mutations for kitchen staff', async () => {
    const purchaseList = await request(app)
      .get('/api/restaurant/purchase-orders')
      .set(kitchen());
    expect(purchaseList.status).toBe(403);

    const inventoryAuditList = await request(app)
      .get('/api/restaurant/inventory-counts')
      .set(kitchen());
    expect(inventoryAuditList.status).toBe(403);

    const alertConfiguration = await request(app)
      .get('/api/restaurant/stocks/alerts/config')
      .set(kitchen());
    expect(alertConfiguration.status).toBe(403);

    const purchase = await request(app)
      .post('/api/restaurant/purchase-orders')
      .set(kitchen())
      .send({});
    expect(purchase.status).toBe(403);

    const expense = await request(app)
      .post('/api/restaurant/expenses')
      .set(kitchen())
      .send({});
    expect(expense.status).toBe(403);

    const subscription = await request(app)
      .patch('/api/restaurant/subscription/auto-renew')
      .set(kitchen())
      .send({});
    expect(subscription.status).toBe(403);
  });
});
