import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Adds integrated management workspace schema:
 * - Multi-wallet Treasury (`treasury_accounts`, `treasury_movements`)
 * - Suppliers directory & payables (`suppliers`, `supplier_payments`, PO links)
 * - Structured Expenses metadata (payment wallet, fixed/variable, supplier link)
 * - Staff compensation & Payroll runs (`payroll_entries`, member salary/rate fields)
 * - Customer credits / ardoise (`customer_credit_transactions`, credit limit & balance)
 * - Restaurant financial governance parameters (`auto_accounting_sync`, tolerances, etc.)
 * Includes strict PostgreSQL Row-Level Security (RLS) policies on all tenant tables.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('treasury_accounts'))) {
    await knex.schema.createTable('treasury_accounts', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('code').notNullable();
      table.string('label').notNullable();
      table.string('account_type').notNullable().defaultTo('CASH');
      table.string('syscohada_code').notNullable().defaultTo('571');
      table.integer('balance_xof').notNullable().defaultTo(0);
      table.integer('is_default').notNullable().defaultTo(0);
      table.integer('active').notNullable().defaultTo(1);
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.unique(['restaurant_id', 'code'], 'uq_treasury_accounts_rest_code');
      table.index(['restaurant_id', 'account_type'], 'idx_treasury_accounts_type');
    });
  }

  if (!(await knex.schema.hasTable('treasury_movements'))) {
    await knex.schema.createTable('treasury_movements', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table
        .string('treasury_account_id')
        .notNullable()
        .references('id')
        .inTable('treasury_accounts')
        .onDelete('CASCADE');
      table.string('direction').notNullable(); // IN | OUT
      table.integer('amount_xof').notNullable();
      table.string('category').notNullable().defaultTo('MANUAL');
      table.string('label').notNullable();
      table.string('reference').notNullable().defaultTo('');
      table.string('source_type').notNullable().defaultTo('MANUAL');
      table.string('source_id').nullable();
      table.string('transfer_pair_id').nullable();
      table.string('created_by_user_id').nullable();
      table.string('movement_date').notNullable();
      table.string('created_at').notNullable();
      table.index(['restaurant_id', 'movement_date'], 'idx_treasury_movements_date');
      table.index(['treasury_account_id', 'created_at'], 'idx_treasury_movements_account');
    });

    await knex.raw(
      "CREATE UNIQUE INDEX IF NOT EXISTS uq_treasury_movements_source ON treasury_movements (restaurant_id, source_type, source_id, direction) WHERE source_id IS NOT NULL AND source_type <> 'MANUAL'",
    );
  }

  if (!(await knex.schema.hasTable('suppliers'))) {
    await knex.schema.createTable('suppliers', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('name').notNullable();
      table.string('contact_name').notNullable().defaultTo('');
      table.string('phone').notNullable().defaultTo('');
      table.string('email').notNullable().defaultTo('');
      table.string('address').notNullable().defaultTo('');
      table.string('tax_id').notNullable().defaultTo('');
      table.string('category').notNullable().defaultTo('ALIMENTAIRE');
      table.integer('payment_terms_days').notNullable().defaultTo(15);
      table.text('notes').notNullable().defaultTo('');
      table.integer('active').notNullable().defaultTo(1);
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.index(['restaurant_id', 'name'], 'idx_suppliers_restaurant_name');
    });
  }

  if (await knex.schema.hasTable('purchase_orders')) {
    const poCols = {
      supplier_id: await knex.schema.hasColumn('purchase_orders', 'supplier_id'),
      paid_amount_xof: await knex.schema.hasColumn('purchase_orders', 'paid_amount_xof'),
      payment_status: await knex.schema.hasColumn('purchase_orders', 'payment_status'),
      due_date: await knex.schema.hasColumn('purchase_orders', 'due_date'),
    };
    if (Object.values(poCols).some((v) => !v)) {
      await knex.schema.alterTable('purchase_orders', (table) => {
        if (!poCols.supplier_id) table.string('supplier_id').nullable();
        if (!poCols.paid_amount_xof) table.integer('paid_amount_xof').notNullable().defaultTo(0);
        if (!poCols.payment_status) table.string('payment_status').notNullable().defaultTo('UNPAID');
        if (!poCols.due_date) table.string('due_date').nullable();
      });
    }
  }

  if (!(await knex.schema.hasTable('supplier_payments'))) {
    await knex.schema.createTable('supplier_payments', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('supplier_id').nullable();
      table.string('purchase_order_id').nullable();
      table.string('supplier_name').notNullable();
      table.string('treasury_account_id').nullable();
      table.string('payment_method').notNullable().defaultTo('CASH');
      table.integer('amount_xof').notNullable();
      table.string('reference').notNullable().defaultTo('');
      table.text('notes').notNullable().defaultTo('');
      table.string('paid_at').notNullable();
      table.string('created_by_user_id').nullable();
      table.string('created_at').notNullable();
      table.index(['restaurant_id', 'paid_at'], 'idx_supplier_payments_date');
    });
  }

  if (await knex.schema.hasTable('expenses')) {
    const expCols = {
      treasury_account_id: await knex.schema.hasColumn('expenses', 'treasury_account_id'),
      payment_method: await knex.schema.hasColumn('expenses', 'payment_method'),
      supplier_id: await knex.schema.hasColumn('expenses', 'supplier_id'),
      charge_type: await knex.schema.hasColumn('expenses', 'charge_type'),
      status: await knex.schema.hasColumn('expenses', 'status'),
      reference: await knex.schema.hasColumn('expenses', 'reference'),
      notes: await knex.schema.hasColumn('expenses', 'notes'),
    };
    if (Object.values(expCols).some((v) => !v)) {
      await knex.schema.alterTable('expenses', (table) => {
        if (!expCols.treasury_account_id) table.string('treasury_account_id').nullable();
        if (!expCols.payment_method) table.string('payment_method').notNullable().defaultTo('CASH');
        if (!expCols.supplier_id) table.string('supplier_id').nullable();
        if (!expCols.charge_type) table.string('charge_type').notNullable().defaultTo('VARIABLE');
        if (!expCols.status) table.string('status').notNullable().defaultTo('PAID');
        if (!expCols.reference) table.string('reference').notNullable().defaultTo('');
        if (!expCols.notes) table.text('notes').notNullable().defaultTo('');
      });
    }
  }

  if (await knex.schema.hasTable('restaurant_members')) {
    const memberCols = {
      employment_type: await knex.schema.hasColumn('restaurant_members', 'employment_type'),
      base_salary_xof: await knex.schema.hasColumn('restaurant_members', 'base_salary_xof'),
      hourly_rate_xof: await knex.schema.hasColumn('restaurant_members', 'hourly_rate_xof'),
      default_bonus_xof: await knex.schema.hasColumn('restaurant_members', 'default_bonus_xof'),
    };
    if (Object.values(memberCols).some((v) => !v)) {
      await knex.schema.alterTable('restaurant_members', (table) => {
        if (!memberCols.employment_type) table.string('employment_type').notNullable().defaultTo('SALARIED');
        if (!memberCols.base_salary_xof) table.integer('base_salary_xof').notNullable().defaultTo(0);
        if (!memberCols.hourly_rate_xof) table.integer('hourly_rate_xof').notNullable().defaultTo(0);
        if (!memberCols.default_bonus_xof) table.integer('default_bonus_xof').notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('payroll_entries'))) {
    await knex.schema.createTable('payroll_entries', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table.string('member_id').nullable();
      table.string('user_id').notNullable();
      table.string('staff_name').notNullable();
      table.string('role').notNullable().defaultTo('WAITER');
      table.string('period_month').notNullable(); // YYYY-MM
      table.float('worked_hours').notNullable().defaultTo(0);
      table.integer('base_amount_xof').notNullable().defaultTo(0);
      table.integer('hours_amount_xof').notNullable().defaultTo(0);
      table.integer('bonus_xof').notNullable().defaultTo(0);
      table.integer('advance_deduction_xof').notNullable().defaultTo(0);
      table.integer('other_deduction_xof').notNullable().defaultTo(0);
      table.integer('net_amount_xof').notNullable().defaultTo(0);
      table.string('status').notNullable().defaultTo('DRAFT'); // DRAFT | APPROVED | PAID
      table.string('treasury_account_id').nullable();
      table.string('payment_method').notNullable().defaultTo('CASH');
      table.string('paid_at').nullable();
      table.text('notes').notNullable().defaultTo('');
      table.string('created_by_user_id').nullable();
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.unique(['restaurant_id', 'user_id', 'period_month'], 'uq_payroll_rest_user_month');
      table.index(['restaurant_id', 'period_month'], 'idx_payroll_period');
    });
  }

  if (await knex.schema.hasTable('customers')) {
    const hasLimit = await knex.schema.hasColumn('customers', 'credit_limit_xof');
    const hasBalance = await knex.schema.hasColumn('customers', 'credit_balance_xof');
    if (!hasLimit || !hasBalance) {
      await knex.schema.alterTable('customers', (table) => {
        if (!hasLimit) table.integer('credit_limit_xof').notNullable().defaultTo(50000);
        if (!hasBalance) table.integer('credit_balance_xof').notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('customer_credit_transactions'))) {
    await knex.schema.createTable('customer_credit_transactions', (table) => {
      table.string('id').primary();
      table
        .string('restaurant_id')
        .notNullable()
        .references('id')
        .inTable('restaurants')
        .onDelete('CASCADE');
      table
        .string('customer_id')
        .notNullable()
        .references('id')
        .inTable('customers')
        .onDelete('CASCADE');
      table.string('order_id').nullable();
      table.string('tx_type').notNullable(); // CHARGE | REPAYMENT | ADJUSTMENT
      table.integer('amount_xof').notNullable();
      table.integer('balance_after_xof').notNullable().defaultTo(0);
      table.string('treasury_account_id').nullable();
      table.string('payment_method').notNullable().defaultTo('CASH');
      table.string('reference').notNullable().defaultTo('');
      table.text('notes').notNullable().defaultTo('');
      table.string('created_by_user_id').nullable();
      table.string('created_at').notNullable();
      table.index(['restaurant_id', 'customer_id', 'created_at'], 'idx_customer_credit_tx');
    });
  }

  if (await knex.schema.hasTable('restaurants')) {
    const restCols = {
      auto_accounting_sync: await knex.schema.hasColumn('restaurants', 'auto_accounting_sync'),
      cash_variance_tolerance_xof: await knex.schema.hasColumn('restaurants', 'cash_variance_tolerance_xof'),
      default_customer_credit_limit_xof: await knex.schema.hasColumn('restaurants', 'default_customer_credit_limit_xof'),
      default_supplier_terms_days: await knex.schema.hasColumn('restaurants', 'default_supplier_terms_days'),
      payroll_overtime_multiplier: await knex.schema.hasColumn('restaurants', 'payroll_overtime_multiplier'),
      fiscal_year_start_month: await knex.schema.hasColumn('restaurants', 'fiscal_year_start_month'),
    };
    if (Object.values(restCols).some((v) => !v)) {
      await knex.schema.alterTable('restaurants', (table) => {
        if (!restCols.auto_accounting_sync) table.integer('auto_accounting_sync').notNullable().defaultTo(1);
        if (!restCols.cash_variance_tolerance_xof) table.integer('cash_variance_tolerance_xof').notNullable().defaultTo(1000);
        if (!restCols.default_customer_credit_limit_xof) table.integer('default_customer_credit_limit_xof').notNullable().defaultTo(50000);
        if (!restCols.default_supplier_terms_days) table.integer('default_supplier_terms_days').notNullable().defaultTo(15);
        if (!restCols.payroll_overtime_multiplier) table.float('payroll_overtime_multiplier').notNullable().defaultTo(1.25);
        if (!restCols.fiscal_year_start_month) table.integer('fiscal_year_start_month').notNullable().defaultTo(1);
      });
    }
  }

  if (getDbClientType(knex) === 'pg') {
    const tenantTables = [
      'treasury_accounts',
      'treasury_movements',
      'suppliers',
      'supplier_payments',
      'payroll_entries',
      'customer_credit_transactions',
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
  await knex.schema.dropTableIfExists('customer_credit_transactions');
  await knex.schema.dropTableIfExists('payroll_entries');
  await knex.schema.dropTableIfExists('supplier_payments');
  await knex.schema.dropTableIfExists('suppliers');
  await knex.raw('DROP INDEX IF EXISTS uq_treasury_movements_source');
  await knex.schema.dropTableIfExists('treasury_movements');
  await knex.schema.dropTableIfExists('treasury_accounts');

  if (await knex.schema.hasTable('purchase_orders')) {
    for (const col of ['supplier_id', 'paid_amount_xof', 'payment_status', 'due_date']) {
      if (await knex.schema.hasColumn('purchase_orders', col)) {
        await knex.schema.alterTable('purchase_orders', (t) => t.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('expenses')) {
    for (const col of [
      'treasury_account_id',
      'payment_method',
      'supplier_id',
      'charge_type',
      'status',
      'reference',
      'notes',
    ]) {
      if (await knex.schema.hasColumn('expenses', col)) {
        await knex.schema.alterTable('expenses', (t) => t.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('restaurant_members')) {
    for (const col of [
      'employment_type',
      'base_salary_xof',
      'hourly_rate_xof',
      'default_bonus_xof',
    ]) {
      if (await knex.schema.hasColumn('restaurant_members', col)) {
        await knex.schema.alterTable('restaurant_members', (t) => t.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('customers')) {
    for (const col of ['credit_limit_xof', 'credit_balance_xof']) {
      if (await knex.schema.hasColumn('customers', col)) {
        await knex.schema.alterTable('customers', (t) => t.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('restaurants')) {
    for (const col of [
      'auto_accounting_sync',
      'cash_variance_tolerance_xof',
      'default_customer_credit_limit_xof',
      'default_supplier_terms_days',
      'payroll_overtime_multiplier',
      'fiscal_year_start_month',
    ]) {
      if (await knex.schema.hasColumn('restaurants', col)) {
        await knex.schema.alterTable('restaurants', (t) => t.dropColumn(col));
      }
    }
  }
}
