import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';

const createCheckoutMock = jest.fn();

await jest.unstable_mockModule('../services/paymentGatewayService.ts', () => ({
  createUniversalOrderCheckout: createCheckoutMock,
  createUniversalReservationCheckout: jest.fn(),
  createUniversalSubscriptionCheckout: jest.fn(),
  confirmUniversalPaymentSession: jest.fn(),
  normalizePaymentProvider: (raw?: string) => raw || 'UNIVERSAL_API',
  isPaymentSimulationAllowed: () => false,
  resolvePaymentPlatformCredentials: async () => ({
    mode: 'LIVE',
    provider: 'UNIVERSAL_API',
    apiUrl: 'https://sandbox.restomax-pay.com/v1',
    publicKey: 'test-public-key',
    secretKey: 'test-secret-key',
    webhookSecret: 'test-webhook-secret',
    configured: true,
  }),
  signUniversalWebhookPayload: jest.fn(() => 'mock-signature'),
  verifyUniversalWebhookSignature: jest.fn(async () => ({ valid: true, origin: 'PLATFORM' as const })),
  isWebhookSignatureAllowedForTarget: jest.fn(() => true),
  validateGatewayApiUrl: jest.fn(async (url: string) => ({ ok: true, url: new URL(url) })),
  validateGatewayApiUrlSyntax: jest.fn((url: string) => ({ ok: true, url: new URL(url) })),
  resolvePinnedGatewayAddress: jest.fn(async () => ({ address: '93.184.216.34', family: 4 as const })),
  requestPinnedGateway: jest.fn(async () => ({ ok: true, status: 200, bodyText: '' })),
}));

const { createExpressApp } = await import('../app.ts');
const { closeDatabase, getKnex, initTestDatabase } = await import('../db.ts');

describe('Storefront checkout retry after an idempotent order commit', () => {
  let app: ReturnType<typeof createExpressApp>;

  beforeAll(async () => {
    await initTestDatabase(':memory:');
    app = createExpressApp();
    await getKnex()('restaurants')
      .where({ slug: 'le-sillage-lagune' })
      .update({
        payment_mode: 'LIVE',
        payment_provider: 'UNIVERSAL_API',
        payment_public_key: 'test-public-key',
        payment_secret_key: 'test-secret-key',
        payment_webhook_secret: 'test-webhook-secret',
      });
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('retries a failed checkout and safely replays a successful checkout after a lost response', async () => {
    const storefront = await request(app).get('/api/public/store/le-sillage-lagune');
    expect(storefront.status).toBe(200);
    const item = storefront.body.items[0] as { id: string };
    const pickupSlot = storefront.body.restaurant.pickupSlots[0] || '12:30 - 13:00';
    const idempotencyKey = `store-checkout-retry-${Date.now()}`;
    const payload = {
      orderType: 'CLICK_COLLECT',
      customerName: 'Client Checkout Retry',
      customerPhone: '+2250700000011',
      scheduledSlot: pickupSlot,
      items: [{ menuItemId: item.id, quantity: 1 }],
      payNow: true,
      paymentMethod: 'WAVE',
      paymentPhone: '+2250700000011',
      idempotencyKey,
    };

    createCheckoutMock
      .mockImplementationOnce(async () => {
        throw new Error('simulated payment gateway initialization failure');
      })
      .mockImplementationOnce(async () => ({
        providerMode: 'GATEWAY_API',
        provider: 'UNIVERSAL_API',
        mode: 'LIVE',
        paymentToken: 'provider-token-retry-test',
        checkoutUrl: 'https://checkout.example.test/session-retry-test',
        simulated: false,
      }));

    const failedInitialization = await request(app)
      .post('/api/public/store/le-sillage-lagune/orders')
      .send(payload);
    expect(failedInitialization.status).toBe(502);

    const kx = getKnex();
    const order = await kx('orders')
      .where({ idempotency_key: idempotencyKey })
      .first() as { id: string; status: string } | undefined;
    expect(order).toBeTruthy();
    expect(order?.status).toBe('PENDING');
    expect(
      await kx('orders').where({ idempotency_key: idempotencyKey }).count('* as count').first()
        .then((row) => Number(row?.count || 0)),
    ).toBe(1);
    expect(
      await kx('payments')
        .where({ idempotency_key: `${idempotencyKey}#pay` })
        .count('* as count')
        .first()
        .then((row) => Number(row?.count || 0)),
    ).toBe(0);

    const retriedCheckout = await request(app)
      .post('/api/public/store/le-sillage-lagune/orders')
      .send(payload);
    expect(retriedCheckout.status).toBe(200);
    expect(retriedCheckout.body.deduplicated).toBe(true);
    expect(retriedCheckout.body.order.id).toBe(order?.id);
    expect(retriedCheckout.body.checkoutUrl).toBe(
      'https://checkout.example.test/session-retry-test',
    );
    expect(retriedCheckout.body.payment.status).toBe('PENDING');

    // Simulate a lost HTTP response: the same order and payment key must
    // return the persisted checkout instead of creating a second provider session.
    const lostResponseReplay = await request(app)
      .post('/api/public/store/le-sillage-lagune/orders')
      .send(payload);
    expect(lostResponseReplay.status).toBe(200);
    expect(lostResponseReplay.body.deduplicated).toBe(true);
    expect(lostResponseReplay.body.payment.id).toBe(retriedCheckout.body.payment.id);
    expect(lostResponseReplay.body.checkoutUrl).toBe(retriedCheckout.body.checkoutUrl);
    expect(createCheckoutMock).toHaveBeenCalledTimes(2);
    expect(
      await kx('payments')
        .where({ idempotency_key: `${idempotencyKey}#pay` })
        .count('* as count')
        .first()
        .then((row) => Number(row?.count || 0)),
    ).toBe(1);

    // The tracking-page payment endpoint must reuse the order's already
    // pending provider checkout, even when the browser has a fresh key.
    const trackingToken = String(retriedCheckout.body.order.trackingToken || '');
    expect(trackingToken.length).toBeGreaterThan(10);
    const pendingReplay = await request(app)
      .post(`/api/public/store/le-sillage-lagune/orders/${order?.id}/pay`)
      .send({
        method: 'WAVE',
        phoneNumber: '+2250700000011',
        token: trackingToken,
        idempotencyKey: 'storefront-payment-replay-01',
      });
    expect(pendingReplay.status).toBe(200);
    expect(pendingReplay.body.deduplicated).toBe(true);
    expect(pendingReplay.body.payment.id).toBe(retriedCheckout.body.payment.id);
    expect(pendingReplay.body.checkoutUrl).toBe(retriedCheckout.body.checkoutUrl);

    const changedMethod = await request(app)
      .post(`/api/public/store/le-sillage-lagune/orders/${order?.id}/pay`)
      .send({
        method: 'CARD',
        token: trackingToken,
        idempotencyKey: 'storefront-payment-replay-02',
      });
    expect(changedMethod.status).toBe(409);
    expect(createCheckoutMock).toHaveBeenCalledTimes(2);
  });
});
