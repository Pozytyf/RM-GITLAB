import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * 1. Ajoute la suppression logique (`deleted_at`) sur `menu_items` et `stocks`
 *    afin de permettre la suppression de plats et d'éléments de stock même liés,
 *    tout en préservant les ingrédients partagés et l'historique comptable/commandes.
 * 2. Introduit la distinction explicite des stocks cuisine :
 *    - `RAW_BULK` (Stock brut cuisine, réserve globale non liée aux plats)
 *    - `CONTROLLED` (Stock contrôlé cuisine, alimenté depuis le stock brut pour les plats du jour)
 *    - `BEVERAGE` reste strictement distinct (kitchen_stock_type = NULL).
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('menu_items')) {
    const hasMenuDeletedAt = await knex.schema.hasColumn('menu_items', 'deleted_at');
    if (!hasMenuDeletedAt) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.string('deleted_at').nullable();
      });
    }
  }

  if (await knex.schema.hasTable('stocks')) {
    const hasStockDeletedAt = await knex.schema.hasColumn('stocks', 'deleted_at');
    const hasKitchenType = await knex.schema.hasColumn('stocks', 'kitchen_stock_type');
    const hasSourceStockId = await knex.schema.hasColumn('stocks', 'source_stock_id');

    if (!hasStockDeletedAt || !hasKitchenType || !hasSourceStockId) {
      await knex.schema.alterTable('stocks', (table) => {
        if (!hasStockDeletedAt) table.string('deleted_at').nullable();
        if (!hasKitchenType) table.string('kitchen_stock_type').nullable();
        if (!hasSourceStockId) table.string('source_stock_id').nullable();
      });
    }

    // Backfill : les stocks cuisine existants restent en stock contrôlé par défaut ;
    // les boissons restent strictement séparées (kitchen_stock_type = NULL).
    await knex('stocks')
      .whereRaw("COALESCE(stock_section, 'KITCHEN') = 'KITCHEN'")
      .whereNull('kitchen_stock_type')
      .update({ kitchen_stock_type: 'CONTROLLED' });

    await knex('stocks')
      .where('stock_section', 'BEVERAGE')
      .whereNotNull('kitchen_stock_type')
      .update({ kitchen_stock_type: null, source_stock_id: null });
  }

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_menu_items_rid_deleted ON menu_items (restaurant_id, deleted_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stocks_rid_deleted ON stocks (restaurant_id, deleted_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stocks_source_stock ON stocks (restaurant_id, source_stock_id)',
  );

  await knex.raw('DROP INDEX IF EXISTS uq_menu_items_restaurant_stock');
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_items_restaurant_stock ON menu_items (restaurant_id, stock_id) WHERE stock_id IS NOT NULL AND deleted_at IS NULL',
  );

  if (getDbClientType(knex) === 'pg') {
    await knex.raw(
      "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE menu_items, stocks, inventory_counts, inventory_count_lines TO restomax_runtime; END IF; END $$",
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS uq_menu_items_restaurant_stock');
  await knex.raw('DROP INDEX IF EXISTS idx_stocks_source_stock');
  await knex.raw('DROP INDEX IF EXISTS idx_stocks_rid_deleted');
  await knex.raw('DROP INDEX IF EXISTS idx_menu_items_rid_deleted');

  if (await knex.schema.hasTable('stocks')) {
    const hasDeletedAt = await knex.schema.hasColumn('stocks', 'deleted_at');
    const hasKitchenType = await knex.schema.hasColumn('stocks', 'kitchen_stock_type');
    const hasSourceStockId = await knex.schema.hasColumn('stocks', 'source_stock_id');
    if (hasDeletedAt || hasKitchenType || hasSourceStockId) {
      await knex.schema.alterTable('stocks', (table) => {
        if (hasSourceStockId) table.dropColumn('source_stock_id');
        if (hasKitchenType) table.dropColumn('kitchen_stock_type');
        if (hasDeletedAt) table.dropColumn('deleted_at');
      });
    }
  }

  if (await knex.schema.hasTable('menu_items')) {
    const hasDeletedAt = await knex.schema.hasColumn('menu_items', 'deleted_at');
    if (hasDeletedAt) {
      await knex.schema.alterTable('menu_items', (table) => {
        table.dropColumn('deleted_at');
      });
    }
    const hasStockId = await knex.schema.hasColumn('menu_items', 'stock_id');
    if (hasStockId) {
      await knex.raw(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_items_restaurant_stock ON menu_items (restaurant_id, stock_id) WHERE stock_id IS NOT NULL',
      );
    }
  }
}
