import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('orders')) {
    if (!(await knex.schema.hasColumn('orders', 'idempotency_fingerprint'))) {
      await knex.schema.alterTable('orders', (table) => {
        table.string('idempotency_fingerprint', 64).nullable();
      });
    }
  }
  if (await knex.schema.hasTable('qr_order_additions')) {
    if (!(await knex.schema.hasColumn('qr_order_additions', 'idempotency_fingerprint'))) {
      await knex.schema.alterTable('qr_order_additions', (table) => {
        table.string('idempotency_fingerprint', 64).nullable();
      });
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('qr_order_additions') && await knex.schema.hasColumn('qr_order_additions', 'idempotency_fingerprint')) {
    await knex.schema.alterTable('qr_order_additions', (table) => table.dropColumn('idempotency_fingerprint'));
  }
  if (await knex.schema.hasTable('orders') && await knex.schema.hasColumn('orders', 'idempotency_fingerprint')) {
    await knex.schema.alterTable('orders', (table) => table.dropColumn('idempotency_fingerprint'));
  }
}
