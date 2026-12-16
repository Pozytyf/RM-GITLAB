import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { createExpressApp } from '../app.ts';
import { closeDatabase, initTestDatabase } from '../db.ts';
import type { Express } from 'express';

describe('Public contact and demo lead protections', () => {
  let app: Express;
  const clientIp = '203.0.113.41';

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('rate limits contact submissions and does not count honeypot requests', async () => {
    const honeypot = await request(app)
      .post('/api/public/contact')
      .set('x-forwarded-for', clientIp)
      .send({ website: 'https://spam.example' });
    expect(honeypot.status).toBe(200);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app)
        .post('/api/public/contact')
        .set('x-forwarded-for', clientIp)
        .send({
          fullName: 'Demande Contact',
          email: `contact-${attempt}@example.ci`,
          message: 'Je souhaite obtenir des informations.',
        });
      expect(response.status).toBe(201);
    }

    const blocked = await request(app)
      .post('/api/public/contact')
      .set('x-forwarded-for', clientIp)
      .send({
        fullName: 'Demande Contact',
        email: 'contact-limit@example.ci',
        message: 'Je souhaite obtenir des informations.',
      });
    expect(blocked.status).toBe(429);
  });

  it('rate limits demo requests independently from contact messages', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await request(app)
        .post('/api/public/demo-requests')
        .set('x-forwarded-for', clientIp)
        .send({
          fullName: 'Demande Démo',
          email: `demo-${attempt}@example.ci`,
          restaurantName: 'Restaurant Démo',
        });
      expect(response.status).toBe(201);
    }

    const blocked = await request(app)
      .post('/api/public/demo-requests')
      .set('x-forwarded-for', clientIp)
      .send({
        fullName: 'Demande Démo',
        email: 'demo-limit@example.ci',
        restaurantName: 'Restaurant Démo',
      });
    expect(blocked.status).toBe(429);
  });
});
