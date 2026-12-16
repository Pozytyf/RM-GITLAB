import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  loginSchema,
  registerRestaurantSchema,
  tokenQuerySchema,
} from '../server/validation/authSchemas.ts';
import {
  publicReservationSchema,
  submitPublicOrderSchema,
} from '../server/validation/publicSchemas.ts';
import { createRestaurantAdminSchema } from '../server/validation/superadminSchemas.ts';
import { posPinSwitchSchema } from '../server/validation/restaurantSchemas.ts';

test('Authentication schemas reject unknown fields instead of accepting mass-assignment properties', () => {
  const login = loginSchema.safeParse({
    email: 'owner@example.ci',
    password: 'correct-horse-battery-staple',
    globalRole: 'SUPER_ADMIN',
    tenantId: 'another-restaurant',
  });
  assert.equal(login.success, false);

  const registration = registerRestaurantSchema.safeParse({
    restaurantName: 'Restaurant Alpha',
    ownerName: 'Owner Alpha',
    email: 'alpha@example.ci',
    password: 'a-long-password',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
  });
  assert.equal(registration.success, false);

  const pinSwitch = posPinSwitchSchema.safeParse({
    userId: 'usr_waiter_1',
    pin: '1234',
    restaurantId: 'restaurant_beta',
    globalRole: 'SUPER_ADMIN',
  });
  assert.equal(pinSwitch.success, true);
  if (pinSwitch.success) {
    assert.equal(pinSwitch.data.restaurantId, 'restaurant_beta');
    assert.equal('globalRole' in pinSwitch.data, false);
  }

  assert.equal(
    tokenQuerySchema.safeParse({ token: 'valid-token', bypassRls: 'true' }).success,
    false,
  );
});

test('Public and super-admin schemas strip undeclared fields before controllers receive them', () => {
  const reservation = publicReservationSchema.safeParse({
    restaurantId: 'restaurant_alpha',
    customerName: 'Client Alpha',
    partySize: 2,
    globalRole: 'SUPER_ADMIN',
    tenantId: 'restaurant_beta',
  });
  assert.equal(reservation.success, true);
  if (reservation.success) {
    assert.equal('globalRole' in reservation.data, false);
    assert.equal('tenantId' in reservation.data, false);
  }

  const adminRestaurant = createRestaurantAdminSchema.safeParse({
    name: 'Restaurant Alpha',
    ownerName: 'Owner Alpha',
    ownerEmail: 'owner@example.ci',
    role: 'SUPER_ADMIN',
    bypassRls: true,
  });
  assert.equal(adminRestaurant.success, true);
  if (adminRestaurant.success) {
    assert.equal('role' in adminRestaurant.data, false);
    assert.equal('bypassRls' in adminRestaurant.data, false);
  }

  const order = submitPublicOrderSchema.safeParse({
    items: [{ menuItemId: 'dish_1', quantity: 1, priceXof: 1 }],
    restaurantId: 'restaurant_alpha',
    globalRole: 'SUPER_ADMIN',
  });
  assert.equal(order.success, true);
  if (order.success) {
    assert.equal('globalRole' in order.data, false);
    assert.equal('priceXof' in order.data.items?.[0]!, false);
  }
});

test('Super-admin router applies authentication and role guards before all handlers', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/routes/superadmin.ts'),
    'utf8',
  );
  assert.match(
    source,
    /superAdminRouter\.use\(requireAuth,\s*requireSuperAdmin,\s*bindSuperAdminRlsScope\)/,
  );
});
