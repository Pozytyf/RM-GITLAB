import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import {
  down as rollbackClickCollectMapsMigration,
  up as applyClickCollectMapsMigration,
} from '../server/migrations/202612060016_click_collect_maps_coordinates.ts';
import {
  down as rollbackDynamicDeliveryMigration,
  up as applyDynamicDeliveryMigration,
} from '../server/migrations/202612060017_dynamic_delivery_distance_pricing.ts';
import {
  calculateDynamicDeliveryFee,
  getGoogleMapsApiKey,
} from '../server/services/googleMapsRouting.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  pathname: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
) {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  await initTestDatabase(':memory:');
  const app = createExpressApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('1. Migration 016 & 017 add Google Maps coordinates and dynamic delivery pricing columns reversibly', async () => {
  const kx = getKnex();
  assert.equal(await kx.schema.hasColumn('orders', 'customer_email'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lat'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lng'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_place_id'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_distance_km'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_duration_min'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'latitude'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'longitude'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'delivery_base_fee_xof'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'delivery_per_km_xof'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'delivery_max_km'), true);

  await rollbackDynamicDeliveryMigration(kx);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_distance_km'), false);
  assert.equal(await kx.schema.hasColumn('restaurants', 'delivery_per_km_xof'), false);

  await applyDynamicDeliveryMigration(kx);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_distance_km'), true);
  assert.equal(await kx.schema.hasColumn('restaurants', 'delivery_per_km_xof'), true);

  await rollbackClickCollectMapsMigration(kx);
  assert.equal(await kx.schema.hasColumn('orders', 'customer_email'), false);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lat'), false);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lng'), false);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_place_id'), false);

  await applyClickCollectMapsMigration(kx);
  assert.equal(await kx.schema.hasColumn('orders', 'customer_email'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lat'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_lng'), true);
  assert.equal(await kx.schema.hasColumn('orders', 'delivery_place_id'), true);

  const migrationSql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/server/migrations/202612060016_click_collect_maps_coordinates.ts',
    ),
    'utf-8',
  );
  assert.match(migrationSql, /public_storefront_directory_read/);
  assert.match(migrationSql, /public_storefront_menu_items_read/);
});

test('2. Public storefronts directory returns active venues for Click & Collect chooser', async () => {
  const res = await req('/api/public/storefronts');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.restaurants));
  assert.ok(res.data.restaurants.length >= 2);

  const slugs = (res.data.restaurants as Array<{ slug: string }>).map(
    (r) => r.slug,
  );
  assert.ok(slugs.includes('le-sillage-lagune'));
  assert.ok(slugs.includes('terrasse-du-plateau'));
  // Suspended venue must not appear in public directory
  assert.equal(slugs.includes('bistro-ocean-bassam'), false);

  const sillage = res.data.restaurants.find(
    (r: { slug: string }) => r.slug === 'le-sillage-lagune',
  );
  assert.equal(sillage.storefrontEnabled, true);
  assert.equal(sillage.deliveryEnabled, true);
  assert.equal(typeof sillage.latitude, 'number');
  assert.equal(typeof sillage.longitude, 'number');
  assert.equal(sillage.deliveryBaseFeeXof, 1000);
  assert.equal(sillage.deliveryPerKmXof, 300);
  assert.ok(sillage.itemsCount > 0);
  assert.ok(Array.isArray(sillage.deliveryZones));
});

test('3. Reverse geocode endpoint validates bounds and resolves coordinates safely', async () => {
  const invalidRes = await req('/api/public/maps/reverse-geocode?lat=95&lng=-4.03');
  assert.equal(invalidRes.status, 400);

  const validRes = await req(
    '/api/public/maps/reverse-geocode?lat=5.3484&lng=-4.0305',
  );
  assert.equal(validRes.status, 200);
  assert.equal(validRes.data.lat, 5.3484);
  assert.equal(validRes.data.lng, -4.0305);
  assert.ok(typeof validRes.data.address === 'string' && validRes.data.address.length > 0);
});

test('4. Storefront delivery order persists contact coordinates, Google Maps GPS & distance across tracking and POS', async () => {
  const badEmailRes = await req('/api/public/store/le-sillage-lagune/orders', {
    method: 'POST',
    body: {
      orderType: 'DELIVERY',
      customerName: 'Amina Diallo',
      customerPhone: '0707080910',
      customerEmail: 'adresse-invalide',
      deliveryZoneId: 'zone_cocody',
      deliveryAddress: 'Cocody Angré',
      items: [{ menuItemId: 'itm_poulet', quantity: 1 }],
    },
  });
  assert.equal(badEmailRes.status, 400);

  const partialCoordsRes = await req('/api/public/store/le-sillage-lagune/orders', {
    method: 'POST',
    body: {
      orderType: 'DELIVERY',
      customerName: 'Amina Diallo',
      customerPhone: '0707080910',
      deliveryZoneId: 'zone_cocody',
      deliveryAddress: 'Cocody Angré',
      deliveryLat: 5.3602,
      items: [{ menuItemId: 'itm_poulet', quantity: 1 }],
    },
  });
  assert.equal(partialCoordsRes.status, 400);

  // Authoritative quote preview for the coordinates
  const quoteRes = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
    method: 'POST',
    body: {
      deliveryAddress: 'Cocody Angré 8e Tranche, Résidence Les Palmiers',
      deliveryLat: 5.38214,
      deliveryLng: -3.98765,
      deliveryPlaceId: 'ChIJ_demo_abidjan_place',
    },
  });
  assert.equal(quoteRes.status, 200);
  assert.ok(typeof quoteRes.data.distanceKm === 'number' && quoteRes.data.distanceKm > 5);
  assert.equal(
    quoteRes.data.deliveryFeeXof,
    calculateDynamicDeliveryFee({
      distanceKm: quoteRes.data.distanceKm,
      baseFeeXof: 1000,
      perKmFeeXof: 300,
    }),
  );

  const createRes = await req('/api/public/store/le-sillage-lagune/orders', {
    method: 'POST',
    body: {
      orderType: 'DELIVERY',
      customerName: 'Amina Diallo',
      customerPhone: '0707080910',
      customerEmail: 'amina.diallo@exemple.ci',
      deliveryZoneId: 'zone_cocody',
      deliveryAddress: 'Cocody Angré 8e Tranche, Résidence Les Palmiers',
      deliveryLat: 5.38214,
      deliveryLng: -3.98765,
      deliveryPlaceId: 'ChIJ_demo_abidjan_place',
      pricingMode: 'DISTANCE',
      notes: 'Sonner au portail vert',
      payNow: false,
      items: [{ menuItemId: 'itm_poulet', quantity: 1 }],
    },
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.data.order.customerEmail, 'amina.diallo@exemple.ci');
  assert.equal(createRes.data.order.deliveryLat, 5.38214);
  assert.equal(createRes.data.order.deliveryLng, -3.98765);
  assert.equal(createRes.data.order.deliveryPlaceId, 'ChIJ_demo_abidjan_place');
  assert.equal(createRes.data.order.deliveryDistanceKm, quoteRes.data.distanceKm);
  assert.equal(createRes.data.order.deliveryFeeXof, quoteRes.data.deliveryFeeXof);

  const orderId = String(createRes.data.order.id);
  const trackingToken = String(createRes.data.order.trackingToken || '');
  const trackRes = await req(
    `/api/public/store/le-sillage-lagune/orders/${encodeURIComponent(orderId)}`,
    {
      headers: {
        'x-order-tracking-token': trackingToken,
      },
    },
  );
  assert.equal(trackRes.status, 200);
  assert.equal(trackRes.data.order.customerEmail, 'amina.diallo@exemple.ci');
  assert.equal(trackRes.data.order.deliveryLat, 5.38214);
  assert.equal(trackRes.data.order.deliveryLng, -3.98765);
  assert.equal(trackRes.data.order.deliveryPlaceId, 'ChIJ_demo_abidjan_place');
  assert.equal(trackRes.data.order.deliveryDistanceKm, quoteRes.data.distanceKm);
  assert.equal(trackRes.data.order.deliveryFeeXof, quoteRes.data.deliveryFeeXof);

  // Verify owner sees Google Maps coordinates & distance on /api/restaurant/orders
  const loginRes = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(loginRes.status, 200);
  const ownerToken = String(loginRes.data.token);

  const ordersRes = await req('/api/restaurant/orders?limit=50', {
    token: ownerToken,
  });
  assert.equal(ordersRes.status, 200);
  const found = (
    ordersRes.data.orders as Array<Record<string, unknown>>
  ).find((o) => o.id === orderId);
  assert.ok(found, 'Delivery order should appear in restaurant orders');
  assert.equal(found.customerEmail, 'amina.diallo@exemple.ci');
  assert.equal(found.deliveryLat, 5.38214);
  assert.equal(found.deliveryLng, -3.98765);
  assert.equal(found.deliveryPlaceId, 'ChIJ_demo_abidjan_place');
  assert.equal(found.deliveryDistanceKm, quoteRes.data.distanceKm);
});

test('5. Dynamic delivery quote uses Google Routes API v2 when configured, falls back cleanly on 429 quota, and enforces max radius & owner settings', async () => {
  // Invalid payload rejected by deliveryQuoteSchema
  const emptyQuote = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
    method: 'POST',
    body: {},
  });
  assert.equal(emptyQuote.status, 400);

  // Too-far coordinates (> 25 km max radius) flagged on quote & rejected on order submission
  const farQuote = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
    method: 'POST',
    body: {
      deliveryAddress: 'Yamoussoukro Centre',
      deliveryLat: 6.8276,
      deliveryLng: -5.2893,
    },
  });
  assert.equal(farQuote.status, 200);
  assert.equal(farQuote.data.outOfRange, true);

  const farOrder = await req('/api/public/store/le-sillage-lagune/orders', {
    method: 'POST',
    body: {
      orderType: 'DELIVERY',
      customerName: 'Voyageur Lointain',
      customerPhone: '0701020304',
      deliveryAddress: 'Yamoussoukro Centre',
      deliveryLat: 6.8276,
      deliveryLng: -5.2893,
      pricingMode: 'DISTANCE',
      items: [{ menuItemId: 'itm_poulet', quantity: 1 }],
    },
  });
  assert.equal(farOrder.status, 400);

  // Verify zero cross-fallback from client VITE_GOOGLE_MAPS_API_KEY or legacy GOOGLE_MAPS_API_KEY
  const prevServerKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  const prevLegacyKey = process.env.GOOGLE_MAPS_API_KEY;
  const prevClientKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
  delete process.env.GOOGLE_MAPS_SERVER_API_KEY;
  process.env.GOOGLE_MAPS_API_KEY = 'legacy-shared-key';
  process.env.VITE_GOOGLE_MAPS_API_KEY = 'client-referrer-only-key';
  assert.equal(getGoogleMapsApiKey(), '');
  delete process.env.GOOGLE_MAPS_API_KEY;
  assert.equal(getGoogleMapsApiKey(), '');

  // Mock dedicated server Google Maps API Key & fetch for Routes API v2 + Geocoding v4 verification
  const originalFetch = globalThis.fetch;
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-gmp-server-key';
  const capturedCalls: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://geocode.googleapis.com/') || urlStr.startsWith('https://routes.googleapis.com/')) {
      const hdrs: Record<string, string> = {};
      if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          hdrs[k] = String(v);
        }
      }
      capturedCalls.push({
        url: urlStr,
        headers: hdrs,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (urlStr.includes('routes.googleapis.com/directions/v2:computeRoutes')) {
        if (init?.body && String(init.body).includes('5.9999')) {
          return new Response(
            JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            routes: [{ distanceMeters: 8400, duration: '1080s' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              placeId: 'ChIJ_geocoded_v4',
              formattedAddress: 'Rue des Jardins, Cocody, Abidjan',
              location: { latitude: 5.3601, longitude: -3.9912 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    // Geocoding v4 + Routes API v2 call with text-only address
    const googleQuote = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
      method: 'POST',
      body: { deliveryAddress: 'Rue des Jardins, Cocody' },
    });
    assert.equal(googleQuote.status, 200);
    assert.equal(googleQuote.data.provider, 'GOOGLE_ROUTES');
    assert.equal(googleQuote.data.distanceKm, 8.4);
    assert.equal(googleQuote.data.durationMinutes, 18);
    // 1000 + 8.4 * 300 = 3520 -> rounded to nearest 50 = 3500 FCFA
    assert.equal(googleQuote.data.deliveryFeeXof, 3500);
    assert.equal(googleQuote.data.quotaExceeded, false);

    const routesCall = capturedCalls.find((c) => c.url.includes('computeRoutes'));
    const geocodeCall = capturedCalls.find((c) => c.url.includes('geocode.googleapis.com/v4'));
    assert.ok(geocodeCall);
    assert.equal(geocodeCall.headers['X-Goog-Api-Key'], 'test-gmp-server-key');
    assert.equal(geocodeCall.headers['X-Goog-Maps-Solution-ID'], 'gmp_git_agentskills_v1');
    assert.ok(routesCall);
    assert.equal(routesCall.headers['X-Goog-Api-Key'], 'test-gmp-server-key');
    assert.equal(routesCall.headers['X-Goog-FieldMask'], 'routes.distanceMeters,routes.duration');
    assert.equal(routesCall.headers['X-Goog-Maps-Solution-ID'], 'gmp_git_agentskills_v1');

    // HTTP 429 quota exceeded triggers clean Haversine fallback with NO retry loop
    const beforeCalls = capturedCalls.length;
    const quotaRes = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
      method: 'POST',
      body: {
        deliveryAddress: 'Point 429 Test',
        deliveryLat: 5.9999,
        deliveryLng: -3.9999,
      },
    });
    assert.equal(quotaRes.status, 200);
    assert.equal(quotaRes.data.provider, 'HAVERSINE_FALLBACK');
    assert.equal(quotaRes.data.quotaExceeded, true);
    assert.equal(capturedCalls.length - beforeCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevServerKey === undefined) delete process.env.GOOGLE_MAPS_SERVER_API_KEY;
    else process.env.GOOGLE_MAPS_SERVER_API_KEY = prevServerKey;
    if (prevLegacyKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = prevLegacyKey;
    if (prevClientKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    else process.env.VITE_GOOGLE_MAPS_API_KEY = prevClientKey;
  }

  // Owner updates dynamic delivery fee rates via /api/restaurant/settings & next quote reflects them
  const loginRes = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const ownerToken = String(loginRes.data.token);
  const patchRes = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token: ownerToken,
    body: {
      deliveryBaseFeeXof: 1500,
      deliveryPerKmXof: 400,
      deliveryMaxKm: 30,
    },
  });
  assert.equal(patchRes.status, 200);

  const updatedQuote = await req('/api/public/store/le-sillage-lagune/delivery-quote', {
    method: 'POST',
    body: {
      deliveryAddress: 'Plateau Alpha 2000',
      deliveryLat: 5.3235,
      deliveryLng: -4.0205,
    },
  });
  assert.equal(updatedQuote.status, 200);
  assert.equal(updatedQuote.data.baseFeeXof, 1500);
  assert.equal(updatedQuote.data.perKmFeeXof, 400);
  assert.equal(updatedQuote.data.maxKm, 30);
  assert.equal(
    updatedQuote.data.deliveryFeeXof,
    calculateDynamicDeliveryFee({
      distanceKm: updatedQuote.data.distanceKm,
      baseFeeXof: 1500,
      perKmFeeXof: 400,
    }),
  );
});
