import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('restaurant_counters'))) {
    await knex.schema.createTable('restaurant_counters', (t) => {
      t.string('restaurant_id')
        .primary()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      t.integer('order_seq').notNullable().defaultTo(1000);
      t.integer('b2b_seq').notNullable().defaultTo(0);
      t.integer('z_seq').notNullable().defaultTo(0);
      t.string('updated_at').notNullable();
    });
  }

  if (
    getDbClientType(knex) === 'pg' &&
    (await knex.schema.hasTable('restaurant_counters'))
  ) {
    await knex.raw('ALTER TABLE restaurant_counters ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE restaurant_counters FORCE ROW LEVEL SECURITY');
    await knex.raw(
      'DROP POLICY IF EXISTS tenant_isolation_policy ON restaurant_counters',
    );
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON restaurant_counters
      USING (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
      WITH CHECK (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
    `);
  }

  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_restaurant_order_number ON orders(restaurant_id, order_number)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_orders_restaurant_table_status ON orders(restaurant_id, table_id, status)',
  );
  await knex.raw(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_register_one_open_per_tenant ON cash_register_sessions(restaurant_id) WHERE status = 'OPEN'",
  );
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_b2b_invoices_restaurant_number ON b2b_invoices(restaurant_id, invoice_number)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_b2b_invoices_restaurant_number');
  await knex.raw('DROP INDEX IF EXISTS idx_cash_register_one_open_per_tenant');
  await knex.raw('DROP INDEX IF EXISTS idx_orders_restaurant_table_status');
  await knex.raw('DROP INDEX IF EXISTS idx_orders_restaurant_order_number');

  if (
    getDbClientType(knex) === 'pg' &&
    (await knex.schema.hasTable('restaurant_counters'))
  ) {
    await knex.raw(
      'DROP POLICY IF EXISTS tenant_isolation_policy ON restaurant_counters',
    );
    await knex.raw(
      'ALTER TABLE restaurant_counters NO FORCE ROW LEVEL SECURITY',
    );
    await knex.raw(
      'ALTER TABLE restaurant_counters DISABLE ROW LEVEL SECURITY',
    );
  }

  await knex.schema.dropTableIfExists('restaurant_counters');
}
