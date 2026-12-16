import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { authRepository } from '../server/repositories/authRepository.ts';
import { hashAuthToken } from '../server/services/authService.ts';
import { apiFetch, getCsrfCookieToken } from '../services/api.ts';

let server: http.Server;
let baseUrl: string;
let ownerToken = '';
let restaurantId = '';

function extractCookieValue(setCookieHeader: string | string[] | undefined, cookieName: string): string | null {
  const entries = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const entry of entries) {
    const match = entry.match(new RegExp(`^${cookieName}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

test.before(async () => {
  await initTestDatabase(':memory:');
  const app = createExpressApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    }),
  });
  assert.equal(loginRes.status, 200);
  const loginData = (await loginRes.json()) as {
    token: string;
    user: { restaurantId: string };
  };
  ownerToken = loginData.token;
  restaurantId = loginData.user.restaurantId;

  await getKnex()('restaurants')
    .where({ id: restaurantId })
    .update({ reservation_enabled: 1, reservation_deposit_xof: 0 });
});

test.after(async () => {
  await closeDatabase();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Public reservation POST enforces double-submit CSRF only when session cookie is present and succeeds with X-CSRF-Token', async () => {
  const futureDate = new Date(Date.now() + 72 * 3600_000).toISOString();
  const basePayload = {
    restaurantId,
    customerName: 'Aïcha Réservation',
    customerPhone: '+2250701020304',
    customerEmail: 'aicha.res@example.ci',
    partySize: 2,
    reservedAt: futureDate,
    acceptedConditions: true,
  };

  // Anonymous guest (no restomax_token cookie) succeeds without X-CSRF-Token
  const anonRes = await fetch(`${baseUrl}/api/public/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(basePayload),
  });
  assert.equal(anonRes.status, 201);

  // Logged-in browser user sending restomax_token without X-CSRF-Token gets 403 + bootstrapped restomax_csrf cookie
  const missingCsrfRes = await fetch(`${baseUrl}/api/public/reservations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}`,
    },
    body: JSON.stringify(basePayload),
  });
  assert.equal(missingCsrfRes.status, 403);
  const setCookies = missingCsrfRes.headers.getSetCookie();
  const bootstrappedCsrf = extractCookieValue(setCookies, 'restomax_csrf');
  assert.ok(bootstrappedCsrf && bootstrappedCsrf.length >= 32);

  // Sending matching restomax_csrf + X-CSRF-Token succeeds (201)
  const validRes = await fetch(`${baseUrl}/api/public/reservations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}; restomax_csrf=${encodeURIComponent(bootstrappedCsrf)}`,
      'X-CSRF-Token': bootstrappedCsrf,
    },
    body: JSON.stringify(basePayload),
  });
  assert.equal(validRes.status, 201);
});

test('2. Stateless auth endpoints (owner activation / login) succeed despite legacy restomax_token cookie without restomax_csrf', async () => {
  const kx = getKnex();
  const userRow = (await kx('users')
    .select('id', 'email')
    .where({ email: 'proprietaire@lesillage.ci' })
    .first()) as { id: string; email: string } | undefined;
  assert.ok(userRow);

  const rawInviteToken = `legacy-csrf-activate-${Date.now()}-token-123456`;
  await authRepository.createAuthToken({
    userId: userRow.id,
    email: userRow.email,
    tokenHash: hashAuthToken(rawInviteToken),
    tokenType: 'OWNER_INVITE',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  // Legacy browser holds restomax_token WITHOUT restomax_csrf on first POST -> must NOT block activation with 403
  const activateRes = await fetch(`${baseUrl}/api/auth/owner-activation/activate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      Cookie: `restomax_token=${encodeURIComponent(ownerToken)}`,
    },
    body: JSON.stringify({
      token: rawInviteToken,
      newPassword: 'OwnerActivatedSecure2026!',
    }),
  });
  assert.equal(activateRes.status, 200);
  const setCookies = activateRes.headers.getSetCookie();
  const issuedCsrf = extractCookieValue(setCookies, 'restomax_csrf');
  assert.ok(issuedCsrf && issuedCsrf.length >= 32);
});

test('3. Frontend apiFetch retries once with bootstrapped X-CSRF-Token on 403 CSRF failure', async () => {
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevFetch = globalThis.fetch;
  let callCount = 0;
  const csrfTokensSent: Array<string | null> = [];

  const mockDoc = { cookie: '' };
  (globalThis as { document?: unknown }).document = mockDoc;
  globalThis.fetch = (async (_input, init) => {
    callCount += 1;
    const headers = new Headers(init?.headers);
    csrfTokensSent.push(headers.get('X-CSRF-Token'));
    if (callCount === 1) {
      mockDoc.cookie = 'restomax_csrf=bootstrapped-csrf-token-value-123456';
      return new Response(
        JSON.stringify({
          error: 'Requête refusée par la protection CSRF (jeton CSRF manquant ou invalide).',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    assert.equal(getCsrfCookieToken(), null);
    const result = await apiFetch<{ ok: boolean }>('/restaurant/tables', {
      method: 'POST',
      body: JSON.stringify({ label: 'T-CSRF-Retry', capacity: 4 }),
    });
    assert.equal(result.ok, true);
    assert.equal(callCount, 2);
    assert.equal(csrfTokensSent[0], null);
    assert.equal(csrfTokensSent[1], 'bootstrapped-csrf-token-value-123456');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  }
});
