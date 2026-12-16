import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('Restaurant spaces, sellable quantities and username staff login', () => {
  let app: Express;
  let ownerToken = '';
  let otherOwnerToken = '';

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();
    const owner = await request(app).post('/api/auth/login').send({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(owner.status).toBe(200);
    ownerToken = owner.body.token as string;

    const otherOwner = await request(app).post('/api/auth/register-restaurant').send({
      restaurantName: 'Restaurant Espaces Tenant Deux',
      ownerName: 'Awa Test',
      city: 'Abidjan',
      email: 'owner.spaces.tenant2@example.ci',
      phone: '+2250700000092',
      password: 'StrongPassword2026!',
      planCode: 'ESSENTIEL',
    });
    expect(otherOwner.status).toBe(201);
    otherOwnerToken = otherOwner.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('creates tenant-scoped spaces, assigns tables and prevents deleting a space that still contains tables', async () => {
    const created = await request(app)
      .post('/api/restaurant/spaces')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Terrasse Test', description: 'Espace extérieur' });
    expect(created.status).toBe(201);

    const renamed = await request(app)
      .patch(`/api/restaurant/spaces/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Terrasse Test Renommée' });
    expect(renamed.status).toBe(200);

    const otherTenantSpaces = await request(app)
      .get('/api/restaurant/spaces')
      .set('Authorization', `Bearer ${otherOwnerToken}`);
    expect(otherTenantSpaces.status).toBe(200);
    expect(otherTenantSpaces.body.spaces.map((space: { id: string }) => space.id))
      .not.toContain(created.body.id);

    const table = await request(app)
      .post('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ spaceId: created.body.id, label: 'T-ESPACE-01', capacity: 4 });
    expect(table.status).toBe(201);

    const tables = await request(app)
      .get('/api/restaurant/tables')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(tables.body.tables).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: table.body.id, spaceId: created.body.id }),
      ]),
    );

    const deletion = await request(app)
      .delete(`/api/restaurant/spaces/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(deletion.status).toBe(409);
  });

  it('creates a staff account without email, authenticates by username and revokes access on suspension', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Serveur Identifiant',
        username: 'serveur.test.01',
        password: 'MotDePasseSolide2026!',
        role: 'WAITER',
      });
    expect(created.status).toBe(201);
    expect(created.body.activationRequired).toBe(false);

    const crossTenantUpdate = await request(app)
      .patch(`/api/restaurant/staff/${created.body.id}`)
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ status: 'SUSPENDED' });
    expect(crossTenantUpdate.status).toBe(404);
    const crossTenantDelete = await request(app)
      .delete(`/api/restaurant/staff/${created.body.id}`)
      .set('Authorization', `Bearer ${otherOwnerToken}`);
    expect(crossTenantDelete.status).toBe(404);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'SERVEUR.TEST.01', password: 'MotDePasseSolide2026!' });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('WAITER');
    expect(login.body.user.email).toBeNull();

    const duplicateAcrossTenant = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({
        fullName: 'Autre Serveur',
        username: 'serveur.test.01',
        password: 'MotDePasseSolide2026!',
        role: 'WAITER',
      });
    expect(duplicateAcrossTenant.status).toBe(409);

    const suspended = await request(app)
      .patch(`/api/restaurant/staff/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'SUSPENDED' });
    expect(suspended.status).toBe(200);

    const revokedSession = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(revokedSession.status).toBe(401);

    const blockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'serveur.test.01', password: 'MotDePasseSolide2026!' });
    expect(blockedLogin.status).toBe(403);

    const reactivated = await request(app)
      .patch(`/api/restaurant/staff/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'ACTIVE', username: 'serveur.test.02', newPassword: 'NouveauMotDePasse2026!' });
    expect(reactivated.status).toBe(200);
    const oldCredentials = await request(app).post('/api/auth/login').send({ identifier: 'serveur.test.01', password: 'MotDePasseSolide2026!' });
    expect(oldCredentials.status).toBe(401);
    const newCredentials = await request(app).post('/api/auth/login').send({ identifier: 'serveur.test.02', password: 'NouveauMotDePasse2026!' });
    expect(newCredentials.status).toBe(200);

    const tenantTwoDirectory = await request(app).get('/api/restaurant/staff').set('Authorization', `Bearer ${otherOwnerToken}`);
    expect(tenantTwoDirectory.body.staff.map((member: { username?: string }) => member.username)).not.toContain('serveur.test.02');
  });

  it('revokes sessions after a custom permission change', async () => {
    const staff = await request(app).post('/api/restaurant/staff').set('Authorization', `Bearer ${ownerToken}`).send({ fullName: 'Caissier Permissions', username: 'cashier.permission.change', password: 'CashierPermission2026!', role: 'CASHIER', customPermissions: ['orders:read', 'pos:use', 'pos:pay'] });
    expect(staff.status).toBe(201);
    const login = await request(app).post('/api/auth/login').send({ identifier: 'cashier.permission.change', password: 'CashierPermission2026!' });
    expect(login.status).toBe(200);
    expect(login.body.user.permissions).toContain('pos:pay');
    const update = await request(app).patch(`/api/restaurant/staff/${staff.body.id}`).set('Authorization', `Bearer ${ownerToken}`).send({ customPermissions: ['orders:read'] });
    expect(update.status).toBe(200);
    const oldSession = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    expect(oldSession.status).toBe(401);
    const fresh = await request(app).post('/api/auth/login').send({ identifier: 'cashier.permission.change', password: 'CashierPermission2026!' });
    expect(fresh.status).toBe(200);
    expect(fresh.body.user.permissions).not.toContain('pos:pay');
    const denied = await request(app).post('/api/restaurant/orders/unknown/pay').set('Authorization', `Bearer ${fresh.body.token}`).send({ method: 'CASH', amountXof: 1000 });
    expect(denied.status).toBe(403);
  });

  it('keeps a shared employee active in another restaurant when one membership is suspended', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Employé Multi-restaurant',
        username: 'employe.multi.01',
        password: 'MotDePasseMulti2026!',
        role: 'WAITER',
      });
    expect(created.status).toBe(201);

    const staffMembership = await getKnex()('restaurant_members')
      .select('user_id', 'restaurant_id')
      .where('id', created.body.id)
      .first() as { user_id: string; restaurant_id: string };
    const otherOwnerMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${otherOwnerToken}`);
    expect(otherOwnerMe.status).toBe(200);
    const secondRestaurantId = otherOwnerMe.body.user.restaurantId as string;

    await getKnex()('restaurant_members').insert({
      id: `mem_shared_${Date.now()}`,
      restaurant_id: secondRestaurantId,
      user_id: staffMembership.user_id,
      role: 'WAITER',
      custom_permissions_json: '[]',
      status: 'ACTIVE',
      created_at: new Date(Date.now() + 1000).toISOString(),
    });

    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'employe.multi.01', password: 'MotDePasseMulti2026!' });
    expect(login.status).toBe(200);
    const switchResult = await request(app)
      .post('/api/auth/switch-venue')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ restaurantId: secondRestaurantId });
    expect(switchResult.status).toBe(200);
    const secondRestaurantToken = login.body.token as string;

    const suspended = await request(app)
      .patch(`/api/restaurant/staff/${created.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'SUSPENDED' });
    expect(suspended.status).toBe(200);

    const stillActiveElsewhere = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${secondRestaurantToken}`);
    expect(stillActiveElsewhere.status).toBe(200);
    expect(stillActiveElsewhere.body.user.restaurantId).toBe(secondRestaurantId);

    const loginInOtherRestaurant = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'employe.multi.01', password: 'MotDePasseMulti2026!' });
    expect(loginInOtherRestaurant.status).toBe(200);
    expect(loginInOtherRestaurant.body.user.restaurantId).toBe(secondRestaurantId);
  });

  it('invalidates an existing employee session when its restaurant is suspended', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Employé Restaurant Suspendu',
        username: 'employe.restosuspendu',
        password: 'MotDePasseSuspendu2026!',
        role: 'WAITER',
      });
    expect(created.status).toBe(201);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'employe.restosuspendu', password: 'MotDePasseSuspendu2026!' });
    expect(login.status).toBe(200);

    const restaurantId = login.body.user.restaurantId as string;
    const restaurant = await getKnex()('restaurants')
      .select('status')
      .where('id', restaurantId)
      .first() as { status: string };
    try {
      await getKnex()('restaurants').where('id', restaurantId).update({ status: 'SUSPENDED' });
      const blocked = await request(app)
        .get('/api/restaurant/staff')
        .set('Authorization', `Bearer ${login.body.token}`);
      expect(blocked.status).toBe(401);
    } finally {
      await getKnex()('restaurants').where('id', restaurantId).update({ status: restaurant.status });
    }
  });

  it('allows a manager to create operational roles but not another manager', async () => {
    const manager = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Manager Test', username: 'manager.test.01', password: 'MotDePasseManager2026!', role: 'MANAGER' });
    expect(manager.status).toBe(201);

    const managerLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'manager.test.01', password: 'MotDePasseManager2026!' });
    expect(managerLogin.status).toBe(200);
    const managerToken = managerLogin.body.token as string;

    const secondManager = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Second Manager Test', username: 'manager.test.02', password: 'MotDePasseManager2026!', role: 'MANAGER' });
    expect(secondManager.status).toBe(201);
    const managerCannotSuspendManager = await request(app)
      .patch(`/api/restaurant/staff/${secondManager.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: 'SUSPENDED' });
    expect(managerCannotSuspendManager.status).toBe(403);
    const managerCannotDeleteManager = await request(app)
      .delete(`/api/restaurant/staff/${secondManager.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerCannotDeleteManager.status).toBe(403);

    const pendingManagerInvite = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Manager Invitation Privée', email: 'manager.invite.private@example.ci', role: 'MANAGER' });
    expect(pendingManagerInvite.status).toBe(201);
    const managerCannotResendManagerInvite = await request(app)
      .post(`/api/restaurant/staff/${pendingManagerInvite.body.id}/resend-invite`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerCannotResendManagerInvite.status).toBe(403);

    const managerDirectory = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerDirectory.status).toBe(200);
    expect(managerDirectory.body.roleCeilings.MANAGER).toContain('stocks:report-decrease');

    const managerStock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Composant manuel gérant',
        unit: 'kg',
        stockSection: 'KITCHEN',
        quantity: 6,
        minThreshold: 1,
        manualTracking: true,
      });
    expect(managerStock.status).toBe(201);
    const managerDecrease = await request(app)
      .post(`/api/restaurant/stocks/${managerStock.body.id}/report-decrease`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ quantity: 1, reason: 'Déclaration du gérant' });
    expect(managerDecrease.status).toBe(200);

    const waiter = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ fullName: 'Serveur Créé par Manager', username: 'waiter.manager.01', password: 'MotDePasseServeur2026!', role: 'WAITER' });
    expect(waiter.status).toBe(201);

    const ownerDirectory = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`);
    const ownerMember = ownerDirectory.body.staff.find((row: { role: string }) => row.role === 'OWNER');
    expect(ownerMember).toBeTruthy();

    const ownerCredentialTakeover = await request(app)
      .patch(`/api/restaurant/staff/${ownerMember.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        username: 'owner.hijacked',
        newPassword: 'MotDePasseDetour2026!',
        pin: '9999',
      });
    expect(ownerCredentialTakeover.status).toBe(403);

    const managerSelfEscalation = await request(app)
      .patch(`/api/restaurant/staff/${manager.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ customPermissions: ['finance:write', 'pos:refund', 'settings:write'] });
    expect(managerSelfEscalation.status).toBe(403);

    const emptyPermissionCreate = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Employé Sans Permissions', role: 'WAITER', customPermissions: [] , pin: '1478' });
    expect(emptyPermissionCreate.status).toBe(400);

    const invalidPermissionCreate = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Employé Permissions Invalides', role: 'WAITER', customPermissions: ['not-a-permission'], pin: '1479' });
    expect(invalidPermissionCreate.status).toBe(400);

    const emptyPermissionUpdate = await request(app)
      .patch(`/api/restaurant/staff/${waiter.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ customPermissions: [] });
    expect(emptyPermissionUpdate.status).toBe(400);

    const invalidPermissionUpdate = await request(app)
      .patch(`/api/restaurant/staff/${waiter.body.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ customPermissions: ['not-a-permission'] });
    expect(invalidPermissionUpdate.status).toBe(400);

    const ownerStillCanLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' });
    expect(ownerStillCanLogin.status).toBe(200);

    const escalation = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ fullName: 'Manager Non Autorisé', username: 'manager.manager.02', password: 'MotDePasseManager2026!', role: 'MANAGER' });
    expect(escalation.status).toBe(400);
  });

  it('creates a kitchen employee with only the selected station write access and manual stock reporting', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Cuisinier Poste Test',
        username: 'cuisinier.poste.test',
        password: 'MotDePasseCuisine2026!',
        role: 'KITCHEN_BAR',
        customPermissions: [
          'orders:read',
          'kitchen:read',
          'kitchen:write:KITCHEN',
          'menu:read',
          'stocks:read',
          'stocks:report-decrease',
        ],
      });
    expect(created.status).toBe(201);

    const directory = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`);
    const member = directory.body.staff.find((row: { userId: string }) => row.userId === created.body.userId);
    expect(member.customPermissions).toContain('kitchen:write:KITCHEN');
    expect(member.customPermissions).not.toContain('kitchen:write:BAR');

    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'cuisinier.poste.test', password: 'MotDePasseCuisine2026!' });
    expect(login.status).toBe(200);
    const cookToken = login.body.token as string;

    const stock = await request(app)
      .post('/api/restaurant/stocks')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Huile suivie manuellement',
        unit: 'L',
        stockSection: 'KITCHEN',
        quantity: 8,
        minThreshold: 1,
        manualTracking: true,
      });
    expect(stock.status).toBe(201);

    const decrease = await request(app)
      .post(`/api/restaurant/stocks/${stock.body.id}/report-decrease`)
      .set('Authorization', `Bearer ${cookToken}`)
      .send({ quantity: 1, reason: 'Consommation déclarée en cuisine' });
    expect(decrease.status).toBe(200);
  });

  it('deducts sellable item quantities atomically, blocks overselling and restores stock on cancellation', async () => {
    const category = await request(app)
      .post('/api/restaurant/menu/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Articles quantifiés', station: 'KITCHEN' });
    expect(category.status).toBe(201);

    const item = await request(app)
      .post('/api/restaurant/menu/items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: category.body.category.id,
        name: 'Plat quantité limitée',
        priceXof: 2500,
        stockTrackingEnabled: true,
        stockQuantity: 2,
        stockMinQuantity: 1,
      });
    expect(item.status).toBe(201);

    const oversell = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ orderType: 'TAKEAWAY', customerName: 'Test stock', items: [{ menuItemId: item.body.id, quantity: 3 }] });
    expect(oversell.status).toBe(409);

    const order = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ orderType: 'TAKEAWAY', customerName: 'Test stock', items: [{ menuItemId: item.body.id, quantity: 2 }] });
    expect(order.status).toBe(201);

    const menuAfterSale = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const soldItem = menuAfterSale.body.items.find((row: { id: string }) => row.id === item.body.id);
    expect(soldItem.stockQuantity).toBe(0);
    expect(soldItem.available).toBe(false);

    const cancelled = await request(app)
      .patch(`/api/restaurant/orders/${order.body.order.id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);

    const menuAfterCancellation = await request(app)
      .get('/api/restaurant/menu')
      .set('Authorization', `Bearer ${ownerToken}`);
    const restoredItem = menuAfterCancellation.body.items.find((row: { id: string }) => row.id === item.body.id);
    expect(restoredItem.stockQuantity).toBe(2);
    expect(restoredItem.available).toBe(true);
  });
});
