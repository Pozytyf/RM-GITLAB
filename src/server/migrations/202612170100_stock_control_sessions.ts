import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Ajoute les sessions de contrôle de stock cuisine (`stock_control_sessions` & `stock_control_session_lines`)
 * ainsi que la référence optionnelle `control_session_id` sur `stock_movements`.
 *
 * Permet d'ouvrir une session journalière/service, d'importer des éléments du stock brut (`RAW_BULK`)
 * vers le stock contrôlé (`CONTROLLED`), de suivre en temps réel les déductions (y compris fractionnaires
 * comme 0.5 demi-poulet / 1 poulet entier) et de réattribuer automatiquement les quantités restantes au
 * stock global brut lors de la clôture en fin de journée.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('stock_control_sessions'))) {
    await knex.schema.createTable('stock_control_sessions', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('session_number').notNullable();
      table.string('status').notNullable().defaultTo('OPEN'); // OPEN | CLOSED
      table.string('opened_by_user_id').nullable();
      table.string('opened_by_name').notNullable().defaultTo('');
      table.string('opened_at').notNullable();
      table.string('closed_by_user_id').nullable();
      table.string('closed_by_name').notNullable().defaultTo('');
      table.string('closed_at').nullable();
      table.text('notes').notNullable().defaultTo('');
      table.integer('prep_estimate_xof').notNullable().defaultTo(0);
      table.index(['restaurant_id', 'opened_at'], 'idx_stock_control_sessions_rid_opened');
    });

    await knex.raw(
      "CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_control_sessions_open ON stock_control_sessions (restaurant_id) WHERE status = 'OPEN'",
    );
  }

  if (!(await knex.schema.hasTable('stock_control_session_lines'))) {
    await knex.schema.createTable('stock_control_session_lines', (table) => {
      table.string('id').primary();
      table
        .string('session_id')
        .notNullable()
        .references('id')
        .inTable('stock_control_sessions')
        .onDelete('CASCADE');
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('raw_stock_id').notNullable();
      table.string('raw_stock_name').notNullable();
      table.string('raw_stock_unit').notNullable().defaultTo('');
      table.string('controlled_stock_id').notNullable();
      table.string('controlled_stock_name').notNullable();
      table.string('controlled_stock_unit').notNullable().defaultTo('');
      table.integer('unit_cost_xof').notNullable().defaultTo(0);
      table.float('opening_controlled_qty').notNullable().defaultTo(0);
      table.float('imported_qty').notNullable().defaultTo(0);
      table.float('returned_qty').notNullable().defaultTo(0);
      table.float('consumed_qty').notNullable().defaultTo(0);
      table.float('remaining_at_close_qty').nullable();
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.unique(['session_id', 'controlled_stock_id'], 'uq_scs_line_session_controlled');
      table.index(['restaurant_id', 'session_id'], 'idx_scs_lines_rid_session');
    });
  }

  if (await knex.schema.hasTable('stock_movements')) {
    const hasControlSessionCol = await knex.schema.hasColumn(
      'stock_movements',
      'control_session_id',
    );
    if (!hasControlSessionCol) {
      await knex.schema.alterTable('stock_movements', (table) => {
        table.string('control_session_id').nullable();
      });
    }
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS idx_stock_movements_control_session ON stock_movements (restaurant_id, control_session_id)',
    );
  }

  if (getDbClientType(knex) === 'pg') {
    const tenantTables = ['stock_control_sessions', 'stock_control_session_lines'];
    for (const tbl of tenantTables) {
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
  await knex.raw('DROP INDEX IF EXISTS idx_stock_movements_control_session');
  if (await knex.schema.hasTable('stock_movements')) {
    const hasCol = await knex.schema.hasColumn('stock_movements', 'control_session_id');
    if (hasCol) {
      await knex.schema.alterTable('stock_movements', (table) => {
        table.dropColumn('control_session_id');
      });
    }
  }

  await knex.raw('DROP INDEX IF EXISTS uq_stock_control_sessions_open');
  await knex.schema.dropTableIfExists('stock_control_session_lines');
  await knex.schema.dropTableIfExists('stock_control_sessions');
}
