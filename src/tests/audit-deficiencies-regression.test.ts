import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import {
  updateSettingsSchema,
  updateStaffSchema,
} from '../server/validation/restaurantSchemas.ts';
import { updatePlatformSettingsSchema } from '../server/validation/superadminSchemas.ts';

let server: http.Server;
let baseUrl: string;
let ownerToken = '';
let superadminToken = '';
let ownerUserId = '';
let restaurantId = '';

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
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const ownerLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'proprietaire@lesillage.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(ownerLogin.status, 200);
  ownerToken = String(ownerLogin.data.token);
  ownerUserId = String(ownerLogin.data.user?.id || '');
  restaurantId = String(ownerLogin.data.user?.restaurantId || '');
  assert.ok(ownerUserId.length > 0);
  assert.ok(restaurantId.length > 0);

  const saLogin = await req('/api/auth/login', {
    method: 'POST',
    body: {
      email: 'superadmin@restomax.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(saLogin.status, 200);
  superadminToken = String(saLogin.data.token);
});

test.after(async () => {
  await closeDatabase();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. PATCH /api/restaurant/tables/:id/qr-assign rejects empty or missing qrId with HTTP 400', async () => {
  const missingRes = await req('/api/restaurant/tables/tbl_1/qr-assign', {
    method: 'PATCH',
    token: ownerToken,
    body: {},
  });
  assert.equal(missingRes.status, 400);

  const emptyRes = await req('/api/restaurant/tables/tbl_1/qr-assign', {
    method: 'PATCH',
    token: ownerToken,
    body: { qrId: '   ' },
  });
  assert.equal(emptyRes.status, 400);
});

test('2. Staff creation preserves HYBRID & maps MONTHLY -> SALARIED, and updateStaffSchema rejects malformed PIN', async () => {
  const kx = getKnex();

  const hybridRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Awa Hybride',
      username: 'awa.hybride',
      password: 'StrongPassword123!',
      role: 'CASHIER',
      pin: '4829',
      employmentType: 'HYBRID',
      baseSalaryXof: 120000,
      hourlyRateXof: 1500,
    },
  });
  assert.equal(hybridRes.status, 201);
  const hybridMemberId = String(hybridRes.data.id || '');
  assert.ok(hybridMemberId.length > 0);

  const hybridDb = await kx('restaurant_members')
    .select('employment_type')
    .where({ id: hybridMemberId, restaurant_id: restaurantId })
    .first();
  assert.equal(hybridDb?.employment_type, 'HYBRID');

  const monthlyRes = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Kouame Mensuel',
      username: 'kouame.mensuel',
      password: 'StrongPassword123!',
      role: 'WAITER',
      employmentType: 'MONTHLY',
      baseSalaryXof: 150000,
    },
  });
  assert.equal(monthlyRes.status, 201);
  const monthlyMemberId = String(monthlyRes.data.id || '');
  assert.ok(monthlyMemberId.length > 0);

  const monthlyDb = await kx('restaurant_members')
    .select('employment_type')
    .where({ id: monthlyMemberId, restaurant_id: restaurantId })
    .first();
  assert.equal(monthlyDb?.employment_type, 'SALARIED');

  const badPinParse = updateStaffSchema.safeParse({ pin: 'abc' });
  assert.equal(badPinParse.success, false);

  const badPinRes = await req(`/api/restaurant/staff/${encodeURIComponent(hybridMemberId)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { pin: 'abc' },
  });
  assert.equal(badPinRes.status, 400);
});

test('3. PATCH /api/restaurant/menu/items/:id audits MENU_ITEM_UPDATED, records actor on stock adjustment, and marks item unavailable at 0 stock', async () => {
  const kx = getKnex();
  const catRow = await kx('menu_categories')
    .select('id')
    .where('restaurant_id', restaurantId)
    .first();
  assert.ok(catRow, 'Seeded category expected');

  const createRes = await req('/api/restaurant/menu/items', {
    method: 'POST',
    token: ownerToken,
    body: {
      categoryId: String(catRow.id),
      name: 'Jus Bissap Bouteille Test',
      priceXof: 1500,
      available: true,
      stockTrackingEnabled: true,
      stockQuantity: 10,
      stockMinQuantity: 3,
    },
  });
  assert.equal(createRes.status, 201);
  const itemId = String(createRes.data.id || '');
  assert.ok(itemId.length > 0);

  const patchRes = await req(`/api/restaurant/menu/items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {
      name: 'Jus Bissap Artisanal',
      stockQuantity: 0,
    },
  });
  assert.equal(patchRes.status, 200);

  const updatedItem = await kx('menu_items')
    .select('available', 'stock_quantity', 'name')
    .where({ id: itemId, restaurant_id: restaurantId })
    .first();
  assert.ok(updatedItem);
  assert.equal(Number(updatedItem.available), 0);
  assert.equal(Number(updatedItem.stock_quantity), 0);
  assert.equal(updatedItem.name, 'Jus Bissap Artisanal');

  const auditRow = await kx('audit_logs')
    .where({
      restaurant_id: restaurantId,
      action: 'MENU_ITEM_UPDATED',
      target_id: itemId,
    })
    .orderBy('created_at', 'desc')
    .first();
  assert.ok(auditRow, 'MENU_ITEM_UPDATED audit log should be recorded');
  assert.equal(String(auditRow.actor_user_id), ownerUserId);

  const adjRow = await kx('menu_item_stock_adjustments')
    .where({ menu_item_id: itemId, restaurant_id: restaurantId })
    .orderBy('created_at', 'desc')
    .first();
  assert.ok(adjRow, 'Menu item stock adjustment row should exist');
  assert.equal(String(adjRow.created_by_user_id), ownerUserId);
});

test('4. Promotions enforce <= 90% cap, persist minOrderXof/maxUses, and combos & promotions emit audit logs', async () => {
  const kx = getKnex();
  const menuItem = await kx('menu_items')
    .select('id', 'name')
    .where('restaurant_id', restaurantId)
    .first();
  assert.ok(menuItem, 'Seeded menu item expected');

  const createPromo = await req('/api/restaurant/promotions', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Promo Audit Test',
      promoType: 'PROMO_CODE',
      discountType: 'PERCENT',
      discountValue: 15,
      code: 'AUDIT15',
      minOrderXof: 5000,
      maxUses: 25,
    },
  });
  assert.equal(createPromo.status, 201);
  const promoId = String(createPromo.data.promotion?.id);

  const overCapPatch = await req(`/api/restaurant/promotions/${encodeURIComponent(promoId)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {
      discountType: 'PERCENT',
      discountValue: 95,
    },
  });
  assert.equal(overCapPatch.status, 400);

  const validPatch = await req(`/api/restaurant/promotions/${encodeURIComponent(promoId)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {
      discountType: 'PERCENT',
      discountValue: 25,
      minOrderXof: 10000,
      maxUses: 40,
    },
  });
  assert.equal(validPatch.status, 200);
  const promoRow = await kx('promotions')
    .select('min_order_xof', 'max_uses', 'discount_value')
    .where({ id: promoId, restaurant_id: restaurantId })
    .first();
  assert.ok(promoRow);
  assert.equal(Number(promoRow.min_order_xof), 10000);
  assert.equal(Number(promoRow.max_uses), 40);
  assert.equal(Number(promoRow.discount_value), 25);

  const delPromo = await req(`/api/restaurant/promotions/${encodeURIComponent(promoId)}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert.equal(delPromo.status, 200);

  const promoAuditRows = await kx('audit_logs')
    .where({ restaurant_id: restaurantId, target_id: promoId })
    .whereIn('action', ['PROMOTION_UPDATED', 'PROMOTION_DELETED']);
  const promoActions = promoAuditRows.map((r) => String(r.action));
  assert.ok(promoActions.includes('PROMOTION_UPDATED'));
  assert.ok(promoActions.includes('PROMOTION_DELETED'));

  // Combos update/delete audit logs
  const createCombo = await req('/api/restaurant/combos', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: 'Menu Audit Duo',
      priceXof: 9000,
      items: [{ menuItemId: String(menuItem.id), label: String(menuItem.name), quantity: 1 }],
    },
  });
  assert.equal(createCombo.status, 201);
  const comboId = String(createCombo.data.combo?.id);

  const patchCombo = await req(`/api/restaurant/combos/${encodeURIComponent(comboId)}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { name: 'Menu Audit Duo Plus', priceXof: 9500 },
  });
  assert.equal(patchCombo.status, 200);

  const delCombo = await req(`/api/restaurant/combos/${encodeURIComponent(comboId)}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert.equal(delCombo.status, 200);

  const comboAuditRows = await kx('audit_logs')
    .where({ restaurant_id: restaurantId, target_id: comboId })
    .whereIn('action', ['MENU_COMBO_UPDATED', 'MENU_COMBO_DELETED']);
  const comboActions = comboAuditRows.map((r) => String(r.action));
  assert.ok(comboActions.includes('MENU_COMBO_UPDATED'));
  assert.ok(comboActions.includes('MENU_COMBO_DELETED'));
});

test('5. POST /api/public/qr/:token/orders records QR_ORDER_CREATED in audit_logs and /call validates session & notes customerName', async () => {
  const kx = getKnex();
  const qrCtx = await req('/api/public/qr/sillage-table-02-v1');
  assert.equal(qrCtx.status, 200);
  const qrOrderRes = await req('/api/public/qr/sillage-table-02-v1/orders', {
    method: 'POST',
    body: {
      sessionId: qrCtx.data.sessionId,
      customerName: 'Mariam Koné',
      customerPhone: '0709112233',
      items: [{ menuItemId: 'itm_poulet', quantity: 1 }],
    },
  });
  assert.equal(qrOrderRes.status, 201);
  const orderId = String(qrOrderRes.data.order?.id);
  assert.ok(orderId);

  const auditRow = await kx('audit_logs')
    .where({
      restaurant_id: restaurantId,
      action: 'QR_ORDER_CREATED',
      target_id: orderId,
    })
    .first();
  assert.ok(auditRow, 'QR_ORDER_CREATED audit entry expected');
  assert.equal(String(auditRow.actor_role), 'GUEST_QR');

  const badSessionCall = await req('/api/public/qr/sillage-table-02-v1/call', {
    method: 'POST',
    body: {
      callType: 'WAITER',
      sessionId: 'sess_inexistante_xyz',
      customerName: 'Mariam Koné',
    },
  });
  assert.equal(badSessionCall.status, 409);

  const validCall = await req('/api/public/qr/sillage-table-02-v1/call', {
    method: 'POST',
    body: {
      callType: 'WAITER',
      customerName: 'Mariam Koné',
    },
  });
  assert.equal(validCall.status, 201);
});

test('6. Settings schemas strip unknown keys and createSuperAdmin rejects demo password RestoMax2026!', async () => {
  const parsedResto = updateSettingsSchema.parse({
    phone: '+225 01 02 03 04 05',
    taxRatePercent: 18,
    injectedMaliciousKey: 'hack',
  }) as Record<string, unknown>;
  assert.equal(parsedResto.phone, '+225 01 02 03 04 05');
  assert.equal(parsedResto.taxRatePercent, 18);
  assert.equal('injectedMaliciousKey' in parsedResto, false);

  const parsedPlatform = updatePlatformSettingsSchema.parse({
    contact_email: 'support@restomax.ci',
    maintenance_mode: false,
    unknown_platform_key: 'evil',
  }) as Record<string, unknown>;
  assert.equal(parsedPlatform.contact_email, 'support@restomax.ci');
  assert.equal('unknown_platform_key' in parsedPlatform, false);

  const weakSaRes = await req('/api/superadmin/users/superadmin', {
    method: 'POST',
    token: superadminToken,
    body: {
      fullName: 'Admin Demo Interdit',
      email: 'new-sa-demo@restomax.ci',
      password: 'RestoMax2026!',
    },
  });
  assert.equal(weakSaRes.status, 400);
});
