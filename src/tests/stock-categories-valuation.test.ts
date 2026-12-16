import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';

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

test('1. Two stock categories, optional/prep recipe components, operational rules & valuation', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  // Catégorie 1: Stock contrôlé (Poulet en unité "poulet", Poisson en "unité", Boisson brute COMPONENT en "L")
  const pouletRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Poulet fermier test',
      stockSection: 'KITCHEN',
      stockKind: 'COMPONENT',
      manualTracking: false,
      unit: 'poulet',
      quantity: 10,
      minThreshold: 2,
      unitCostXof: 3500,
    },
  });
  assert.equal(pouletRes.status, 201);
  const pouletId = pouletRes.data.id as string;

  const citronRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Citron vert garniture',
      stockSection: 'KITCHEN',
      stockKind: 'COMPONENT',
      manualTracking: false,
      unit: 'unité',
      quantity: 20,
      minThreshold: 4,
      unitCostXof: 100,
    },
  });
  assert.equal(citronRes.status, 201);
  const citronId = citronRes.data.id as string;

  // Beverage raw COMPONENT must remain COMPONENT when stockKind is explicitly COMPONENT
  const siropBarRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Sirop de gingembre bar',
      stockSection: 'BEVERAGE',
      stockKind: 'COMPONENT',
      manualTracking: false,
      unit: 'L',
      quantity: 5,
      minThreshold: 1,
      unitCostXof: 1200,
    },
  });
  assert.equal(siropBarRes.status, 201);
  const siropBarId = siropBarRes.data.id as string;

  // Catégorie 2: Ingrédient de préparation (Piment, Huile — non suivi individuellement)
  const pimentRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Piment frais test',
      stockSection: 'KITCHEN',
      stockKind: 'COMPONENT',
      manualTracking: true,
      unit: 'kg',
      quantity: 8,
      minThreshold: 2,
      unitCostXof: 1500,
    },
  });
  assert.equal(pimentRes.status, 201);
  const pimentId = pimentRes.data.id as string;

  // Type 1: Boisson commercialisable en stock (bouteille)
  const sodaRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Eau minérale test',
      stockSection: 'BEVERAGE',
      stockKind: 'PRODUCT',
      unit: 'bouteille',
      quantity: 24,
      minThreshold: 6,
      unitCostXof: 300,
      priceXof: 1000,
    },
  });
  assert.equal(sodaRes.status, 201);
  const sodaStockId = sodaRes.data.id as string;

  // Verify BEVERAGE COMPONENT stayed COMPONENT and was not duplicated as menu item
  const stocksListRes = await req('/api/restaurant/stocks', { token });
  assert.equal(stocksListRes.status, 200);
  const allStocks = stocksListRes.data.stocks as Array<{
    id: string;
    stockKind: string;
    manualTracking: boolean;
    quantity: number;
    unitCostXof: number;
    linkedMenuItemId?: string | null;
  }>;
  const siropRow = allStocks.find((s) => s.id === siropBarId);
  assert.ok(siropRow);
  assert.equal(siropRow.stockKind, 'COMPONENT');
  assert.equal(siropRow.linkedMenuItemId, null);

  const sodaRow = allStocks.find((s) => s.id === sodaStockId);
  assert.ok(sodaRow);
  assert.equal(sodaRow.stockKind, 'PRODUCT');
  assert.ok(sodaRow.linkedMenuItemId);

  // Create dish with commercial stock + optional & prep recipe components
  const dishRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Demi-poulet braisé test',
      priceXof: 4500,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 10,
      stockMinQuantity: 2,
      recipeLines: [
        // 1 demi-poulet = 0.5 poulet (controlled, auto-deducted)
        { stockId: pouletId, quantityPerUnit: 1, recipeUnit: 'demi-poulet', isOptional: false },
        // Preparation ingredient without exact quantity (qty 0 allowed, not auto-deducted)
        { stockId: pimentId, quantityPerUnit: 0, recipeUnit: 'kg' },
        // Optional controlled garnish (isOptional: true -> not auto-deducted)
        { stockId: citronId, quantityPerUnit: 1, recipeUnit: 'unité', isOptional: true },
      ],
    },
  });
  assert.equal(dishRes.status, 201);
  const dishId = dishRes.data.id as string;

  // Verify recipe lines returned with isOptional & manualTracking metadata
  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const createdDish = (menuRes.data.items as Array<{
    id: string;
    stockTrackingEnabled: boolean;
    stockQuantity: number;
    costPriceXof: number;
    recipeLines: Array<{ stockId: string; quantityPerUnit: number; isOptional: boolean; manualTracking: boolean }>;
  }>).find((i) => i.id === dishId);
  assert.ok(createdDish);
  assert.equal(createdDish.stockTrackingEnabled, true);
  assert.equal(createdDish.stockQuantity, 10);
  // Only non-optional controlled poulet (0.5 * 3500 = 1750) counts toward food cost
  assert.equal(createdDish.costPriceXof, 1750);
  assert.equal(createdDish.recipeLines.length, 3);
  const pimentLine = createdDish.recipeLines.find((l) => l.stockId === pimentId);
  assert.ok(pimentLine);
  assert.equal(pimentLine.quantityPerUnit, 0);
  assert.equal(pimentLine.isOptional, true);
  assert.equal(pimentLine.manualTracking, true);

  // Reject qty = 0 on non-optional controlled stock
  const badRecipeRes = await req(`/api/restaurant/menu/items/${dishId}/recipe`, {
    method: 'PUT',
    token,
    body: {
      lines: [{ stockId: pouletId, quantityPerUnit: 0, recipeUnit: 'poulet', isOptional: false }],
    },
  });
  assert.equal(badRecipeRes.status, 400);

  // Sell 2 dishes + 3 bottles of water
  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [
        { menuItemId: dishId, quantity: 2 },
        { menuItemId: sodaRow.linkedMenuItemId, quantity: 3 },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  const orderId = (orderRes.data.order?.id || orderRes.data.id) as string;

  // Verify deductions:
  // - poulet: 10 - (2 * 0.5) = 9
  // - piment: unchanged = 8
  // - citron (optional): unchanged = 20
  // - dish commercial stock: 10 - 2 = 8
  // - soda bottle stock: 24 - 3 = 21
  const kx = getKnex();
  const afterSaleStocks = await kx('stocks').whereIn('id', [pouletId, pimentId, citronId, sodaStockId]);
  const qtyById = new Map(afterSaleStocks.map((r) => [r.id, Number(r.quantity)]));
  assert.equal(qtyById.get(pouletId), 9);
  assert.equal(qtyById.get(pimentId), 8);
  assert.equal(qtyById.get(citronId), 20);
  assert.equal(qtyById.get(sodaStockId), 21);
  const dishRowAfterSale = await kx('menu_items').where('id', dishId).first();
  assert.equal(Number(dishRowAfterSale.stock_quantity), 8);

  // Restock piment via approvisionnement IN (+4 kg) & manual adjustment (OUT -2 kg with motif)
  const restockRes = await req(`/api/restaurant/stocks/${pimentId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'IN', quantity: 4, reason: 'Approvisionnement marché' },
  });
  assert.equal(restockRes.status, 200);
  assert.equal(restockRes.data.quantity, 12);

  const manualAdjRes = await req(`/api/restaurant/stocks/${pimentId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'OUT', quantity: 2, reason: 'Ajustement manuel fin de semaine' },
  });
  assert.equal(manualAdjRes.status, 200);
  assert.equal(manualAdjRes.data.quantity, 10);

  const lastPimentMove = await kx('stock_movements')
    .where({ stock_id: pimentId })
    .orderBy('created_at', 'desc')
    .first();
  assert.equal(lastPimentMove.reason, 'Ajustement manuel fin de semaine');

  // Cancel order while PENDING -> restores poulet (+1 -> 10), dish commercial stock (+2 -> 10), soda (+3 -> 24)
  const cancelRes = await req(`/api/restaurant/orders/${orderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancelRes.status, 200);

  const afterCancelStocks = await kx('stocks').whereIn('id', [pouletId, sodaStockId]);
  const restoredById = new Map(afterCancelStocks.map((r) => [r.id, Number(r.quantity)]));
  assert.equal(restoredById.get(pouletId), 10);
  assert.equal(restoredById.get(sodaStockId), 24);
  const dishRowAfterCancel = await kx('menu_items').where('id', dishId).first();
  assert.equal(Number(dishRowAfterCancel.stock_quantity), 10);

  // Check detailed & global valuation API totals match DB exactly
  const finalStocksRes = await req('/api/restaurant/stocks', { token });
  assert.equal(finalStocksRes.status, 200);
  const val = finalStocksRes.data.valuation as {
    rawMaterials: {
      controlledCount: number;
      controlledValueXof: number;
      preparationCount: number;
      preparationValueXof: number;
      totalCount: number;
      totalValueXof: number;
    };
    commercialProducts: { totalCount: number; totalValueXof: number };
    globalTotalValueXof: number;
  };
  assert.ok(val);
  assert.equal(
    val.rawMaterials.totalValueXof,
    val.rawMaterials.controlledValueXof + val.rawMaterials.preparationValueXof,
  );
  assert.equal(
    val.globalTotalValueXof,
    val.rawMaterials.totalValueXof + val.commercialProducts.totalValueXof,
  );
  // Check exact contribution of our created items
  assert.ok(val.rawMaterials.controlledValueXof >= 10 * 3500 + 20 * 100 + 5 * 1200);
  assert.ok(val.rawMaterials.preparationValueXof >= 10 * 1500);
});
