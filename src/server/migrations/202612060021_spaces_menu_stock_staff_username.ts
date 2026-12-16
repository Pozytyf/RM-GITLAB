import type { Knex } from 'knex';
import crypto from 'node:crypto';
import { getDbClientType } from '../knex.ts';

/**
 * Restaurant spaces, finite menu-item quantities and staff usernames.
 * Existing zones are migrated into spaces without changing table labels,
 * QR codes, orders or stock balances.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('users')) {
    if (!(await knex.schema.hasColumn('users', 'username'))) {
      await knex.schema.alterTable('users', (table) => table.string('username').nullable());
    }
    await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_ci ON users (lower(username)) WHERE username IS NOT NULL AND username <> ''");
  }

  if (await knex.schema.hasTable('menu_items')) {
    if (!(await knex.schema.hasColumn('menu_items', 'stock_tracking_enabled'))) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.integer('stock_tracking_enabled').notNullable().defaultTo(0);
      });
    }
    if (!(await knex.schema.hasColumn('menu_items', 'stock_quantity'))) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.float('stock_quantity').nullable();
      });
    }
    if (!(await knex.schema.hasColumn('menu_items', 'stock_min_quantity'))) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.float('stock_min_quantity').notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('restaurant_spaces'))) {
    await knex.schema.createTable('restaurant_spaces', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('name').notNullable();
      table.text('description').notNullable().defaultTo('');
      table.integer('sort_order').notNullable().defaultTo(0);
      table.integer('active').notNullable().defaultTo(1);
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.index(['restaurant_id', 'active', 'sort_order'], 'idx_restaurant_spaces_order');
    });
  }
  await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_spaces_name_ci ON restaurant_spaces (restaurant_id, lower(name))");

  if (await knex.schema.hasTable('dining_tables') && !(await knex.schema.hasColumn('dining_tables', 'space_id'))) {
    await knex.schema.alterTable('dining_tables', (table) => {
      table.string('space_id').nullable().references('id').inTable('restaurant_spaces').onDelete('SET NULL');
    });
  }

  if (await knex.schema.hasTable('dining_tables')) {
    const zones = await knex('dining_tables')
      .select('restaurant_id', 'zone')
      .whereNotNull('zone')
      .groupBy('restaurant_id', 'zone');
    for (const row of zones as Array<{ restaurant_id: string; zone: string }>) {
      const name = String(row.zone || '').trim() || 'Salle principale';
      let space = await knex('restaurant_spaces')
        .where({ restaurant_id: row.restaurant_id })
        .whereRaw('lower(name) = lower(?)', [name])
        .first('id');
      if (!space) {
        const id = `spc_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
        const now = new Date().toISOString();
        await knex('restaurant_spaces').insert({
          id, restaurant_id: row.restaurant_id, name, description: '',
          sort_order: 0, active: 1, created_at: now, updated_at: now,
        });
        space = { id };
      }
      await knex('dining_tables')
        .where({ restaurant_id: row.restaurant_id, zone: row.zone })
        .whereNull('space_id')
        .update({ space_id: space.id });
    }
  }

  if (!(await knex.schema.hasTable('menu_item_stock_movements'))) {
    await knex.schema.createTable('menu_item_stock_movements', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE');
      table.string('menu_item_id').notNullable().references('id').inTable('menu_items').onDelete('RESTRICT');
      table.float('quantity_delta').notNullable();
      table.string('movement_type').notNullable();
      table.string('created_at').notNullable();
      table.index(['restaurant_id', 'order_id'], 'idx_menu_item_stock_movements_order');
      table.index(['restaurant_id', 'order_id', 'menu_item_id'], 'idx_menu_item_stock_movement_item');
    });
  }

  await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_item_stock_cancel_restore ON menu_item_stock_movements (restaurant_id, order_id, menu_item_id) WHERE movement_type = 'CANCEL_RESTORE'");

  if (getDbClientType(knex) === 'pg') {
    await knex.raw('ALTER TABLE restaurant_spaces ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE menu_item_stock_movements ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE menu_item_stock_movements FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON menu_item_stock_movements');
    await knex.raw(`CREATE POLICY tenant_isolation_policy ON menu_item_stock_movements USING (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())) WITH CHECK (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id()))`);
    await knex.raw('ALTER TABLE restaurant_spaces FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON restaurant_spaces');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON restaurant_spaces
      USING (
        app_bypass_rls() OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
      WITH CHECK (
        app_bypass_rls() OR app_is_super_admin()
        OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
      )
    `);
    await knex.raw(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON restaurant_spaces TO restomax_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON menu_item_stock_movements TO restomax_runtime;
        END IF;
      END $$
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  // Drop dependent ledgers and table references before their parent tables.
  await knex.raw('DROP INDEX IF EXISTS uq_menu_item_stock_cancel_restore');
  await knex.schema.dropTableIfExists('menu_item_stock_movements');

  if (await knex.schema.hasTable('dining_tables') && await knex.schema.hasColumn('dining_tables', 'space_id')) {
    await knex.schema.alterTable('dining_tables', (table) => table.dropColumn('space_id'));
  }
  await knex.schema.dropTableIfExists('restaurant_spaces');

  await knex.raw('DROP INDEX IF EXISTS uq_users_username_ci');
  if (await knex.schema.hasTable('users') && await knex.schema.hasColumn('users', 'username')) {
    await knex.schema.alterTable('users', (table) => table.dropColumn('username'));
  }
  if (await knex.schema.hasTable('menu_items')) {
    const columns = ['stock_tracking_enabled', 'stock_quantity', 'stock_min_quantity'];
    for (const column of columns) {
      if (await knex.schema.hasColumn('menu_items', column)) {
        await knex.schema.alterTable('menu_items', (table) => table.dropColumn(column));
      }
    }
  }
}
