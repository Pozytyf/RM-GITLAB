import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createManualInvoiceSchema,
  updateSubscriptionAdminSchema,
  updateLeadSchema,
} from '../server/validation/superadminSchemas.ts';

test('Super Admin billing input validation accepts only supported manual invoice payment methods', () => {
  assert.equal(createManualInvoiceSchema.safeParse({
    restaurantId: 'rest_123',
    paymentMethod: 'CASH',
  }).success, true);
  assert.equal(createManualInvoiceSchema.safeParse({
    restaurantId: 'rest_123',
    paymentMethod: 'WIRE',
  }).success, true);
  assert.equal(createManualInvoiceSchema.safeParse({
    restaurantId: 'rest_123',
    paymentMethod: 'CRYPTO',
  }).success, false);
});

test('Super Admin billing input validation rejects an empty plan identifier', () => {
  assert.equal(createManualInvoiceSchema.safeParse({
    restaurantId: 'rest_123',
    planId: '   ',
    amountXof: 10000,
  }).success, false);
});

test('Super Admin billing input validation accepts the supported suspended subscription state', () => {
  assert.equal(updateSubscriptionAdminSchema.safeParse({
    status: 'SUSPENDED',
  }).success, true);
});

test('Super Admin billing input validation rejects unknown subscription states', () => {
  assert.equal(updateSubscriptionAdminSchema.safeParse({
    status: 'EXPIRED',
  }).success, false);
});

test('Super Admin prospect validation reserves CONVERTED for the atomic conversion workflow', () => {
  assert.equal(updateLeadSchema.safeParse({ status: 'QUALIFIED' }).success, true);
  assert.equal(updateLeadSchema.safeParse({ status: 'ARCHIVED' }).success, true);
  assert.equal(updateLeadSchema.safeParse({ status: 'CONVERTED' }).success, false);
});
