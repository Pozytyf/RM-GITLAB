import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { getKnex } from '../server/knex.ts';
import { createExpressApp } from '../server/app.ts';
import { applyHappyHourToPortions, resolveItemPortionSelection } from '../server/services/pricingEngine.ts';
import type { Promotion } from '../types/index.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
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

test('1. Pricing engine computes portion pricing, Happy Hour discounts, and rejects invalid portions', () => {
  const portions = [
    {
      id: 'por_entier',
      label: 'Entier',
      priceXof: 12000,
      costPriceXof: 5000,
      stockMultiplier: 1,
      isDefault: true,
      active: true,
    },
    {
      id: 'por_demi',
      label: 'Demi',
      priceXof: 7000,
      costPriceXof: 2800,
      stockMultiplier: 0.5,
      isDefault: false,
      active: true,
    },
  ];

  const hhPromo: Promotion = {
    id: 'promo_hh',
    restaurantId: 'rest_sillage',
    name: 'Happy Hour Soir',
    code: null,
    promoType: 'HAPPY_HOUR',
    discountType: 'PERCENT',
    discountValue: 10,
    minOrderXof: 0,
    days: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    categoryId: null,
    maxUses: null,
    usesCount: 0,
    active: true,
    createdAt: new Date().toISOString(),
  };

  const discounted = applyHappyHourToPortions(portions, 'cat_plats', [hhPromo]);
  assert.equal(discounted[0].effectivePriceXof, 10800);
  assert.equal(discounted[1].effectivePriceXof, 6300);

  const resolvedDemi = resolveItemPortionSelection({
    itemName: 'Kedjenou',
    basePriceXof: 12000,
    baseCostPriceXof: 5000,
    categoryId: 'cat_plats',
    portionsJson: portions,
    selectedPortionId: 'por_demi',
    promotions: [hhPromo],
  });
  assert.equal(resolvedDemi.portionId, 'por_demi');
  assert.equal(resolvedDemi.portionLabel, 'Demi');
  assert.equal(resolvedDemi.effectiveUnitPriceXof, 6300);
  assert.equal(resolvedDemi.stockMultiplier, 0.5);
  assert.equal(resolvedDemi.costPriceXof, 2800);

  assert.throws(
    () =>
      resolveItemPortionSelection({
        itemName: 'Kedjenou',
        basePriceXof: 12000,
        baseCostPriceXof: 5000,
        categoryId: 'cat_plats',
        portionsJson: portions,
        selectedPortionId: 'por_forged',
        promotions: [],
      }),
    /Portion sélectionnée invalide ou indisponible/,
  );
});

test('2. Catalog creation, POS, QR, and Storefront ordering apply authoritative portion prices and proportional stock deduction', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(login.status, 200);
  const token = (login.data as { token: string }).token;

  const initialMenu = await req('/api/restaurant/menu', { token });
  assert.equal(initialMenu.status, 200);
  const cats = (initialMenu.data as {
    categories: Array<{ id: string; station: string }>;
  }).categories;
  const kitchenCatId = cats.find((c) => c.station === 'KITCHEN')?.id || cats[0].id;
  const barCatId = cats.find((c) => c.station === 'BAR')?.id || cats[0].id;

  // Create a dedicated stock item for Kedjenou recipe deduction tracking
  const createStockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Poulet fermier entier (test portions)',
      unit: 'pièce',
      stockSection: 'KITCHEN',
      quantity: 20,
      minThreshold: 2,
      unitCostXof: 3500,
      supplierName: 'Fournisseur Test',
    },
  });
  assert.equal(createStockRes.status, 201);
  const pouletStockId = (createStockRes.data as { id: string }).id;

  // 1) Create Kedjenou de poulet with Entier (12000, x1) & Demi (7000, x0.5)
  const createDish = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: kitchenCatId,
      name: 'Kedjenou de poulet',
      description: 'Poulet mijoté aux légumes.',
      priceXof: 12000,
      costPriceXof: 4500,
      available: true,
      portions: [
        { label: 'Entier', priceXof: 12000, stockMultiplier: 1, isDefault: true, active: true },
        { label: 'Demi', priceXof: 7000, stockMultiplier: 0.5, isDefault: false, active: true },
      ],
      recipeLines: [{ stockId: pouletStockId, quantityPerUnit: 1 }],
    },
  });
  assert.equal(createDish.status, 201);
  const kedjenouId = (createDish.data as { id: string }).id;

  // 2) Create Whisky with Bouteille (40000, x1) & Tournée (3000, x0.1) with tracked commercial stock
  const createBar = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: barCatId,
      name: 'Whisky Single Malt',
      description: 'Servi en bouteille ou tournée.',
      priceXof: 40000,
      costPriceXof: 18000,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 5,
      stockMinQuantity: 1,
      portions: [
        { label: 'Bouteille', priceXof: 40000, costPriceXof: 18000, stockMultiplier: 1, isDefault: true, active: true },
        { label: 'Tournée', priceXof: 3000, costPriceXof: 1500, stockMultiplier: 0.1, isDefault: false, active: true },
      ],
    },
  });
  assert.equal(createBar.status, 201);
  const whiskyId = (createBar.data as { id: string }).id;

  // Verify admin menu returns portions
  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const items = (menuRes.data as {
    items: Array<{
      id: string;
      portions?: Array<{ id: string; label: string; priceXof: number; stockMultiplier: number }>;
    }>;
  }).items;
  const kedjenou = items.find((i) => i.id === kedjenouId);
  const whisky = items.find((i) => i.id === whiskyId);
  assert.equal(kedjenou?.portions?.length, 2);
  assert.equal(whisky?.portions?.length, 2);

  const demiId = kedjenou!.portions!.find((p) => p.label === 'Demi')!.id;
  const entierId = kedjenou!.portions!.find((p) => p.label === 'Entier')!.id;
  const tourneeId = whisky!.portions!.find((p) => p.label === 'Tournée')!.id;

  // Verify public QR catalog exposes active portions without leaking costPriceXof
  const qrMenu = await req('/api/public/qr/sillage-table-02-v1');
  assert.equal(qrMenu.status, 200);
  const qrData = qrMenu.data as {
    sessionId: string;
    items: Array<{ id: string; portions?: Array<{ id: string; label: string; priceXof: number; costPriceXof?: unknown }> }>;
  };
  const qrWhisky = qrData.items.find((i) => i.id === whiskyId);
  assert.equal(qrWhisky?.portions?.length, 2);
  assert.equal('costPriceXof' in qrWhisky!.portions![0], false);

  // Verify forged/invalid portionId is rejected
  const badPos = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Test Forged',
      items: [{ menuItemId: kedjenouId, portionId: 'invalid_portion', quantity: 1 }],
    },
  });
  assert.equal(badPos.status, 400);

  // 3) Submit POS order: 2 × Demi Kedjenou (2 * 7000 = 14000) + 3 × Tournée Whisky (3 * 3000 = 9000) => 23000 FCFA
  const posRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Client POS Portions',
      items: [
        { menuItemId: kedjenouId, portionId: demiId, quantity: 2, notes: '' },
        { menuItemId: whiskyId, portionId: tourneeId, quantity: 3, notes: '' },
      ],
    },
  });
  assert.equal(posRes.status, 201);
  const posOrder = (posRes.data as {
    order: {
      totalXof: number;
      items: Array<{ name: string; portionId?: string | null; portionLabel?: string | null; unitPriceXof: number; lineTotalXof: number }>;
    };
  }).order;
  assert.equal(posOrder.totalXof, 23000);
  assert.equal(posOrder.items[0].portionId, demiId);
  assert.equal(posOrder.items[0].portionLabel, 'Demi');
  assert.equal(posOrder.items[0].unitPriceXof, 7000);
  assert.equal(posOrder.items[1].portionLabel, 'Tournée');
  assert.equal(posOrder.items[1].unitPriceXof, 3000);

  // Check proportional stock deductions after POS order:
  // pouletStock: 20 - (2 * 0.5) = 19
  // whisky stockQuantity: 5 - (3 * 0.1) = 4.7
  const db = getKnex();
  const pouletRowAfterPos = await db('stocks').where({ id: pouletStockId }).first<{ quantity: number }>();
  const whiskyRowAfterPos = await db('menu_items').where({ id: whiskyId }).first<{ stock_quantity: number }>();
  assert.equal(Number(pouletRowAfterPos?.quantity), 19);
  assert.equal(Number(whiskyRowAfterPos?.stock_quantity), 4.7);

  // 4) Submit QR order: 1 × Entier Kedjenou (12000) + 2 × Tournée Whisky (6000) => 18000 FCFA subtotal + VAT (18% included or added)
  const qrOrderRes = await req('/api/public/qr/sillage-table-02-v1/orders', {
    method: 'POST',
    body: {
      sessionId: qrData.sessionId,
      customerName: 'Client QR Portions',
      idempotencyKey: `qr-portions-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      items: [
        { menuItemId: kedjenouId, portionId: entierId, quantity: 1, notes: '' },
        { menuItemId: whiskyId, portionId: tourneeId, quantity: 2, notes: '' },
      ],
    },
  });
  assert.equal(qrOrderRes.status, 201);
  const qrOrderId = (qrOrderRes.data as { order: { id: string } }).order.id;
  const qrOrderRow = await db('orders').where({ id: qrOrderId }).first<{ total_xof: number }>();
  assert.equal(Number(qrOrderRow?.total_xof), 18000);
  const qrOrderItems = await db('order_items')
    .where({ order_id: qrOrderId })
    .select<Array<{ portion_id: string; portion_label: string; unit_price_xof: number }>>('portion_id', 'portion_label', 'unit_price_xof');
  assert.equal(qrOrderItems.length, 2);
  assert.equal(qrOrderItems.find((i) => i.portion_id === entierId)?.unit_price_xof, 12000);
  assert.equal(qrOrderItems.find((i) => i.portion_id === tourneeId)?.unit_price_xof, 3000);

  // pouletStock: 19 - (1 * 1) = 18; whisky stockQuantity: 4.7 - (2 * 0.1) = 4.5
  const pouletRowAfterQr = await db('stocks').where({ id: pouletStockId }).first<{ quantity: number }>();
  const whiskyRowAfterQr = await db('menu_items').where({ id: whiskyId }).first<{ stock_quantity: number }>();
  assert.equal(Number(pouletRowAfterQr?.quantity), 18);
  assert.equal(Number(whiskyRowAfterQr?.stock_quantity), 4.5);

  // 5) Submit Storefront order: 1 × Demi Kedjenou (7000) + 1 × Tournée Whisky (3000) => 10000 FCFA TTC
  const storeOrderRes = await req('/api/public/store/le-sillage-lagune/orders', {
    method: 'POST',
    body: {
      orderType: 'CLICK_COLLECT',
      customerName: 'Client Storefront Portions',
      customerPhone: '0707070707',
      scheduledSlot: '12:30 - 13:00',
      payNow: false,
      idempotencyKey: `sf-portions-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      items: [
        { menuItemId: kedjenouId, portionId: demiId, quantity: 1, notes: '' },
        { menuItemId: whiskyId, portionId: tourneeId, quantity: 1, notes: '' },
      ],
    },
  });
  assert.equal(storeOrderRes.status, 201);
  const storeOrderId = (storeOrderRes.data as { order: { id: string } }).order.id;
  const storeOrderRow = await db('orders').where({ id: storeOrderId }).first<{ total_xof: number }>();
  assert.equal(Number(storeOrderRow?.total_xof), 10000);
  const storeOrderItems = await db('order_items')
    .where({ order_id: storeOrderId })
    .select<Array<{ portion_id: string; portion_label: string; unit_price_xof: number }>>('portion_id', 'portion_label', 'unit_price_xof');
  assert.equal(storeOrderItems.length, 2);
  assert.equal(storeOrderItems.find((i) => i.portion_id === demiId)?.portion_label, 'Demi');
  assert.equal(storeOrderItems.find((i) => i.portion_id === tourneeId)?.portion_label, 'Tournée');

  // pouletStock: 18 - 0.5 = 17.5; whisky stockQuantity: 4.5 - 0.1 = 4.4
  const pouletRowAfterSf = await db('stocks').where({ id: pouletStockId }).first<{ quantity: number }>();
  const whiskyRowAfterSf = await db('menu_items').where({ id: whiskyId }).first<{ stock_quantity: number }>();
  assert.equal(Number(pouletRowAfterSf?.quantity), 17.5);
  assert.equal(Number(whiskyRowAfterSf?.stock_quantity), 4.4);
});
