import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import { up as migrateBidirectionalMenuStock } from '../server/migrations/202612070033_bidirectional_menu_stock_link.ts';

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

test('1. Recipe unit conversion (g -> kg), incompatible unit rejection, and food cost recalculation', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  // Create stock in kg at 4000 FCFA/kg with 2 kg initially
  const stkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Beurre de karité cuisine',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 2,
      minThreshold: 1,
      unitCostXof: 4000,
    },
  });
  assert.equal(stkRes.status, 201);
  const stockId = stkRes.data.id as string;

  // Create a menu item
  const itemRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Sauce spéciale Karité',
      priceXof: 6000,
      available: true,
    },
  });
  assert.equal(itemRes.status, 201);
  const itemId = itemRes.data.id as string;

  // Reject incompatible unit (L on kg stock)
  const badRecipe = await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: {
      lines: [{ stockId, quantityPerUnit: 250, recipeUnit: 'L' }],
    },
  });
  assert.equal(badRecipe.status, 400);

  // Accept compatible unit: 250 g per portion (= 0.25 kg -> food cost = 1000 FCFA)
  const goodRecipe = await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: {
      lines: [{ stockId, quantityPerUnit: 250, recipeUnit: 'g' }],
    },
  });
  assert.equal(goodRecipe.status, 200);
  assert.equal(goodRecipe.data.recipes[0].recipeUnit, 'g');

  const menuRes = await req('/api/restaurant/menu', { token });
  const item = (menuRes.data.items as Array<{ id: string; costPriceXof: number }>).find(
    (i) => i.id === itemId,
  );
  assert.equal(item?.costPriceXof, 1000);

  // Order 3 portions -> deducts 3 * 250g = 0.75 kg -> stock becomes 2 - 0.75 = 1.25 kg
  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: itemId, quantity: 3 }],
    },
  });
  assert.equal(orderRes.status, 201);

  const stocksAfterOrder = await req('/api/restaurant/stocks', { token });
  const stockRow = (
    stocksAfterOrder.data.stocks as Array<{ id: string; quantity: number }>
  ).find((s) => s.id === stockId);
  assert.equal(stockRow?.quantity, 1.25);

  // Cancel order -> restores +0.75 kg back to 2 kg
  const cancelRes = await req(
    `/api/restaurant/orders/${orderRes.data.order.id}/status`,
    {
      method: 'PATCH',
      token,
      body: { status: 'CANCELLED' },
    },
  );
  assert.equal(cancelRes.status, 200);

  const stocksAfterCancel = await req('/api/restaurant/stocks', { token });
  const restoredRow = (
    stocksAfterCancel.data.stocks as Array<{ id: string; quantity: number }>
  ).find((s) => s.id === stockId);
  assert.equal(restoredRow?.quantity, 2);
});

test('2. Exact ledger vs quantity balance (no clamp drift) & BLOCK_ON_INSUFFICIENT enforcement', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const token = login.data.token as string;
  const rid = login.data.user.restaurantId as string;

  const stkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Vin de Palme test ledger',
      stockSection: 'BEVERAGE',
      unit: 'L',
      quantity: 3,
      minThreshold: 1,
      unitCostXof: 1200,
    },
  });
  assert.equal(stkRes.status, 201);
  const stockId = stkRes.data.id as string;

  // In ALLOW_NEGATIVE (default), deducting 5 from 3 yields -2 and movement -5 (exact balance!)
  const outRes = await req(`/api/restaurant/stocks/${stockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'OUT', quantity: 5, reason: 'Service bar' },
  });
  assert.equal(outRes.status, 200);
  assert.equal(outRes.data.quantity, -2);

  // Restock +4 -> -2 + 4 = 2
  const inRes = await req(`/api/restaurant/stocks/${stockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'IN', quantity: 4, reason: 'Approvisionnement' },
  });
  assert.equal(inRes.status, 200);
  assert.equal(inRes.data.quantity, 2);

  // Verify SQL ledger sum strictly equals stocks.quantity
  const kx = getKnex();
  const sumRow = (await kx('stock_movements')
    .where({ restaurant_id: rid, stock_id: stockId })
    .sum<{ totalDelta: number | string }>('quantity_delta as totalDelta')
    .first()) as { totalDelta: number | string };
  const stockDb = (await kx('stocks')
    .where({ id: stockId, restaurant_id: rid })
    .first('quantity')) as { quantity: number };
  assert.equal(Math.round(Number(sumRow.totalDelta) * 1000) / 1000, Number(stockDb.quantity));
  assert.equal(Number(stockDb.quantity), 2);

  // Switch restaurant to BLOCK_ON_INSUFFICIENT
  const policyPatch = await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { stockOutPolicy: 'BLOCK_ON_INSUFFICIENT' },
  });
  assert.equal(policyPatch.status, 200);

  const settingsAfter = await req('/api/restaurant/settings', { token });
  assert.equal(settingsAfter.data.restaurant.stockOutPolicy, 'BLOCK_ON_INSUFFICIENT');

  // OUT 3 when only 2 available must fail 409
  const blockedOut = await req(`/api/restaurant/stocks/${stockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'OUT', quantity: 3, reason: 'Test blocage' },
  });
  assert.equal(blockedOut.status, 409);

  // WASTE 3 when only 2 available must fail 409
  const blockedWaste = await req(`/api/restaurant/stocks/${stockId}/waste`, {
    method: 'POST',
    token,
    body: { wasteCategory: 'BROKEN', quantity: 3 },
  });
  assert.equal(blockedWaste.status, 409);

  // Link to menu item (1L per unit) and try ordering 3 units -> 409 and order NOT created
  const menuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_boissons',
      name: 'Calao Vin Palme Test',
      priceXof: 2500,
      available: true,
    },
  });
  const itemId = menuRes.data.id as string;
  await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId, quantityPerUnit: 1, recipeUnit: 'L' }] },
  });

  const beforeOrders = await kx('orders').where('restaurant_id', rid).count('* as c').first();
  const blockedOrder = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: itemId, quantity: 3 }],
    },
  });
  assert.equal(blockedOrder.status, 409);
  const afterOrders = await kx('orders').where('restaurant_id', rid).count('* as c').first();
  assert.equal(Number(afterOrders?.c), Number(beforeOrders?.c));

  // Reset policy back to ALLOW_NEGATIVE
  await req('/api/restaurant/settings', {
    method: 'PATCH',
    token,
    body: { stockOutPolicy: 'ALLOW_NEGATIVE' },
  });
});

test('3. Concurrent purchase order receipt only credits stock once', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  const token = login.data.token as string;

  const stkRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Farine manioc PO concurrence',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 5,
      minThreshold: 2,
      unitCostXof: 700,
    },
  });
  const stockId = stkRes.data.id as string;

  const poCreate = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierName: 'Coopérative Bouaké',
      status: 'ORDERED',
      items: [{ stockId, quantity: 10, unitCostXof: 700 }],
    },
  });
  assert.equal(poCreate.status, 201);
  const poId = poCreate.data.purchaseOrder.id as string;

  const [r1, r2] = await Promise.all([
    req(`/api/restaurant/purchase-orders/${poId}/status`, {
      method: 'PATCH',
      token,
      body: { status: 'RECEIVED' },
    }),
    req(`/api/restaurant/purchase-orders/${poId}/status`, {
      method: 'PATCH',
      token,
      body: { status: 'RECEIVED' },
    }),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);

  const stocksAfter = await req('/api/restaurant/stocks', { token });
  const row = (
    stocksAfter.data.stocks as Array<{ id: string; quantity: number }>
  ).find((s) => s.id === stockId);
  assert.equal(row?.quantity, 15);
});


test('4. Partially paid orders cannot be cancelled until every collected payment is refunded; stock is restored only after cancellation', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const stockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Stock test annulation paiement partiel',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 2,
      minThreshold: 1,
      unitCostXof: 3000,
    },
  });
  assert.equal(stockRes.status, 201);
  const stockId = stockRes.data.id as string;

  const menuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat test paiement partiel',
      priceXof: 6000,
      available: true,
    },
  });
  assert.equal(menuRes.status, 201);
  const itemId = menuRes.data.id as string;

  const recipeRes = await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId, quantityPerUnit: 100, recipeUnit: 'g' }] },
  });
  assert.equal(recipeRes.status, 200);

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: itemId, quantity: 2 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const orderId = orderRes.data.order.id as string;

  const afterOrder = await req('/api/restaurant/stocks', { token });
  const deducted = (afterOrder.data.stocks as Array<{ id: string; quantity: number }>).find(
    (row) => row.id === stockId,
  );
  assert.equal(deducted?.quantity, 1.8);

  const paymentRes = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token,
    body: { method: 'CASH', amountXof: 2000, idempotencyKey: 'partial-cancel-guard-1' },
  });
  assert.equal(paymentRes.status, 201);
  const paymentId = paymentRes.data.payment.id as string;

  const blockedCancel = await req(`/api/restaurant/orders/${orderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(blockedCancel.status, 409);

  const afterBlockedCancel = await req('/api/restaurant/stocks', { token });
  const stillDeducted = (
    afterBlockedCancel.data.stocks as Array<{ id: string; quantity: number }>
  ).find((row) => row.id === stockId);
  assert.equal(stillDeducted?.quantity, 1.8);

  const refundRes = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token,
    body: {
      reason: 'Annulation avant préparation',
      idempotencyKey: 'full-refund-stock-test-1',
    },
  });
  assert.equal(refundRes.status, 200);
  assert.equal(refundRes.data.status, 'REFUNDED');
  assert.equal(refundRes.data.remainingRefundableXof, 0);

  const allowedCancel = await req(`/api/restaurant/orders/${orderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(allowedCancel.status, 200);

  const afterRestore = await req('/api/restaurant/stocks', { token });
  const restored = (afterRestore.data.stocks as Array<{ id: string; quantity: number }>).find(
    (row) => row.id === stockId,
  );
  assert.equal(restored?.quantity, 2);

  // Once kitchen preparation has started, cancellation must not put consumed ingredients back into stock.
  const secondOrder = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: itemId, quantity: 2 }],
    },
  });
  assert.equal(secondOrder.status, 201);
  const secondOrderId = secondOrder.data.order.id as string;

  const preparing = await req(`/api/restaurant/orders/${secondOrderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'IN_PREPARATION' },
  });
  assert.equal(preparing.status, 200);

  const cancelPrepared = await req(`/api/restaurant/orders/${secondOrderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancelPrepared.status, 200);

  const afterPreparedCancel = await req('/api/restaurant/stocks', { token });
  const consumed = (
    afterPreparedCancel.data.stocks as Array<{ id: string; quantity: number }>
  ).find((row) => row.id === stockId);
  assert.equal(consumed?.quantity, 1.8);
});


test('5. Open purchase orders protect referenced stock and receipt is all-or-nothing', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;
  const rid = login.data.user.restaurantId as string;

  const createStock = async (name: string) => {
    const result = await req('/api/restaurant/stocks', {
      method: 'POST',
      token,
      body: {
        name,
        stockSection: 'KITCHEN',
        unit: 'kg',
        quantity: 4,
        minThreshold: 1,
        unitCostXof: 900,
      },
    });
    assert.equal(result.status, 201);
    return result.data.id as string;
  };

  const stockA = await createStock('Stock protégé réception A');
  const stockB = await createStock('Stock protégé réception B');
  const poCreate = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierName: 'Fournisseur test protection',
      status: 'ORDERED',
      items: [
        { stockId: stockA, quantity: 3, unitCostXof: 900 },
        { stockId: stockB, quantity: 2, unitCostXof: 900 },
      ],
    },
  });
  assert.equal(poCreate.status, 201);
  const poId = poCreate.data.purchaseOrder.id as string;

  const stockDetached = await createStock('Stock supprimable lié bon');
  const poDetached = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierName: 'Fournisseur test suppression libre',
      status: 'ORDERED',
      items: [{ stockId: stockDetached, quantity: 2, unitCostXof: 900 }],
    },
  });
  assert.equal(poDetached.status, 201);

  const allowedDelete = await req(`/api/restaurant/stocks/${stockDetached}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(allowedDelete.status, 200);

  const beforeReceipt = await req('/api/restaurant/stocks', { token });
  const beforeRows = beforeReceipt.data.stocks as Array<{ id: string; quantity: number }>;
  assert.equal(beforeRows.find((row) => row.id === stockA)?.quantity, 4);
  assert.equal(beforeRows.find((row) => row.id === stockB)?.quantity, 4);

  const received = await req(`/api/restaurant/purchase-orders/${poId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'RECEIVED' },
  });
  assert.equal(received.status, 200);

  const afterReceipt = await req('/api/restaurant/stocks', { token });
  const afterRows = afterReceipt.data.stocks as Array<{ id: string; quantity: number }>;
  assert.equal(afterRows.find((row) => row.id === stockA)?.quantity, 7);
  assert.equal(afterRows.find((row) => row.id === stockB)?.quantity, 6);

  // Simulate a legacy dangling PO reference. A missing line must roll back
  // the PO status change and every stock credit made in the same transaction.
  const stockC = await createStock('Stock réception atomique C');
  const stockD = await createStock('Stock réception atomique D');
  const brokenPo = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierName: 'Fournisseur test atomicité',
      status: 'ORDERED',
      items: [
        { stockId: stockC, quantity: 5, unitCostXof: 900 },
        { stockId: stockD, quantity: 6, unitCostXof: 900 },
      ],
    },
  });
  assert.equal(brokenPo.status, 201);
  const brokenPoId = brokenPo.data.purchaseOrder.id as string;

  const kx = getKnex();
  await kx('stocks').where({ id: stockD, restaurant_id: rid }).del();

  const rejectedReceipt = await req(
    `/api/restaurant/purchase-orders/${brokenPoId}/status`,
    { method: 'PATCH', token, body: { status: 'RECEIVED' } },
  );
  assert.equal(rejectedReceipt.status, 409);

  const poRows = await req('/api/restaurant/purchase-orders', { token });
  const stillOpen = (poRows.data.purchaseOrders as Array<{ id: string; status: string }>).find(
    (row) => row.id === brokenPoId,
  );
  assert.equal(stillOpen?.status, 'ORDERED');

  const stockCRow = await kx('stocks')
    .where({ id: stockC, restaurant_id: rid })
    .first('quantity');
  assert.equal(Number(stockCRow?.quantity), 4);
  const purchaseMovements = await kx('stock_movements')
    .where({ restaurant_id: rid, stock_id: stockC, movement_type: 'PURCHASE' })
    .count<{ c: number | string }>('* as c')
    .first();
  assert.equal(Number(purchaseMovements?.c || 0), 0);
});


test('6. Concurrent purchase order creation allocates unique tenant-scoped numbers', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const stockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Stock numérotation PO concurrente',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 10,
      minThreshold: 1,
      unitCostXof: 500,
    },
  });
  assert.equal(stockRes.status, 201);
  const stockId = stockRes.data.id as string;

  const creations = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      req('/api/restaurant/purchase-orders', {
        method: 'POST',
        token,
        body: {
          supplierName: `Fournisseur concurrent ${index + 1}`,
          status: 'DRAFT',
          items: [{ stockId, quantity: 1, unitCostXof: 500 }],
        },
      }),
    ),
  );

  assert.deepEqual(
    creations.map((result) => result.status).sort((a, b) => a - b),
    Array(8).fill(201),
  );
  const numbers = creations.map((result) =>
    String(result.data.purchaseOrder.poNumber),
  );
  assert.equal(new Set(numbers).size, 8);
  assert.ok(numbers.every((number) => /^PO-\d+$/.test(number)));

  const kx = getKnex();
  const rid = login.data.user.restaurantId as string;
  const rows = (await kx('purchase_orders')
    .select('po_number')
    .where('restaurant_id', rid)
    .whereIn('po_number', numbers)) as Array<{ po_number: string }>;
  assert.equal(rows.length, 8);
  assert.equal(new Set(rows.map((row) => row.po_number)).size, 8);
});

test('4. Manual components are not recipe-deducted while finished product stock is decremented and restored once', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const component = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Piment manuel intégration',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 2,
      minThreshold: 1,
      unitCostXof: 1000,
      manualTracking: true,
    },
  });
  assert.equal(component.status, 201);

  const menuItem = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Sauce piment stock fini',
      priceXof: 3000,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 5,
      stockMinQuantity: 1,
    },
  });
  assert.equal(menuItem.status, 201);
  const itemId = menuItem.data.id as string;

  const recipe = await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId: component.data.id, quantityPerUnit: 0.1, recipeUnit: 'kg' }] },
  });
  assert.equal(recipe.status, 200);

  const order = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId: itemId, quantity: 2 }] },
  });
  assert.equal(order.status, 201);

  const afterSale = await req('/api/restaurant/menu', { token });
  const soldItem = (afterSale.data.items as Array<{ id: string; stockQuantity: number }>).find((row) => row.id === itemId);
  assert.equal(soldItem?.stockQuantity, 3);

  const stocksAfterSale = await req('/api/restaurant/stocks', { token });
  const manualAfterSale = (stocksAfterSale.data.stocks as Array<{ id: string; quantity: number }>).find((row) => row.id === component.data.id);
  assert.equal(manualAfterSale?.quantity, 2);

  const cancel = await req(`/api/restaurant/orders/${order.data.order.id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancel.status, 200);

  const afterCancel = await req('/api/restaurant/menu', { token });
  const restoredItem = (afterCancel.data.items as Array<{ id: string; stockQuantity: number }>).find((row) => row.id === itemId);
  assert.equal(restoredItem?.stockQuantity, 5);

  const stocksAfterCancel = await req('/api/restaurant/stocks', { token });
  const manualAfterCancel = (stocksAfterCancel.data.stocks as Array<{ id: string; quantity: number }>).find((row) => row.id === component.data.id);
  assert.equal(manualAfterCancel?.quantity, 2);
});

test('6. Partial refund retries with the same idempotency key do not refund twice', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const menuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat test idempotence remboursement',
      priceXof: 6000,
      available: true,
    },
  });
  assert.equal(menuRes.status, 201);

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: menuRes.data.id, quantity: 1 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const orderId = orderRes.data.order.id as string;

  const paymentRes = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token,
    body: {
      method: 'CASH',
      amountXof: 2000,
      idempotencyKey: 'partial-refund-payment-1',
    },
  });
  assert.equal(paymentRes.status, 201);
  const paymentId = paymentRes.data.payment.id as string;

  const refundBody = {
    amountXof: 500,
    reason: 'Correction caisse',
    idempotencyKey: 'partial-refund-retry-001',
  };
  const firstRefund = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token,
    body: refundBody,
  });
  assert.equal(firstRefund.status, 200);
  assert.equal(firstRefund.data.refundAmountXof, 500);
  assert.equal(firstRefund.data.refundedAmountXof, 500);
  assert.equal(firstRefund.data.deduplicated, false);

  // Simulate the client retrying because the first HTTP response was lost.
  const replay = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token,
    body: refundBody,
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.refundAmountXof, 500);
  assert.equal(replay.data.refundedAmountXof, 500);
  assert.equal(replay.data.deduplicated, true);

  const payment = await getKnex()('payments')
    .select('refunded_amount_xof')
    .where({ id: paymentId })
    .first() as { refunded_amount_xof: number } | undefined;
  assert.equal(Number(payment?.refunded_amount_xof || 0), 500);

  const refundRows = await getKnex()('payment_refunds')
    .where({ payment_id: paymentId })
    .count<{ c: string | number }>('* as c')
    .first();
  assert.equal(Number(refundRows?.c || 0), 1);

  const conflictingReplay = await req(`/api/restaurant/payments/${paymentId}/refund`, {
    method: 'POST',
    token,
    body: { ...refundBody, amountXof: 700 },
  });
  assert.equal(conflictingReplay.status, 409);
});



test('7. Recipe-linked stock components cannot be deleted or have their unit changed silently', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const stockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Farine intégrité recette',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 2,
      minThreshold: 1,
      unitCostXof: 1500,
    },
  });
  assert.equal(stockRes.status, 201);
  const stockId = stockRes.data.id as string;

  const menuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat intégrité unité recette',
      priceXof: 4500,
      available: true,
    },
  });
  assert.equal(menuRes.status, 201);
  const itemId = menuRes.data.id as string;

  const recipeRes = await req(`/api/restaurant/menu/items/${itemId}/recipe`, {
    method: 'PUT',
    token,
    body: { lines: [{ stockId, quantityPerUnit: 100, recipeUnit: 'g' }] },
  });
  assert.equal(recipeRes.status, 200);

  const unitChange = await req(`/api/restaurant/stocks/${stockId}`, {
    method: 'PATCH',
    token,
    body: { unit: 'L' },
  });
  assert.equal(unitChange.status, 409);

  const order = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId: itemId, quantity: 1 }] },
  });
  assert.equal(order.status, 201);

  const stocksAfterOrder = await req('/api/restaurant/stocks', { token });
  const stockAfterOrder = (stocksAfterOrder.data.stocks as Array<{ id: string; unit: string; quantity: number }>).find((row) => row.id === stockId);
  assert.equal(stockAfterOrder?.unit, 'kg');
  assert.equal(stockAfterOrder?.quantity, 1.9);

  // Deleting the controlled stock is now allowed even when linked to a recipe:
  // it detaches recipes cleanly without deleting the menu item.
  const deletion = await req(`/api/restaurant/stocks/${stockId}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(deletion.status, 200);

  const detachedRecipe = await req(`/api/restaurant/recipes?menuItemId=${itemId}`, { token });
  assert.equal(detachedRecipe.status, 200);
  assert.equal(
    (detachedRecipe.data.recipes as Array<{ stockId: string }>).some((row) => row.stockId === stockId),
    false,
  );
  const menuAfterStockDelete = await req('/api/restaurant/menu', { token });
  assert.equal(
    (menuAfterStockDelete.data.items as Array<{ id: string }>).some((it) => it.id === itemId),
    true,
  );
});


test('8. Menu stock adjustments are audited and cannot create negative quantities', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const menuRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat test mouvement stock commercial',
      priceXof: 3500,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 5,
      stockMinQuantity: 1,
    },
  });
  assert.equal(menuRes.status, 201);
  const itemId = menuRes.data.id as string;

  const decrease = await req(`/api/restaurant/menu/items/${itemId}/stock-adjustment`, {
    method: 'POST',
    token,
    body: { quantity: 2, direction: 'OUT', reason: 'Sortie de contrôle cuisine' },
  });
  assert.equal(decrease.status, 200);
  assert.equal(decrease.data.stockQuantity, 3);

  const increase = await req(`/api/restaurant/menu/items/${itemId}/stock-adjustment`, {
    method: 'POST',
    token,
    body: { quantity: 4, direction: 'IN', reason: 'Réapprovisionnement test' },
  });
  assert.equal(increase.status, 200);
  assert.equal(increase.data.stockQuantity, 7);

  const negative = await req(`/api/restaurant/menu/items/${itemId}/stock-adjustment`, {
    method: 'POST',
    token,
    body: { quantity: 8, direction: 'OUT', reason: 'Sortie excessive test' },
  });
  assert.equal(negative.status, 409);

  const menu = await req('/api/restaurant/menu', { token });
  const item = (menu.data.items as Array<{ id: string; stockQuantity: number }>).find(row => row.id === itemId);
  assert.equal(item?.stockQuantity, 7);

  const adjustments = await getKnex()('menu_item_stock_adjustments')
    .where({ menu_item_id: itemId })
    .orderBy('created_at', 'asc');
  assert.equal(adjustments.length, 3);
  assert.equal(Number(adjustments[1].quantity_delta), -2);
  assert.equal(Number(adjustments[2].quantity_delta), 4);
});


test('9. Bidirectional commercial stock link: catalogue creation, stock creation, sale, restock and cancellation', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;
  const kx = getKnex();

  // Catalogue -> stock: a tracked menu product receives exactly one PRODUCT stock row.
  const menuCreated = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat liaison bidirectionnelle test',
      priceXof: 4200,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 4,
      stockMinQuantity: 1,
    },
  });
  assert.equal(menuCreated.status, 201);
  const menuItemId = menuCreated.data.id as string;
  const menuDb = await kx('menu_items').where({ id: menuItemId }).first('stock_id', 'stock_quantity');
  assert.ok(menuDb?.stock_id);
  let linkedStock = await kx('stocks').where({ id: menuDb.stock_id }).first('quantity', 'stock_kind', 'stock_section');
  assert.equal(linkedStock?.stock_kind, 'PRODUCT');
  assert.equal(Number(linkedStock?.quantity), 4);

  // Sale decrements the linked stock row; cancellation restores it exactly once.
  const order = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId, quantity: 2 }] },
  });
  assert.equal(order.status, 201);
  const orderId = order.data.order.id as string;
  linkedStock = await kx('stocks').where({ id: menuDb.stock_id }).first('quantity');
  assert.equal(Number(linkedStock?.quantity), 2);
  const menuAfterSale = await kx('menu_items').where({ id: menuItemId }).first('stock_quantity');
  assert.equal(Number(menuAfterSale?.stock_quantity), 2);

  const cancel = await req(`/api/restaurant/orders/${orderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancel.status, 200);
  linkedStock = await kx('stocks').where({ id: menuDb.stock_id }).first('quantity');
  assert.equal(Number(linkedStock?.quantity), 4);
  const menuAfterCancel = await kx('menu_items').where({ id: menuItemId }).first('stock_quantity');
  assert.equal(Number(menuAfterCancel?.stock_quantity), 4);
  const restores = await kx('stock_movements').where({
    stock_id: menuDb.stock_id,
    order_id: orderId,
    movement_type: 'CANCEL_RESTORE',
  }).count<{ c: number | string }>('* as c').first();
  assert.equal(Number(restores?.c || 0), 1);

  // Stock -> catalogue: a beverage stock entry creates a BAR catalogue item.
  const beverageStock = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Jus bissap liaison test',
      stockSection: 'BEVERAGE',
      unit: 'bouteille',
      quantity: 6,
      minThreshold: 1,
      unitCostXof: 500,
      priceXof: 1800,
    },
  });
  assert.equal(beverageStock.status, 201);
  const beverageStockId = beverageStock.data.id as string;
  const beverageItem = await kx('menu_items').where({ restaurant_id: login.data.user.restaurantId, stock_id: beverageStockId }).first('id', 'available', 'price_xof', 'stock_quantity');
  assert.ok(beverageItem?.id);
  assert.equal(Number(beverageItem?.price_xof), 1800);
  assert.equal(Number(beverageItem?.stock_quantity), 6);
  assert.equal(Number(beverageItem?.available), 1);

  // Replenishment from the stock workspace updates the same catalogue quantity.
  const restock = await req(`/api/restaurant/stocks/${beverageStockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'IN', quantity: 3, reason: 'Réapprovisionnement test liaison' },
  });
  assert.equal(restock.status, 200);
  const beverageAfterRestock = await kx('menu_items').where({ id: beverageItem.id }).first('stock_quantity');
  assert.equal(Number(beverageAfterRestock?.stock_quantity), 9);

  // Sale and cancellation from the generated catalogue item operate on the same stock.
  const beverageOrder = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: { orderType: 'TAKEAWAY', items: [{ menuItemId: beverageItem.id, quantity: 2 }] },
  });
  assert.equal(beverageOrder.status, 201);
  const beverageOrderId = beverageOrder.data.order.id as string;
  const beverageAfterSale = await kx('stocks').where({ id: beverageStockId }).first('quantity');
  assert.equal(Number(beverageAfterSale?.quantity), 7);

  const beverageCancel = await req(`/api/restaurant/orders/${beverageOrderId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'CANCELLED' },
  });
  assert.equal(beverageCancel.status, 200);
  const beverageAfterCancel = await kx('stocks').where({ id: beverageStockId }).first('quantity');
  assert.equal(Number(beverageAfterCancel?.quantity), 9);

  const ledger = await kx('stock_movements')
    .where({ stock_id: beverageStockId })
    .sum<{ total: number | string }>('quantity_delta as total')
    .first();
  assert.equal(Math.round(Number(ledger?.total || 0) * 1000) / 1000, 9);
});


test('10. Legacy beverage stock migration is idempotent and creates a hidden catalogue draft', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const rid = login.data.user.restaurantId as string;
  const kx = getKnex();
  const stockId = 'legacy_bev_sync_migration_test';
  await kx('stocks').insert({
    id: stockId,
    restaurant_id: rid,
    name: 'Boisson héritée migration test',
    unit: 'bouteille',
    stock_section: 'BEVERAGE',
    stock_kind: 'COMPONENT',
    quantity: 12,
    min_threshold: 2,
    unit_cost_xof: 350,
    supplier_name: '',
    manual_tracking: 0,
    updated_at: new Date().toISOString(),
  });
  await kx('stock_movements').insert({
    id: 'legacy_bev_sync_initial_test',
    restaurant_id: rid,
    stock_id: stockId,
    movement_type: 'INITIAL',
    quantity_delta: 12,
    reason: 'Fixture migration',
    waste_category: '',
    created_by_user_id: null,
    created_at: new Date().toISOString(),
  });

  const legacyMenuId = 'legacy_menu_sync_migration_test';
  await kx('menu_items').insert({
    id: legacyMenuId,
    restaurant_id: rid,
    category_id: 'cat_plats',
    name: 'Plat catalogue hérité migration test',
    description: '',
    price_xof: 3200,
    cost_price_xof: 900,
    image_url: null,
    available: 1,
    sort_order: 999,
    options_json: '[]',
    option_groups_json: '[]',
    stock_tracking_enabled: 1,
    stock_quantity: 7,
    stock_min_quantity: 2,
    stock_id: null,
    created_at: new Date().toISOString(),
  });

  await migrateBidirectionalMenuStock(kx);
  const migratedMenu = await kx('menu_items').where({ id: legacyMenuId, restaurant_id: rid }).first('stock_id', 'stock_quantity');
  assert.ok(migratedMenu?.stock_id);
  const migratedProductStock = await kx('stocks').where({ id: migratedMenu.stock_id, restaurant_id: rid }).first('quantity', 'min_threshold', 'stock_kind');
  assert.equal(migratedProductStock?.stock_kind, 'PRODUCT');
  assert.equal(Number(migratedProductStock?.quantity), 7);
  assert.equal(Number(migratedProductStock?.min_threshold), 2);

  let imported = await kx('menu_items').where({ restaurant_id: rid, stock_id: stockId }).select('id', 'price_xof', 'available', 'stock_quantity');
  assert.equal(imported.length, 1);
  assert.equal(Number(imported[0].price_xof), 0);
  assert.equal(Number(imported[0].available), 0);
  assert.equal(Number(imported[0].stock_quantity), 12);

  await migrateBidirectionalMenuStock(kx);
  imported = await kx('menu_items').where({ restaurant_id: rid, stock_id: stockId }).select('id');
  assert.equal(imported.length, 1);
  const classified = await kx('stocks').where({ id: stockId, restaurant_id: rid }).first('stock_kind');
  assert.equal(classified?.stock_kind, 'PRODUCT');
});

test('10. Rejects negative/invalid stock quantities with HTTP 400 while supporting fractional decimal stock quantities', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'proprietaire@lesillage.ci', password: 'RestoMax2026!' },
  });
  assert.equal(login.status, 200);
  const token = login.data.token as string;

  const negThreshold = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Article seuil négatif rejeté',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 5,
      minThreshold: -1.5,
      unitCostXof: 1000,
    },
  });
  assert.equal(negThreshold.status, 400);

  const negQty = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Article quantité négative rejetée',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: -2.5,
      minThreshold: 1,
      unitCostXof: 1000,
    },
  });
  assert.equal(negQty.status, 400);

  const decStock = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Article décimal valide',
      stockSection: 'KITCHEN',
      unit: 'kg',
      quantity: 10.5,
      minThreshold: 1.5,
      unitCostXof: 500,
      manualTracking: true,
    },
  });
  assert.equal(decStock.status, 201);
  const stockId = decStock.data.id as string;

  const patchThreshold = await req(`/api/restaurant/stocks/${stockId}`, {
    method: 'PATCH',
    token,
    body: { minThreshold: 0.5 },
  });
  assert.equal(patchThreshold.status, 200);

  const invalidMove = await req(`/api/restaurant/stocks/${stockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'IN', quantity: -1.5, reason: 'Mouvement négatif interdit' },
  });
  assert.equal(invalidMove.status, 400);

  const validMove = await req(`/api/restaurant/stocks/${stockId}/move`, {
    method: 'POST',
    token,
    body: { movementType: 'IN', quantity: 1.5, reason: 'Apport décimal' },
  });
  assert.equal(validMove.status, 200);
  assert.equal(validMove.data.quantity, 12);

  const invalidAudit = await req('/api/restaurant/inventory-counts', {
    method: 'POST',
    token,
    body: {
      reason: 'Inventaire négatif interdit',
      lines: [{ stockId, countedQty: -0.5 }],
    },
  });
  assert.equal(invalidAudit.status, 400);

  const validAudit = await req('/api/restaurant/inventory-counts', {
    method: 'POST',
    token,
    body: {
      title: 'Inventaire décimal valide',
      validateImmediately: true,
      lines: [{ stockId, countedQty: 8.5 }],
    },
  });
  assert.equal(validAudit.status, 201);
  assert.equal(validAudit.data.count.lines[0].countedQty, 8.5);

  const zeroWaste = await req(`/api/restaurant/stocks/${stockId}/waste`, {
    method: 'POST',
    token,
    body: {
      wasteCategory: 'EXPIRED',
      quantity: 0,
      reason: 'Perte nulle interdite',
    },
  });
  assert.equal(zeroWaste.status, 400);

  const decWaste = await req(`/api/restaurant/stocks/${stockId}/waste`, {
    method: 'POST',
    token,
    body: {
      wasteCategory: 'EXPIRED',
      quantity: 0.5,
      reason: 'Perte demi-kg',
    },
  });
  assert.equal(decWaste.status, 200);
  assert.equal(decWaste.data.quantity, 8);

  const badMenu = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat seuil négatif',
      priceXof: 2500,
      stockTrackingEnabled: true,
      stockQuantity: 4,
      stockMinQuantity: -1.5,
    },
  });
  assert.equal(badMenu.status, 400);

  const decMenu = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token,
    body: {
      categoryId: 'cat_plats',
      name: 'Plat quantité décimale',
      priceXof: 2500,
      stockTrackingEnabled: true,
      stockQuantity: 4.5,
      stockMinQuantity: 1.5,
    },
  });
  assert.equal(decMenu.status, 201);
});
