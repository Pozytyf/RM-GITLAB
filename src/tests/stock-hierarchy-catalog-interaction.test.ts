import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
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

async function loginOwner() {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  return login.data.token as string;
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

test('1. Deleting a menu item linked to controlled stock & orders succeeds while preserving shared stock for other dishes', async () => {
  const token = await loginOwner();

  const stockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Poulet fermier partagé',
      stockSection: 'KITCHEN',
      kitchenStockType: 'CONTROLLED',
      unit: 'unité',
      quantity: 12,
      minThreshold: 2,
      unitCostXof: 2500,
    },
  });
  assert.equal(stockRes.status, 201);
  const sharedStockId = stockRes.data.id as string;

  const dishARes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Poulet Braisé Classique',
      priceXof: 6500,
      available: true,
    },
  });
  assert.equal(dishARes.status, 201);
  const dishAId = dishARes.data.id as string;

  const dishBRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Poulet Yassa Spécial',
      priceXof: 7000,
      available: true,
    },
  });
  assert.equal(dishBRes.status, 201);
  const dishBId = dishBRes.data.id as string;

  assert.equal(
    (
      await req(`/api/restaurant/menu/items/${dishAId}/recipe`, {
        method: 'PUT',
        token,
        body: { lines: [{ stockId: sharedStockId, quantityPerUnit: 1, recipeUnit: 'unité' }] },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await req(`/api/restaurant/menu/items/${dishBId}/recipe`, {
        method: 'PUT',
        token,
        body: { lines: [{ stockId: sharedStockId, quantityPerUnit: 1, recipeUnit: 'unité' }] },
      })
    ).status,
    200,
  );

  // Place an order on Dish A so historical order_items / movements exist
  const orderA = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId: dishAId, quantity: 1 }] },
  });
  assert.equal(orderA.status, 201);

  // Owner deletes Dish A even though it has historical orders and controlled stock recipes
  const delA = await req(`/api/restaurant/menu/items/${dishAId}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(delA.status, 200);

  // Dish A disappears from catalog & public storefront, Dish B stays available
  const menuList = await req('/api/restaurant/menu', { token });
  const activeMenuIds = (menuList.data.items as Array<{ id: string }>).map((i) => i.id);
  assert.equal(activeMenuIds.includes(dishAId), false);
  assert.equal(activeMenuIds.includes(dishBId), true);

  // Shared controlled stock remains intact (11 units) and still serves Dish B
  const stocksBeforeOrderB = await req('/api/restaurant/stocks', { token });
  const sharedAfterDel = (stocksBeforeOrderB.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === sharedStockId,
  );
  assert.equal(sharedAfterDel?.quantity, 11);

  const orderB = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId: dishBId, quantity: 2 }] },
  });
  assert.equal(orderB.status, 201);

  const stocksAfterOrderB = await req('/api/restaurant/stocks', { token });
  const sharedAfterOrderB = (stocksAfterOrderB.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === sharedStockId,
  );
  assert.equal(sharedAfterOrderB?.quantity, 9);

  // Deleting controlled stock succeeds too while detaching Dish B cleanly without deleting Dish B
  const delStock = await req(`/api/restaurant/stocks/${sharedStockId}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(delStock.status, 200);

  const menuAfterStockDel = await req('/api/restaurant/menu', { token });
  const dishBAfter = (
    menuAfterStockDel.data.items as Array<{ id: string; costPriceXof: number; recipeLines?: unknown[] }>
  ).find((i) => i.id === dishBId);
  assert.ok(dishBAfter, 'Dish B should remain in catalog after controlled stock deletion');
  assert.equal(dishBAfter.costPriceXof, 0);
  assert.equal((dishBAfter.recipeLines || []).length, 0);
});

test('2. Kitchen Bulk (RAW_BULK) vs Controlled vs Beverage separation and bidirectional kitchen transfers', async () => {
  const token = await loginOwner();

  // Beverage cannot accept kitchenStockType
  const invalidBev = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Sirop invalide',
      stockSection: 'BEVERAGE',
      kitchenStockType: 'RAW_BULK',
      unit: 'bouteille',
      quantity: 10,
      minThreshold: 2,
      unitCostXof: 1000,
    },
  });
  assert.equal(invalidBev.status, 400);

  // Create valid Beverage stock (separate from kitchen stocks)
  const bevRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Eau minérale Céleste',
      stockSection: 'BEVERAGE',
      unit: 'bouteille',
      quantity: 24,
      minThreshold: 6,
      unitCostXof: 400,
    },
  });
  assert.equal(bevRes.status, 201);
  const bevStockId = bevRes.data.id as string;

  // Create Kitchen Raw Bulk stock
  const bulkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Riz parfumé brut',
      stockSection: 'KITCHEN',
      kitchenStockType: 'RAW_BULK',
      unit: 'kg',
      quantity: 50,
      minThreshold: 10,
      unitCostXof: 800,
    },
  });
  assert.equal(bulkRes.status, 201);
  const bulkStockId = bulkRes.data.id as string;

  // Create a dish & verify RAW_BULK cannot be attached directly to its recipe
  const dishRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Riz Gras Cuisine',
      priceXof: 3500,
      available: true,
    },
  });
  assert.equal(dishRes.status, 201);
  const dishId = dishRes.data.id as string;

  const blockedRecipe = await req(`/api/restaurant/menu/items/${dishId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId: bulkStockId, quantityPerUnit: 250, recipeUnit: 'g' }] },
  });
  assert.equal(blockedRecipe.status, 400);

  // Beverage cannot participate in kitchen transfers
  const blockedBevTransfer = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token,
    body: {
      sourceStockId: bevStockId,
      direction: 'RAW_TO_CONTROLLED',
      quantity: 2,
      unit: 'bouteille',
      createControlledIfMissing: true,
    },
  });
  assert.equal(blockedBevTransfer.status, 400);

  // Transfer 5000 g (5 kg) from RAW_BULK to auto-created linked CONTROLLED stock
  const transferOut = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token,
    body: {
      sourceStockId: bulkStockId,
      direction: 'RAW_TO_CONTROLLED',
      quantity: 5000,
      unit: 'g',
      createControlledIfMissing: true,
      reason: 'Dotation préparation repas du midi',
    },
  });
  assert.equal(transferOut.status, 200);
  const controlledStockId = transferOut.data.targetStockId as string;
  assert.ok(controlledStockId);
  assert.equal(transferOut.data.sourceNewQty, 45);
  assert.equal(transferOut.data.targetNewQty, 5);

  // Controlled kitchen stock CAN be attached to recipe
  const linkedRecipe = await req(`/api/restaurant/menu/items/${dishId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId: controlledStockId, quantityPerUnit: 250, recipeUnit: 'g' }] },
  });
  assert.equal(linkedRecipe.status, 200);

  // Return unused 1500 g (1.5 kg) leftover from Controlled back into Raw Bulk
  const returnToBulk = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token,
    body: {
      sourceStockId: controlledStockId,
      targetStockId: bulkStockId,
      direction: 'CONTROLLED_TO_RAW',
      quantity: 1500,
      unit: 'g',
      reason: 'Retour surplus fin de service',
    },
  });
  assert.equal(returnToBulk.status, 200);
  assert.equal(returnToBulk.data.sourceNewQty, 3.5);
  assert.equal(returnToBulk.data.targetNewQty, 46.5);

  // Over-transfer must fail cleanly
  const overTransfer = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token,
    body: {
      sourceStockId: controlledStockId,
      targetStockId: bulkStockId,
      direction: 'CONTROLLED_TO_RAW',
      quantity: 20,
      unit: 'kg',
    },
  });
  assert.equal(overTransfer.status, 409);
});

test('3. Two-step inventory flow: record physical count first, then validate stock in presence', async () => {
  const token = await loginOwner();

  const stkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Poisson capitaine inventaire',
      stockSection: 'KITCHEN',
      kitchenStockType: 'CONTROLLED',
      unit: 'kg',
      quantity: 20,
      minThreshold: 4,
      unitCostXof: 3500,
    },
  });
  assert.equal(stkRes.status, 201);
  const stockId = stkRes.data.id as string;

  // Step 1: Record inventory count WITHOUT validating immediately
  const createCount = await req('/api/restaurant/inventory-counts', {
    method: 'POST',
    token,
    body: {
      title: 'Inventaire physique fin de soirée',
      stockSection: 'KITCHEN',
      validateImmediately: false,
      lines: [{ stockId, countedQty: 16 }],
    },
  });
  assert.equal(createCount.status, 201);
  assert.equal(createCount.data.count.status, 'PENDING_VALIDATION');
  const countId = createCount.data.count.id as string;

  // Quantity must remain unchanged at 20 until presence validation
  const beforeValidateStocks = await req('/api/restaurant/stocks', { token });
  const beforeRow = (beforeValidateStocks.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === stockId,
  );
  assert.equal(beforeRow?.quantity, 20);

  // Step 2: Validate stock in presence
  const validateRes = await req(`/api/restaurant/inventory-counts/${countId}/validate`, {
    method: 'POST',
    token,
  });
  assert.equal(validateRes.status, 200);
  assert.equal(validateRes.data.count.status, 'VALIDATED');
  assert.ok(validateRes.data.count.validatedAt);

  // Stock quantity now reflects countedQty = 16
  const afterValidateStocks = await req('/api/restaurant/stocks', { token });
  const afterRow = (afterValidateStocks.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === stockId,
  );
  assert.equal(afterRow?.quantity, 16);

  // Re-validating the same inventory count must fail cleanly with 409
  const doubleValidate = await req(`/api/restaurant/inventory-counts/${countId}/validate`, {
    method: 'POST',
    token,
  });
  assert.equal(doubleValidate.status, 409);
});

async function loginAs(email: string) {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  return login.data.token as string;
}

test('4. Raw bulk stock categories in transfer sheet: defaults, creation, deduplication, RBAC, classification, and tenant isolation', async () => {
  const ownerToken = await loginOwner();
  const waiterToken = await loginAs('serveur@lesillage.ci');
  const otherOwnerToken = await loginAs('proprietaire@terrasse.ci');

  // Default raw bulk categories are seeded / returned on initial fetch
  const initialCatsRes = await req('/api/restaurant/stocks/raw-categories', {
    token: ownerToken,
  });
  assert.equal(initialCatsRes.status, 200);
  const initialNames = (initialCatsRes.data.rawCategories as Array<{ name: string }>).map(
    (c) => c.name,
  );
  assert.ok(initialNames.includes('Volailles & Viandes'));
  assert.ok(initialNames.includes('Riz, Céréales & Féculents'));

  // Reject short category name (<2 chars)
  const shortCat = await req('/api/restaurant/stocks/raw-categories', {
    method: 'POST',
    token: ownerToken,
    body: { name: 'A' },
  });
  assert.equal(shortCat.status, 400);

  // Enforce RBAC: waiter without stocks:write cannot create raw category
  const waiterCreate = await req('/api/restaurant/stocks/raw-categories', {
    method: 'POST',
    token: waiterToken,
    body: { name: 'Gibier & Marinades' },
  });
  assert.equal(waiterCreate.status, 403);

  // Owner creates custom category and gets deduplicated on case-insensitive repeat
  const createCustom = await req('/api/restaurant/stocks/raw-categories', {
    method: 'POST',
    token: ownerToken,
    body: { name: '  Gibier & Marinades  ' },
  });
  assert.equal(createCustom.status, 201);
  assert.equal(createCustom.data.category.name, 'Gibier & Marinades');
  const customCatId = createCustom.data.category.id as string;

  const dedupCustom = await req('/api/restaurant/stocks/raw-categories', {
    method: 'POST',
    token: ownerToken,
    body: { name: 'gibier & marinades' },
  });
  assert.equal(dedupCustom.status, 201);
  assert.equal(dedupCustom.data.category.id, customCatId);

  // Tenant isolation: restaurant 2 does NOT see restaurant 1's custom category and cannot delete it
  const otherCatsRes = await req('/api/restaurant/stocks/raw-categories', {
    token: otherOwnerToken,
  });
  assert.equal(otherCatsRes.status, 200);
  const otherNames = (otherCatsRes.data.rawCategories as Array<{ name: string }>).map(
    (c) => c.name,
  );
  assert.equal(otherNames.includes('Gibier & Marinades'), false);

  const crossDelete = await req(`/api/restaurant/stocks/raw-categories/${customCatId}`, {
    method: 'DELETE',
    token: otherOwnerToken,
  });
  assert.equal(crossDelete.status, 404);

  // Creating RAW_BULK stock persists rawCategory; BEVERAGE/CONTROLLED ignore rawCategory
  const rawBulkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Pintades fermières brutes',
      stockSection: 'KITCHEN',
      kitchenStockType: 'RAW_BULK',
      rawCategory: 'Volailles & Viandes',
      unit: 'unité',
      quantity: 12,
      minThreshold: 2,
      unitCostXof: 3200,
    },
  });
  assert.equal(rawBulkRes.status, 201);
  const rawBulkId = rawBulkRes.data.id as string;

  const bevRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Jus ananas frais',
      stockSection: 'BEVERAGE',
      rawCategory: 'Volailles & Viandes',
      unit: 'bouteille',
      quantity: 10,
      minThreshold: 2,
      unitCostXof: 700,
    },
  });
  assert.equal(bevRes.status, 201);
  const bevId = bevRes.data.id as string;

  const stocksAfterCreate = await req('/api/restaurant/stocks', { token: ownerToken });
  assert.equal(stocksAfterCreate.status, 200);
  assert.ok(Array.isArray(stocksAfterCreate.data.rawCategories));
  const rawCreated = (
    stocksAfterCreate.data.stocks as Array<{ id: string; rawCategory?: string }>
  ).find((s) => s.id === rawBulkId);
  const bevCreated = (
    stocksAfterCreate.data.stocks as Array<{ id: string; rawCategory?: string }>
  ).find((s) => s.id === bevId);
  assert.equal(rawCreated?.rawCategory, 'Volailles & Viandes');
  assert.equal(bevCreated?.rawCategory || '', '');

  // Transfer RAW_TO_CONTROLLED while reclassifying source raw bulk into a brand-new category from transfer sheet
  const transferWithReclassify = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token: ownerToken,
    body: {
      sourceStockId: rawBulkId,
      direction: 'RAW_TO_CONTROLLED',
      quantity: 4,
      unit: 'unité',
      createControlledIfMissing: true,
      sourceRawCategory: 'Volailles Fermières Premium',
      reason: 'Sortie préparation rôtisserie',
    },
  });
  assert.equal(transferWithReclassify.status, 200);
  const controlledId = transferWithReclassify.data.targetStockId as string;

  const stocksAfterReclassify = await req('/api/restaurant/stocks', { token: ownerToken });
  const rawReclassified = (
    stocksAfterReclassify.data.stocks as Array<{ id: string; rawCategory?: string; quantity: number }>
  ).find((s) => s.id === rawBulkId);
  assert.equal(rawReclassified?.rawCategory, 'Volailles Fermières Premium');
  assert.equal(rawReclassified?.quantity, 8);
  const catNamesAfterReclassify = (
    stocksAfterReclassify.data.rawCategories as Array<{ name: string }>
  ).map((c) => c.name);
  assert.ok(catNamesAfterReclassify.includes('Volailles Fermières Premium'));

  // Transfer CONTROLLED_TO_RAW with createRawIfMissing=true creates new RAW_BULK stock in selected/new category
  const returnToNewRaw = await req('/api/restaurant/stocks/kitchen-transfer', {
    method: 'POST',
    token: ownerToken,
    body: {
      sourceStockId: controlledId,
      direction: 'CONTROLLED_TO_RAW',
      quantity: 1.5,
      unit: 'unité',
      createRawIfMissing: true,
      targetName: 'Pintades marinées en réserve froide',
      targetRawCategory: 'Chambre Froide Pré-assaisonnée',
      reason: 'Stockage fin de service en nouvelle réserve brute',
    },
  });
  assert.equal(returnToNewRaw.status, 200);
  assert.equal(returnToNewRaw.data.createdRawStock, true);
  assert.equal(returnToNewRaw.data.targetRawCategory, 'Chambre Froide Pré-assaisonnée');
  const newRawId = returnToNewRaw.data.targetStockId as string;

  const stocksAfterReturn = await req('/api/restaurant/stocks', { token: ownerToken });
  const newRawStock = (
    stocksAfterReturn.data.stocks as Array<{
      id: string;
      name: string;
      kitchenStockType?: string;
      rawCategory?: string;
      quantity: number;
    }>
  ).find((s) => s.id === newRawId);
  assert.equal(newRawStock?.name, 'Pintades marinées en réserve froide');
  assert.equal(newRawStock?.kitchenStockType, 'RAW_BULK');
  assert.equal(newRawStock?.rawCategory, 'Chambre Froide Pré-assaisonnée');
  assert.equal(newRawStock?.quantity, 1.5);

  // Owner can delete custom raw category cleanly
  const deleteCustom = await req(`/api/restaurant/stocks/raw-categories/${customCatId}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert.equal(deleteCustom.status, 200);
});

