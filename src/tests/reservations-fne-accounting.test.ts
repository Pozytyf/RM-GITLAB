import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { signUniversalWebhookPayload } from '../server/services/paymentGatewayService.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  Object.assign(headers, options.headers || {});
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawText: text };
  }
  return { status: response.status, data };
}

let prevEncryptionKey: string | undefined;

test.before(async () => {
  prevEncryptionKey = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (prevEncryptionKey === undefined) {
    delete process.env.APP_ENCRYPTION_KEY;
  } else {
    process.env.APP_ENCRYPTION_KEY = prevEncryptionKey;
  }
});

test('1. Reservations daily calendar filter, slot overlap guard & customizable WhatsApp confirmation', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  const tablesRes = await req('/api/restaurant/tables', { token });
  assert.equal(tablesRes.status, 200);
  const tables = tablesRes.data.tables as Array<{ id: string; capacity: number }>;
  assert.ok(tables.length > 0);
  const table = tables[0];

  const targetDate = '2027-06-15';
  const createRes = await req('/api/restaurant/reservations', {
    method: 'POST',
    token,
    body: {
      customerName: 'Awa Kouadio',
      customerPhone: '+2250701020304',
      partySize: Math.min(2, table.capacity),
      durationMinutes: 120,
      reservedAt: `${targetDate}T19:30:00.000Z`,
      tableId: table.id,
      notes: 'Table calme',
      notifyWhatsapp: false,
    },
  });
  assert.equal(createRes.status, 201);
  const resId = String(createRes.data.id);

  const overlapRes = await req('/api/restaurant/reservations', {
    method: 'POST',
    token,
    body: {
      customerName: 'Moussa Diallo',
      customerPhone: '+2250501020304',
      partySize: Math.min(2, table.capacity),
      durationMinutes: 90,
      reservedAt: `${targetDate}T20:15:00.000Z`,
      tableId: table.id,
      notifyWhatsapp: false,
    },
  });
  assert.equal(overlapRes.status, 409);

  const listByDate = await req(`/api/restaurant/reservations?date=${targetDate}`, {
    token,
  });
  assert.equal(listByDate.status, 200);
  const filtered = listByDate.data.reservations as Array<{
    id: string;
    status: string;
    whatsappConfirmedAt: string | null;
    whatsappLastStatus: string;
  }>;
  assert.ok(filtered.some((r) => r.id === resId));

  const waRes = await req(`/api/restaurant/reservations/${resId}/whatsapp`, {
    method: 'POST',
    token,
    body: {
      customMessage: 'Bonjour Awa, votre table est confirmée pour 19h30.',
      confirmReservation: true,
    },
  });
  assert.equal(waRes.status, 200);
  assert.equal(
    String(waRes.data.body),
    'Bonjour Awa, votre table est confirmée pour 19h30.',
  );
  assert.ok(String(waRes.data.waMeLink).startsWith('https://wa.me/'));
  assert.ok(waRes.data.whatsappConfirmedAt);

  const afterWa = await req(`/api/restaurant/reservations?date=${targetDate}`, {
    token,
  });
  const updated = (afterWa.data.reservations as Array<Record<string, unknown>>).find(
    (r) => r.id === resId,
  );
  assert.ok(updated);
  assert.equal(updated.status, 'CONFIRMED');
  assert.ok(updated.whatsappConfirmedAt);
  assert.ok(updated.whatsappLastStatus);
});

test('2. FNE settings encryption/SSRF guard, POS & B2B certification, duplicate prevention, and credit notes', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  // SSRF / non-HTTPS URL rejected
  const ssrfAttempt = await req('/api/restaurant/fne/settings', {
    method: 'PATCH',
    token,
    body: {
      fneEnabled: true,
      fneMode: 'SANDBOX',
      fneApiUrl: 'https://169.254.169.254/latest/meta-data',
    },
  });
  assert.equal(ssrfAttempt.status, 400);

  const nonHttpsAttempt = await req('/api/restaurant/fne/settings', {
    method: 'PATCH',
    token,
    body: {
      fneApiUrl: 'http://api.fne.dgi.gouv.ci/sign',
    },
  });
  assert.equal(nonHttpsAttempt.status, 400);

  const saveCfg = await req('/api/restaurant/fne/settings', {
    method: 'PATCH',
    token,
    body: {
      fneEnabled: true,
      fneMode: 'SANDBOX',
      fneNcc: '2401928K',
      fneTaxRegime: 'RNI',
      fneEstablishment: 'Le Sillage Plateau',
      fnePointOfSale: 'CAISSE-01',
      fneApiUrl: 'https://sandbox.fne.dgi.gouv.ci/ws/sign',
      fneApiKey: 'super-secret-dgi-token-123',
    },
  });
  assert.equal(saveCfg.status, 200);
  const cfgObj = saveCfg.data.settings as Record<string, unknown>;
  assert.equal(cfgObj.fneNcc, '2401928K');
  assert.equal(cfgObj.hasFneApiKey, true);
  assert.equal('fneApiKey' in cfgObj, false);

  const dbResto = (await getKnex()('restaurants')
    .select('fne_api_key')
    .where('id', 'rest_sillage_01')
    .first()) as { fne_api_key: string };
  assert.ok(dbResto.fne_api_key && !dbResto.fne_api_key.includes('super-secret-dgi-token'));

  // Create order & certify FNE
  const menuRes = await req('/api/restaurant/menu', { token });
  const item = (menuRes.data.items as Array<{ id: string }>)[0];
  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Koffi Yao',
      items: [{ menuItemId: item.id, quantity: 2 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const orderObj = orderRes.data.order as { id: string; totalXof: number };

  const certOrder = await req('/api/restaurant/fne/certify', {
    method: 'POST',
    token,
    body: {
      sourceType: 'ORDER',
      sourceId: orderObj.id,
      clientType: 'B2C',
      paymentMethod: 'CASH',
    },
  });
  assert.equal(certOrder.status, 201);
  const fneInv = certOrder.data.invoice as {
    id: string;
    fneReference: string;
    fneToken: string;
    totalTtcXof: number;
    qrPayload: string;
  };
  assert.ok(fneInv.fneReference.startsWith('2401928K-'));
  assert.ok(fneInv.fneToken.startsWith('DGI-'));
  assert.equal(fneInv.totalTtcXof, orderObj.totalXof);
  assert.ok(fneInv.qrPayload.includes(fneInv.fneToken));

  // Duplicate certification blocked
  const dupCert = await req('/api/restaurant/fne/certify', {
    method: 'POST',
    token,
    body: {
      sourceType: 'ORDER',
      sourceId: orderObj.id,
      clientType: 'B2C',
    },
  });
  assert.equal(dupCert.status, 409);

  // Issue partial credit note & verify over-credit guard
  const partialCreditAmt = Math.max(100, Math.floor(fneInv.totalTtcXof / 2));
  const creditRes = await req(`/api/restaurant/fne/${fneInv.id}/credit-note`, {
    method: 'POST',
    token,
    body: {
      amountTtcXof: partialCreditAmt,
      reason: 'Erreur sur plat',
    },
  });
  assert.equal(creditRes.status, 201);
  const creditInv = creditRes.data.invoice as { invoiceType: string; totalTtcXof: number };
  assert.equal(creditInv.invoiceType, 'CREDIT_NOTE');
  assert.equal(creditInv.totalTtcXof, partialCreditAmt);

  const overCredit = await req(`/api/restaurant/fne/${fneInv.id}/credit-note`, {
    method: 'POST',
    token,
    body: {
      amountTtcXof: fneInv.totalTtcXof,
      reason: 'Trop perçu',
    },
  });
  assert.equal(overCredit.status, 409);

  // B2B manual FNE requires clientNcc
  const missingNccB2b = await req('/api/restaurant/fne/certify', {
    method: 'POST',
    token,
    body: {
      sourceType: 'MANUAL',
      clientType: 'B2B',
      clientName: 'Entreprise Sans NCC',
      items: [{ description: 'Traiteur', quantity: 1, unitPriceHtXof: 50000 }],
    },
  });
  assert.equal(missingNccB2b.status, 400);
});

test('3. SYSCOHADA accounting auto-sync, double-entry balance validation, immutable reversal & statements', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  // Initial load seeds default SYSCOHADA accounts
  const initialAcc = await req('/api/restaurant/accounting', { token });
  assert.equal(initialAcc.status, 200);
  const accounts = initialAcc.data.accounts as Array<{ id: string; code: string }>;
  assert.ok(accounts.some((a) => a.code === '701'));
  assert.ok(accounts.some((a) => a.code === '571'));
  assert.ok(accounts.some((a) => a.code === '4431'));

  // Create custom account
  const customAccRes = await req('/api/restaurant/accounting/accounts', {
    method: 'POST',
    token,
    body: { code: '604', label: 'Achats stockés d’emballages' },
  });
  assert.equal(customAccRes.status, 201);

  const acc571 = accounts.find((a) => a.code === '571')!;
  const acc521 = accounts.find((a) => a.code === '521')!;

  // Unbalanced manual entry rejected
  const unbalanced = await req('/api/restaurant/accounting/entries', {
    method: 'POST',
    token,
    body: {
      entryDate: '2026-12-09',
      journalCode: 'OD',
      description: 'Écriture déséquilibrée',
      lines: [
        { accountId: acc521.id, debitXof: 15000, creditXof: 0 },
        { accountId: acc571.id, debitXof: 0, creditXof: 12000 },
      ],
    },
  });
  assert.equal(unbalanced.status, 400);

  // Valid manual entry & reversal
  const balanced = await req('/api/restaurant/accounting/entries', {
    method: 'POST',
    token,
    body: {
      entryDate: '2026-12-09',
      journalCode: 'TR',
      reference: 'VIR-01',
      description: 'Dépôt espèces en banque',
      lines: [
        { accountId: acc521.id, debitXof: 50000, creditXof: 0 },
        { accountId: acc571.id, debitXof: 0, creditXof: 50000 },
      ],
    },
  });
  assert.equal(balanced.status, 201);
  const entryId = String((balanced.data.entry as { id: string }).id);

  const revRes = await req(`/api/restaurant/accounting/entries/${entryId}/reverse`, {
    method: 'POST',
    token,
  });
  assert.equal(revRes.status, 201);

  const dupRev = await req(`/api/restaurant/accounting/entries/${entryId}/reverse`, {
    method: 'POST',
    token,
  });
  assert.equal(dupRev.status, 409);

  // Create expense then run idempotent sync twice
  const expRes = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Électricité & Eau',
      description: 'Facture CIE test',
      amountXof: 25000,
      expenseDate: '2026-12-09',
    },
  });
  assert.equal(expRes.status, 201);

  const sync1 = await req('/api/restaurant/accounting/sync', {
    method: 'POST',
    token,
  });
  assert.equal(sync1.status, 200);
  assert.ok(Number(sync1.data.postedCount) >= 1);

  const sync2 = await req('/api/restaurant/accounting/sync', {
    method: 'POST',
    token,
  });
  assert.equal(sync2.status, 200);
  assert.equal(Number(sync2.data.postedCount), 0);

  const finalAcc = await req(`/api/restaurant/accounting?accountId=${acc571.id}`, {
    token,
  });
  assert.equal(finalAcc.status, 200);
  const trial = finalAcc.data.trialBalance as Array<{
    debitTotalXof: number;
    creditTotalXof: number;
    debitBalanceXof: number;
    creditBalanceXof: number;
  }>;
  const totalDr = trial.reduce((s, r) => s + r.debitTotalXof, 0);
  const totalCr = trial.reduce((s, r) => s + r.creditTotalXof, 0);
  const balDr = trial.reduce((s, r) => s + r.debitBalanceXof, 0);
  const balCr = trial.reduce((s, r) => s + r.creditBalanceXof, 0);
  assert.ok(totalDr > 0);
  assert.equal(totalDr, totalCr);
  assert.equal(balDr, balCr);

  const csvRes = await req('/api/restaurant/accounting/export', { token });
  assert.equal(csvRes.status, 200);
  assert.ok(String(csvRes.data.rawText || '').includes('Journal,Numero_Piece'));
});

test('4. Combo POST/PATCH preserves description, imageUrl, isDailySpecial, and active fields', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  const menuRes = await req('/api/restaurant/menu', { token });
  const item = (menuRes.data.items as Array<{ id: string; name: string }>)[0];
  assert.ok(item);

  const createRes = await req('/api/restaurant/combos', {
    method: 'POST',
    token,
    body: {
      name: 'Formule Midi Complète',
      description: 'Entrée, plat braisé et jus naturel',
      imageUrl: 'https://cdn.example.com/formule-midi.jpg',
      priceXof: 8500,
      isDailySpecial: true,
      active: false,
      items: [{ menuItemId: item.id, label: item.name, quantity: 1 }],
    },
  });
  assert.equal(createRes.status, 201);
  const created = createRes.data.combo as {
    id: string;
    description: string;
    imageUrl: string | null;
    isDailySpecial: boolean;
    active: boolean;
  };
  assert.equal(created.description, 'Entrée, plat braisé et jus naturel');
  assert.equal(created.imageUrl, 'https://cdn.example.com/formule-midi.jpg');
  assert.equal(created.isDailySpecial, true);
  assert.equal(created.active, false);

  const patchRes = await req(`/api/restaurant/combos/${created.id}`, {
    method: 'PATCH',
    token,
    body: {
      description: 'Formule Midi mise à jour',
      isDailySpecial: false,
      active: true,
    },
  });
  assert.equal(patchRes.status, 200);
  const patched = patchRes.data.combo as typeof created;
  assert.equal(patched.description, 'Formule Midi mise à jour');
  assert.equal(patched.isDailySpecial, false);
  assert.equal(patched.active, true);
});

test('5. Reservation deposit confirmation requires exact amount/currency; webhook settles safely', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  const cfgRes = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: {
      reservationEnabled: true,
      reservationDepositXof: 5000,
    },
  });
  assert.equal(cfgRes.status, 200);

  // Direct POST /api/public/reservations must continue refusing forged/unverified deposit claims
  const directForbidden = await req('/api/public/reservations', {
    method: 'POST',
    body: {
      slug: 'le-sillage-lagune',
      customerName: 'Client Direct',
      customerPhone: '+2250701112233',
      customerEmail: 'direct-test@example.ci',
      partySize: 2,
      reservedAt: '2027-07-10T19:00:00.000Z',
      acceptedConditions: true,
      depositPaidXof: 5000,
    },
  });
  assert.equal(directForbidden.status, 409);
  assert.match(String(directForbidden.data.error), /paiement en ligne/i);

  // 1) Initiate deposit checkout (Sandbox simulation)
  const checkoutRes = await req('/api/public/reservations/checkout', {
    method: 'POST',
    body: {
      slug: 'le-sillage-lagune',
      customerName: 'Mariam Touré',
      customerPhone: '+2250702223344',
      customerEmail: 'mariam.toure@example.ci',
      partySize: 4,
      reservedAt: '2027-07-11T19:30:00.000Z',
      acceptedConditions: true,
      paymentMethod: 'WAVE',
      paymentPhone: '+2250702223344',
    },
  });
  assert.equal(checkoutRes.status, 201);
  assert.equal(checkoutRes.data.requiresPayment, true);
  assert.ok(String(checkoutRes.data.paymentToken).startsWith('pay_sim_'));
  assert.ok(String(checkoutRes.data.reservationToken).length > 20);
  const createdCheckoutRes = checkoutRes.data.reservation as {
    id: string;
    depositRequiredXof: number;
    depositStatus: string;
  };
  assert.equal(createdCheckoutRes.depositRequiredXof, 5000);
  assert.equal(createdCheckoutRes.depositStatus, 'PENDING');
  const reservationId = createdCheckoutRes.id;
  const reservationToken = String(checkoutRes.data.reservationToken);
  const paymentToken = String(checkoutRes.data.paymentToken);

  // Missing or wrong token rejected
  const noTokStatus = await req(`/api/public/reservations/${reservationId}/status`);
  assert.equal(noTokStatus.status, 401);

  const wrongTokConfirm = await req(
    `/api/public/reservations/${reservationId}/confirm-deposit`,
    {
      method: 'POST',
      body: { reservationToken: 'invalid-token-value' },
    },
  );
  assert.equal(wrongTokConfirm.status, 401);

  // A simulated session has no independently verified amount/currency and must not settle the deposit.
  const confirmRes = await req(
    `/api/public/reservations/${reservationId}/confirm-deposit`,
    {
      method: 'POST',
      body: { reservationToken },
    },
  );
  assert.equal(confirmRes.status, 400);
  assert.match(String(confirmRes.data.error), /montant exact et devise XOF/i);
  const stillPending = await getKnex()('reservations')
    .select('status', 'deposit_paid_xof', 'deposit_status')
    .where('id', reservationId)
    .first() as { status: string; deposit_paid_xof: number; deposit_status: string };
  assert.equal(stillPending.status, 'PENDING');
  assert.equal(Number(stillPending.deposit_paid_xof), 0);
  assert.equal(stillPending.deposit_status, 'PENDING');

  const statusCheck = await req(
    `/api/public/reservations/${reservationId}/status?token=${encodeURIComponent(reservationToken)}`,
  );
  assert.equal(statusCheck.status, 200);
  assert.equal((statusCheck.data.reservation as { depositStatus: string }).depositStatus, 'PENDING');

  // 2) Second checkout settled via universal payment webhook
  const checkout2 = await req('/api/public/reservations/checkout', {
    method: 'POST',
    body: {
      slug: 'le-sillage-lagune',
      customerName: 'Jean-Luc Bamba',
      customerPhone: '+2250503334455',
      customerEmail: 'jeanluc.bamba@example.ci',
      partySize: 2,
      reservedAt: '2027-07-12T20:00:00.000Z',
      acceptedConditions: true,
      paymentMethod: 'ORANGE_MONEY',
      paymentPhone: '+2250503334455',
    },
  });
  assert.equal(checkout2.status, 201);
  const res2Id = String((checkout2.data.reservation as { id: string }).id);
  const res2Token = String(checkout2.data.paymentToken);
  assert.notEqual(paymentToken, res2Token);

  const prevWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  const webhookSecret = 'test-webhook-secret-reservations-ipn';
  process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
  try {
    // Unsigned webhook must be rejected with 401
    const unsignedWebhook = await req('/api/public/webhooks/payments', {
      method: 'POST',
      body: {
        status: 'completed',
        payment_token: res2Token,
        amount_xof: 5000,
        currency: 'XOF',
        metadata: {
          kind: 'RESERVATION_DEPOSIT',
          reservation_id: res2Id,
          restaurant_id: 'rest_sillage_01',
        },
      },
    });
    assert.equal(unsignedWebhook.status, 401);

    // Underpaid webhook must be rejected with 400
    const underpaidBody = {
      status: 'completed',
      payment_token: res2Token,
      amount_xof: 2000,
      currency: 'XOF',
      metadata: {
        kind: 'RESERVATION_DEPOSIT',
        reservation_id: res2Id,
        restaurant_id: 'rest_sillage_01',
      },
    };
    const underpaidWebhook = await req('/api/public/webhooks/payments', {
      method: 'POST',
      headers: {
        'x-payment-signature': signUniversalWebhookPayload(underpaidBody, webhookSecret),
      },
      body: underpaidBody,
    });
    assert.equal(underpaidWebhook.status, 400);

    // Valid payment webhook settles reservation
    const validBody = {
      status: 'completed',
      payment_token: res2Token,
      amount_xof: 5000,
      currency: 'XOF',
      metadata: {
        kind: 'RESERVATION_DEPOSIT',
        reservation_id: res2Id,
        restaurant_id: 'rest_sillage_01',
      },
    };
    const validSig = signUniversalWebhookPayload(validBody, webhookSecret);
    const validWebhook = await req('/api/public/webhooks/payments', {
      method: 'POST',
      headers: { 'x-payment-signature': validSig },
      body: validBody,
    });
    assert.equal(validWebhook.status, 200);
    assert.equal(validWebhook.data.reservationId, res2Id);
    assert.equal(validWebhook.data.status, 'CONFIRMED');
    assert.equal(validWebhook.data.alreadyPaid, false);

    // Idempotent replay
    const replayWebhook = await req('/api/public/webhooks/payments', {
      method: 'POST',
      headers: { 'x-payment-signature': validSig },
      body: validBody,
    });
    assert.equal(replayWebhook.status, 200);
    assert.equal(replayWebhook.data.deduplicated, true);

    const dbRes2 = (await getKnex()('reservations')
      .select('status', 'deposit_paid_xof', 'deposit_status')
      .where('id', res2Id)
      .first()) as { status: string; deposit_paid_xof: number; deposit_status: string };
    assert.equal(dbRes2.status, 'CONFIRMED');
    assert.equal(Number(dbRes2.deposit_paid_xof), 5000);
    assert.equal(dbRes2.deposit_status, 'PAID');
  } finally {
    if (prevWebhookSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevWebhookSecret;
  }
});

