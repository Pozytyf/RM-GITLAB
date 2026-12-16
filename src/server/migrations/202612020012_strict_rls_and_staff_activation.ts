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
  'restaurant_counters',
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
  // 1. Champs d'activation sécurisée des employés sur `users`
  if (await knex.schema.hasTable('users')) {
    const hasActivationPending = await knex.schema.hasColumn('users', 'activation_pending');
    const hasInvitedAt = await knex.schema.hasColumn('users', 'invited_at');
    const hasActivatedAt = await knex.schema.hasColumn('users', 'activated_at');

    await knex.schema.alterTable('users', (table) => {
      if (!hasActivationPending) {
        table.integer('activation_pending').notNullable().defaultTo(0);
      }
      if (!hasInvitedAt) {
        table.string('invited_at').nullable();
      }
      if (!hasActivatedAt) {
        table.string('activated_at').nullable();
      }
    });
  }

  // 2. Politiques RLS PostgreSQL fail-closed (aucun fallback IS NULL)
  if (getDbClientType(knex) !== 'pg') {
    return;
  }

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS text
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('app.current_tenant_id', true), '')
    $$;
  `);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_bypass_rls() RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT current_setting('app.bypass_rls', true) = 'true'
    $$;
  `);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_is_super_admin() RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT current_setting('app.current_global_role', true) = 'SUPER_ADMIN'
    $$;
  `);

  if (await knex.schema.hasTable('restaurants')) {
    await knex.raw('ALTER TABLE restaurants ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE restaurants FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON restaurants');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON restaurants
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND id = app_current_tenant_id())
      )
    `);
  }

  if (await knex.schema.hasTable('tenants')) {
    await knex.raw('ALTER TABLE tenants ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE tenants FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON tenants');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON tenants
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND id = app_current_tenant_id())
      )
    `);
  }

  if (await knex.schema.hasTable('users')) {
    await knex.raw('ALTER TABLE users ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE users FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON users');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON users
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (
          app_current_tenant_id() IS NOT NULL
          AND (
            tenant_id = app_current_tenant_id()
            OR EXISTS (
              SELECT 1 FROM restaurant_members rm
              WHERE rm.user_id = users.id AND rm.restaurant_id = app_current_tenant_id()
            )
          )
        )
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND tenant_id = app_current_tenant_id())
      )
    `);
  }

  if (await knex.schema.hasTable('sessions')) {
    await knex.raw('ALTER TABLE sessions ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE sessions FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON sessions');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON sessions
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
    `);
  }

  if (await knex.schema.hasTable('auth_tokens')) {
    await knex.raw('ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE auth_tokens FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON auth_tokens');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON auth_tokens
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (
          app_current_tenant_id() IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM restaurant_members rm
            WHERE rm.user_id = auth_tokens.user_id AND rm.restaurant_id = app_current_tenant_id()
          )
        )
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (
          app_current_tenant_id() IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM restaurant_members rm
            WHERE rm.user_id = auth_tokens.user_id AND rm.restaurant_id = app_current_tenant_id()
          )
        )
      )
    `);
  }

  if (await knex.schema.hasTable('payment_webhook_events')) {
    await knex.raw('ALTER TABLE payment_webhook_events ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE payment_webhook_events FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON payment_webhook_events');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON payment_webhook_events
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
    `);
  }

  for (const tbl of DIRECT_TENANT_TABLES) {
    if (!(await knex.schema.hasTable(tbl))) continue;
    await knex.raw(`ALTER TABLE "${tbl}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${tbl}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON "${tbl}"
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
    `);
  }

  for (const child of CHILD_TENANT_POLICIES) {
    if (!(await knex.schema.hasTable(child.table))) continue;
    await knex.raw(`ALTER TABLE "${child.table}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${child.table}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${child.table}"`);
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON "${child.table}"
      USING (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND ${child.usingSql})
      )
      WITH CHECK (
        app_bypass_rls()
        OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND ${child.usingSql})
      )
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) === 'pg') {
    const extraTables = [
      'payment_webhook_events',
      'auth_tokens',
      'sessions',
      'users',
      'tenants',
      'restaurant_counters',
    ];
    for (const tbl of extraTables) {
      if (!(await knex.schema.hasTable(tbl))) continue;
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
      await knex.raw(`ALTER TABLE "${tbl}" NO FORCE ROW LEVEL SECURITY`);
      await knex.raw(`ALTER TABLE "${tbl}" DISABLE ROW LEVEL SECURITY`);
    }

    for (const child of CHILD_TENANT_POLICIES) {
      if (child.table === 'restaurant_counters') continue;
      if (!(await knex.schema.hasTable(child.table))) continue;
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${child.table}"`);
      await knex.raw(`
        CREATE POLICY tenant_isolation_policy ON "${child.table}"
        USING (app_current_tenant_id() IS NULL OR ${child.usingSql})
        WITH CHECK (app_current_tenant_id() IS NULL OR ${child.usingSql})
      `);
    }

    for (const tbl of DIRECT_TENANT_TABLES) {
      if (tbl === 'restaurant_counters') continue;
      if (!(await knex.schema.hasTable(tbl))) continue;
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
      await knex.raw(`
        CREATE POLICY tenant_isolation_policy ON "${tbl}"
        USING (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
        WITH CHECK (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
      `);
    }

    if (await knex.schema.hasTable('restaurants')) {
      await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON restaurants');
      await knex.raw(`
        CREATE POLICY tenant_isolation_policy ON restaurants
        USING (app_current_tenant_id() IS NULL OR id = app_current_tenant_id())
        WITH CHECK (app_current_tenant_id() IS NULL OR id = app_current_tenant_id())
      `);
    }

    await knex.raw('DROP FUNCTION IF EXISTS app_is_super_admin()');
    await knex.raw('DROP FUNCTION IF EXISTS app_bypass_rls()');
  }

  if (await knex.schema.hasTable('users')) {
    const hasActivationPending = await knex.schema.hasColumn('users', 'activation_pending');
    const hasInvitedAt = await knex.schema.hasColumn('users', 'invited_at');
    const hasActivatedAt = await knex.schema.hasColumn('users', 'activated_at');
    await knex.schema.alterTable('users', (table) => {
      if (hasActivatedAt) table.dropColumn('activated_at');
      if (hasInvitedAt) table.dropColumn('invited_at');
      if (hasActivationPending) table.dropColumn('activation_pending');
    });
  }
}
