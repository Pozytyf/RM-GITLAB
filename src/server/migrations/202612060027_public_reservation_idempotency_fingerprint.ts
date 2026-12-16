import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if ((await knex.schema.hasTable('reservations')) && !(await knex.schema.hasColumn('reservations', 'idempotency_fingerprint'))) {
    await knex.schema.alterTable('reservations', (table) => {
      table.string('idempotency_fingerprint', 64).nullable();
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if ((await knex.schema.hasTable('reservations')) && (await knex.schema.hasColumn('reservations', 'idempotency_fingerprint'))) {
    await knex.schema.alterTable('reservations', (table) => {
      table.dropColumn('idempotency_fingerprint');
    });
  }
}
