import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('Super Admin platform access boundaries', () => {
  let app: Express;
  let superAdminToken: string;
  let ownerToken: string;

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();

    const superAdminLogin = await request(app).post('/api/auth/login').send({
      email: 'superadmin@restomax.ci',
      password: 'RestoMax2026!',
    });
    expect(superAdminLogin.status).toBe(200);
    superAdminToken = superAdminLogin.body.token as string;

    const ownerLogin = await request(app).post('/api/auth/login').send({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    });
    expect(ownerLogin.status).toBe(200);
    ownerToken = ownerLogin.body.token as string;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('allows Super Admin to read every platform management section', async () => {
    const endpoints = [
      '/api/superadmin/dashboard',
      '/api/superadmin/restaurants',
      '/api/superadmin/plans',
      '/api/superadmin/subscriptions',
      '/api/superadmin/billing',
      '/api/superadmin/users',
      '/api/superadmin/tickets',
      '/api/superadmin/audit',
      '/api/superadmin/settings',
    ];

    for (const endpoint of endpoints) {
      const response = await request(app)
        .get(endpoint)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(response.status).toBe(200);
    }
  });

  it('paginates Super Admin support tickets without duplicating rows', async () => {
    for (const suffix of ['Page-A', 'Page-B']) {
      const created = await request(app)
        .post('/api/superadmin/tickets')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          subject: `Ticket pagination ${suffix}`,
          category: 'Support',
          priority: 'MEDIUM',
          body: `Message initial ${suffix}`,
        });
      expect(created.status).toBe(201);
    }

    const firstPage = await request(app)
      .get('/api/superadmin/tickets?page=1&pageSize=1')
      .set('Authorization', `Bearer ${superAdminToken}`);
    const secondPage = await request(app)
      .get('/api/superadmin/tickets?page=2&pageSize=1')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(firstPage.status).toBe(200);
    expect(secondPage.status).toBe(200);
    expect(firstPage.body.tickets).toHaveLength(1);
    expect(secondPage.body.tickets).toHaveLength(1);
    expect(firstPage.body.tickets[0].id).not.toBe(secondPage.body.tickets[0].id);
    expect(firstPage.body.ticketsHasMore).toBe(true);
    expect(firstPage.body.ticketsPage).toBe(1);
    expect(secondPage.body.ticketsPage).toBe(2);

    const oversizedPage = await request(app)
      .get('/api/superadmin/tickets?page=1&pageSize=101')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(oversizedPage.status).toBe(400);
  });

  it('keeps manual platform invoices in TEST and rejects invalid payment-state transitions', async () => {
    const created = await request(app)
      .post('/api/superadmin/billing')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        restaurantId: 'rest_sillage_01',
        planId: 'plan_pro',
        amountXof: 15000,
        billingCycle: 'MONTHLY',
        paymentMethod: 'CASH',
        status: 'PENDING',
      });
    expect(created.status).toBe(201);

    const billing = await request(app)
      .get('/api/superadmin/billing')
      .set('Authorization', `Bearer ${superAdminToken}`);
    const invoice = billing.body.invoices.find(
      (row: { id: string }) => row.id === created.body.id,
    );
    expect(invoice).toMatchObject({ status: 'PENDING', mode: 'TEST' });

    const cancelled = await request(app)
      .patch(`/api/superadmin/billing/${created.body.id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);

    const markCancelledPaid = await request(app)
      .post(`/api/superadmin/billing/${created.body.id}/mark-paid`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(markCancelledPaid.status).toBe(409);

    const paidOnCreation = await request(app)
      .post('/api/superadmin/billing')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        restaurantId: 'rest_sillage_01',
        planId: 'plan_pro',
        amountXof: 22000,
        billingCycle: 'MONTHLY',
        paymentMethod: 'CASH',
        status: 'PAID',
      });
    expect(paidOnCreation.status).toBe(201);
    const paidFirstTime = await request(app)
      .post(`/api/superadmin/billing/${paidOnCreation.body.id}/mark-paid`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(paidFirstTime.status).toBe(200);
    expect(paidFirstTime.body.alreadyPaid).toBe(true);

    const pendingForPayment = await request(app)
      .post('/api/superadmin/billing')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        restaurantId: 'rest_sillage_01',
        planId: 'plan_pro',
        amountXof: 18000,
        billingCycle: 'MONTHLY',
        paymentMethod: 'CASH',
        status: 'PENDING',
      });
    expect(pendingForPayment.status).toBe(201);
    const firstPayment = await request(app)
      .post(`/api/superadmin/billing/${pendingForPayment.body.id}/mark-paid`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(firstPayment.status).toBe(200);
    expect(firstPayment.body.alreadyPaid).toBe(false);
    const repeatedPayment = await request(app)
      .post(`/api/superadmin/billing/${pendingForPayment.body.id}/mark-paid`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(repeatedPayment.status).toBe(200);
    expect(repeatedPayment.body.alreadyPaid).toBe(true);

    const unsupportedCreateStatus = await request(app)
      .post('/api/superadmin/billing')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        restaurantId: 'rest_sillage_01',
        amountXof: 15000,
        status: 'FAILED',
      });
    expect(unsupportedCreateStatus.status).toBe(400);

    const unsupportedUpdateStatus = await request(app)
      .patch(`/api/superadmin/billing/${created.body.id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'REFUNDED' });
    expect(unsupportedUpdateStatus.status).toBe(400);
  });

  it('converts a lead to one restaurant and makes repeated conversion idempotent', async () => {
    const lead = await request(app)
      .post('/api/public/contact')
      .set('x-forwarded-for', '203.0.113.72')
      .send({
        fullName: 'Prospect Conversion Test',
        email: 'prospect-conversion@example.ci',
        restaurantName: 'Restaurant Prospect',
        city: 'Abidjan',
        message: 'Je souhaite créer mon restaurant avec RestoMAX.',
      });
    expect(lead.status).toBe(201);

    const first = await request(app)
      .post(`/api/superadmin/leads/${lead.body.id}/convert`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Restaurant Conversion Test',
        city: 'Abidjan',
        planCode: 'PROFESSIONNEL',
      });
    expect(first.status).toBe(201);
    expect(first.body.alreadyConverted).toBe(false);
    expect(first.body.restaurantId).toBeTruthy();

    const second = await request(app)
      .post(`/api/superadmin/leads/${lead.body.id}/convert`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Restaurant Conversion Test',
        city: 'Abidjan',
        planCode: 'PROFESSIONNEL',
      });
    expect(second.status).toBe(200);
    expect(second.body.alreadyConverted).toBe(true);
    expect(second.body.restaurantId).toBe(first.body.restaurantId);
  });

  it('returns 404 when Super Admin tries to change a non-existent user', async () => {
    const response = await request(app)
      .patch('/api/superadmin/users/user_does_not_exist/status')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'SUSPENDED' });
    expect(response.status).toBe(404);
  });

  it('denies restaurant owners access to every platform management section', async () => {
    const endpoints = [
      '/api/superadmin/dashboard',
      '/api/superadmin/restaurants',
      '/api/superadmin/plans',
      '/api/superadmin/subscriptions',
      '/api/superadmin/billing',
      '/api/superadmin/users',
      '/api/superadmin/tickets',
      '/api/superadmin/audit',
      '/api/superadmin/settings',
    ];

    for (const endpoint of endpoints) {
      const response = await request(app)
        .get(endpoint)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(response.status).toBe(403);
    }
  });
});
