import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Ajoute la gestion des catégories de stock brut cuisine :
 * - colonne `raw_category` sur `stocks`
 * - table `stock_raw_categories` pour les catégories personnalisées créées depuis la fiche de transfert
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('stocks')) {
    const hasRawCategory = await knex.schema.hasColumn('stocks', 'raw_category');
    if (!hasRawCategory) {
      await knex.schema.alterTable('stocks', (table) => {
        table.string('raw_category').notNullable().defaultTo('');
      });
    }
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS idx_stocks_raw_category ON stocks (restaurant_id, stock_section, kitchen_stock_type, raw_category)',
    );
  }

  if (!(await knex.schema.hasTable('stock_raw_categories'))) {
    await knex.schema.createTable('stock_raw_categories', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('name').notNullable();
      table.integer('sort_order').notNullable().defaultTo(0);
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.unique(['restaurant_id', 'name'], 'uq_stock_raw_categories_rid_name');
      table.index(['restaurant_id', 'sort_order'], 'idx_stock_raw_categories_rid_sort');
    });
  }

  if (getDbClientType(knex) === 'pg') {
    const tbl = 'stock_raw_categories';
    await knex.raw(`ALTER TABLE "${tbl}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${tbl}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON "${tbl}"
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
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('stock_raw_categories');
  await knex.raw('DROP INDEX IF EXISTS idx_stocks_raw_category');
  if (await knex.schema.hasTable('stocks')) {
    const hasRawCategory = await knex.schema.hasColumn('stocks', 'raw_category');
    if (hasRawCategory) {
      await knex.schema.alterTable('stocks', (table) => {
        table.dropColumn('raw_category');
      });
    }
  }
}
