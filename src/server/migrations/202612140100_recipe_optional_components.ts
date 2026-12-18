import type { Knex } from 'knex';

/**
 * Permet d'associer aux fiches techniques des composants facultatifs ou
 * des ingrédients de préparation sans quantité fixe déduite à la vente.
 */
export async function up(knex: Knex): Promise<void> {
  if (
    (await knex.schema.hasTable('menu_item_recipes')) &&
    !(await knex.schema.hasColumn('menu_item_recipes', 'is_optional'))
  ) {
    await knex.schema.alterTable('menu_item_recipes', (table) => {
      table.integer('is_optional').notNullable().defaultTo(0);
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (
    (await knex.schema.hasTable('menu_item_recipes')) &&
    (await knex.schema.hasColumn('menu_item_recipes', 'is_optional'))
  ) {
    await knex.schema.alterTable('menu_item_recipes', (table) => {
      table.dropColumn('is_optional');
    });
  }
}
