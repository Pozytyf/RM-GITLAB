import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Adds WhatsApp confirmation tracking on reservations, FNE (Facture
 * Normalisée Électronique) configuration and ledger tables, and a complete
 * double-entry SYSCOHADA accounting schema with strict PostgreSQL RLS.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('reservations')) {
    const hasWaStatus = await knex.schema.hasColumn('reservations', 'whatsapp_last_status');
    const hasWaConfirmedAt = await knex.schema.hasColumn('reservations', 'whatsapp_confirmed_at');
    const hasWaMsgId = await knex.schema.hasColumn('reservations', 'whatsapp_last_message_id');
    if (!hasWaStatus || !hasWaConfirmedAt || !hasWaMsgId) {
      await knex.schema.alterTable('reservations', (table) => {
        if (!hasWaStatus) table.string('whatsapp_last_status').notNullable().defaultTo('');
        if (!hasWaConfirmedAt) table.string('whatsapp_confirmed_at').nullable();
        if (!hasWaMsgId) table.string('whatsapp_last_message_id').nullable();
      });
    }
  }

  if (await knex.schema.hasTable('restaurants')) {
    const cols = {
      fne_enabled: await knex.schema.hasColumn('restaurants', 'fne_enabled'),
      fne_mode: await knex.schema.hasColumn('restaurants', 'fne_mode'),
      fne_ncc: await knex.schema.hasColumn('restaurants', 'fne_ncc'),
      fne_tax_regime: await knex.schema.hasColumn('restaurants', 'fne_tax_regime'),
      fne_establishment: await knex.schema.hasColumn('restaurants', 'fne_establishment'),
      fne_point_of_sale: await knex.schema.hasColumn('restaurants', 'fne_point_of_sale'),
      fne_api_url: await knex.schema.hasColumn('restaurants', 'fne_api_url'),
      fne_api_key: await knex.schema.hasColumn('restaurants', 'fne_api_key'),
    };
    if (Object.values(cols).some((v) => !v)) {
      await knex.schema.alterTable('restaurants', (table) => {
        if (!cols.fne_enabled) table.integer('fne_enabled').notNullable().defaultTo(0);
        if (!cols.fne_mode) table.string('fne_mode').notNullable().defaultTo('SANDBOX');
        if (!cols.fne_ncc) table.string('fne_ncc').notNullable().defaultTo('');
        if (!cols.fne_tax_regime) table.string('fne_tax_regime').notNullable().defaultTo('RNI');
        if (!cols.fne_establishment) table.string('fne_establishment').notNullable().defaultTo('');
        if (!cols.fne_point_of_sale) table.string('fne_point_of_sale').notNullable().defaultTo('POS-01');
        if (!cols.fne_api_url) table.string('fne_api_url').notNullable().defaultTo('');
        if (!cols.fne_api_key) table.text('fne_api_key').notNullable().defaultTo('');
      });
    }
  }

  if (await knex.schema.hasTable('restaurant_counters')) {
    const hasFneSeq = await knex.schema.hasColumn('restaurant_counters', 'fne_seq');
    const hasAccSeq = await knex.schema.hasColumn('restaurant_counters', 'acc_seq');
    if (!hasFneSeq || !hasAccSeq) {
      await knex.schema.alterTable('restaurant_counters', (table) => {
        if (!hasFneSeq) table.integer('fne_seq').notNullable().defaultTo(0);
        if (!hasAccSeq) table.integer('acc_seq').notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('fne_invoices'))) {
    await knex.schema.createTable('fne_invoices', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('fne_reference').notNullable();
      table.string('fne_token').notNullable();
      table.text('verification_url').notNullable();
      table.text('qr_payload').notNullable();
      table.string('invoice_type').notNullable().defaultTo('SALE');
      table.string('source_type').notNullable().defaultTo('MANUAL');
      table.string('source_id').nullable();
      table.string('parent_fne_id').nullable().references('id').inTable('fne_invoices').onDelete('SET NULL');
      table.string('client_type').notNullable().defaultTo('B2C');
      table.string('client_name').notNullable();
      table.string('client_company').notNullable().defaultTo('');
      table.string('client_ncc').notNullable().defaultTo('');
      table.string('client_phone').notNullable().defaultTo('');
      table.string('client_email').notNullable().defaultTo('');
      table.string('payment_method').notNullable().defaultTo('CASH');
      table.string('currency').notNullable().defaultTo('XOF');
      table.text('items_json').notNullable();
      table.integer('subtotal_ht_xof').notNullable().defaultTo(0);
      table.float('tax_rate_percent').notNullable().defaultTo(18);
      table.integer('tax_xof').notNullable().defaultTo(0);
      table.integer('other_taxes_xof').notNullable().defaultTo(0);
      table.integer('total_ttc_xof').notNullable().defaultTo(0);
      table.string('mode').notNullable().defaultTo('SANDBOX');
      table.string('status').notNullable().defaultTo('CERTIFIED');
      table.string('certified_at').notNullable();
      table.string('created_by_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      table.text('raw_response_json').notNullable().defaultTo('{}');
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'fne_reference'], 'uq_fne_invoices_restaurant_ref');
      table.index(['restaurant_id', 'created_at'], 'idx_fne_invoices_restaurant_created');
      table.index(['restaurant_id', 'source_type', 'source_id'], 'idx_fne_invoices_source');
    });
  }

  if (!(await knex.schema.hasTable('accounting_accounts'))) {
    await knex.schema.createTable('accounting_accounts', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('code').notNullable();
      table.string('label').notNullable();
      table.integer('account_class').notNullable();
      table.string('category').notNullable();
      table.string('normal_side').notNullable();
      table.integer('is_system').notNullable().defaultTo(0);
      table.integer('active').notNullable().defaultTo(1);
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'code'], 'uq_accounting_accounts_restaurant_code');
      table.index(['restaurant_id', 'account_class', 'code'], 'idx_accounting_accounts_class');
    });
  }

  if (!(await knex.schema.hasTable('accounting_entries'))) {
    await knex.schema.createTable('accounting_entries', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('entry_number').notNullable();
      table.string('entry_date').notNullable();
      table.string('journal_code').notNullable().defaultTo('OD');
      table.string('reference').notNullable().defaultTo('');
      table.string('description').notNullable();
      table.string('source_type').notNullable().defaultTo('MANUAL');
      table.string('source_id').nullable();
      table.string('status').notNullable().defaultTo('POSTED');
      table.string('reversed_entry_id').nullable();
      table.integer('total_debit_xof').notNullable().defaultTo(0);
      table.integer('total_credit_xof').notNullable().defaultTo(0);
      table.string('created_by_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'entry_number'], 'uq_accounting_entries_number');
      table.index(['restaurant_id', 'entry_date', 'journal_code'], 'idx_accounting_entries_date');
      table.index(['restaurant_id', 'source_type', 'source_id'], 'idx_accounting_entries_source');
    });
  }

  if (!(await knex.schema.hasTable('accounting_entry_lines'))) {
    await knex.schema.createTable('accounting_entry_lines', (table) => {
      table.string('id').primary();
      table.string('entry_id').notNullable().references('id').inTable('accounting_entries').onDelete('CASCADE');
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('account_id').notNullable().references('id').inTable('accounting_accounts').onDelete('RESTRICT');
      table.string('account_code').notNullable();
      table.string('account_label').notNullable();
      table.string('label').notNullable().defaultTo('');
      table.integer('debit_xof').notNullable().defaultTo(0);
      table.integer('credit_xof').notNullable().defaultTo(0);
      table.integer('line_order').notNullable().defaultTo(0);
      table.index(['restaurant_id', 'account_id'], 'idx_accounting_lines_account');
      table.index(['entry_id', 'line_order'], 'idx_accounting_lines_entry');
    });
  }

  if (getDbClientType(knex) === 'pg') {
    const tenantTables = [
      'fne_invoices',
      'accounting_accounts',
      'accounting_entries',
      'accounting_entry_lines',
    ];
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
  await knex.schema.dropTableIfExists('accounting_entry_lines');
  await knex.schema.dropTableIfExists('accounting_entries');
  await knex.schema.dropTableIfExists('accounting_accounts');
  await knex.schema.dropTableIfExists('fne_invoices');

  if (await knex.schema.hasTable('restaurant_counters')) {
    const hasFneSeq = await knex.schema.hasColumn('restaurant_counters', 'fne_seq');
    const hasAccSeq = await knex.schema.hasColumn('restaurant_counters', 'acc_seq');
    if (hasFneSeq || hasAccSeq) {
      await knex.schema.alterTable('restaurant_counters', (table) => {
        if (hasFneSeq) table.dropColumn('fne_seq');
        if (hasAccSeq) table.dropColumn('acc_seq');
      });
    }
  }

  if (await knex.schema.hasTable('restaurants')) {
    const fneCols = [
      'fne_enabled',
      'fne_mode',
      'fne_ncc',
      'fne_tax_regime',
      'fne_establishment',
      'fne_point_of_sale',
      'fne_api_url',
      'fne_api_key',
    ];
    for (const col of fneCols) {
      if (await knex.schema.hasColumn('restaurants', col)) {
        await knex.schema.alterTable('restaurants', (table) => table.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('reservations')) {
    for (const col of [
      'whatsapp_last_status',
      'whatsapp_confirmed_at',
      'whatsapp_last_message_id',
    ]) {
      if (await knex.schema.hasColumn('reservations', col)) {
        await knex.schema.alterTable('reservations', (table) => table.dropColumn(col));
      }
    }
  }
}
