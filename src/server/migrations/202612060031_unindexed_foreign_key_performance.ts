import type { Knex } from 'knex';

/**
 * Add narrow indexes for foreign-key columns identified by the Supabase
 * database advisor. These indexes reduce parent-row delete/update scans and
 * support common joins without changing row visibility or business data.
 *
 * Guard each index so the migration remains safe across supported schema
 * variants and can be replayed on partially provisioned environments.
 */
const FOREIGN_KEY_INDEXES: Array<[string, string, string]> = [
  ['dining_tables', 'space_id', 'idx_dining_tables_space_id_fk'],
  ['expenses', 'purchase_order_id', 'idx_expenses_purchase_order_id_fk'],
  ['inventory_count_lines', 'stock_id', 'idx_inventory_count_lines_stock_id_fk'],
  ['loyalty_transactions', 'customer_id', 'idx_loyalty_transactions_customer_id_fk'],
  ['loyalty_transactions', 'order_id', 'idx_loyalty_transactions_order_id_fk'],
  ['menu_item_stock_adjustments', 'created_by_user_id', 'idx_menu_item_stock_adjustments_created_by_fk'],
  ['menu_item_stock_adjustments', 'menu_item_id', 'idx_menu_item_stock_adjustments_menu_item_id_fk'],
  ['menu_item_stock_movements', 'menu_item_id', 'idx_menu_item_stock_movements_menu_item_id_fk'],
  ['menu_item_stock_movements', 'order_id', 'idx_menu_item_stock_movements_order_id_fk'],
  ['payment_refunds', 'created_by_user_id', 'idx_payment_refunds_created_by_fk'],
  ['payment_refunds', 'order_id', 'idx_payment_refunds_order_id_fk'],
  ['payment_refunds', 'payment_id', 'idx_payment_refunds_payment_id_fk'],
  ['qr_order_additions', 'order_id', 'idx_qr_order_additions_order_id_fk'],
  ['qr_order_additions', 'session_id', 'idx_qr_order_additions_session_id_fk'],
  ['staff_shifts', 'user_id', 'idx_staff_shifts_user_id_fk'],
  ['staff_time_clocks', 'user_id', 'idx_staff_time_clocks_user_id_fk'],
  ['table_calls', 'table_id', 'idx_table_calls_table_id_fk'],
];

export async function up(knex: Knex): Promise<void> {
  for (const [table, column, index] of FOREIGN_KEY_INDEXES) {
    if (!(await knex.schema.hasTable(table))) continue;
    if (!(await knex.schema.hasColumn(table, column))) continue;
    await knex.raw(`CREATE INDEX IF NOT EXISTS "${index}" ON "${table}" ("${column}")`);
  }

  // Session expiry is checked on every QR order request. This index also
  // supports a future bounded-retention cleanup without scanning the table.
  if (
    (await knex.schema.hasTable('qr_table_sessions')) &&
    (await knex.schema.hasColumn('qr_table_sessions', 'expires_at'))
  ) {
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS idx_qr_table_sessions_expires_at ON qr_table_sessions (expires_at)',
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_qr_table_sessions_expires_at');
  for (const [, , index] of [...FOREIGN_KEY_INDEXES].reverse()) {
    await knex.raw(`DROP INDEX IF EXISTS "${index}"`);
  }
}
