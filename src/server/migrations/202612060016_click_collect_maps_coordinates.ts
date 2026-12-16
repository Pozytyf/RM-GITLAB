import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

async function addColIfMissing(
  knex: Knex,
  tableName: string,
  columnName: string,
  cb: (t: Knex.CreateTableBuilder) => void,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (!(await knex.schema.hasColumn(tableName, columnName))) {
    await knex.schema.alterTable(tableName, cb);
  }
}

async function dropColIfPresent(
  knex: Knex,
  tableName: string,
  columnName: string,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (await knex.schema.hasColumn(tableName, columnName)) {
    await knex.schema.alterTable(tableName, (t) => {
      t.dropColumn(columnName);
    });
  }
}

/**
 * Click & Collect + Livraison Google Maps :
 * - Persiste les coordonnées client (customer_email) et GPS Google Maps
 *   (delivery_lat, delivery_lng, delivery_place_id) sur la table orders.
 * - Étend les policies PostgreSQL RLS de lecture publique aux vitrines
 *   Click & Collect actives (restaurants, menu_categories, menu_items, customer_reviews).
 */
export async function up(knex: Knex): Promise<void> {
  await addColIfMissing(knex, 'orders', 'customer_email', (t) => {
    t.text('customer_email').nullable();
  });
  await addColIfMissing(knex, 'orders', 'delivery_lat', (t) => {
    t.double('delivery_lat').nullable();
  });
  await addColIfMissing(knex, 'orders', 'delivery_lng', (t) => {
    t.double('delivery_lng').nullable();
  });
  await addColIfMissing(knex, 'orders', 'delivery_place_id', (t) => {
    t.text('delivery_place_id').nullable();
  });

  if (getDbClientType(knex) !== 'pg') return;

  if (await knex.schema.hasTable('restaurants')) {
    await knex.raw(
      'DROP POLICY IF EXISTS public_storefront_directory_read ON restaurants',
    );
    await knex.raw(`
      CREATE POLICY public_storefront_directory_read ON restaurants
      FOR SELECT USING (
        deleted_at IS NULL
        AND status IN ('ACTIVE', 'TRIAL')
        AND COALESCE(storefront_enabled, 1) = 1
      )
    `);
  }

  if (await knex.schema.hasTable('menu_categories')) {
    await knex.raw(
      'DROP POLICY IF EXISTS public_storefront_menu_categories_read ON menu_categories',
    );
    await knex.raw(`
      CREATE POLICY public_storefront_menu_categories_read ON menu_categories
      FOR SELECT USING (
        active = 1
        AND EXISTS (
          SELECT 1 FROM restaurants r
          WHERE r.id = menu_categories.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.storefront_enabled, 1) = 1
        )
      )
    `);
  }

  if (await knex.schema.hasTable('menu_items')) {
    await knex.raw(
      'DROP POLICY IF EXISTS public_storefront_menu_items_read ON menu_items',
    );
    await knex.raw(`
      CREATE POLICY public_storefront_menu_items_read ON menu_items
      FOR SELECT USING (
        available = 1
        AND EXISTS (
          SELECT 1 FROM restaurants r
          WHERE r.id = menu_items.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.storefront_enabled, 1) = 1
        )
      )
    `);
  }

  if (await knex.schema.hasTable('customer_reviews')) {
    await knex.raw(
      'DROP POLICY IF EXISTS public_storefront_reviews_read ON customer_reviews',
    );
    await knex.raw(`
      CREATE POLICY public_storefront_reviews_read ON customer_reviews
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM restaurants r
          WHERE r.id = customer_reviews.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.storefront_enabled, 1) = 1
        )
      )
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) === 'pg') {
    for (const [table, policy] of [
      ['restaurants', 'public_storefront_directory_read'],
      ['menu_categories', 'public_storefront_menu_categories_read'],
      ['menu_items', 'public_storefront_menu_items_read'],
      ['customer_reviews', 'public_storefront_reviews_read'],
    ]) {
      if (await knex.schema.hasTable(table)) {
        await knex.raw(`DROP POLICY IF EXISTS "${policy}" ON "${table}"`);
      }
    }
  }

  await dropColIfPresent(knex, 'orders', 'delivery_place_id');
  await dropColIfPresent(knex, 'orders', 'delivery_lng');
  await dropColIfPresent(knex, 'orders', 'delivery_lat');
  await dropColIfPresent(knex, 'orders', 'customer_email');
}
