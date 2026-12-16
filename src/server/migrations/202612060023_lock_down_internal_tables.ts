import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Internal infrastructure tables must never be exposed through the Supabase
 * Data API. The application runtime still needs them for migrations and
 * rate limiting, so access is explicitly restricted to its dedicated role.
 */
const INTERNAL_TABLES = [
  'knex_migrations',
  'knex_migrations_lock',
  'rate_limit_buckets',
] as const;

export async function up(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;

  for (const table of INTERNAL_TABLES) {
    if (!(await knex.schema.hasTable(table))) continue;

    // PUBLIC is a pseudo-role; Supabase-specific roles are optional in a
    // vanilla PostgreSQL test database, so revoke them only when present.
    await knex.raw(`REVOKE ALL PRIVILEGES ON TABLE "${table}" FROM PUBLIC`);
    await knex.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE "${table}" FROM anon';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE "${table}" FROM authenticated';
        END IF;
      END
      $$;
    `);
    await knex.raw(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS internal_runtime_access ON "${table}"`);

    await knex.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN
          EXECUTE 'CREATE POLICY internal_runtime_access ON "${table}" FOR ALL TO restomax_runtime USING (true) WITH CHECK (true)';
          EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO restomax_runtime';
        END IF;
      END
      $$;
    `);
  }
}

export async function down(_knex: Knex): Promise<void> {
  // Deliberately do not restore public access or disable RLS on internal tables.
}
