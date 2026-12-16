import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

async function addColIfMissing(
  knex: Knex,
  tableName: string,
  columnName: string,
  cb: (t: Knex.CreateTableBuilder) => void,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (!(await knex.schema.hasColumn(tableName, columnName))) {
    await knex.schema.alterTable(tableName, cb);
  }
}

async function dropColIfPresent(
  knex: Knex,
  tableName: string,
  columnName: string,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (await knex.schema.hasColumn(tableName, columnName)) {
    await knex.schema.alterTable(tableName, (t) => {
      t.dropColumn(columnName);
    });
  }
}

export async function up(knex: Knex): Promise<void> {
  await addColIfMissing(knex, 'payments', 'currency', (t) => {
    t.string('currency').notNullable().defaultTo('XOF');
  });
  await addColIfMissing(knex, 'payments', 'provider', (t) => {
    t.string('provider').notNullable().defaultTo('INTERNAL');
  });
  await addColIfMissing(knex, 'payments', 'provider_token', (t) => {
    t.string('provider_token').nullable();
  });
  await addColIfMissing(knex, 'payments', 'checkout_url', (t) => {
    t.string('checkout_url').nullable();
  });
  await addColIfMissing(knex, 'payments', 'refunded_amount_xof', (t) => {
    t.integer('refunded_amount_xof').notNullable().defaultTo(0);
  });
  await addColIfMissing(knex, 'payments', 'refund_reason', (t) => {
    t.text('refund_reason').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'payments', 'confirmed_at', (t) => {
    t.string('confirmed_at').nullable();
  });
  await addColIfMissing(knex, 'payments', 'updated_at', (t) => {
    t.string('updated_at').nullable();
  });

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_payments_provider_token ON payments(provider_token)',
  );

  if (!(await knex.schema.hasTable('payment_webhook_events'))) {
    await knex.schema.createTable('payment_webhook_events', (t) => {
      t.string('id').primary();
      t.string('provider').notNullable().defaultTo('UNIVERSAL_API');
      t.string('event_key').notNullable().unique();
      t.string('provider_token').nullable();
      t.string('target_type').notNullable();
      t.string('target_id').nullable();
      t.string('restaurant_id').nullable();
      t.string('status').notNullable().defaultTo('RECEIVED');
      t.integer('amount_xof').nullable();
      t.string('currency').nullable();
      t.string('payload_hash').notNullable();
      t.text('error_message').notNullable().defaultTo('');
      t.string('received_at').notNullable();
      t.string('processed_at').nullable();
      t.index(['restaurant_id', 'received_at'], 'idx_webhook_events_restaurant');
      t.index(['provider_token'], 'idx_webhook_events_token');
    });
  }

  if (getDbClientType(knex) === 'pg' && (await knex.schema.hasTable('payment_webhook_events'))) {
    await knex.raw('ALTER TABLE payment_webhook_events ENABLE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE payment_webhook_events FORCE ROW LEVEL SECURITY');
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON payment_webhook_events');
    await knex.raw(`
      CREATE POLICY tenant_isolation_policy ON payment_webhook_events
      USING (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
      WITH CHECK (app_current_tenant_id() IS NULL OR restaurant_id = app_current_tenant_id())
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) === 'pg' && (await knex.schema.hasTable('payment_webhook_events'))) {
    await knex.raw('DROP POLICY IF EXISTS tenant_isolation_policy ON payment_webhook_events');
    await knex.raw('ALTER TABLE payment_webhook_events NO FORCE ROW LEVEL SECURITY');
    await knex.raw('ALTER TABLE payment_webhook_events DISABLE ROW LEVEL SECURITY');
  }

  await knex.schema.dropTableIfExists('payment_webhook_events');
  await knex.raw('DROP INDEX IF EXISTS idx_payments_provider_token');

  await dropColIfPresent(knex, 'payments', 'updated_at');
  await dropColIfPresent(knex, 'payments', 'confirmed_at');
  await dropColIfPresent(knex, 'payments', 'refund_reason');
  await dropColIfPresent(knex, 'payments', 'refunded_amount_xof');
  await dropColIfPresent(knex, 'payments', 'checkout_url');
  await dropColIfPresent(knex, 'payments', 'provider_token');
  await dropColIfPresent(knex, 'payments', 'provider');
  await dropColIfPresent(knex, 'payments', 'currency');
}
