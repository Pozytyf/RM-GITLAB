import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { sanitizeRestaurantLogoUrl } from '../server/services/restaurant/settingsSubscriptionService.ts';

let server: http.Server;
let baseUrl: string;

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
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawText: text };
  }
  return { status: res.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('1. sanitizeRestaurantLogoUrl enforces safe HTTPS, relative paths, and raster data URLs', () => {
  assert.equal(sanitizeRestaurantLogoUrl(null), null);
  assert.equal(sanitizeRestaurantLogoUrl(''), null);
  assert.equal(sanitizeRestaurantLogoUrl('   '), null);
  assert.equal(
    sanitizeRestaurantLogoUrl('https://cdn.restomax.ci/logos/sillage.png'),
    'https://cdn.restomax.ci/logos/sillage.png',
  );
  assert.equal(
    sanitizeRestaurantLogoUrl('/assets/sillage-logo.webp'),
    '/assets/sillage-logo.webp',
  );
  assert.equal(
    sanitizeRestaurantLogoUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE='),
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=',
  );

  // Reject unsafe schemes, SVG XSS vectors, and oversized payloads
  assert.throws(() => sanitizeRestaurantLogoUrl('http://cdn.restomax.ci/logo.png'));
  assert.throws(() => sanitizeRestaurantLogoUrl('javascript:alert(1)'));
  assert.throws(() =>
    sanitizeRestaurantLogoUrl('data:image/svg+xml;base64,PHN2Zy8+'),
  );
  assert.throws(() =>
    sanitizeRestaurantLogoUrl('data:text/html;base64,PGh0bWw+'),
  );
  assert.throws(() =>
    sanitizeRestaurantLogoUrl(`data:image/png;base64,${'A'.repeat(600_100)}`),
  );
});

test('2. Restaurant logo URL updates via settings and propagates to auth/me, QR, storefront, and reservation APIs', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = String(login.data.token);

  // Reject dangerous SVG payload on PATCH /api/restaurant/settings
  const badPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { logoUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+' },
  });
  assert.equal(badPatch.status, 400);

  // Reject plain HTTP URL
  const httpPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { logoUrl: 'http://insecure.restomax.ci/logo.png' },
  });
  assert.equal(httpPatch.status, 400);

  // Save valid HTTPS logo URL
  const httpsLogo = 'https://cdn.restomax.ci/sillage-brand-logo.png';
  const okPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { logoUrl: httpsLogo },
  });
  assert.equal(okPatch.status, 200);

  const [meRes, settingsRes, qrRes, storeRes, storefrontsRes, resvRestosRes] =
    await Promise.all([
      req('/api/auth/me', { token }),
      req('/api/restaurant/settings', { token }),
      req('/api/public/qr/sillage-table-01-v1'),
      req('/api/public/store/le-sillage-lagune'),
      req('/api/public/storefronts'),
      req('/api/public/reservations/restaurants'),
    ]);

  assert.equal((meRes.data.user as { restaurantLogoUrl?: string }).restaurantLogoUrl, httpsLogo);
  assert.equal(
    (settingsRes.data.restaurant as { logoUrl?: string }).logoUrl,
    httpsLogo,
  );
  assert.equal(
    (qrRes.data.restaurant as { logoUrl?: string }).logoUrl,
    httpsLogo,
  );
  assert.equal(
    (storeRes.data.restaurant as { logoUrl?: string }).logoUrl,
    httpsLogo,
  );

  const storefronts = (storefrontsRes.data.restaurants || []) as Array<{
    slug?: string;
    logoUrl?: string | null;
  }>;
  const sillageStorefront = storefronts.find((r) => r.slug === 'le-sillage-lagune');
  assert.equal(sillageStorefront?.logoUrl, httpsLogo);

  const resvRestos = (resvRestosRes.data.restaurants || []) as Array<{
    slug?: string;
    logoUrl?: string | null;
  }>;
  const sillageResv = resvRestos.find((r) => r.slug === 'le-sillage-lagune');
  assert.equal(sillageResv?.logoUrl, httpsLogo);

  // Save raster base64 data URL then clear logo
  const dataUriLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const dataPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { logoUrl: dataUriLogo },
  });
  assert.equal(dataPatch.status, 200);
  const settingsAfterData = await req('/api/restaurant/settings', { token });
  assert.equal(
    (settingsAfterData.data.restaurant as { logoUrl?: string }).logoUrl,
    dataUriLogo,
  );

  const clearPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { logoUrl: null },
  });
  assert.equal(clearPatch.status, 200);
  const settingsCleared = await req('/api/restaurant/settings', { token });
  assert.equal(
    (settingsCleared.data.restaurant as { logoUrl?: string | null }).logoUrl,
    null,
  );
});
