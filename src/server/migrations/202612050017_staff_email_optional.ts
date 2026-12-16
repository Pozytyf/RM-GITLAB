import type { Knex } from 'knex';

/**
 * Operational restaurant staff can authenticate with their PIN and do not
 * need an email address. Keep the unique email constraint: PostgreSQL and
 * SQLite both allow multiple NULL values in a unique column.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;
  if (!(await knex.schema.hasColumn('users', 'email'))) return;

  await knex.schema.alterTable('users', (table) => {
    table.string('email').nullable().alter();
  });
}

/**
 * Intentionally does not restore NOT NULL: PIN-only staff rows may now have
 * a NULL email, and rolling back the constraint would require deleting or
 * fabricating personal data.
 */
export async function down(_knex: Knex): Promise<void> {
  // Non-destructive rollback by design.
}
