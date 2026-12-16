import type { Knex } from 'knex';
import crypto from 'node:crypto';
import { getDbClientType } from '../knex.ts';

/**
 * Unifies the commercial quantity of a menu item with its stock row.
 * Existing recipe components remain COMPONENT; only stock rows linked to
 * menu_items are PRODUCT. The migration is safe to rerun and preserves the
 * menu quantity as the initial balance when it creates a missing stock row.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('stocks') && !(await knex.schema.hasColumn('stocks', 'stock_kind'))) {
    await knex.schema.alterTable('stocks', (table) => {
      table.string('stock_kind').notNullable().defaultTo('COMPONENT');
    });
  }
  if (await knex.schema.hasTable('menu_items') && !(await knex.schema.hasColumn('menu_items', 'stock_id'))) {
    await knex.schema.alterTable('menu_items', (table) => {
      table.string('stock_id').nullable().references('id').inTable('stocks').onDelete('SET NULL');
    });
  }
  await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_items_restaurant_stock ON menu_items (restaurant_id, stock_id) WHERE stock_id IS NOT NULL");
  await knex.raw("CREATE INDEX IF NOT EXISTS idx_stocks_restaurant_kind_section ON stocks (restaurant_id, stock_kind, stock_section)");

  if (await knex.schema.hasTable('menu_items') && await knex.schema.hasTable('stocks') && await knex.schema.hasTable('menu_categories')) {
    const linked = await knex('menu_items as mi')
      .join('menu_categories as mc', function () {
        this.on('mc.id', '=', 'mi.category_id').andOn('mc.restaurant_id', '=', 'mi.restaurant_id');
      })
      .leftJoin('stocks as s', function () {
        this.on('s.restaurant_id', '=', 'mi.restaurant_id')
          .andOn(knex.raw('lower(trim(s.name)) = lower(trim(mi.name))'))
          .andOn(knex.raw("((s.stock_section = 'BEVERAGE' AND mc.station = 'BAR') OR (s.stock_section = 'KITCHEN' AND s.stock_kind = 'PRODUCT'))"));
      })
      .where('mi.stock_tracking_enabled', 1)
      .whereNull('mi.stock_id')
      .select('mi.id as menu_item_id', 'mi.restaurant_id', 'mi.name', 'mi.stock_quantity',
        'mi.stock_min_quantity', 'mi.cost_price_xof', 'mc.station', 's.id as matching_stock_id');

    const usedStockIds = new Set<string>();
    for (const row of linked as Array<Record<string, unknown>>) {
      let stockId = row.matching_stock_id ? String(row.matching_stock_id) : '';
      if (stockId && usedStockIds.has(stockId)) stockId = '';
      if (!stockId) {
        stockId = `stk_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
        const now = new Date().toISOString();
        const qty = Math.max(0, Number(row.stock_quantity || 0));
        await knex('stocks').insert({
          id: stockId,
          restaurant_id: row.restaurant_id,
          name: row.name,
          unit: 'unité',
          stock_section: row.station === 'BAR' ? 'BEVERAGE' : 'KITCHEN',
          stock_kind: 'PRODUCT',
          quantity: qty,
          min_threshold: Math.max(0, Number(row.stock_min_quantity || 0)),
          unit_cost_xof: Math.max(0, Math.round(Number(row.cost_price_xof || 0))),
          supplier_name: '',
          manual_tracking: 0,
          updated_at: now,
        });
        if (qty > 0) {
          await knex('stock_movements').insert({
            id: `smv_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
            restaurant_id: row.restaurant_id,
            stock_id: stockId,
            movement_type: 'INITIAL_MIGRATION',
            quantity_delta: qty,
            reason: 'Migration catalogue vers stock commercial',
            waste_category: '',
            created_by_user_id: null,
            created_at: now,
          });
        }
      } else {
        await knex('stocks').where({ id: stockId, restaurant_id: row.restaurant_id }).update({ stock_kind: 'PRODUCT' });
      }
      await knex('menu_items').where({ id: row.menu_item_id, restaurant_id: row.restaurant_id, stock_tracking_enabled: 1, stock_id: null }).update({ stock_id: stockId });
      usedStockIds.add(stockId);
    }
  }

  // Every legacy BEVERAGE stock row is a sellable product. If no catalogue
  // item is linked yet, create a hidden catalogue draft (price 0) so it is
  // visible to the manager for completion without becoming orderable.
  if (await knex.schema.hasTable('stocks') && await knex.schema.hasTable('menu_items') && await knex.schema.hasTable('menu_categories')) {
    const beverageStocks = await knex('stocks as s')
      .leftJoin('menu_items as mi', function () {
        this.on('mi.stock_id', '=', 's.id').andOn('mi.restaurant_id', '=', 's.restaurant_id');
      })
      .where('s.stock_section', 'BEVERAGE')
      .whereNull('mi.id')
      .select('s.id', 's.restaurant_id', 's.name', 's.quantity', 's.min_threshold', 's.unit_cost_xof');
    for (const stock of beverageStocks as Array<Record<string, unknown>>) {
      const existingMenuItem = await knex('menu_items as mi')
        .join('menu_categories as mc', function () {
          this.on('mc.id', '=', 'mi.category_id').andOn('mc.restaurant_id', '=', 'mi.restaurant_id');
        })
        .where('mi.restaurant_id', stock.restaurant_id)
        .whereNull('mi.stock_id')
        .where('mc.station', 'BAR')
        .whereRaw('lower(trim(mi.name)) = lower(trim(?))', [String(stock.name)])
        .first('mi.id');
      if (existingMenuItem) {
        await knex('menu_items').where({ id: existingMenuItem.id, restaurant_id: stock.restaurant_id }).update({
          stock_tracking_enabled: 1,
          stock_quantity: Math.max(0, Number(stock.quantity || 0)),
          stock_min_quantity: Math.max(0, Number(stock.min_threshold || 0)),
          stock_id: stock.id,
        });
        await knex('stocks').where({ id: stock.id, restaurant_id: stock.restaurant_id }).update({ stock_kind: 'PRODUCT' });
        continue;
      }
      const category = await knex('menu_categories')
        .where({ restaurant_id: stock.restaurant_id, station: 'BAR', active: 1 })
        .orderBy('sort_order', 'asc')
        .first('id');
      if (!category) continue;
      const now = new Date().toISOString();
      const itemId = `itm_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      await knex('menu_items').insert({
        id: itemId,
        restaurant_id: stock.restaurant_id,
        category_id: category.id,
        name: stock.name,
        description: 'Importé automatiquement du stock. Renseigner le prix de vente avant activation.',
        price_xof: 0,
        cost_price_xof: Math.max(0, Math.round(Number(stock.unit_cost_xof || 0))),
        image_url: null,
        available: 0,
        sort_order: 999,
        options_json: '[]',
        option_groups_json: '[]',
        stock_tracking_enabled: 1,
        stock_quantity: Math.max(0, Number(stock.quantity || 0)),
        stock_min_quantity: Math.max(0, Number(stock.min_threshold || 0)),
        stock_id: stock.id,
        created_at: now,
      });
      await knex('stocks').where({ id: stock.id, restaurant_id: stock.restaurant_id }).update({ stock_kind: 'PRODUCT' });
    }
  }

  if (getDbClientType(knex) === 'pg') {
    await knex.raw('ALTER TABLE stocks ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE stocks FORCE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE menu_items ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE menu_items FORCE ROW LEVEL SECURITY');
    await knex.raw("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON stocks, menu_items TO restomax_runtime; END IF; END $$");
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS uq_menu_items_restaurant_stock');
  await knex.raw('DROP INDEX IF EXISTS idx_stocks_restaurant_kind_section');
  if (await knex.schema.hasColumn('menu_items', 'stock_id')) {
    await knex.schema.alterTable('menu_items', (table) => table.dropColumn('stock_id'));
  }
  if (await knex.schema.hasColumn('stocks', 'stock_kind')) {
    await knex.schema.alterTable('stocks', (table) => table.dropColumn('stock_kind'));
  }
}
