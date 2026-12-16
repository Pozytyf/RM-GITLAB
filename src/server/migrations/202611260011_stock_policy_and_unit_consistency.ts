import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('restaurants', 'stock_out_policy'))) {
    await knex.schema.alterTable('restaurants', (t) => {
      t.string('stock_out_policy').notNullable().defaultTo('ALLOW_NEGATIVE');
    });
  }

  if (!(await knex.schema.hasColumn('menu_item_recipes', 'recipe_unit'))) {
    await knex.schema.alterTable('menu_item_recipes', (t) => {
      t.string('recipe_unit').nullable();
    });
  }

  if (!(await knex.schema.hasColumn('stock_movements', 'order_id'))) {
    await knex.schema.alterTable('stock_movements', (t) => {
      t.string('order_id').nullable();
    });
  }

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stock_movements_restaurant_order ON stock_movements(restaurant_id, order_id)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stock_movements_restaurant_stock ON stock_movements(restaurant_id, stock_id, created_at)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_stock_movements_restaurant_stock');
  await knex.raw('DROP INDEX IF EXISTS idx_stock_movements_restaurant_order');

  if (await knex.schema.hasColumn('stock_movements', 'order_id')) {
    await knex.schema.alterTable('stock_movements', (t) => {
      t.dropColumn('order_id');
    });
  }

  if (await knex.schema.hasColumn('menu_item_recipes', 'recipe_unit')) {
    await knex.schema.alterTable('menu_item_recipes', (t) => {
      t.dropColumn('recipe_unit');
    });
  }

  if (await knex.schema.hasColumn('restaurants', 'stock_out_policy')) {
    await knex.schema.alterTable('restaurants', (t) => {
      t.dropColumn('stock_out_policy');
    });
  }
}
