import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

const DIRECT_TENANT_TABLES = [
  'restaurant_members',
  'subscriptions',
  'platform_invoices',
  'menu_categories',
  'menu_items',
  'dining_tables',
  'qr_codes',
  'qr_table_sessions',
  'orders',
  'payments',
  'stocks',
  'stock_movements',
  'stock_alert_settings',
  'notifications',
  'customers',
  'reservations',
  'expenses',
  'support_tickets',
  'audit_logs',
  'purchase_orders',
  'whatsapp_logs',
  'menu_combos',
  'promotions',
  'cash_register_sessions',
  'table_calls',
  'loyalty_transactions',
  'customer_reviews',
  'inventory_counts',
  'staff_shifts',
  'staff_time_clocks',
  'b2b_invoices',
] as const;

const CHILD_TENANT_POLICIES: Array<{
  table: string;
  usingSql: string;
}> = [
  {
    table: 'order_items',
    usingSql:
      'EXISTS (SELECT 1 FROM orders o WHERE o.id = order_items.order_id AND o.restaurant_id = app_current_tenant_id())',
  },
  {
    table: 'purchase_order_items',
    usingSql:
      'EXISTS (SELECT 1 FROM purchase_orders po WHERE po.id = purchase_order_items.purchase_order_id AND po.restaurant_id = app_current_tenant_id())',
  },
  {
    table: 'ticket_messages',
    usingSql:
      'EXISTS (SELECT 1 FROM support_tickets st WHERE st.id = ticket_messages.ticket_id AND st.restaurant_id = app_current_tenant_id())',
  },
  {
    table: 'inventory_count_lines',
    usingSql:
      'EXISTS (SELECT 1 FROM inventory_counts ic WHERE ic.id = inventory_count_lines.inventory_count_id AND ic.restaurant_id = app_current_tenant_id())',
  },
  {
    table: 'menu_item_recipes',
    usingSql:
      'EXISTS (SELECT 1 FROM menu_items mi WHERE mi.id = menu_item_recipes.menu_item_id AND mi.restaurant_id = app_current_tenant_id())',
  },
];

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('rate_limit_buckets'))) {
    await knex.schema.createTable('rate_limit_buckets', (t) => {
      t.string('bucket_key').primary();
      t.integer('hits').notNullable().defaultTo(0);
      t.bigInteger('reset_at_ms').notNullable();
      t.string('updated_at').notNullable();
      t.index(['reset_at_ms'], 'idx_rate_limit_reset_at');
    });
  }

  if (getDbClientType(knex) !== 'pg') {
    return;
  }

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS text
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('app.current_tenant_id', true), '')
    $$;
  `);

  if (await knex.schema.hasTable('restaurants')) {
    await knex.raw('ALTER TABLE restaurants ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE restaurants FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON restaurants');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON restaurants
      USING (app_current_tenant_id() IS NULL OR id = app_current_tenant_id())
      WITH CHECK (app_current_tenant_id() IS NULL OR id = app_current_tenant_id())
    `);
  }

  for (const tbl of DIRECT_TENANT_TABLES) {
    if (!(await knex.schema.hasTable(tbl))) continue;
    await knex.raw(`ALTER TABLE "${tbl}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${tbl}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON "${tbl}"
      USING (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
      WITH CHECK (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
    `);
  }

  for (const child of CHILD_TENANT_POLICIES) {
    if (!(await knex.schema.hasTable(child.table))) continue;
    await knex.raw(`ALTER TABLE "${child.table}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${child.table}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${child.table}"`);
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON "${child.table}"
      USING (app_current_tenant_id() IS NULL OR ${child.usingSql})
      WITH CHECK (app_current_tenant_id() IS NULL OR ${child.usingSql})
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) === 'pg') {
    for (const child of CHILD_TENANT_POLICIES) {
      if (!(await knex.schema.hasTable(child.table))) continue;
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${child.table}"`);
      await knex.raw(`ALTER TABLE "${child.table}" NO FORCE ROW LEVEL SECURITY`);
      await knex.raw(`ALTER TABLE "${child.table}" DISABLE ROW LEVEL SECURITY`);
    }

    for (const tbl of DIRECT_TENANT_TABLES) {
      if (!(await knex.schema.hasTable(tbl))) continue;
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
      await knex.raw(`ALTER TABLE "${tbl}" NO FORCE ROW LEVEL SECURITY`);
      await knex.raw(`ALTER TABLE "${tbl}" DISABLE ROW LEVEL SECURITY`);
    }

    if (await knex.schema.hasTable('restaurants')) {
      await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON restaurants');
      await knex.raw('ALTER TABLE restaurants NO FORCE ROW LEVEL SECURITY');
      await knex.raw('ALTER TABLE restaurants DISABLE ROW LEVEL SECURITY');
    }

    await knex.raw('DROP FUNCTION IF EXISTS app_current_tenant_id()');
  }

  await knex.schema.dropTableIfExists('rate_limit_buckets');
}
