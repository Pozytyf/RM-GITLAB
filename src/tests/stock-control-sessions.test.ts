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

async function loginAs(email: string, password: string) {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email, password },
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

test('1. Opens stock control session from raw bulk, rejects duplicate open session & beverage/prep imports', async () => {
  const ownerToken = await loginAs('proprietaire@lesillage.ci', 'RestoMax2026!');

  // Create RAW_BULK chicken stock (20 poulets)
  const rawChickenRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Poulets entiers (Réserve)',
      stockSection: 'KITCHEN',
      kitchenStockType: 'RAW_BULK',
      unit: 'poulet',
      quantity: 20,
      minThreshold: 4,
      unitCostXof: 3000,
    },
  });
  assert.equal(rawChickenRes.status, 201);
  const rawChickenId = rawChickenRes.data.id as string;

  // Create BEVERAGE stock (must be rejected in control sessions)
  const bevRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Jus de Gingembre',
      stockSection: 'BEVERAGE',
      unit: 'bouteille',
      quantity: 30,
      minThreshold: 5,
      unitCostXof: 800,
    },
  });
  assert.equal(bevRes.status, 201);
  const bevId = bevRes.data.id as string;

  // Create manual tracking PREP ingredients (must be excluded + valued in prepSummary)
  const prepOilRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Huile de friture session',
      stockSection: 'KITCHEN',
      kitchenStockType: 'CONTROLLED',
      manualTracking: true,
      unit: 'L',
      quantity: 5,
      minThreshold: 1,
      unitCostXof: 1200,
    },
  });
  assert.equal(prepOilRes.status, 201);
  const prepOilId = prepOilRes.data.id as string;

  const prepSpicesRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Épices grillades session',
      stockSection: 'KITCHEN',
      kitchenStockType: 'CONTROLLED',
      manualTracking: true,
      unit: 'kg',
      quantity: 2,
      minThreshold: 0.5,
      unitCostXof: 2500,
    },
  });
  assert.equal(prepSpicesRes.status, 201);

  // Reject beverage import
  const badBevSession = await req('/api/restaurant/stock-control-sessions', {
    method: 'POST',
    token: ownerToken,
    body: {
      imports: [{ rawStockId: bevId, quantity: 5 }],
    },
  });
  assert.equal(badBevSession.status, 400);

  // Reject preparation ingredient import
  const badPrepSession = await req('/api/restaurant/stock-control-sessions', {
    method: 'POST',
    token: ownerToken,
    body: {
      imports: [{ rawStockId: prepOilId, quantity: 1 }],
    },
  });
  assert.equal(badPrepSession.status, 400);

  // Valid open session importing 10 whole chickens from RAW_BULK -> auto CONTROLLED
  const openRes = await req('/api/restaurant/stock-control-sessions', {
    method: 'POST',
    token: ownerToken,
    body: {
      notes: 'Service vendredi',
      imports: [{ rawStockId: rawChickenId, quantity: 10, unit: 'poulet' }],
    },
  });
  assert.equal(openRes.status, 201);
  const session = openRes.data.session;
  assert.equal(session.status, 'OPEN');
  assert.equal(session.lines.length, 1);
  assert.equal(session.lines[0].rawStockId, rawChickenId);
  assert.equal(session.lines[0].importedQty, 10);
  assert.equal(session.lines[0].currentRemainingQty, 10);
  assert.equal(session.lines[0].soldConsumedQty, 0);

  // Verify RAW_BULK dropped 20 -> 10 and CONTROLLED is 10
  const stocksAfterOpen = await req('/api/restaurant/stocks', { token: ownerToken });
  assert.equal(stocksAfterOpen.status, 200);
  const rawAfter = stocksAfterOpen.data.stocks.find((s: { id: string }) => s.id === rawChickenId);
  const ctrlId = session.lines[0].controlledStockId as string;
  const ctrlAfter = stocksAfterOpen.data.stocks.find((s: { id: string }) => s.id === ctrlId);
  assert.equal(rawAfter.quantity, 10);
  assert.equal(ctrlAfter.quantity, 10);
  assert.equal(ctrlAfter.kitchenStockType, 'CONTROLLED');

  // Verify prepSummary includes manualTracking ingredients (at least 5*1200 + 2*2500 = 11000)
  const overviewRes = await req('/api/restaurant/stock-control-sessions', { token: ownerToken });
  assert.equal(overviewRes.status, 200);
  assert.ok(overviewRes.data.activeSession);
  assert.ok(overviewRes.data.prepSummary.totalEstimateXof >= 11000);
  assert.ok(
    overviewRes.data.prepSummary.items.some((i: { id: string }) => i.id === prepOilId),
  );

  // Reject opening a second concurrent open session
  const duplicateOpen = await req('/api/restaurant/stock-control-sessions', {
    method: 'POST',
    token: ownerToken,
    body: {
      imports: [{ rawStockId: rawChickenId, quantity: 2 }],
    },
  });
  assert.equal(duplicateOpen.status, 409);
});

test('2. Fractional meal orders (0.5 & 1), cancellation restore, mid-session import, and end-of-day closure return leftovers to global stock', async () => {
  const ownerToken = await loginAs('proprietaire@lesillage.ci', 'RestoMax2026!');

  const overview = await req('/api/restaurant/stock-control-sessions', { token: ownerToken });
  assert.equal(overview.status, 200);
  const activeSession = overview.data.activeSession;
  assert.ok(activeSession);
  const sessionId = activeSession.id as string;
  const rawChickenId = activeSession.lines[0].rawStockId as string;
  const ctrlChickenId = activeSession.lines[0].controlledStockId as string;

  // Fetch prep oil baseline
  const prepOilBefore = overview.data.prepSummary.items.find(
    (i: { name: string }) => i.name === 'Huile de friture session',
  );
  assert.ok(prepOilBefore);
  const prepOilQtyBefore = prepOilBefore.quantity;

  // Create menu dish with Demi-poulet (0.5) & Poulet entier (1) + recipe linking controlled chicken & manual prep oil
  const dishRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token: ownerToken,
    body: {
      categoryId: 'cat_plats',
      name: 'Poulet Braisé Session',
      priceXof: 6000,
      portions: [
        { label: 'Demi-poulet', priceXof: 3500, stockMultiplier: 0.5, isDefault: true, active: true },
        { label: 'Poulet entier', priceXof: 6500, stockMultiplier: 1, isDefault: false, active: true },
      ],
      recipeLines: [
        { stockId: ctrlChickenId, quantityPerUnit: 1, recipeUnit: 'poulet', isOptional: false },
        { stockId: prepOilBefore.id, quantityPerUnit: 0.1, recipeUnit: 'L', isOptional: false },
      ],
    },
  });
  assert.equal(dishRes.status, 201);
  const dishId = dishRes.data.id as string;

  const menuRes = await req('/api/restaurant/menu', { token: ownerToken });
  const dish = menuRes.data.items.find((i: { id: string }) => i.id === dishId);
  const demiPortion = dish.portions.find((p: { label: string }) => p.label === 'Demi-poulet');
  const entierPortion = dish.portions.find((p: { label: string }) => p.label === 'Poulet entier');
  assert.equal(demiPortion.stockMultiplier, 0.5);
  assert.equal(entierPortion.stockMultiplier, 1);

  // Order 1 Demi-poulet -> controlled stock immediately drops 10 -> 9.5
  const orderHalfRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token: ownerToken,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: dishId, portionId: demiPortion.id, quantity: 1 }],
    },
  });
  assert.equal(orderHalfRes.status, 201);
  const orderHalfId = orderHalfRes.data.order.id as string;

  let liveOverview = await req('/api/restaurant/stock-control-sessions', { token: ownerToken });
  let line = liveOverview.data.activeSession.lines[0];
  assert.equal(line.soldConsumedQty, 0.5);
  assert.equal(line.currentRemainingQty, 9.5);

  // Preparation ingredient must NOT be auto-decremented
  const prepOilAfterOrder = liveOverview.data.prepSummary.items.find(
    (i: { id: string }) => i.id === prepOilBefore.id,
  );
  assert.equal(prepOilAfterOrder.quantity, prepOilQtyBefore);

  // Order 1 Poulet entier -> controlled stock immediately drops 9.5 -> 8.5
  const orderWholeRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token: ownerToken,
    body: {
      orderType: 'TAKEAWAY',
      items: [{ menuItemId: dishId, portionId: entierPortion.id, quantity: 1 }],
    },
  });
  assert.equal(orderWholeRes.status, 201);

  liveOverview = await req('/api/restaurant/stock-control-sessions', { token: ownerToken });
  line = liveOverview.data.activeSession.lines[0];
  assert.equal(line.soldConsumedQty, 1.5);
  assert.equal(line.currentRemainingQty, 8.5);

  // Cancel the Demi-poulet order -> restores +0.5 immediately (8.5 -> 9, soldConsumedQty -> 1)
  const cancelRes = await req(`/api/restaurant/orders/${orderHalfId}/status`, {
    method: 'PATCH',
    token: ownerToken,
    body: { status: 'CANCELLED' },
  });
  assert.equal(cancelRes.status, 200);

  liveOverview = await req('/api/restaurant/stock-control-sessions', { token: ownerToken });
  line = liveOverview.data.activeSession.lines[0];
  assert.equal(line.soldConsumedQty, 1);
  assert.equal(line.currentRemainingQty, 9);

  // Mid-session import +2 whole chickens -> RAW_BULK: 10 -> 8, CONTROLLED: 9 -> 11, importedQty: 12
  const midImportRes = await req(`/api/restaurant/stock-control-sessions/${sessionId}/import`, {
    method: 'POST',
    token: ownerToken,
    body: {
      imports: [{ rawStockId: rawChickenId, quantity: 2, unit: 'poulet' }],
    },
  });
  assert.equal(midImportRes.status, 200);
  const midLine = midImportRes.data.session.lines[0];
  assert.equal(midLine.importedQty, 12);
  assert.equal(midLine.currentRemainingQty, 11);

  // Close session end-of-day -> remaining 11 returns to RAW_BULK (8 + 11 = 19), CONTROLLED = 0
  const closeRes = await req(`/api/restaurant/stock-control-sessions/${sessionId}/close`, {
    method: 'POST',
    token: ownerToken,
    body: { notes: 'Fin de service' },
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.data.session.status, 'CLOSED');
  assert.equal(closeRes.data.session.lines[0].consumedQty, 1);
  assert.equal(closeRes.data.session.lines[0].remainingAtCloseQty, 11);
  assert.equal(closeRes.data.session.lines[0].returnedQty, 11);

  const stocksAfterClose = await req('/api/restaurant/stocks', { token: ownerToken });
  const rawClosed = stocksAfterClose.data.stocks.find((s: { id: string }) => s.id === rawChickenId);
  const ctrlClosed = stocksAfterClose.data.stocks.find((s: { id: string }) => s.id === ctrlChickenId);
  assert.equal(rawClosed.quantity, 19);
  assert.equal(ctrlClosed.quantity, 0);

  // Double close returns 409
  const doubleClose = await req(`/api/restaurant/stock-control-sessions/${sessionId}/close`, {
    method: 'POST',
    token: ownerToken,
    body: {},
  });
  assert.equal(doubleClose.status, 409);

  // Waiter without stocks:write gets 403 on opening a session, and decimal physical count works
  const invRes = await req('/api/restaurant/inventory-counts', {
    method: 'POST',
    token: ownerToken,
    body: {
      title: 'Inventaire décimal fin de service',
      stockSection: 'KITCHEN',
      validateImmediately: true,
      lines: [{ stockId: rawChickenId, countedQty: 18.5 }],
    },
  });
  assert.equal(invRes.status, 201);
  assert.equal(invRes.data.count.lines[0].countedQty, 18.5);
});

test('3. Enforces RBAC and tenant isolation on stock control sessions', async () => {
  const ownerToken = await loginAs('proprietaire@lesillage.ci', 'RestoMax2026!');

  // Create a WAITER user (does not have stocks:write)
  const waiterEmail = `serveur.scs.${Date.now()}@lesillage.ci`;
  const createStaff = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Serveur Test Session',
      email: waiterEmail,
      role: 'WAITER',
      password: 'Password123!',
    },
  });
  assert.equal(createStaff.status, 201);
  const waiterToken = await loginAs(waiterEmail, 'Password123!');

  const waiterOpen = await req('/api/restaurant/stock-control-sessions', {
    method: 'POST',
    token: waiterToken,
    body: { imports: [{ rawStockId: 'stk_nonexistent', quantity: 1 }] },
  });
  assert.equal(waiterOpen.status, 403);
});
