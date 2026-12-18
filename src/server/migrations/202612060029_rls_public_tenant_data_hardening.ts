import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Keeps the public reservation directory allow-listed projections readable via
 * RLS while pinning RLS helper search_path to pg_catalog.
 */
export async function up(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;

  for (const [table, policy] of [
    ['restaurants', 'public_reservation_directory_read'],
    ['dining_tables', 'public_reservation_table_count_read'],
  ]) {
    if (!(await knex.schema.hasTable(table))) continue;
    await knex.raw(`DROP POLICY IF EXISTS "${policy}" ON "${table}"`);
  }

  if (await knex.schema.hasTable('restaurants')) {
    await knex.raw(`
      CREATE POLICY public_reservation_directory_read ON public.restaurants
      FOR SELECT
      USING (
        deleted_at IS NULL
        AND status IN ('ACTIVE', 'TRIAL')
        AND COALESCE(reservation_enabled, 1) = 1
      )
    `);
  }

  if (await knex.schema.hasTable('dining_tables')) {
    await knex.raw(`
      CREATE POLICY public_reservation_table_count_read ON public.dining_tables
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.restaurants r
          WHERE r.id = dining_tables.restaurant_id
            AND r.deleted_at IS NULL
            AND r.status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(r.reservation_enabled, 1) = 1
        )
      )
    `);
  }

  // These helpers read only PostgreSQL GUCs. Pin their search path to the
  // system catalog so a caller-controlled search_path cannot shadow objects.
  await knex.raw(`
    DO $$
    BEGIN
      IF to_regprocedure('public.app_current_tenant_id()') IS NOT NULL THEN
        EXECUTE 'ALTER FUNCTION public.app_current_tenant_id() SET search_path = pg_catalog';
      END IF;
      IF to_regprocedure('public.app_bypass_rls()') IS NOT NULL THEN
        EXECUTE 'ALTER FUNCTION public.app_bypass_rls() SET search_path = pg_catalog';
      END IF;
      IF to_regprocedure('public.app_is_super_admin()') IS NOT NULL THEN
        EXECUTE 'ALTER FUNCTION public.app_is_super_admin() SET search_path = pg_catalog';
      END IF;
    END
    $$;
  `);
}

export async function down(_knex: Knex): Promise<void> {
  // Intentionally irreversible: rollback must never restore public access to
  // tenant tables that contain private integration credentials.
}
