import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createExpenseSchema,
  updateExpenseSchema,
} from '../server/validation/restaurantSchemas.ts';

test('expense dates accept canonical date and timezone-aware ISO timestamps', () => {
  assert.equal(
    createExpenseSchema.safeParse({
      description: 'Achat fournitures',
      amountXof: 2500,
      expenseDate: '2026-12-06',
    }).success,
    true,
  );
  assert.equal(
    createExpenseSchema.safeParse({
      description: 'Achat fournitures',
      amountXof: 2500,
      expenseDate: '2026-12-06T14:30:00.000Z',
    }).success,
    true,
  );
  assert.equal(
    updateExpenseSchema.safeParse({
      expenseDate: '2026-12-06T15:30:00+01:00',
    }).success,
    true,
  );
});

test('expense dates reject locale strings, invalid calendar days and timestamps without timezone', () => {
  for (const expenseDate of [
    '06/12/2026',
    '2026-02-30',
    '2026-12-06T14:30:00',
    'not-a-date',
  ]) {
    assert.equal(
      createExpenseSchema.safeParse({
        description: 'Achat fournitures',
        amountXof: 2500,
        expenseDate,
      }).success,
      false,
      `Expected ${expenseDate} to be rejected`,
    );
  }
});
