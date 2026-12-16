import type { Knex } from 'knex';

/**
 * Adds configurable item portions (`menu_items.portions_json`) and order item
 * portion metadata (`order_items.portion_id`, `order_items.portion_label`)
 * across SQLite and PostgreSQL.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('menu_items')) {
    const hasPortionsJson = await knex.schema.hasColumn('menu_items', 'portions_json');
    if (!hasPortionsJson) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.text('portions_json').notNullable().defaultTo('[]');
      });
    }
  }

  if (await knex.schema.hasTable('order_items')) {
    const hasPortionId = await knex.schema.hasColumn('order_items', 'portion_id');
    const hasPortionLabel = await knex.schema.hasColumn('order_items', 'portion_label');
    if (!hasPortionId || !hasPortionLabel) {
      await knex.schema.alterTable('order_items', (table) => {
        if (!hasPortionId) table.string('portion_id', 80).nullable();
        if (!hasPortionLabel) table.string('portion_label', 80).nullable();
      });
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('order_items')) {
    const hasPortionId = await knex.schema.hasColumn('order_items', 'portion_id');
    const hasPortionLabel = await knex.schema.hasColumn('order_items', 'portion_label');
    if (hasPortionId || hasPortionLabel) {
      await knex.schema.alterTable('order_items', (table) => {
        if (hasPortionId) table.dropColumn('portion_id');
        if (hasPortionLabel) table.dropColumn('portion_label');
      });
    }
  }

  if (await knex.schema.hasTable('menu_items')) {
    const hasPortionsJson = await knex.schema.hasColumn('menu_items', 'portions_json');
    if (hasPortionsJson) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.dropColumn('portions_json');
      });
    }
  }
}
