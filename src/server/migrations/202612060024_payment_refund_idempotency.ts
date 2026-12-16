import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Durable POS refund operations make retries safe after a lost HTTP response.
 * Each key is scoped to a restaurant and payment; a fingerprint prevents
 * accidentally reusing the same key for a different refund request.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('payment_refunds'))) {
    await knex.schema.createTable('payment_refunds', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('payment_id').notNullable().references('id').inTable('payments').onDelete('CASCADE');
      table.string('order_id').notNullable().references('id').inTable('orders').onDelete('CASCADE');
      table.string('idempotency_key').notNullable();
      table.string('request_fingerprint').notNullable();
      table.integer('amount_xof').notNullable();
      table.integer('refunded_amount_xof').notNullable();
      table.integer('remaining_refundable_xof').notNullable();
      table.string('payment_status').notNullable();
      table.string('order_status').notNullable();
      table.string('reason').notNullable().defaultTo('');
      table.string('created_by_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'payment_id', 'idempotency_key'], 'uq_payment_refunds_idempotency');
      table.index(['restaurant_id', 'payment_id', 'created_at'], 'idx_payment_refunds_payment');
    });
  }

  if (getDbClientType(knex) === 'pg') {
    await knex.raw('ALTER TABLE payment_refunds ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE payment_refunds FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON payment_refunds');
    await knex.raw(`CREATE POLICY tenant_isolation_policy ON payment_refunds
      USING (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id()))
      WITH CHECK (app_bypass_rls() OR app_is_super_admin() OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id()))`);
    await knex.raw("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE payment_refunds TO restomax_runtime; END IF; END $$");
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('payment_refunds');
}
