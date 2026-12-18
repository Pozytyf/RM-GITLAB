import type { Knex } from 'knex';
import { applyPgRlsSettings } from '../knex.ts';

/**
 * Revoke all seeded demo identities shipped by the historical bootstrap seed.
 * This is intentionally irreversible: rolling back a security migration must
 * never reactivate publicly documented credentials.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;

  const demoUserIds = [
    'usr_superadmin',
    'usr_owner_1',
    'usr_manager_1',
    'usr_cashier_1',
    'usr_waiter_1',
    'usr_kitchen_1',
    'usr_owner_2',
    'usr_owner_3',
  ];
  const now = new Date().toISOString();

  await knex.transaction(async (trx) => {
    await applyPgRlsSettings(trx, { tenantId: null, globalRole: null, bypassRls: true });
    const users = await trx('users')
      .select('id')
      .whereIn('id', demoUserIds);
    const foundIds = users.map((row) => String(row.id));
    if (foundIds.length === 0) return;

    if (await trx.schema.hasTable('sessions')) {
      await trx('sessions')
        .whereIn('user_id', foundIds)
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    }

    await trx('users')
      .whereIn('id', foundIds)
      .whereNotNull('tenant_id')
      .update({
        status: 'SUSPENDED',
        global_role: 'USER',
        token_version: trx.raw('COALESCE(token_version, 1) + 1'),
      });

    await trx('users')
      .whereIn('id', foundIds)
      .whereNull('tenant_id')
      .update({
        status: 'SUSPENDED',
        token_version: trx.raw('COALESCE(token_version, 1) + 1'),
      });
  });
}

// Deliberately no-op: demo identities must not be re-enabled by rollback.
export async function down(_knex: Knex): Promise<void> {}
