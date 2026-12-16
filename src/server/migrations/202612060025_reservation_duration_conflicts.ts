import type { Knex } from 'knex';

/**
 * Reservations occupy an assigned table for a bounded interval. A default
 * two-hour duration preserves existing behaviour while allowing the API to
 * record explicit durations for future bookings.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('reservations'))) return;

  if (!(await knex.schema.hasColumn('reservations', 'duration_minutes'))) {
    await knex.schema.alterTable('reservations', (table) => {
      table.integer('duration_minutes').notNullable().defaultTo(120);
    });
  }

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_reservations_table_slot ON reservations (restaurant_id, table_id, status, reserved_at)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_reservations_table_slot');
  if (
    (await knex.schema.hasTable('reservations')) &&
    (await knex.schema.hasColumn('reservations', 'duration_minutes'))
  ) {
    await knex.schema.alterTable('reservations', (table) => {
      table.dropColumn('duration_minutes');
    });
  }
}
