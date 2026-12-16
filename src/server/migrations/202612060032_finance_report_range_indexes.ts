import type { Knex } from 'knex';

/**
 * Composite indexes for the two high-volume financial journals. The report
 * filters each table by tenant and then by its business date, so the tenant
 * key must lead the index.
 */
export async function up(knex: Knex): Promise<void> {
  if (
    (await knex.schema.hasTable('expenses')) &&
    (await knex.schema.hasColumn('expenses', 'restaurant_id')) &&
    (await knex.schema.hasColumn('expenses', 'expense_date'))
  ) {
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS idx_expenses_restaurant_date ON expenses (restaurant_id, expense_date)',
    );
  }

  if (
    (await knex.schema.hasTable('payment_refunds')) &&
    (await knex.schema.hasColumn('payment_refunds', 'restaurant_id')) &&
    (await knex.schema.hasColumn('payment_refunds', 'created_at'))
  ) {
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS idx_payment_refunds_restaurant_created ON payment_refunds (restaurant_id, created_at)',
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_payment_refunds_restaurant_created');
  await knex.raw('DROP INDEX IF EXISTS idx_expenses_restaurant_date');
}
