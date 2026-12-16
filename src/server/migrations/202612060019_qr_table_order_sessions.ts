import type { Knex } from 'knex';

/**
 * Keep a table's QR ordering session attached to one evolving order until
 * settlement. Preparation status is deliberately separate from service closure.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('orders')) {
    if (!(await knex.schema.hasColumn('orders', 'service_status'))) {
      await knex.schema.alterTable('orders', (table) => {
        table.string('service_status').notNullable().defaultTo('OPEN');
      });
    }
    await knex('orders')
      .whereIn('status', ['PAID', 'CANCELLED'])
      .update({ service_status: 'CLOSED' });
  }

  if (await knex.schema.hasTable('qr_table_sessions')) {
    if (!(await knex.schema.hasColumn('qr_table_sessions', 'order_id'))) {
      await knex.schema.alterTable('qr_table_sessions', (table) => {
        table.string('order_id').nullable();
      });
    }
    await knex.schema.raw(
      'CREATE INDEX IF NOT EXISTS idx_qr_table_sessions_order ON qr_table_sessions (restaurant_id, table_id, order_id)',
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('qr_table_sessions')) {
    await knex.schema.raw('DROP INDEX IF EXISTS idx_qr_table_sessions_order');
    if (await knex.schema.hasColumn('qr_table_sessions', 'order_id')) {
      await knex.schema.alterTable('qr_table_sessions', (table) => {
        table.dropColumn('order_id');
      });
    }
  }
  if (await knex.schema.hasTable('orders') && await knex.schema.hasColumn('orders', 'service_status')) {
    await knex.schema.alterTable('orders', (table) => {
      table.dropColumn('service_status');
    });
  }
}
