import type { Knex } from 'knex';

/**
 * Adds base_price_xof and discount_percent (0..20%) columns to menu_combos
 * across SQLite and PostgreSQL.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('menu_combos')) {
    const hasBasePrice = await knex.schema.hasColumn('menu_combos', 'base_price_xof');
    const hasDiscountPercent = await knex.schema.hasColumn('menu_combos', 'discount_percent');
    if (!hasBasePrice || !hasDiscountPercent) {
      await knex.schema.alterTable('menu_combos', (table) => {
        if (!hasBasePrice) {
          table.integer('base_price_xof').notNullable().defaultTo(0);
        }
        if (!hasDiscountPercent) {
          table.float('discount_percent').notNullable().defaultTo(0);
        }
      });
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('menu_combos')) {
    const hasBasePrice = await knex.schema.hasColumn('menu_combos', 'base_price_xof');
    const hasDiscountPercent = await knex.schema.hasColumn('menu_combos', 'discount_percent');
    if (hasBasePrice || hasDiscountPercent) {
      await knex.schema.alterTable('menu_combos', (table) => {
        if (hasBasePrice) table.dropColumn('base_price_xof');
        if (hasDiscountPercent) table.dropColumn('discount_percent');
      });
    }
  }
}
