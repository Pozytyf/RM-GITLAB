import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { WebSocket } from 'ws';
import { closeDatabase, generateId, getKnex, initTestDatabase } from '../server/db.ts';
import { authorizeWebSocketOrigin, setupWebSocketServer } from '../server/ws.ts';
import { resolvePostgresSslConfig } from '../server/db/knexfile.ts';
import { authService } from '../server/services/authService.ts';
import { sendSmtpTestEmail } from '../server/services/mailer.ts';
import { resolvePaymentPlatformCredentials } from '../server/services/paymentGatewayService.ts';
import { assertEncryptionConfig } from '../server/secrets.ts';
import {
  assertWithinRateLimit,
  recordRateLimitHit,
} from '../server/rateLimit.ts';
import { escapeCsvCell } from '../server/services/restaurant/shared.ts';
import { exportOrdersCsv } from '../server/services/restaurant/financeService.ts';
import { exportAccountingCsv } from '../server/services/restaurant/accountingService.ts';
import {
  certifyFneInvoice,
  pinnedHttpsPostJson,
  updateFneSettings,
} from '../server/services/restaurant/fneService.ts';
import { probeHttpsGatewayReachability } from '../server/services/diagnosticsService.ts';
import { resolveSafeBaseUrl } from '../server/controllers/authController.ts';
import { operationsService } from '../server/services/operationsService.ts';
import type { AuthContext } from '../server/auth.ts';
import type { Request } from 'express';

let server: http.Server;
let basePort: number;
let restaurantId: string;
let ownerAuth: AuthContext;
let prevEncKey: string | undefined;
let prevJwtSecret: string | undefined;

test.before(async () => {
  prevEncKey = process.env.APP_ENCRYPTION_KEY;
  prevJwtSecret = process.env.JWT_SECRET;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.JWT_SECRET =
    'audit-test-jwt-secret-key-with-at-least-32-characters-long';

  await initTestDatabase(':memory:');
  const knex = getKnex();
  const rest = await knex('restaurants').select('id', 'name', 'slug').first();
  assert.ok(rest, 'Seeded restaurant expected');
  restaurantId = String(rest.id);

  const ownerUser = await knex('users')
    .select('id', 'email', 'full_name')
    .where({ email: 'proprietaire@lesillage.ci' })
    .first();
  assert.ok(ownerUser, 'Seeded owner expected');

  ownerAuth = {
    sessionId: generateId('sess'),
    userId: String(ownerUser.id),
    email: String(ownerUser.email),
    emailAddress: String(ownerUser.email),
    username: null,
    fullName: String(ownerUser.full_name),
    role: 'OWNER',
    userStatus: 'ACTIVE',
    restaurantId,
    restaurantName: String(rest.name),
    restaurantSlug: String(rest.slug),
    restaurantLogoUrl: null,
    restaurantStatus: 'ACTIVE',
    permissions: ['finance:read', 'finance:write', 'menu:write', 'reports:read'],
  };

  server = http.createServer((_req, res) => {
    res.writeHead(404).end();
  });
  setupWebSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  basePort = (server.address() as { port: number }).port;
});

test.after(async () => {
  await closeDatabase();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (prevEncKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
  else process.env.APP_ENCRYPTION_KEY = prevEncKey;
  if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = prevJwtSecret;
});

test('1. WebSocket Origin check rejects cross-origin upgrades and permits same-origin', async () => {
  assert.equal(
    authorizeWebSocketOrigin({
      headers: { host: 'app.restomax.ci', origin: 'https://evil.example' },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: { host: 'app.restomax.ci', origin: 'null' },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: {
        host: 'app.restomax.ci',
        'x-forwarded-proto': 'https',
        origin: 'http://app.restomax.ci',
      },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: {
        'x-forwarded-host': 'app.restomax.ci, proxy.internal',
        'x-forwarded-proto': 'https',
        origin: 'https://app.restomax.ci',
      },
    }),
    false,
  );
  assert.equal(
    authorizeWebSocketOrigin({
      headers: {
        host: 'app.restomax.ci',
        'x-forwarded-proto': 'https',
        origin: 'https://app.restomax.ci',
      },
    }),
    true,
  );

  // Real HTTP upgrade handshake rejection for forged browser Origin
  const rejectedStatus = await new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${basePort}/ws?room=restaurant:${restaurantId}`,
      { headers: { Origin: 'https://evil-attacker.example' } },
    );
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode || 0);
      ws.terminate();
    });
    ws.on('open', () => {
      ws.terminate();
      reject(new Error('Cross-origin WebSocket upgrade should not succeed'));
    });
    ws.on('error', () => {
      // unexpected-response fires before close/error when 403 is returned
    });
  });
  assert.equal(rejectedStatus, 403);
});

test('2. CSV exports neutralize formula payloads including leading whitespace and tabs', async () => {
  assert.equal(escapeCsvCell('=1+1'), '"\'=1+1"');
  assert.equal(escapeCsvCell('  =HYPERLINK("https://evil","x")'), '"\'  =HYPERLINK(""https://evil"",""x"")"');
  assert.equal(escapeCsvCell('\t+CMD()'), '"\'\t+CMD()"');
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
  assert.equal(escapeCsvCell('Client Normal'), '"Client Normal"');

  const knex = getKnex();
  const orderId = generateId('ord');
  const nowIso = new Date().toISOString();
  await knex('orders').insert({
    id: orderId,
    restaurant_id: restaurantId,
    order_number: 'ORD-CSV-1',
    order_type: 'QR_TABLE',
    customer_name: ' =HYPERLINK("https://attacker.example","Click")',
    customer_phone: '+2250700000000',
    status: 'PAID',
    subtotal_xof: 5000,
    tax_xof: 0,
    discount_xof: 0,
    delivery_fee_xof: 0,
    total_xof: 5000,
    paid_xof: 5000,
    created_at: nowIso,
    updated_at: nowIso,
  });

  const ordersCsv = await exportOrdersCsv(restaurantId);
  assert.match(ordersCsv, /"' =HYPERLINK/);
  assert.match(ordersCsv, /"'\+2250700000000"/);
  assert.doesNotMatch(ordersCsv, /," =HYPERLINK/);

  const accountingCsv = await exportAccountingCsv(restaurantId);
  assert.ok(accountingCsv.startsWith('\uFEFFJournal,Numero_Piece'));
});

test('3. Combos reject unsafe imageUrl schemes and allow safe URLs or data URIs', async () => {
  const knex = getKnex();
  const menuItem = await knex('menu_items')
    .select('id', 'name')
    .where('restaurant_id', restaurantId)
    .first();
  assert.ok(menuItem, 'Seeded menu item expected');

  const baseComboPayload = {
    name: 'Formule Audit Sécurité',
    priceXof: 7500,
    items: [{ label: String(menuItem.name), quantity: 1, menuItemId: String(menuItem.id) }],
  };

  await assert.rejects(
    operationsService.createCombo(ownerAuth, {
      ...baseComboPayload,
      imageUrl: 'javascript:alert(1)',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );

  await assert.rejects(
    operationsService.createCombo(ownerAuth, {
      ...baseComboPayload,
      imageUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );

  const created = await operationsService.createCombo(ownerAuth, {
    ...baseComboPayload,
    imageUrl: 'https://cdn.example.com/combo.webp',
  });
  assert.equal(created?.imageUrl, 'https://cdn.example.com/combo.webp');

  await assert.rejects(
    operationsService.updateCombo(ownerAuth, String(created!.id), {
      imageUrl: 'vbscript:msgbox(1)',
    }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 400,
  );
});

test('4. FNE verification token derives from configured secret without hardcoded fallback literal', async () => {
  delete process.env.FNE_VERIFICATION_SALT;
  process.env.JWT_SECRET = 'secret-alpha-32-chars-minimum-entropy-ok';
  const inv1 = await certifyFneInvoice(ownerAuth, {
    clientName: 'Client Alpha',
    clientType: 'B2C',
    invoiceType: 'SALE',
    items: [{ description: 'Plat test 1', quantity: 1, unitPriceHtXof: 10000, taxRatePercent: 18 }],
  });

  process.env.JWT_SECRET = 'secret-beta-32-chars-minimum-entropy-ok!';
  const inv2 = await certifyFneInvoice(ownerAuth, {
    clientName: 'Client Beta',
    clientType: 'B2C',
    invoiceType: 'SALE',
    items: [{ description: 'Plat test 2', quantity: 1, unitPriceHtXof: 10000, taxRatePercent: 18 }],
  });

  assert.match(inv1.fneToken, /^DGI-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.match(inv2.fneToken, /^DGI-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.notEqual(inv1.fneToken, inv2.fneToken);
});

test('5. B2B proforma conversion locks prevent duplicate conversion and lock cancelled proformas', async () => {
  const proforma = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'PROFORMA',
    clientName: 'Groupe Lagune SA',
    clientCompany: 'Groupe Lagune',
    clientTaxId: 'CI2026999X',
    items: [{ description: 'Banquet direction', quantity: 2, unitPriceXof: 45000 }],
  });
  assert.ok(proforma);

  // Concurrent conversions -> exactly one succeeds and the second fails with 409
  const outcomes = await Promise.allSettled([
    operationsService.convertProformaToInvoice(ownerAuth, proforma.id),
    operationsService.convertProformaToInvoice(ownerAuth, proforma.id),
  ]);
  const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
  const rejected = outcomes.filter((o) => o.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(
    ((rejected[0] as PromiseRejectedResult).reason as { statusCode?: number })?.statusCode,
    409,
  );

  // Converted proforma cannot be edited, cancelled, or deleted
  await assert.rejects(
    operationsService.updateB2bInvoice(ownerAuth, proforma.id, { clientName: 'Modifié' }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, proforma.id, 'CANCELLED'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.deleteB2bInvoice(ownerAuth, proforma.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );

  // Cancelled proforma cannot be converted
  const cancelledProforma = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'PROFORMA',
    clientName: 'Client Annulé',
    status: 'DRAFT',
    items: [{ description: 'Cocktail', quantity: 1, unitPriceXof: 20000 }],
  });
  assert.ok(cancelledProforma);
  await operationsService.updateB2bInvoiceStatus(ownerAuth, cancelledProforma.id, 'CANCELLED');
  await assert.rejects(
    operationsService.convertProformaToInvoice(ownerAuth, cancelledProforma.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
});

test('6. FNE-certified B2B invoices become immutable and block concurrent duplicate FNE certification', async () => {
  const b2b = await operationsService.createB2bInvoice(ownerAuth, {
    docType: 'INVOICE',
    clientName: 'Ivoire Telecom',
    clientCompany: 'Ivoire Telecom SA',
    clientTaxId: '2409988A',
    status: 'SENT',
    items: [{ description: 'Déjeuner séminaire', quantity: 10, unitPriceXof: 12000 }],
  });
  assert.ok(b2b);

  // Concurrent FNE certification on the same B2B invoice -> only one succeeds
  const certResults = await Promise.allSettled([
    certifyFneInvoice(ownerAuth, {
      sourceType: 'B2B_INVOICE',
      sourceId: b2b.id,
      clientType: 'B2B',
    }),
    certifyFneInvoice(ownerAuth, {
      sourceType: 'B2B_INVOICE',
      sourceId: b2b.id,
      clientType: 'B2B',
    }),
  ]);
  const certOk = certResults.filter((r) => r.status === 'fulfilled');
  const certFail = certResults.filter((r) => r.status === 'rejected');
  assert.equal(certOk.length, 1);
  assert.equal(certFail.length, 1);
  assert.equal(
    ((certFail[0] as PromiseRejectedResult).reason as { statusCode?: number })?.statusCode,
    409,
  );

  // FNE-certified B2B invoice rejects content edits, downgrade to DRAFT/CANCELLED, and deletion
  await assert.rejects(
    operationsService.updateB2bInvoice(ownerAuth, b2b.id, { clientName: 'Fraude' }),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, b2b.id, 'CANCELLED'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.updateB2bInvoiceStatus(ownerAuth, b2b.id, 'DRAFT'),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
  await assert.rejects(
    operationsService.deleteB2bInvoice(ownerAuth, b2b.id),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 409,
  );
});

test('7. FNE DNS pinning enforces validated IP, SNI, rejectUnauthorized, and blocks private DNS / 3xx redirects', async () => {
  // 7a. Direct pinnedHttpsPostJson verifies lookup pinning, SNI, TLS enforcement, and 3xx rejection
  let capturedOpts: Record<string, unknown> = {};
  let resolvedPinned: { addr?: string; fam?: number; all?: unknown } = {};
  let nextStatus = 200;

  const httpsStub = mock.method(
    https,
    'request',
    ((options: unknown, cb: (res: unknown) => void) => {
      capturedOpts = options as Record<string, unknown>;
      const lookupFn = capturedOpts.lookup as (
        host: string,
        opts: { all?: boolean },
        callback: (err: Error | null, addr: unknown, fam?: number) => void,
      ) => void;
      lookupFn('api.dgi-pin.test', {}, (_err, addr, fam) => {
        resolvedPinned = { addr: String(addr), fam };
      });
      lookupFn('api.dgi-pin.test', { all: true }, (_err, addrs) => {
        resolvedPinned.all = addrs;
      });

      const reqObj = new EventEmitter() as EventEmitter & {
        write: () => void;
        end: () => void;
        destroy: (err?: Error) => void;
      };
      reqObj.write = () => {};
      reqObj.destroy = () => {};
      reqObj.end = () => {
        const resObj = new EventEmitter() as EventEmitter & {
          statusCode: number;
          resume: () => void;
        };
        resObj.statusCode = nextStatus;
        resObj.resume = () => {};
        cb(resObj);
        if (nextStatus === 200) {
          resObj.emit('data', Buffer.from(JSON.stringify({ reference: 'DGI-PINNED-1' })));
          resObj.emit('end');
        }
      };
      return reqObj;
    }) as unknown as typeof https.request,
  );

  try {
    const okRes = await pinnedHttpsPostJson({
      url: new URL('https://api.dgi-pin.test/ws/invoices'),
      pinnedAddress: '93.184.216.34',
      pinnedFamily: 4,
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.ok, true);
    assert.equal(capturedOpts.servername, 'api.dgi-pin.test');
    assert.equal(capturedOpts.rejectUnauthorized, true);
    assert.equal(resolvedPinned.addr, '93.184.216.34');
    assert.equal(resolvedPinned.fam, 4);
    assert.deepEqual(resolvedPinned.all, [{ address: '93.184.216.34', family: 4 }]);

    nextStatus = 302;
    await assert.rejects(
      pinnedHttpsPostJson({
        url: new URL('https://api.dgi-pin.test/ws/invoices'),
        pinnedAddress: '93.184.216.34',
        pinnedFamily: 4,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      /Redirection HTTP refusée/,
    );
  } finally {
    httpsStub.mock.restore();
  }

  // 7b. DNS rebinding to private IP during dispatch keeps FNE invoice PENDING_SYNC with security error
  await updateFneSettings(ownerAuth, {
    fneEnabled: true,
    fneMode: 'PRODUCTION',
    fneNcc: '2401928K',
    fneTaxRegime: 'RNI',
    fneEstablishment: 'Le Sillage',
    fnePointOfSale: 'CAISSE-01',
    fneApiUrl: 'https://rebind.dgi-security.test/ws/invoices',
    fneApiKey: 'secret-key-pin-test',
  });

  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '10.0.0.15', family: 4 },
  ]);
  try {
    const inv = await certifyFneInvoice(ownerAuth, {
      sourceType: 'MANUAL',
      clientType: 'B2C',
      clientName: 'Client Rebind Guard',
      items: [{ description: 'Menu Sécurité', quantity: 1, unitPriceHtXof: 10000 }],
    });
    assert.equal(inv.status, 'PENDING_SYNC');
    assert.match(inv.lastError, /raisons de sécurité/i);
  } finally {
    dnsStub.mock.restore();
  }
});

test('8. PostgreSQL TLS helper enforces certificate validation by default and honors CA overrides', () => {
  const prevReject = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
  const prevCa = process.env.PG_SSL_CA;
  try {
    delete process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
    delete process.env.PG_SSL_CA;
    assert.equal(resolvePostgresSslConfig(false), false);
    assert.deepEqual(resolvePostgresSslConfig(true), { rejectUnauthorized: true });

    process.env.PG_SSL_CA = 'LINE1\\nLINE2';
    assert.deepEqual(resolvePostgresSslConfig(true), {
      rejectUnauthorized: true,
      ca: 'LINE1\nLINE2',
    });

    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = 'false';
    assert.deepEqual(resolvePostgresSslConfig(true), {
      rejectUnauthorized: false,
      ca: 'LINE1\nLINE2',
    });
  } finally {
    if (prevReject === undefined) delete process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
    else process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = prevReject;
    if (prevCa === undefined) delete process.env.PG_SSL_CA;
    else process.env.PG_SSL_CA = prevCa;
  }
});

test('9. Login and forgot-password rate limits isolate by client IP to prevent remote lockout DoS', async () => {
  const victimEmail = 'proprietaire@lesillage.ci';
  const attackerIp = '203.0.113.99';
  const victimIp = '198.51.100.44';

  for (let i = 0; i < 15; i++) {
    await assert.rejects(
      authService.login(
        { email: victimEmail, password: 'WrongPassword!' },
        'audit-agent',
        attackerIp,
      ),
      (err: unknown) => (err as { statusCode?: number })?.statusCode === 401,
    );
  }

  // Attacker IP is blocked on 16th attempt
  await assert.rejects(
    authService.login(
      { email: victimEmail, password: 'RestoMax2026!' },
      'audit-agent',
      attackerIp,
    ),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 429,
  );

  // Legitimate user from another IP is NOT locked out (still hits normal auth check)
  await assert.rejects(
    authService.login(
      { email: victimEmail, password: 'WrongFromLegitIp!' },
      'audit-agent',
      victimIp,
    ),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 401,
  );

  // Forgot-password isolation across IPs
  for (let i = 0; i < 8; i++) {
    await authService.forgotPassword(
      { email: 'nobody-audit@lesillage.ci' },
      'https://app.restomax.ci',
      attackerIp,
    );
  }
  await assert.rejects(
    authService.forgotPassword(
      { email: 'nobody-audit@lesillage.ci' },
      'https://app.restomax.ci',
      attackerIp,
    ),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 429,
  );
  const legitForgot = await authService.forgotPassword(
    { email: 'nobody-audit@lesillage.ci' },
    'https://app.restomax.ci',
    victimIp,
  );
  assert.equal(legitForgot.ok, true);
});

test('10. Custom SMTP mailer blocks DNS rebinding to internal/metadata/private IPs', async () => {
  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '169.254.169.254', family: 4 },
  ]);
  try {
    const res = await sendSmtpTestEmail({
      restaurantName: 'Le Sillage',
      recipients: ['owner@lesillage.ci'],
      smtpConfig: {
        host: 'smtp-rebind.attacker.example',
        port: 587,
        secure: false,
      },
    });
    assert.equal(res.dispatched, false);
    assert.equal(res.status, 'FAILED');
    assert.match(res.errorMessage || '', /raisons de sécurité/i);
  } finally {
    dnsStub.mock.restore();
  }
});

test('11. Production payment mode requires explicit ALLOW_LIVE_PAYMENTS_IN_PROD=true + configured secrets', async () => {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    PAYMENT_MODE: process.env.PAYMENT_MODE,
    ALLOW_LIVE_PAYMENTS_IN_PROD: process.env.ALLOW_LIVE_PAYMENTS_IN_PROD,
    PAYMENT_SECRET_KEY: process.env.PAYMENT_SECRET_KEY,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_MODE = 'LIVE';
    process.env.PAYMENT_SECRET_KEY = 'sk_prod_test';
    process.env.PAYMENT_WEBHOOK_SECRET = 'whsec_prod_test';
    delete process.env.ALLOW_LIVE_PAYMENTS_IN_PROD;

    const lockedCreds = await resolvePaymentPlatformCredentials();
    assert.equal(lockedCreds.mode, 'TEST');

    process.env.ALLOW_LIVE_PAYMENTS_IN_PROD = 'true';
    const liveCreds = await resolvePaymentPlatformCredentials();
    assert.equal(liveCreds.mode, 'LIVE');

    delete process.env.PAYMENT_WEBHOOK_SECRET;
    const missingSecretCreds = await resolvePaymentPlatformCredentials();
    assert.equal(missingSecretCreds.mode, 'TEST');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('12. assertEncryptionConfig fails fast in production when APP_ENCRYPTION_KEY is missing or malformed', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevKey = process.env.APP_ENCRYPTION_KEY;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.APP_ENCRYPTION_KEY;
    assert.throws(() => assertEncryptionConfig(), /APP_ENCRYPTION_KEY/);

    process.env.APP_ENCRYPTION_KEY = 'short-invalid';
    assert.throws(() => assertEncryptionConfig(), /APP_ENCRYPTION_KEY/);

    process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
    assert.doesNotThrow(() => assertEncryptionConfig());
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevKey === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = prevKey;
  }
});

test('13. assertWithinRateLimit and recordRateLimitHit route through Upstash Redis when configured', async () => {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  const originalFetch = globalThis.fetch;
  let hits = 0;

  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.upstash.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-test-token';
  globalThis.fetch = (async (_url, init) => {
    const cmd = JSON.parse(String(init?.body || '[]')) as string[];
    if (cmd[0] === 'EVAL') {
      hits += 1;
      return new Response(JSON.stringify({ result: hits }), { status: 200 });
    }
    if (cmd[0] === 'GET') {
      return new Response(JSON.stringify({ result: String(hits) }), { status: 200 });
    }
    return new Response(JSON.stringify({ result: 1 }), { status: 200 });
  }) as typeof fetch;

  try {
    await recordRateLimitHit('audit-redis-bucket', 60_000);
    await assert.doesNotReject(() =>
      assertWithinRateLimit('audit-redis-bucket', 2, 60_000, 'Blocked'),
    );
    await recordRateLimitHit('audit-redis-bucket', 60_000);
    await assert.rejects(
      () => assertWithinRateLimit('audit-redis-bucket', 2, 60_000, 'Blocked'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 429,
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
  }
});

test('14. Diagnostic HTTPS gateway probe pins DNS resolution and blocks DNS-rebinding to internal IPs', async () => {
  const dnsStub = mock.method(dns, 'lookup', async () => [
    { address: '169.254.169.254', family: 4 },
  ]);
  let httpsCalled = false;
  const httpsStub = mock.method(
    https,
    'request',
    (() => {
      httpsCalled = true;
      throw new Error('Should not open socket for disallowed IP');
    }) as unknown as typeof https.request,
  );

  try {
    const res = await probeHttpsGatewayReachability(new URL('https://rebind.gateway.example/health'));
    assert.equal(res.reachable, false);
    assert.equal(httpsCalled, false);
    assert.match(res.error || '', /DNS interne|privée|refusée/i);
  } finally {
    dnsStub.mock.restore();
    httpsStub.mock.restore();
  }
});

test('15. resolveSafeBaseUrl ignores forged X-Forwarded-Host headers', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevEnv = process.env.NODE_ENV;
  delete process.env.APP_URL;
  process.env.NODE_ENV = 'development';
  try {
    const headers: Record<string, string> = {
      host: 'app.restomax.ci',
      'x-forwarded-host': 'evil-phishing.example',
      'x-forwarded-proto': 'https',
    };
    const fakeReq = {
      headers,
      secure: false,
      get(name: string) {
        return headers[name.toLowerCase()];
      },
    } as unknown as Request;

    const resolved = resolveSafeBaseUrl(fakeReq);
    assert.equal(resolved, 'https://app.restomax.ci');
    assert.equal(resolved.includes('evil-phishing.example'), false);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

