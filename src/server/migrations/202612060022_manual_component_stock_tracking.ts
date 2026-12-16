import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Distinguishes recipe-calculated stock from components whose usage is
 * observed and recorded manually by kitchen staff.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('stocks') && !(await knex.schema.hasColumn('stocks', 'manual_tracking'))) {
    await knex.schema.alterTable('stocks', (table) => {
      table.integer('manual_tracking').notNullable().defaultTo(0);
    });
  }

  if (await knex.schema.hasTable('expenses') && !(await knex.schema.hasColumn('expenses', 'purchase_order_id'))) {
    await knex.schema.alterTable('expenses', (table) => {
      table.string('purchase_order_id').nullable().references('id').inTable('purchase_orders').onDelete('SET NULL');
    });
  }
  await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_purchase_order ON expenses (restaurant_id, purchase_order_id) WHERE purchase_order_id IS NOT NULL");
  if (!(await knex.schema.hasTable('menu_item_stock_adjustments'))) {
    await knex.schema.createTable('menu_item_stock_adjustments', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('menu_item_id').notNullable().references('id').inTable('menu_items').onDelete('CASCADE');
      table.float('quantity_delta').notNullable();
      table.string('reason').notNullable();
      table.string('created_by_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      table.string('created_at').notNullable();
      table.index(['restaurant_id', 'menu_item_id', 'created_at'], 'idx_menu_item_stock_adjustments_item');
    });
  }
  if (getDbClientType(knex) === 'pg') {
    await knex.raw('ALTER TABLE menu_item_stock_adjustments ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE menu_item_stock_adjustments FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON menu_item_stock_adjustments');
    await knex.raw(`CREATE POLICY tenant_isolation_policy ON menu_item_stock_adjustments USING (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())) WITH CHECK (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id()))`);
    await knex.raw("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE menu_item_stock_adjustments TO restomax_runtime; END IF; END $$");
  }

}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('stocks') && await knex.schema.hasColumn('stocks', 'manual_tracking')) {
    await knex.schema.alterTable('stocks', (table) => table.dropColumn('manual_tracking'));
  }
  await knex.schema.dropTableIfExists('menu_item_stock_adjustments');
  await knex.raw('DROP INDEX IF EXISTS uq_expenses_purchase_order');
  if (await knex.schema.hasTable('expenses') && await knex.schema.hasColumn('expenses', 'purchase_order_id')) {
    await knex.schema.alterTable('expenses', (table) => table.dropColumn('purchase_order_id'));
  }
}
