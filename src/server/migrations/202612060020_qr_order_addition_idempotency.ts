import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Persist idempotency for each QR add-on request. The order-level key only
 * protects initial checkout; additions need their own durable deduplication.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('qr_order_additions'))) {
    await knex.schema.createTable('qr_order_additions', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('session_id').notNullable().references('id').inTable('qr_table_sessions').onDelete('CASCADE');
      table.string('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE');
      table.string('idempotency_key').notNullable();
      table.integer('total_xof').notNullable();
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'idempotency_key'], { indexName: 'uq_qr_order_additions_idempotency' });
      table.index(['restaurant_id', 'order_id'], 'idx_qr_order_additions_order');
    });
  }

  if (getDbClientType(knex) === 'pg') {
    await knex.raw('ALTER TABLE qr_order_additions ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE qr_order_additions FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON qr_order_additions');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON qr_order_additions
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
    const runtimeRole = await knex('pg_roles')
      .select('rolname')
      .where({ rolname: 'restomax_runtime' })
      .first();
    if (runtimeRole) {
      await knex.raw('GRANT SELECT, INSERT, UPDATE, DELETE ON qr_order_additions TO restomax_runtime');
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) === 'pg' && await knex.schema.hasTable('qr_order_additions')) {
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON qr_order_additions');
  }
  await knex.schema.dropTableIfExists('qr_order_additions');
}
