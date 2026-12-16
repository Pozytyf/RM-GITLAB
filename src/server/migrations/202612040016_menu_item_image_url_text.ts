import type { Knex } from 'knex';

/**
 * Menu photos may be stored as optimized data URLs by the catalog editor.
 * The original VARCHAR(255) limit rejected those payloads in PostgreSQL.
 * TEXT preserves existing values and supports the payload size accepted by
 * the API without truncation.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasColumn('menu_items', 'image_url')) {
    await knex.schema.alterTable('menu_items', (table) => {
      table.text('image_url').alter();
    });
  }
}

/**
 * Intentionally keep image_url as TEXT on rollback: narrowing it back to
 * VARCHAR(255) could truncate or reject images saved after this migration.
 */
export async function down(_knex: Knex): Promise<void> {
  // Non-destructive rollback: retain the wider column type.
}
