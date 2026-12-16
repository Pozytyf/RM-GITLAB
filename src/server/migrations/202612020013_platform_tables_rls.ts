import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

/**
 * RLS for platform-wide tables that are not owned by a restaurant.
 * Public pricing is read-only; contact intake is insert-only. All platform
 * administration remains restricted to the authenticated Super-Admin scope.
 */
export async function up(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;

  const tables = ['plans', 'platform_settings', 'contact_leads'];
  for (const table of tables) {
    if (!(await knex.schema.hasTable(table))) continue;
    await knex.raw(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    await knex.raw(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
    await knex.raw(`DROP POLICY IF EXISTS platform_select_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_insert_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_update_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_delete_policy ON "${table}"`);
  }

  if (await knex.schema.hasTable('plans')) {
    // Public pricing pages may list plans, but cannot mutate the catalogue.
    await knex.raw(`
      CREATE POLICY platform_select_policy ON plans
      FOR SELECT USING (true)
    `);
    await knex.raw(`
      CREATE POLICY platform_insert_policy ON plans
      FOR INSERT WITH CHECK (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_update_policy ON plans
      FOR UPDATE USING (app_is_super_admin())
      WITH CHECK (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_delete_policy ON plans
      FOR DELETE USING (app_is_super_admin())
    `);
  }

  if (await knex.schema.hasTable('platform_settings')) {
    // Settings may contain SMTP and payment-provider credentials.
    await knex.raw(`
      CREATE POLICY platform_select_policy ON platform_settings
      FOR SELECT USING (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_insert_policy ON platform_settings
      FOR INSERT WITH CHECK (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_update_policy ON platform_settings
      FOR UPDATE USING (app_is_super_admin())
      WITH CHECK (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_delete_policy ON platform_settings
      FOR DELETE USING (app_is_super_admin())
    `);
  }

  if (await knex.schema.hasTable('contact_leads')) {
    // The public contact form can create a lead, never enumerate or edit leads.
    await knex.raw(`
      CREATE POLICY platform_select_policy ON contact_leads
      FOR SELECT USING (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_insert_policy ON contact_leads
      FOR INSERT WITH CHECK (true)
    `);
    await knex.raw(`
      CREATE POLICY platform_update_policy ON contact_leads
      FOR UPDATE USING (app_is_super_admin())
      WITH CHECK (app_is_super_admin())
    `);
    await knex.raw(`
      CREATE POLICY platform_delete_policy ON contact_leads
      FOR DELETE USING (app_is_super_admin())
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (getDbClientType(knex) !== 'pg') return;
  for (const table of ['plans', 'platform_settings', 'contact_leads']) {
    if (!(await knex.schema.hasTable(table))) continue;
    await knex.raw(`DROP POLICY IF EXISTS platform_select_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_insert_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_update_policy ON "${table}"`);
    await knex.raw(`DROP POLICY IF EXISTS platform_delete_policy ON "${table}"`);
    // Keep RLS enabled and forced on rollback: never downgrade to an
    // unprotected platform-wide table as a side effect of migration rollback.
  }
}
