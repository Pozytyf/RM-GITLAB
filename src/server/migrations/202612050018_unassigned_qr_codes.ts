import type { Knex } from 'knex';

/**
 * QR codes can be generated before the restaurant has created its tables.
 * Their public menu remains viewable, but checkout is blocked until assignment.
 */
export async function up(knex: Knex): Promise<void> {
  for (const tableName of ['qr_codes', 'qr_table_sessions']) {
    if (!(await knex.schema.hasTable(tableName))) continue;
    if (!(await knex.schema.hasColumn(tableName, 'table_id'))) continue;
    await knex.schema.alterTable(tableName, (table) => {
      table.string('table_id').nullable().alter();
    });
  }
}

export async function down(_knex: Knex): Promise<void> {
  // Keep nullable references: standalone QR records and sessions may exist.
}
