import type { Knex } from 'knex';

/**
 * Adds online payment gateway deposit checkout tracking columns to reservations.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('reservations'))) return;

  const hasToken = await knex.schema.hasColumn('reservations', 'deposit_payment_token');
  const hasCheckoutUrl = await knex.schema.hasColumn('reservations', 'deposit_checkout_url');
  const hasStatus = await knex.schema.hasColumn('reservations', 'deposit_status');
  const hasPaidAt = await knex.schema.hasColumn('reservations', 'deposit_paid_at');

  if (!hasToken || !hasCheckoutUrl || !hasStatus || !hasPaidAt) {
    await knex.schema.alterTable('reservations', (table) => {
      if (!hasToken) table.string('deposit_payment_token').nullable();
      if (!hasCheckoutUrl) table.text('deposit_checkout_url').notNullable().defaultTo('');
      if (!hasStatus) table.string('deposit_status').notNullable().defaultTo('NONE');
      if (!hasPaidAt) table.string('deposit_paid_at').nullable();
    });
  }

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_reservations_deposit_payment_token ON reservations (deposit_payment_token)',
  );
}

export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('reservations'))) return;

  await knex.raw('DROP INDEX IF EXISTS idx_reservations_deposit_payment_token');

  for (const col of [
    'deposit_payment_token',
    'deposit_checkout_url',
    'deposit_status',
    'deposit_paid_at',
  ]) {
    if (await knex.schema.hasColumn('reservations', col)) {
      await knex.schema.alterTable('reservations', (table) => table.dropColumn(col));
    }
  }
}
