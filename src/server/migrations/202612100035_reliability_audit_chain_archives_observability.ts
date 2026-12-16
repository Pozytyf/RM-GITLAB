import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * Adds reliability retry queues (FNE, encrypted email queue, WhatsApp retry fields),
 * subscription grace/expiration timestamps, tamper-evident audit hash-chaining,
 * signed SYSCOHADA+FNE accounting archives, and scheduled cron execution tracking.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('fne_invoices')) {
    const hasRetryCount = await knex.schema.hasColumn('fne_invoices', 'retry_count');
    const hasMaxRetries = await knex.schema.hasColumn('fne_invoices', 'max_retries');
    const hasNextRetryAt = await knex.schema.hasColumn('fne_invoices', 'next_retry_at');
    const hasLastRetryAt = await knex.schema.hasColumn('fne_invoices', 'last_retry_at');
    const hasLastError = await knex.schema.hasColumn('fne_invoices', 'last_error');
    if (!hasRetryCount || !hasMaxRetries || !hasNextRetryAt || !hasLastRetryAt || !hasLastError) {
      await knex.schema.alterTable('fne_invoices', (table) => {
        if (!hasRetryCount) table.integer('retry_count').notNullable().defaultTo(0);
        if (!hasMaxRetries) table.integer('max_retries').notNullable().defaultTo(5);
        if (!hasNextRetryAt) table.string('next_retry_at').nullable();
        if (!hasLastRetryAt) table.string('last_retry_at').nullable();
        if (!hasLastError) table.text('last_error').notNullable().defaultTo('');
      });
      await knex.raw(
        'CREATE INDEX IF NOT EXISTS idx_fne_invoices_retry ON fne_invoices (status, next_retry_at)',
      );
    }
  }

  if (await knex.schema.hasTable('whatsapp_logs')) {
    const hasReservationId = await knex.schema.hasColumn('whatsapp_logs', 'reservation_id');
    const hasRetryCount = await knex.schema.hasColumn('whatsapp_logs', 'retry_count');
    const hasMaxRetries = await knex.schema.hasColumn('whatsapp_logs', 'max_retries');
    const hasNextRetryAt = await knex.schema.hasColumn('whatsapp_logs', 'next_retry_at');
    const hasLastRetryAt = await knex.schema.hasColumn('whatsapp_logs', 'last_retry_at');
    if (
      !hasReservationId ||
      !hasRetryCount ||
      !hasMaxRetries ||
      !hasNextRetryAt ||
      !hasLastRetryAt
    ) {
      await knex.schema.alterTable('whatsapp_logs', (table) => {
        if (!hasReservationId) table.string('reservation_id').nullable();
        if (!hasRetryCount) table.integer('retry_count').notNullable().defaultTo(0);
        if (!hasMaxRetries) table.integer('max_retries').notNullable().defaultTo(5);
        if (!hasNextRetryAt) table.string('next_retry_at').nullable();
        if (!hasLastRetryAt) table.string('last_retry_at').nullable();
      });
      await knex.raw(
        'CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_retry ON whatsapp_logs (status, next_retry_at)',
      );
    }
  }

  if (await knex.schema.hasTable('audit_logs')) {
    const hasScope = await knex.schema.hasColumn('audit_logs', 'chain_scope');
    const hasSeq = await knex.schema.hasColumn('audit_logs', 'chain_seq');
    const hasPrev = await knex.schema.hasColumn('audit_logs', 'prev_hash');
    const hasEntry = await knex.schema.hasColumn('audit_logs', 'entry_hash');
    const hasSig = await knex.schema.hasColumn('audit_logs', 'signature_hmac');
    if (!hasScope || !hasSeq || !hasPrev || !hasEntry || !hasSig) {
      await knex.schema.alterTable('audit_logs', (table) => {
        if (!hasScope) table.string('chain_scope').nullable();
        if (!hasSeq) table.integer('chain_seq').nullable();
        if (!hasPrev) table.string('prev_hash').nullable();
        if (!hasEntry) table.string('entry_hash').nullable();
        if (!hasSig) table.string('signature_hmac').nullable();
      });
      await knex.raw(
        'CREATE INDEX IF NOT EXISTS idx_audit_logs_chain ON audit_logs (chain_scope, chain_seq)',
      );
    }
  }

  if (await knex.schema.hasTable('subscriptions')) {
    const hasPastDueSince = await knex.schema.hasColumn('subscriptions', 'past_due_since');
    const hasExpiredAt = await knex.schema.hasColumn('subscriptions', 'expired_at');
    if (!hasPastDueSince || !hasExpiredAt) {
      await knex.schema.alterTable('subscriptions', (table) => {
        if (!hasPastDueSince) table.string('past_due_since').nullable();
        if (!hasExpiredAt) table.string('expired_at').nullable();
      });
    }
  }

  if (!(await knex.schema.hasTable('audit_chain_heads'))) {
    await knex.schema.createTable('audit_chain_heads', (table) => {
      table.string('chain_scope').primary();
      table.string('restaurant_id').nullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.integer('last_seq').notNullable().defaultTo(0);
      table.string('last_hash').notNullable().defaultTo('GENESIS');
      table.string('updated_at').notNullable();
      table.index(['restaurant_id'], 'idx_audit_chain_heads_restaurant');
    });
  }

  if (!(await knex.schema.hasTable('email_retry_queue'))) {
    await knex.schema.createTable('email_retry_queue', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').nullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('notification_id').nullable().references('id').inTable('notifications').onDelete('SET NULL');
      table.string('job_type').notNullable();
      table.string('recipient_email').notNullable();
      table.string('subject').notNullable();
      table.text('payload_encrypted').notNullable();
      table.string('status').notNullable().defaultTo('PENDING');
      table.integer('retry_count').notNullable().defaultTo(0);
      table.integer('max_retries').notNullable().defaultTo(5);
      table.string('next_retry_at').nullable();
      table.string('last_retry_at').nullable();
      table.text('last_error').notNullable().defaultTo('');
      table.string('sent_at').nullable();
      table.string('created_at').notNullable();
      table.string('updated_at').notNullable();
      table.index(['status', 'next_retry_at'], 'idx_email_retry_queue_due');
      table.index(['restaurant_id', 'created_at'], 'idx_email_retry_queue_restaurant');
    });
  }

  if (!(await knex.schema.hasTable('accounting_archives'))) {
    await knex.schema.createTable('accounting_archives', (table) => {
      table.string('id').primary();
      table.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      table.string('period_month').notNullable();
      table.string('period_start').notNullable();
      table.string('period_end').notNullable();
      table.integer('entry_count').notNullable().defaultTo(0);
      table.integer('fne_count').notNullable().defaultTo(0);
      table.integer('total_debit_xof').notNullable().defaultTo(0);
      table.integer('total_credit_xof').notNullable().defaultTo(0);
      table.integer('total_fne_ttc_xof').notNullable().defaultTo(0);
      table.string('prev_archive_hash').notNullable().defaultTo('GENESIS');
      table.string('payload_hash').notNullable();
      table.string('archive_hash').notNullable();
      table.string('signature_hmac').notNullable();
      table.text('snapshot_json').notNullable();
      table.string('created_by_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      table.string('trigger_mode').notNullable().defaultTo('MANUAL');
      table.string('created_at').notNullable();
      table.unique(['restaurant_id', 'period_month'], 'uq_accounting_archives_period');
      table.index(['restaurant_id', 'created_at'], 'idx_accounting_archives_created');
    });
  }

  if (!(await knex.schema.hasTable('cron_job_runs'))) {
    await knex.schema.createTable('cron_job_runs', (table) => {
      table.string('id').primary();
      table.string('trigger_source').notNullable();
      table.string('status').notNullable();
      table.integer('duration_ms').notNullable().defaultTo(0);
      table.text('summary_json').notNullable().defaultTo('{}');
      table.text('error_message').notNullable().defaultTo('');
      table.string('started_at').notNullable();
      table.string('finished_at').notNullable();
      table.index(['started_at'], 'idx_cron_job_runs_started');
    });
  }

  if (getDbClientType(knex) === 'pg') {
    const strictTenantTables = ['accounting_archives'];
    for (const tbl of strictTenantTables) {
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

    const nullableTenantTables = ['audit_chain_heads', 'email_retry_queue'];
    for (const tbl of nullableTenantTables) {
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

    await knex.raw('REVOKE ALL PRIVILEGES ON TABLE "cron_job_runs" FROM PUBLIC');
    await knex.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE "cron_job_runs" FROM anon';
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE "cron_job_runs" FROM authenticated';
        END IF;
      END
      $$;
    `);
    await knex.raw('ALTER TABLE "cron_job_runs" ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE "cron_job_runs" FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS internal_runtime_access ON "cron_job_runs"');
    await knex.raw(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restomax_runtime') THEN
          EXECUTE 'CREATE POLICY internal_runtime_access ON "cron_job_runs" FOR ALL TO restomax_runtime USING (true) WITH CHECK (true)';
          EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "cron_job_runs" TO restomax_runtime';
        END IF;
      END
      $$;
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('cron_job_runs');
  await knex.schema.dropTableIfExists('accounting_archives');
  await knex.schema.dropTableIfExists('email_retry_queue');
  await knex.schema.dropTableIfExists('audit_chain_heads');

  if (await knex.schema.hasTable('subscriptions')) {
    for (const col of ['past_due_since', 'expired_at']) {
      if (await knex.schema.hasColumn('subscriptions', col)) {
        await knex.schema.alterTable('subscriptions', (table) => table.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('audit_logs')) {
    for (const col of [
      'chain_scope',
      'chain_seq',
      'prev_hash',
      'entry_hash',
      'signature_hmac',
    ]) {
      if (await knex.schema.hasColumn('audit_logs', col)) {
        await knex.schema.alterTable('audit_logs', (table) => table.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('whatsapp_logs')) {
    for (const col of [
      'reservation_id',
      'retry_count',
      'max_retries',
      'next_retry_at',
      'last_retry_at',
    ]) {
      if (await knex.schema.hasColumn('whatsapp_logs', col)) {
        await knex.schema.alterTable('whatsapp_logs', (table) => table.dropColumn(col));
      }
    }
  }

  if (await knex.schema.hasTable('fne_invoices')) {
    for (const col of [
      'retry_count',
      'max_retries',
      'next_retry_at',
      'last_retry_at',
      'last_error',
    ]) {
      if (await knex.schema.hasColumn('fne_invoices', col)) {
        await knex.schema.alterTable('fne_invoices', (table) => table.dropColumn(col));
      }
    }
  }
}
