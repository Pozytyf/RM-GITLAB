import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Minimal public row access required by the public reservation directory.
 * Tenant-owned writes remain protected by the normal restaurant scope.
 */
export async function up(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;

  if (await knex.schema.hasTable('restaurants')) {
    await knex.raw('DROP POLICY IF EXISTS public_reservation_directory_read ON restaurants');
    await knex.raw(`
      CREATE POLICY public_reservation_directory_read ON restaurants
      FOR SELECT USING (
        deleted_at IS NULL
        AND status IN ('ACTIVE', 'TRIAL')
        AND COALESCE(reservation_enabled, 1) = 1
      )
    `);
  }

  if (await knex.schema.hasTable('dining_tables')) {
    await knex.raw('DROP POLICY IF EXISTS public_reservation_table_count_read ON dining_tables');
    await knex.raw(`
      CREATE POLICY public_reservation_table_count_read ON dining_tables
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM restaurants r
          WHERE r.id = dining_tables.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.reservation_enabled, 1) = 1
        )
      )
    `);
  }

  if (await knex.schema.hasTable('customer_reviews')) {
    await knex.raw('DROP POLICY IF EXISTS public_reservation_review_summary_read ON customer_reviews');
    await knex.raw(`
      CREATE POLICY public_reservation_review_summary_read ON customer_reviews
      FOR SELECT USING (
        EXISTS (
          SELECT 1 FROM restaurants r
          WHERE r.id = customer_reviews.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.reservation_enabled, 1) = 1
        )
      )
    `);
  }

  if (await knex.schema.hasTable('platform_settings')) {
    // Match PublicService's explicit allow-list. RLS policies are permissive
    // by default and combine with OR, so USING (true) would override the
    // Super-Admin-only platform_select_policy from migration 013 and expose
    // SMTP/payment secrets to every database role.
    await knex.raw('DROP POLICY IF EXISTS platform_public_settings_read ON platform_settings');
    await knex.raw(`
      CREATE POLICY platform_public_settings_read ON platform_settings
      FOR SELECT USING (
        key IN (
          'contact_email',
          'contact_phone',
          'commercial_region',
          'default_trial_days',
          'platform_currency',
          'maintenance_mode',
          'platform_announcement'
        )
      )
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;
  for (const [table, policy] of [
    ['restaurants', 'public_reservation_directory_read'],
    ['dining_tables', 'public_reservation_table_count_read'],
    ['customer_reviews', 'public_reservation_review_summary_read'],
    ['platform_settings', 'platform_public_settings_read'],
  ]) {
    if (await knex.schema.hasTable(table)) {
      await knex.raw(`DROP POLICY IF EXISTS "${policy}" ON "${table}"`);
    }
  }
}
