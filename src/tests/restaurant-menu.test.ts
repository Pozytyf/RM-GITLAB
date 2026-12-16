import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNavSectionsByPermission,
  filterQuickActionsByPermission,
  filterSidebarNavSectionsByPermission,
} from '../restaurant/restaurantMenuConfig.ts';
import { ROLE_PERMISSION_CEILING } from '../server/rbac.ts';

test('1. Owner sees QR management directly in restaurant navigation', () => {
  const ownerPerms = new Set(ROLE_PERMISSION_CEILING.OWNER);
  const sections = filterNavSectionsByPermission((p) => ownerPerms.has(p));

  assert.deepEqual(
    sections.map((s) => s.id),
    ['service', 'catalogAndGuests', 'management'],
  );

  const allRoutes = sections.flatMap((s) => s.items.map((i) => i.to));
  assert.equal(allRoutes.includes('/app/qr'), true);
  assert.equal(allRoutes.includes('/app/floor'), true);
  assert.equal(allRoutes.includes('/app/pos'), true);
  assert.equal(allRoutes.includes('/app/kitchen'), true);
  assert.equal(allRoutes.includes('/app/subscription'), true);
});

test('2. Kitchen role sees only permitted operational groups and permitted quick actions', () => {
  const kitchenPerms = new Set(ROLE_PERMISSION_CEILING.KITCHEN_BAR);
  const sections = filterNavSectionsByPermission((p) => kitchenPerms.has(p));

  assert.deepEqual(
    sections.map((s) => s.id),
    ['service', 'catalogAndGuests'],
  );
  const kitchenRoutes = sections.flatMap((s) => s.items.map((i) => i.to));
  assert.equal(kitchenRoutes.includes('/app/subscription'), false);

  const actions = filterQuickActionsByPermission((p) => kitchenPerms.has(p));
  assert.deepEqual(
    actions.map((a) => a.id),
    ['kds', 'orders'],
  );
});

test('4. Manager receives owner operational navigation including QR, floor and management areas', () => {
  const managerPerms = new Set(ROLE_PERMISSION_CEILING.MANAGER);
  const routes = filterNavSectionsByPermission((p) => managerPerms.has(p))
    .flatMap((section) => section.items.map((item) => item.to));
  assert.equal(routes.includes('/app/floor'), true);
  assert.equal(routes.includes('/app/qr'), true);
  assert.equal(routes.includes('/app/settings'), true);
  assert.equal(routes.includes('/app/subscription'), true);
  assert.equal(routes.includes('/app/staff'), true);
});

test('5. Waiter receives service and reservation tools but no financial or administration areas', () => {
  const waiterPerms = new Set(ROLE_PERMISSION_CEILING.WAITER);
  const routes = filterNavSectionsByPermission((p) => waiterPerms.has(p))
    .flatMap((section) => section.items.map((item) => item.to));
  assert.equal(routes.includes('/app/floor'), true);
  assert.equal(routes.includes('/app/orders'), true);
  assert.equal(routes.includes('/app/pos'), true);
  assert.equal(routes.includes('/app/menu'), true);
  assert.equal(routes.includes('/app/reservations'), true);
  assert.equal(routes.includes('/app/finance'), false);
  assert.equal(routes.includes('/app/staff'), false);
  assert.equal(routes.includes('/app/settings'), false);
  assert.equal(routes.includes('/app/subscription'), false);
});

test('6. Cashier cannot navigate to QR management, stock, reservation or financial reports', () => {
  const cashierPerms = new Set(ROLE_PERMISSION_CEILING.CASHIER);
  const routes = filterNavSectionsByPermission((p) => cashierPerms.has(p))
    .flatMap((section) => section.items.map((item) => item.to));
  assert.equal(routes.includes('/app'), true);
  assert.equal(routes.includes('/app/pos'), true);
  assert.equal(routes.includes('/app/orders'), true);
  assert.equal(routes.includes('/app/customers'), true);
  assert.equal(routes.includes('/app/floor'), true);
  assert.equal(routes.includes('/app/qr'), false);
  assert.equal(routes.includes('/app/stocks'), false);
  assert.equal(routes.includes('/app/reservations'), false);
  assert.equal(routes.includes('/app/finance'), false);
});

test('3. Owner quick actions prioritize New Order (POS), KDS, Table QR, and Reservations', () => {
  const ownerPerms = new Set(ROLE_PERMISSION_CEILING.OWNER);
  const actions = filterQuickActionsByPermission((p) => ownerPerms.has(p), 4);
  assert.deepEqual(
    actions.map((a) => a.id),
    ['new-order', 'kds', 'qr-tables', 'reservations'],
  );
  assert.equal(actions[0].primary, true);
  assert.equal(actions[2].to, '/app/floor?tab=qr');
});

test('7. Simplified sidebar reduces owner navigation to 11 essential entries across 3 sections', () => {
  const ownerPerms = new Set(ROLE_PERMISSION_CEILING.OWNER);
  const sections = filterSidebarNavSectionsByPermission((p) => ownerPerms.has(p));

  assert.deepEqual(
    sections.map((s) => s.id),
    ['service', 'catalogAndGuests', 'management'],
  );

  const routes = sections.flatMap((s) => s.items.map((i) => i.to));
  assert.deepEqual(routes, [
    '/app',
    '/app/pos',
    '/app/orders',
    '/app/floor',
    '/app/kitchen',
    '/app/menu',
    '/app/stocks',
    '/app/customers',
    '/app/gestion',
    '/app/staff',
    '/app/settings',
  ]);
  assert.equal(routes.includes('/app/qr'), false);
  assert.equal(routes.includes('/app/reservations'), false);
  assert.equal(routes.includes('/app/reviews'), false);
  assert.equal(routes.includes('/app/finance'), false);
  assert.equal(routes.includes('/app/subscription'), false);
  assert.equal(routes.includes('/app/diagnostic'), false);
});

test('8. Simplified sidebar gives Waiter and Cashier access to Clients & Reservations hub based on their permissions', () => {
  const waiterPerms = new Set(ROLE_PERMISSION_CEILING.WAITER);
  const waiterRoutes = filterSidebarNavSectionsByPermission((p) =>
    waiterPerms.has(p),
  ).flatMap((s) => s.items.map((i) => i.to));
  assert.equal(waiterRoutes.includes('/app/customers'), true);
  assert.equal(waiterRoutes.includes('/app/gestion'), false);
  assert.equal(waiterRoutes.includes('/app/settings'), false);

  const cashierPerms = new Set(ROLE_PERMISSION_CEILING.CASHIER);
  const cashierRoutes = filterSidebarNavSectionsByPermission((p) =>
    cashierPerms.has(p),
  ).flatMap((s) => s.items.map((i) => i.to));
  assert.equal(cashierRoutes.includes('/app/customers'), true);
  assert.equal(cashierRoutes.includes('/app/stocks'), false);
  assert.equal(cashierRoutes.includes('/app/gestion'), false);
});
