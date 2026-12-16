import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns/promises';
import { closeDatabase, generateId, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { encryptSecret } from '../server/secrets.ts';
import {
  computeExponentialBackoffIso,
  enqueueFailedEmail,
  processPendingEmailQueue,
} from '../server/services/emailQueueService.ts';
import { retryPendingFneInvoices } from '../server/services/restaurant/fneService.ts';
import { retryFailedWhatsappMessages } from '../server/services/whatsappService.ts';
import {
  getDistributedObservabilitySnapshot,
  getObservabilitySnapshot,
  isRedisObservabilityConfigured,
  parseAndValidateSentryDsn,
  recordDomainFailure,
  recordDomainSuccess,
  recordHttpMetric,
  resetObservabilityForTests,
  sendRealtimeAlert,
  validateExternalHttpsTarget,
} from '../server/services/observabilityService.ts';
import { resolvePreviousCalendarMonth } from '../server/services/cronService.ts';

let server: http.Server;
let baseUrl: string;

const originalFetch = globalThis.fetch;

async function req(
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await originalFetch(`${baseUrl}${path}`, {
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
let prevCronSecret: string | undefined;
let prevAuditSecret: string | undefined;
let prevArchiveSecret: string | undefined;

test.before(async () => {
  prevEncryptionKey = process.env.APP_ENCRYPTION_KEY;
  prevCronSecret = process.env.CRON_SECRET;
  prevAuditSecret = process.env.AUDIT_HMAC_SECRET;
  prevArchiveSecret = process.env.ACCOUNTING_ARCHIVE_HMAC_SECRET;

  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.CRON_SECRET = 'test-cron-secret-restomax-2026';
  process.env.AUDIT_HMAC_SECRET = 'test-audit-hmac-secret-restomax-2026';
  process.env.ACCOUNTING_ARCHIVE_HMAC_SECRET = 'test-archive-hmac-secret-restomax-2026';

  resetObservabilityForTests();
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  globalThis.fetch = originalFetch;
  mock.restoreAll();
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  if (prevEncryptionKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = prevEncryptionKey;
  if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = prevCronSecret;
  if (prevAuditSecret === undefined) delete process.env.AUDIT_HMAC_SECRET;
  else process.env.AUDIT_HMAC_SECRET = prevAuditSecret;
  if (prevArchiveSecret === undefined) delete process.env.ACCOUNTING_ARCHIVE_HMAC_SECRET;
  else process.env.ACCOUNTING_ARCHIVE_HMAC_SECRET = prevArchiveSecret;
});

test('1. FNE PENDING_SYNC exponential backoff, cron recovery, terminal FAILED, and manual retry endpoint', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '93.184.216.34', family: 4 },
  ]);

  let fneRemoteMode: 'FAIL_503' | 'SUCCESS' = 'FAIL_503';
  let remoteCallCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    if (url.includes('dgi-prod.test')) {
      remoteCallCount += 1;
      if (fneRemoteMode === 'FAIL_503') {
        return new Response(JSON.stringify({ message: 'DGI gateway timeout' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          reference: `DGI-OK-${remoteCallCount}`,
          token: `DGI-TOK-${remoteCallCount}`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const cfgRes = await req('/api/restaurant/fne/settings', {
      method: 'PATCH',
      token,
      body: {
        fneEnabled: true,
        fneMode: 'PRODUCTION',
        fneNcc: '2401928K',
        fneTaxRegime: 'RNI',
        fneEstablishment: 'Le Sillage',
        fnePointOfSale: 'CAISSE-01',
        fneApiUrl: 'https://api.dgi-prod.test/ws/invoices',
        fneApiKey: 'prod-dgi-secret-key',
      },
    });
    assert.equal(cfgRes.status, 200);

    // 1a. Initial production failure puts invoice in PENDING_SYNC with retry scheduling
    const cert1 = await req('/api/restaurant/fne/certify', {
      method: 'POST',
      token,
      body: {
        sourceType: 'MANUAL',
        clientType: 'B2C',
        clientName: 'Client Reprise FNE',
        items: [{ description: 'Menu Complet', quantity: 1, unitPriceHtXof: 10000 }],
      },
    });
    assert.equal(cert1.status, 201);
    const inv1 = cert1.data.invoice as {
      id: string;
      status: string;
      retryCount: number;
      nextRetryAt: string | null;
    };
    assert.equal(inv1.status, 'PENDING_SYNC');
    assert.equal(inv1.retryCount, 0);
    assert.ok(inv1.nextRetryAt);

    // Next retry is in the future, so non-forced cron pass skips it
    const skippedRun = await retryPendingFneInvoices({ restaurantId: 'rest_sillage_01' });
    assert.equal(skippedRun.processed, 0);

    // Make due, still failing -> increments retryCount & computes backoff
    await getKnex()('fne_invoices')
      .where('id', inv1.id)
      .update({ next_retry_at: new Date(Date.now() - 5000).toISOString() });

    const failRetryRun = await retryPendingFneInvoices({ restaurantId: 'rest_sillage_01' });
    assert.equal(failRetryRun.processed, 1);
    assert.equal(failRetryRun.rescheduled, 1);

    const rowAfterFail = (await getKnex()('fne_invoices')
      .select('status', 'retry_count', 'next_retry_at')
      .where('id', inv1.id)
      .first()) as { status: string; retry_count: number; next_retry_at: string };
    assert.equal(rowAfterFail.status, 'PENDING_SYNC');
    assert.equal(Number(rowAfterFail.retry_count), 1);
    assert.ok(new Date(rowAfterFail.next_retry_at).getTime() > Date.now());

    // Now DGI recovers -> forced retry certifies invoice
    fneRemoteMode = 'SUCCESS';
    const okRetryRun = await retryPendingFneInvoices({
      restaurantId: 'rest_sillage_01',
      forceDue: true,
    });
    assert.equal(okRetryRun.processed, 1);
    assert.equal(okRetryRun.certified, 1);

    const rowRecovered = (await getKnex()('fne_invoices')
      .select('status', 'fne_reference', 'fne_token', 'next_retry_at')
      .where('id', inv1.id)
      .first()) as { status: string; fne_reference: string; fne_token: string; next_retry_at: string | null };
    assert.equal(rowRecovered.status, 'CERTIFIED');
    assert.ok(rowRecovered.fne_reference.startsWith('DGI-OK-'));
    assert.equal(rowRecovered.next_retry_at, null);

    // 1b. Exhausted max_retries marks FAILED, then manual POST /fne/:id/retry recovers it
    fneRemoteMode = 'FAIL_503';
    const cert2 = await req('/api/restaurant/fne/certify', {
      method: 'POST',
      token,
      body: {
        sourceType: 'MANUAL',
        clientType: 'B2C',
        clientName: 'Client Terminal & Manuel',
        items: [{ description: 'Boisson', quantity: 2, unitPriceHtXof: 2500 }],
      },
    });
    assert.equal(cert2.status, 201);
    const inv2 = cert2.data.invoice as { id: string };
    await getKnex()('fne_invoices')
      .where('id', inv2.id)
      .update({ max_retries: 2, retry_count: 1, next_retry_at: new Date(Date.now() - 1000).toISOString() });

    const terminalRun = await retryPendingFneInvoices({ restaurantId: 'rest_sillage_01' });
    assert.equal(terminalRun.failedPermanently, 1);
    const rowTerminal = (await getKnex()('fne_invoices')
      .select('status')
      .where('id', inv2.id)
      .first()) as { status: string };
    assert.equal(rowTerminal.status, 'FAILED');

    // Manual retry succeeds
    fneRemoteMode = 'SUCCESS';
    const manualRetry = await req(`/api/restaurant/fne/${inv2.id}/retry`, {
      method: 'POST',
      token,
    });
    assert.equal(manualRetry.status, 200);
    assert.equal((manualRetry.data.invoice as { status: string }).status, 'CERTIFIED');
  } finally {
    dnsStub.mock.restore();
    globalThis.fetch = originalFetch;
  }
});

test('2. Encrypted email_retry_queue backoff & notification sync without plaintext exposure', async () => {
  const backoff0 = new Date(computeExponentialBackoffIso(0, 60, 3600, 1_000_000)).getTime();
  const backoff1 = new Date(computeExponentialBackoffIso(1, 60, 3600, 1_000_000)).getTime();
  const backoff2 = new Date(computeExponentialBackoffIso(2, 60, 3600, 1_000_000)).getTime();
  assert.equal(backoff0 - 1_000_000, 60_000);
  assert.equal(backoff1 - 1_000_000, 120_000);
  assert.equal(backoff2 - 1_000_000, 240_000);

  const notifId = generateId('ntf');
  await getKnex()('notifications').insert({
    id: notifId,
    restaurant_id: 'rest_sillage_01',
    type: 'STOCK_ALERT',
    title: 'Stock critique',
    message: 'Alerte test',
    stock_id: null,
    email_dispatched: 0,
    email_recipients: 'chef@lesillage.ci',
    email_status: 'FAILED',
    is_read: 0,
    created_at: new Date().toISOString(),
  });

  const secretToken = 'secret-reset-code-998877';
  const queueId = await enqueueFailedEmail({
    restaurantId: 'rest_sillage_01',
    notificationId: notifId,
    jobType: 'CRITICAL_STOCK_ALERT',
    recipientEmail: 'chef@lesillage.ci',
    subject: 'Alerte Stock Test',
    payload: {
      restaurantName: 'Le Sillage',
      stockName: 'Filet Boeuf',
      unit: 'kg',
      quantity: 1,
      minThreshold: 5,
      recipients: ['chef@lesillage.ci'],
      tokenHint: secretToken,
    },
    errorMessage: 'SMTP initial unreachable',
    maxRetries: 2,
  });

  const stored = (await getKnex()('email_retry_queue')
    .select('payload_encrypted', 'status')
    .where('id', queueId)
    .first()) as { payload_encrypted: string; status: string };
  assert.equal(stored.status, 'PENDING');
  assert.ok(!stored.payload_encrypted.includes(secretToken));
  assert.ok(!stored.payload_encrypted.includes('Filet Boeuf'));

  // Without configured external SMTP, first forced pass reschedules, second hits max_retries -> FAILED
  const pass1 = await processPendingEmailQueue({
    restaurantId: 'rest_sillage_01',
    forceDue: true,
  });
  assert.ok(pass1.rescheduled >= 1);

  const pass2 = await processPendingEmailQueue({
    restaurantId: 'rest_sillage_01',
    forceDue: true,
  });
  assert.ok(pass2.failedPermanently >= 1);

  const afterQueue = (await getKnex()('email_retry_queue')
    .select('status', 'retry_count')
    .where('id', queueId)
    .first()) as { status: string; retry_count: number };
  assert.equal(afterQueue.status, 'FAILED');
  assert.equal(Number(afterQueue.retry_count), 2);

  const afterNotif = (await getKnex()('notifications')
    .select('email_status', 'email_dispatched')
    .where('id', notifId)
    .first()) as { email_status: string; email_dispatched: number };
  assert.equal(afterNotif.email_status, 'FAILED');
  assert.equal(Number(afterNotif.email_dispatched), 0);
});

test('3. WhatsApp FAILED retry updates whatsapp_logs in place and syncs reservation status', async () => {
  const conn = getKnex();
  await conn('restaurants').where('id', 'rest_sillage_01').update({
    whatsapp_enabled: 1,
    whatsapp_phone_number_id: '123456789012345',
    whatsapp_access_token: encryptSecret('wa-test-access-token'),
  });

  const resId = generateId('res');
  await conn('reservations').insert({
    id: resId,
    restaurant_id: 'rest_sillage_01',
    customer_name: 'Kadiatou Traoré',
    customer_phone: '+2250709080706',
    party_size: 4,
    duration_minutes: 90,
    reserved_at: '2027-08-10T19:00:00.000Z',
    table_id: null,
    status: 'PENDING',
    notes: '',
    whatsapp_last_status: 'FAILED',
    created_at: new Date().toISOString(),
  });

  const waLogId = generateId('walog');
  await conn('whatsapp_logs').insert({
    id: waLogId,
    restaurant_id: 'rest_sillage_01',
    reservation_id: resId,
    recipient_phone: '2250709080706',
    message_type: 'RESERVATION_CONFIRMATION',
    body: 'Votre table est confirmée.',
    status: 'FAILED',
    external_message_id: '',
    error_message: 'Network timeout',
    retry_count: 0,
    max_retries: 4,
    next_retry_at: new Date(Date.now() - 5000).toISOString(),
    created_at: new Date().toISOString(),
  });

  let waShouldFail = true;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    if (url.includes('graph.facebook.com')) {
      if (waShouldFail) {
        return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
          status: 429,
        });
      }
      return new Response(
        JSON.stringify({ messages: [{ id: 'wamid.recovered.999' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const attempt1 = await retryFailedWhatsappMessages({ restaurantId: 'rest_sillage_01' });
    assert.equal(attempt1.rescheduled, 1);

    const logAfter1 = (await conn('whatsapp_logs')
      .select('status', 'retry_count')
      .where('id', waLogId)
      .first()) as { status: string; retry_count: number };
    assert.equal(logAfter1.status, 'FAILED');
    assert.equal(Number(logAfter1.retry_count), 1);

    waShouldFail = false;
    const attempt2 = await retryFailedWhatsappMessages({
      restaurantId: 'rest_sillage_01',
      forceDue: true,
    });
    assert.equal(attempt2.sent, 1);

    const allLogsForRes = await conn('whatsapp_logs').where('reservation_id', resId);
    assert.equal(allLogsForRes.length, 1);
    assert.equal(allLogsForRes[0].status, 'SENT');
    assert.equal(allLogsForRes[0].external_message_id, 'wamid.recovered.999');

    const resRow = (await conn('reservations')
      .select('whatsapp_last_status', 'whatsapp_last_message_id')
      .where('id', resId)
      .first()) as { whatsapp_last_status: string; whatsapp_last_message_id: string };
    assert.equal(resRow.whatsapp_last_status, 'SENT');
    assert.equal(resRow.whatsapp_last_message_id, 'wamid.recovered.999');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('4. Dedicated /api/cron/run auth fail-closed, reservation expiry, subscription grace lifecycle, token pruning & period archiving', async () => {
  const conn = getKnex();

  // 4a. Fail-closed auth checks
  const unauthCron = await req('/api/cron/run', { method: 'GET' });
  assert.equal(unauthCron.status, 401);

  const badSecretCron = await req('/api/cron/run', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-secret' },
  });
  assert.equal(badSecretCron.status, 401);

  // 4b. Seed overdue CONFIRMED reservation tied to RESERVED table
  const tableId = generateId('tbl');
  await conn('dining_tables').insert({
    id: tableId,
    restaurant_id: 'rest_sillage_01',
    zone: 'Terrasse',
    label: 'T-CRON',
    capacity: 4,
    status: 'RESERVED',
  });
  const overdueResId = generateId('res');
  await conn('reservations').insert({
    id: overdueResId,
    restaurant_id: 'rest_sillage_01',
    customer_name: 'No Show Client',
    customer_phone: '+2250700000001',
    party_size: 2,
    duration_minutes: 60,
    reserved_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    table_id: tableId,
    status: 'CONFIRMED',
    notes: '',
    created_at: new Date().toISOString(),
  });

  // 4c. Seed tenant 1: ACTIVE subscription past due -> PAST_DUE
  const rPastDue = generateId('rest');
  await conn('tenants').insert({
    id: rPastDue,
    name: 'Bistro Grace',
    slug: 'bistro-grace',
    email: 'grace@restomax.ci',
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
  });
  await conn('restaurants').insert({
    id: rPastDue,
    name: 'Bistro Grace',
    slug: 'bistro-grace',
    email: 'grace@restomax.ci',
    phone: '+22501010101',
    address: 'Abidjan',
    city: 'Abidjan',
    country: 'CI',
    currency: 'XOF',
    timezone: 'Africa/Abidjan',
    tax_rate_percent: 18,
    service_fee_percent: 0,
    opening_hours: '08h-23h',
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
  });
  const subPastDue = generateId('sub');
  await conn('subscriptions').insert({
    id: subPastDue,
    restaurant_id: rPastDue,
    plan_id: 'plan_pro',
    billing_cycle: 'MONTHLY',
    status: 'ACTIVE',
    current_period_start: new Date(Date.now() - 35 * 86_400_000).toISOString(),
    current_period_end: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    created_at: new Date().toISOString(),
  });

  // 4d. Seed tenant 2: PAST_DUE past grace days -> SUSPENDED + session_version bump
  const rSuspend = generateId('rest');
  await conn('tenants').insert({
    id: rSuspend,
    name: 'Maquis Expiré',
    slug: 'maquis-expire',
    email: 'expire@restomax.ci',
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
  });
  await conn('restaurants').insert({
    id: rSuspend,
    name: 'Maquis Expiré',
    slug: 'maquis-expire',
    email: 'expire@restomax.ci',
    phone: '+22502020202',
    address: 'Abidjan',
    city: 'Abidjan',
    country: 'CI',
    currency: 'XOF',
    timezone: 'Africa/Abidjan',
    tax_rate_percent: 18,
    service_fee_percent: 0,
    opening_hours: '08h-23h',
    status: 'ACTIVE',
    created_at: new Date().toISOString(),
  });
  const ownerExpiredId = generateId('usr');
  await conn('users').insert({
    id: ownerExpiredId,
    email: 'owner.expire@restomax.ci',
    password_hash: 'hash',
    full_name: 'Owner Expiré',
    phone: '',
    role: 'OWNER',
    tenant_id: rSuspend,
    status: 'ACTIVE',
    email_verified: 1,
    token_version: 1,
    created_at: new Date().toISOString(),
  });
  await conn('restaurant_members').insert({
    id: generateId('mem'),
    restaurant_id: rSuspend,
    user_id: ownerExpiredId,
    role: 'OWNER',
    custom_permissions_json: '[]',
    created_at: new Date().toISOString(),
  });
  const subSuspend = generateId('sub');
  await conn('subscriptions').insert({
    id: subSuspend,
    restaurant_id: rSuspend,
    plan_id: 'plan_pro',
    billing_cycle: 'MONTHLY',
    status: 'PAST_DUE',
    past_due_since: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    current_period_start: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    current_period_end: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    created_at: new Date().toISOString(),
  });

  // 4e. Seed expired auth_tokens, qr_table_sessions, rate_limit_buckets + valid future ones
  const expTokId = generateId('tok');
  const validTokId = generateId('tok');
  await conn('auth_tokens').insert([
    {
      id: expTokId,
      user_id: ownerExpiredId,
      email: 'owner.expire@restomax.ci',
      token_hash: 'h1',
      token_type: 'EMAIL_VERIFY',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      created_at: new Date().toISOString(),
    },
    {
      id: validTokId,
      user_id: ownerExpiredId,
      email: 'owner.expire@restomax.ci',
      token_hash: 'h2',
      token_type: 'EMAIL_VERIFY',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      created_at: new Date().toISOString(),
    },
  ]);

  const expQrSess = generateId('qrs');
  await conn('qr_table_sessions').insert({
    id: expQrSess,
    restaurant_id: 'rest_sillage_01',
    table_id: tableId,
    qr_token: 'qr-old',
    expires_at: new Date(Date.now() - 60_000).toISOString(),
    created_at: new Date().toISOString(),
  });

  await conn('rate_limit_buckets').insert([
    {
      bucket_key: 'cron:expired-bucket',
      hits: 3,
      reset_at_ms: Date.now() - 10_000,
      updated_at: new Date().toISOString(),
    },
    {
      bucket_key: 'cron:live-bucket',
      hits: 1,
      reset_at_ms: Date.now() + 120_000,
      updated_at: new Date().toISOString(),
    },
  ]);

  // 4f. Seed an accounting entry in previous calendar month so cron auto-seals its archive
  const prevMonth = resolvePreviousCalendarMonth(new Date());
  const prevEntryId = generateId('acce');
  await conn('accounting_entries').insert({
    id: prevEntryId,
    restaurant_id: 'rest_sillage_01',
    entry_number: 'VE-CRON-0001',
    entry_date: `${prevMonth}-15`,
    journal_code: 'VE',
    reference: 'CRON-PREV',
    description: 'Vente mois clos cron',
    source_type: 'MANUAL',
    source_id: null,
    status: 'POSTED',
    reversed_entry_id: null,
    total_debit_xof: 10000,
    total_credit_xof: 10000,
    created_by_user_id: null,
    created_at: new Date().toISOString(),
  });

  // Execute authorized cron GET
  const cronRes = await req('/api/cron/run', {
    method: 'GET',
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  assert.equal(cronRes.status, 200);
  assert.equal(cronRes.data.status, 'SUCCESS');

  const resAfter = (await conn('reservations').where('id', overdueResId).first()) as { status: string };
  assert.equal(resAfter.status, 'EXPIRED');
  const tblAfter = (await conn('dining_tables').where('id', tableId).first()) as { status: string };
  assert.equal(tblAfter.status, 'AVAILABLE');

  const sub1After = (await conn('subscriptions').where('id', subPastDue).first()) as {
    status: string;
    past_due_since: string | null;
  };
  assert.equal(sub1After.status, 'PAST_DUE');
  assert.ok(sub1After.past_due_since);

  const sub2After = (await conn('subscriptions').where('id', subSuspend).first()) as {
    status: string;
    expired_at: string | null;
  };
  assert.equal(sub2After.status, 'SUSPENDED');
  assert.ok(sub2After.expired_at);

  const rest2After = (await conn('restaurants').where('id', rSuspend).first()) as { status: string };
  assert.equal(rest2After.status, 'SUSPENDED');
  const ownerAfter = (await conn('users').where('id', ownerExpiredId).first()) as {
    token_version: number;
  };
  assert.equal(Number(ownerAfter.token_version), 2);

  assert.equal(await conn('auth_tokens').where('id', expTokId).first(), undefined);
  assert.ok(await conn('auth_tokens').where('id', validTokId).first());
  assert.equal(await conn('qr_table_sessions').where('id', expQrSess).first(), undefined);
  assert.equal(
    await conn('rate_limit_buckets').where('bucket_key', 'cron:expired-bucket').first(),
    undefined,
  );
  assert.ok(
    await conn('rate_limit_buckets').where('bucket_key', 'cron:live-bucket').first(),
  );

  const autoArchive = (await conn('accounting_archives')
    .where({ restaurant_id: 'rest_sillage_01', period_month: prevMonth })
    .first()) as { trigger_mode: string } | undefined;
  assert.ok(autoArchive);
  assert.equal(autoArchive.trigger_mode, 'CRON');

  // Verify SuperAdmin can inspect cron runs history
  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  assert.equal(saLogin.status, 200);
  const saToken = String(saLogin.data.token);

  const runsRes = await req('/api/superadmin/cron/runs', { token: saToken });
  assert.equal(runsRes.status, 200);
  assert.ok(Array.isArray(runsRes.data.runs) && runsRes.data.runs.length >= 1);
});

test('5. Tamper-evident hash-chained audit logs detect SQL mutations and HMAC tampering', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const ownerToken = String(login.data.token);

  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  const saToken = String(saLogin.data.token);

  // Trigger a chained tenant audit log
  await req('/api/restaurant/settings', {
    method: 'PATCH',
    token: ownerToken,
    body: { openingHours: '09h00 - 23h30' },
  });

  const tenantVerify = await req('/api/restaurant/audit-logs/verify', { token: ownerToken });
  assert.equal(tenantVerify.status, 200);
  assert.equal(tenantVerify.data.valid, true);
  assert.ok(Number(tenantVerify.data.checkedCount) > 0);
  assert.equal((tenantVerify.data.brokenLinks as unknown[]).length, 0);

  const saVerify = await req('/api/superadmin/audit/verify?scope=ALL', { token: saToken });
  assert.equal(saVerify.status, 200);
  assert.equal(saVerify.data.valid, true);

  // Tamper directly in DB on a chained row's details
  const conn = getKnex();
  const sampleRow = (await conn('audit_logs')
    .select('id', 'details', 'signature_hmac')
    .where({ restaurant_id: 'rest_sillage_01' })
    .whereNotNull('entry_hash')
    .orderBy('chain_seq', 'asc')
    .first()) as { id: string; details: string; signature_hmac: string };
  assert.ok(sampleRow);

  await conn('audit_logs')
    .where('id', sampleRow.id)
    .update({ details: 'ALTÉRATION FRAUDULEUSE SQL' });

  const tamperedVerify = await req('/api/restaurant/audit-logs/verify', { token: ownerToken });
  assert.equal(tamperedVerify.status, 200);
  assert.equal(tamperedVerify.data.valid, false);
  assert.ok((tamperedVerify.data.brokenLinks as unknown[]).length >= 1);

  // Restore details -> test HMAC tampering detection
  await conn('audit_logs').where('id', sampleRow.id).update({
    details: sampleRow.details,
    signature_hmac: '0'.repeat(64),
  });
  const hmacTampered = await req('/api/restaurant/audit-logs/verify', { token: ownerToken });
  assert.equal(hmacTampered.status, 200);
  assert.equal(hmacTampered.data.valid, false);

  // Restore original signature so chain remains clean
  await conn('audit_logs')
    .where('id', sampleRow.id)
    .update({ signature_hmac: sampleRow.signature_hmac });
  const restoredVerify = await req('/api/restaurant/audit-logs/verify', { token: ownerToken });
  assert.equal(restoredVerify.data.valid, true);
});

test('6. Signed monthly SYSCOHADA + FNE archives creation, verification, tamper detection & JSON export', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const token = String(login.data.token);

  const accRes = await req('/api/restaurant/accounting', { token });
  assert.equal(accRes.status, 200);
  const accounts = accRes.data.accounts as Array<{ id: string; code: string }>;
  const acc571 = accounts.find((a) => a.code === '571')!;
  const acc521 = accounts.find((a) => a.code === '521')!;

  const periodMonth = '2026-03';
  const entryRes = await req('/api/restaurant/accounting/entries', {
    method: 'POST',
    token,
    body: {
      entryDate: `${periodMonth}-12`,
      journalCode: 'TR',
      reference: 'ARC-TEST-01',
      description: 'Versement archive mars',
      lines: [
        { accountId: acc521.id, debitXof: 75000, creditXof: 0 },
        { accountId: acc571.id, debitXof: 0, creditXof: 75000 },
      ],
    },
  });
  assert.equal(entryRes.status, 201);
  const entryId = String((entryRes.data.entry as { id: string }).id);

  const createArc = await req('/api/restaurant/accounting/archives', {
    method: 'POST',
    token,
    body: { periodMonth },
  });
  assert.equal(createArc.status, 201);
  const arc = createArc.data.archive as {
    id: string;
    periodMonth: string;
    archiveHash: string;
    signatureHmac: string;
    entryCount: number;
  };
  assert.equal(arc.periodMonth, periodMonth);
  assert.ok(arc.entryCount >= 1);
  assert.ok(arc.archiveHash.length === 64);

  const verifyOk = await req(`/api/restaurant/accounting/archives/${arc.id}/verify`, {
    token,
  });
  assert.equal(verifyOk.status, 200);
  assert.equal(verifyOk.data.valid, true);
  assert.equal(verifyOk.data.sealValid, true);
  assert.equal(verifyOk.data.liveLedgerMatch, true);

  const verifyPostOk = await req(`/api/restaurant/accounting/archives/${arc.id}/verify`, {
    method: 'POST',
    token,
  });
  assert.equal(verifyPostOk.status, 200);
  assert.equal(verifyPostOk.data.valid, true);
  assert.equal(verifyPostOk.data.sealValid, true);
  assert.equal(verifyPostOk.data.liveLedgerMatch, true);

  const exportRes = await req(`/api/restaurant/accounting/archives/${arc.id}/export`, {
    token,
  });
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.data.standard, 'SYSCOHADA-FNE-ARCHIVE-V1');
  assert.ok(exportRes.data.snapshot);

  // Tamper live ledger line in DB -> verification detects divergence
  const conn = getKnex();
  const firstLine = (await conn('accounting_entry_lines')
    .select('id', 'debit_xof')
    .where('entry_id', entryId)
    .orderBy('line_order', 'asc')
    .first()) as { id: string; debit_xof: number };
  await conn('accounting_entry_lines').where('id', firstLine.id).update({ debit_xof: 999999 });

  const verifyTampered = await req(`/api/restaurant/accounting/archives/${arc.id}/verify`, {
    token,
  });
  assert.equal(verifyTampered.status, 200);
  assert.equal(verifyTampered.data.valid, false);
  assert.equal(verifyTampered.data.liveLedgerMatch, false);
  assert.ok((verifyTampered.data.reasons as string[]).length >= 1);

  await conn('accounting_entry_lines')
    .where('id', firstLine.id)
    .update({ debit_xof: firstLine.debit_xof });
});

test('7. Observability P95/5xx metrics, SSRF guards, Sentry/OTLP export & alert cooldown deduplication', async () => {
  resetObservabilityForTests();

  // SSRF validations
  assert.equal((await validateExternalHttpsTarget('http://collector.example.com')).ok, false);
  assert.equal((await validateExternalHttpsTarget('https://127.0.0.1/metrics')).ok, false);
  assert.equal((await validateExternalHttpsTarget('https://169.254.169.254/latest')).ok, false);
  assert.equal((await validateExternalHttpsTarget('https://internal.local/hook')).ok, false);
  assert.equal(
    await parseAndValidateSentryDsn('http://pub@sentry.example.com/1'),
    null,
  );

  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'superadmin@restomax.ci', password: 'RestoMax2026!' },
  });
  const saToken = String(saLogin.data.token);

  // Trigger a payment webhook failure via invalid signature
  const prevWhSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = 'test-payment-ipn-secret';
  try {
    const badWebhook = await req('/api/public/webhooks/payments', {
      method: 'POST',
      body: { status: 'completed' },
    });
    assert.equal(badWebhook.status, 401);
  } finally {
    if (prevWhSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevWhSecret;
  }

  await new Promise((resolve) => setTimeout(resolve, 25));

  const metricsBeforeFlush = await req('/api/superadmin/observability', { token: saToken });
  assert.equal(metricsBeforeFlush.status, 200);
  const httpStats = metricsBeforeFlush.data.http as {
    totalRequests: number;
    latencyMs: { p95: number };
  };
  assert.ok(httpStats.totalRequests >= 2);
  assert.ok(httpStats.latencyMs.p95 >= 0);
  const domains = metricsBeforeFlush.data.domains as Record<
    string,
    { failureCount: number }
  >;
  assert.ok(domains.payment_webhook.failureCount >= 1);

  // Mock external collectors (Sentry, OTLP, Alert Webhook)
  const prevSentry = process.env.SENTRY_DSN;
  const prevOtlp = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const prevWebhook = process.env.OBSERVABILITY_ALERT_WEBHOOK_URL;
  const prevCooldown = process.env.OBSERVABILITY_ALERT_COOLDOWN_MS;

  process.env.SENTRY_DSN = 'https://publickey123@o123.ingest.sentry.io/456789';
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'https://otel.collector.example.com';
  process.env.OBSERVABILITY_ALERT_WEBHOOK_URL = 'https://alerts.example.com/hook';
  process.env.OBSERVABILITY_ALERT_COOLDOWN_MS = '60000';

  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '93.184.216.34', family: 4 },
  ]);

  const capturedExternalUrls: string[] = [];
  let sentryPayload = '';
  let otlpPayload: Record<string, unknown> = {};
  let webhookCalls = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    capturedExternalUrls.push(url);
    if (url.includes('ingest.sentry.io/api/456789/envelope/')) {
      sentryPayload = String(init?.body || '');
      return new Response(JSON.stringify({ id: 'evt1' }), { status: 200 });
    }
    if (url.includes('otel.collector.example.com/v1/metrics')) {
      otlpPayload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response('{}', { status: 200 });
    }
    if (url.includes('alerts.example.com/hook')) {
      webhookCalls += 1;
      return new Response('ok', { status: 200 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const flushRes = await req('/api/superadmin/observability/flush', {
      method: 'POST',
      token: saToken,
    });
    assert.equal(flushRes.status, 200);
    assert.equal((flushRes.data.sentry as { sent: boolean }).sent, true);
    assert.equal((flushRes.data.otlp as { sent: boolean }).sent, true);
    assert.ok(sentryPayload.includes('"type":"event"'));
    assert.ok(Array.isArray(otlpPayload.resourceMetrics));

    // Cooldown deduplication on realtime alert webhook
    const alert1 = await sendRealtimeAlert({
      key: 'test_dedup_key',
      severity: 'CRITICAL',
      title: 'Alerte Test',
      message: 'Premier envoi',
    });
    assert.equal(alert1.webhookSent, true);
    assert.equal(alert1.deduplicated, false);

    const alert2 = await sendRealtimeAlert({
      key: 'test_dedup_key',
      severity: 'CRITICAL',
      title: 'Alerte Test',
      message: 'Doublon dans la fenêtre de cooldown',
    });
    assert.equal(alert2.deduplicated, true);
    assert.equal(webhookCalls, 1);
    assert.ok(getObservabilitySnapshot().exporters.sentryConfigured);
  } finally {
    dnsStub.mock.restore();
    globalThis.fetch = originalFetch;
    if (prevSentry === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = prevSentry;
    if (prevOtlp === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = prevOtlp;
    if (prevWebhook === undefined) delete process.env.OBSERVABILITY_ALERT_WEBHOOK_URL;
    else process.env.OBSERVABILITY_ALERT_WEBHOOK_URL = prevWebhook;
    if (prevCooldown === undefined) delete process.env.OBSERVABILITY_ALERT_COOLDOWN_MS;
    else process.env.OBSERVABILITY_ALERT_COOLDOWN_MS = prevCooldown;
  }
});

test('8. Distributed Redis observability routes pipeline metrics and aggregates multi-instance P95 & 5xx counters', async () => {
  resetObservabilityForTests();
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  const prevPrefix = process.env.OBSERVABILITY_REDIS_PREFIX;

  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.upstash.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';
  process.env.OBSERVABILITY_REDIS_PREFIX = 'restomax:testobs:';

  assert.equal(isRedisObservabilityConfigured(), true);

  const pipelineBatches: Array<Array<Array<string | number>>> = [];
  const zsetMembers: string[] = [];
  let remoteReqCount = 0;
  let remote5xxCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://redis.upstash.test/pipeline') {
      const cmds = JSON.parse(String(init?.body || '[]')) as Array<Array<string | number>>;
      pipelineBatches.push(cmds);
      const responses = cmds.map((cmd) => {
        const op = String(cmd[0]);
        const key = String(cmd[1] || '');
        if (op === 'INCR' && key.endsWith('total_requests')) {
          remoteReqCount += 1;
          return { result: remoteReqCount };
        }
        if (op === 'INCR' && key.endsWith('total_5xx')) {
          remote5xxCount += 1;
          return { result: remote5xxCount };
        }
        if (op === 'ZADD') {
          zsetMembers.push(String(cmd[3] || ''));
          return { result: 1 };
        }
        if (op === 'GET' && key.endsWith('total_requests')) {
          return { result: String(remoteReqCount + 10) }; // Simulate +10 reqs from another instance
        }
        if (op === 'GET' && key.endsWith('total_5xx')) {
          return { result: String(remote5xxCount + 1) };
        }
        if (op === 'ZRANGEBYSCORE') {
          const now = Date.now();
          return {
            result: [...zsetMembers, `${now}:420:502:peer1`, `${now}:45:200:peer2`],
          };
        }
        if (op === 'HGETALL') {
          if (key.endsWith('domain:fne_sync')) {
            return { result: ['successCount', '7', 'failureCount', '2', 'lastFailureMessage', 'Peer DGI 503'] };
          }
          return { result: [] };
        }
        return { result: 'OK' };
      });
      return new Response(JSON.stringify(responses), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    recordHttpMetric({ method: 'GET', path: '/api/health', statusCode: 200, durationMs: 25 });
    recordHttpMetric({ method: 'POST', path: '/api/restaurant/fne/certify', statusCode: 500, durationMs: 180 });
    recordDomainSuccess('fne_sync');
    recordDomainFailure('fne_sync', 'DGI indisponible');

    await new Promise((resolve) => setTimeout(resolve, 25));

    const snap = await getDistributedObservabilitySnapshot();
    assert.equal(snap.storageMode, 'UPSTASH_REDIS');
    assert.equal(snap.exporters.redisConfigured, true);
    assert.equal(snap.http.totalRequests, 12);
    assert.equal(snap.http.total5xx, 2);
    assert.equal(snap.http.requestsInWindow, 4);
    assert.equal(snap.http.errors5xxInWindow, 2);
    assert.equal(snap.http.latencyMs.max, 420);
    assert.equal(snap.domains.fne_sync.successCount, 7);
    assert.equal(snap.domains.fne_sync.failureCount, 2);
    assert.ok(pipelineBatches.length >= 4);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    if (prevPrefix === undefined) delete process.env.OBSERVABILITY_REDIS_PREFIX;
    else process.env.OBSERVABILITY_REDIS_PREFIX = prevPrefix;
    resetObservabilityForTests();
  }
});
