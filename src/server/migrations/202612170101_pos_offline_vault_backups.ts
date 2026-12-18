import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Stores only opaque, client-encrypted POS vault backups.
 * Neither this table nor its API ever receives a passphrase or recovery code.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('pos_offline_vault_backups'))) {
    await knex.schema.createTable('pos_offline_vault_backups', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      table.integer('chunk_count').notNullable();
      table.integer('total_bytes').notNullable();
      table.string('sha256', 64).notNullable();
      table.string('status', 16).notNullable().defaultTo('UPLOADING');
      table.string('created_at').notNullable();
      table.string('completed_at').nullable();
      table.index(['restaurant_id', 'user_id', 'status', 'completed_at'], 'idx_pos_vault_backup_scope');
    });
  }

  if (!(await knex.schema.hasTable('pos_offline_vault_backup_chunks'))) {
    await knex.schema.createTable('pos_offline_vault_backup_chunks', (table) => {
      table.string('id').primary();
      table.string('backup_id').notNullable()
        .references('id').inTable('pos_offline_vault_backups').onDelete('CASCADE');
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      table.integer('chunk_index').notNullable();
      table.text('payload').notNullable();
      table.integer('byte_length').notNullable();
      table.unique(['backup_id', 'chunk_index'], 'uq_pos_vault_backup_chunk');
      table.index(['restaurant_id', 'user_id', 'backup_id'], 'idx_pos_vault_chunk_scope');
    });
  }

  await knex.raw("CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_vault_one_ready_backup ON pos_offline_vault_backups (restaurant_id, user_id) WHERE status = 'READY'");

  if (getDbClientType(knex) === 'pg') {
    for (const tbl of ['pos_offline_vault_backups', 'pos_offline_vault_backup_chunks']) {
      await knex.raw(`ALTER TABLE "${tbl}" ENABLE ROW LEVEL SECURITY`);
      await knex.raw(`ALTER TABLE "${tbl}" FORCE ROW LEVEL SECURITY`);
      await knex.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${tbl}"`);
      await knex.raw(`
        CREATE POLICY tenant_isolation_policy ON "${tbl}"
        USING (
          app_bypass_rls()
          OR app_is_super_admin()
          OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
        )
        WITH CHECK (
          app_bypass_rls()
          OR app_is_super_admin()
          OR (app_current_tenant_id() IS NOT NULL AND restaurant_id = app_current_tenant_id())
        )
      `);
      await knex.raw(
        `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${tbl}" TO restomax_runtime; END IF; END $$`,
      );
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS uq_pos_vault_one_ready_backup');
  await knex.schema.dropTableIfExists('pos_offline_vault_backup_chunks');
  await knex.schema.dropTableIfExists('pos_offline_vault_backups');
}
