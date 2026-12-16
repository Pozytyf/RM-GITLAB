import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * The public reservation directory is served by the trusted application
 * runtime, not by direct Supabase Data API reads. Keep the directory's
 * allow-listed projections available to that runtime while denying direct
 * anon/authenticated reads of tenant tables containing payment and messaging
 * credentials.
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

  await knex.raw('REVOKE ALL PRIVILEGES ON TABLE public.restaurants FROM PUBLIC');
  await knex.raw('REVOKE ALL PRIVILEGES ON TABLE public.dining_tables FROM PUBLIC');

  await knex.raw(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.restaurants FROM anon';
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.dining_tables FROM anon';
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.restaurants FROM authenticated';
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.dining_tables FROM authenticated';
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN
        EXECUTE $policy$
          CREATE POLICY public_reservation_directory_read ON public.restaurants
          FOR SELECT TO restomax_runtime
          USING (
            deleted_at IS NULL
            AND status IN ('ACTIVE', 'TRIAL')
            AND COALESCE(reservation_enabled, 1) = 1
          )
        $policy$;
        EXECUTE $policy$
          CREATE POLICY public_reservation_table_count_read ON public.dining_tables
          FOR SELECT TO restomax_runtime
          USING (
            EXISTS (
              SELECT 1 FROM public.restaurants r
              WHERE r.id = dining_tables.restaurant_id
                AND r.deleted_at IS NULL
                AND r.status IN ('ACTIVE', 'TRIAL')
                AND COALESCE(r.reservation_enabled, 1) = 1
            )
          )
        $policy$;
      END IF;
    END
    $$;
  `);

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
