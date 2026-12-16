import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('PIN-only operational staff accounts', () => {
  let app: Express;
  let ownerToken: string;
  let otherOwnerToken: string;
  let firstStaffUserId: string;
  let secondStaffUserId: string;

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
      restaurantName: 'Restaurant Tenant Deux',
      ownerName: 'Awa Test',
      city: 'Abidjan',
      email: 'owner.tenant2@example.ci',
      phone: '+2250700000002',
      password: 'StrongPassword2026!',
      planCode: 'ESSENTIEL',
    });
    expect(otherOwner.status).toBe(201);
    otherOwnerToken = otherOwner.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('creates an active waiter with only name, role and PIN, then authenticates the PIN', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Serveur Sans Email', role: 'WAITER', pin: '4826' });

    expect(created.status).toBe(201);
    expect(created.body.activationRequired).toBe(false);
    firstStaffUserId = created.body.userId as string;

    const staff = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(staff.status).toBe(200);
    expect(staff.body.staff).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: firstStaffUserId,
          fullName: 'Serveur Sans Email',
          email: null,
          status: 'ACTIVE',
          hasPin: true,
          activationPending: false,
        }),
      ]),
    );

    const pinLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: firstStaffUserId, pin: '4826' });
    expect(pinLogin.status).toBe(200);
  });

  it('prevents waiter PIN switching into manager or owner accounts', async () => {
    const ownerPin = await request(app)
      .post('/api/auth/pin')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ currentPassword: 'RestoMax2026!', pin: '8642' });
    expect(ownerPin.status).toBe(200);

    const manager = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Manager PIN Protégé', role: 'MANAGER', pin: '7531' });
    expect(manager.status).toBe(201);

    const waiter = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Serveur PIN Opérateur', role: 'WAITER', pin: '4826' });
    expect(waiter.status).toBe(201);

    const waiterLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: waiter.body.userId, pin: '4826' });
    expect(waiterLogin.status).toBe(200);
    const waiterToken = waiterLogin.body.token as string;

    const listed = await request(app)
      .get('/api/restaurant/pos/operators')
      .set('Authorization', `Bearer ${waiterToken}`);
    expect(listed.status).toBe(200);
    expect(listed.body.operators.map((operator: { role: string }) => operator.role))
      .not.toContain('OWNER');
    expect(listed.body.operators.map((operator: { role: string }) => operator.role))
      .not.toContain('MANAGER');

    const ownerEscalation = await request(app)
      .post('/api/restaurant/pos/pin-switch')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ userId: (await request(app).get('/api/restaurant/staff').set('Authorization', `Bearer ${ownerToken}`)).body.staff.find((m: { role: string }) => m.role === 'OWNER').userId, pin: '8642' });
    expect(ownerEscalation.status).toBe(403);

    const managerEscalation = await request(app)
      .post('/api/restaurant/pos/pin-switch')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ userId: manager.body.userId, pin: '7531' });
    expect(managerEscalation.status).toBe(403);

    const legacyOwnerEscalation = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ userId: manager.body.userId, pin: '7531' });
    expect(legacyOwnerEscalation.status).toBe(403);
  });

  it('rejects PIN-only creation without a PIN or with a malformed PIN', async () => {
    const missingPin = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Sans Code', role: 'WAITER' });
    expect(missingPin.status).toBe(400);

    const malformedPin = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'PIN Incorrect', role: 'CASHIER', pin: '12AB' });
    expect(malformedPin.status).toBe(400);
  });

  it('does not allow kitchen-only staff to enumerate or PIN-switch into POS operators', async () => {
    const cashier = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Caissier Réservé POS', role: 'CASHIER', pin: '5931' });
    expect(cashier.status).toBe(201);

    const cook = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        fullName: 'Cuisinier Sans POS',
        username: 'cuisinier.sans.pos',
        password: 'MotDePasseCuisine2026!',
        role: 'KITCHEN_BAR',
        customPermissions: ['orders:read', 'kitchen:read', 'menu:read', 'stocks:read'],
      });
    expect(cook.status).toBe(201);

    const cookLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'cuisinier.sans.pos', password: 'MotDePasseCuisine2026!' });
    expect(cookLogin.status).toBe(200);
    const cookToken = cookLogin.body.token as string;

    const operatorDirectory = await request(app)
      .get('/api/restaurant/pos/operators')
      .set('Authorization', `Bearer ${cookToken}`);
    expect(operatorDirectory.status).toBe(403);

    const pinDirectory = await request(app)
      .get('/api/restaurant/staff/pin-directory')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(pinDirectory.status).toBe(200);
    expect(pinDirectory.body.directory.map((row: { role: string }) => row.role))
      .not.toContain('OWNER');
    expect(pinDirectory.body.directory.map((row: { role: string }) => row.role))
      .not.toContain('MANAGER');
    expect(pinDirectory.body.directory.map((row: { role: string }) => row.role))
      .not.toContain('KITCHEN_BAR');

    const blockedSwitch = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${cookToken}`)
      .send({ userId: cashier.body.userId, pin: '5931' });
    expect(blockedSwitch.status).toBe(403);
  });

  it('blocks PIN login after the configured number of failed attempts', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ fullName: 'Serveur Test Anti Brute Force', role: 'WAITER', pin: '6742' });
    expect(created.status).toBe(201);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(app)
        .post('/api/auth/pin-login')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ userId: created.body.userId, pin: '0000' });
      expect(response.status).toBe(401);
    }

    const validPinAfterLimit = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: created.body.userId, pin: '6742' });
    expect(validPinAfterLimit.status).toBe(429);
  });

  it('keeps PIN-only staff isolated between restaurants', async () => {
    const created = await request(app)
      .post('/api/restaurant/staff')
      .set('Authorization', `Bearer ${otherOwnerToken}`)
      .send({ fullName: 'Caissier Tenant Deux', role: 'CASHIER', pin: '5931' });
    expect(created.status).toBe(201);
    secondStaffUserId = created.body.userId as string;

    const firstTenantStaff = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${ownerToken}`);
    const secondTenantStaff = await request(app)
      .get('/api/restaurant/staff')
      .set('Authorization', `Bearer ${otherOwnerToken}`);

    expect(firstTenantStaff.body.staff.map((member: { userId: string }) => member.userId))
      .toContain(firstStaffUserId);
    expect(firstTenantStaff.body.staff.map((member: { userId: string }) => member.userId))
      .not.toContain(secondStaffUserId);
    expect(secondTenantStaff.body.staff.map((member: { userId: string }) => member.userId))
      .toContain(secondStaffUserId);

    const crossTenantPinLogin = await request(app)
      .post('/api/auth/pin-login')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: secondStaffUserId, pin: '5931' });
    expect([401, 403, 404]).toContain(crossTenantPinLogin.status);
  });
});
