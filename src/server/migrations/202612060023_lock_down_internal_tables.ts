import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Internal infrastructure tables remain protected with PostgreSQL Row-Level
 * Security enabled while staying accessible to the connecting application role
 * for migrations and rate limiting.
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

    await knex.raw(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS internal_table_access ON "${table}"`);
    await knex.raw(
      `CREATE POLICY internal_table_access ON "${table}" FOR ALL USING (true) WITH CHECK (true)`,
    );
  }
}

export async function down(_knex: Knex): Promise<void> {
  // Deliberately do not disable RLS on internal tables.
}
