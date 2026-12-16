import type { Knex } from 'knex';

/**
 * Snapshot the menu item's unit cost on each order line. Historical rows remain
 * NULL because their original cost cannot be reconstructed reliably; reports
 * may continue to estimate those legacy rows from the current catalog cost.
 */
export async function up(knex: Knex): Promise<void> {
  if (
    (await knex.schema.hasTable('order_items')) &&
    !(await knex.schema.hasColumn('order_items', 'cost_price_xof'))
  ) {
    await knex.schema.alterTable('order_items', (table) => {
      table.integer('cost_price_xof').nullable();
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (
    (await knex.schema.hasTable('order_items')) &&
    (await knex.schema.hasColumn('order_items', 'cost_price_xof'))
  ) {
    await knex.schema.alterTable('order_items', (table) => {
      table.dropColumn('cost_price_xof');
    });
  }
}
