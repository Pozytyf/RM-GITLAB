import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recordAudit } from '../server/auth.ts';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  runWithSuperAdminContext,
  withTenantTransaction,
  withTransaction,
} from '../server/knex.ts';
import { RestaurantRepository } from '../server/repositories/restaurantRepository.ts';

const databaseUrl =
  process.env.RLS_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL || '';
const adminDatabaseUrl = process.env.ADMIN_DATABASE_URL || '';
const requirePostgresRls =
  process.env.REQUIRE_POSTGRES_RLS === '1' ||
  process.env.REQUIRE_POSTGRES_RLS === 'true';

test(
  'PostgreSQL RLS isolates two restaurants, real app tables, and restores parent scope after nested tenant transactions',
  {
    skip:
      !databaseUrl && !requirePostgresRls
        ? 'RLS_TEST_DATABASE_URL is not configured'
        : false,
  },
  async () => {
    assert.ok(
      databaseUrl,
      'RLS_TEST_DATABASE_URL must be configured when REQUIRE_POSTGRES_RLS=1',
    );

    const adminDb = adminDatabaseUrl
      ? createKnexInstance({ postgresUrl: adminDatabaseUrl })
      : null;
    const db = createKnexInstance({ postgresUrl: databaseUrl });

    const runId = randomUUID().replaceAll('-', '').slice(0, 12);
    const table = `rls_integration_${runId}`;
    const quotedTable = db.client.raw('??', [table]).toQuery();

    const alphaRestoId = `rls_rest_alpha_${runId}`;
    const betaRestoId = `rls_rest_beta_${runId}`;
    const alphaCatId = `rls_cat_alpha_${runId}`;
    const betaCatId = `rls_cat_beta_${runId}`;
    const alphaOrderId = `rls_ord_alpha_${runId}`;
    const betaOrderId = `rls_ord_beta_${runId}`;
    const secretSettingKey = `rls_secret_smtp_${runId}`;
    const publicSettingKey = 'contact_email';
    let hadExistingPublicKey = false;
    let previousPublicVal: string | null = null;

    try {
      // Apply the application's real migrations using adminDb when provided so
      // the runtime role does NOT own application tables (realistic least-privilege).
      if (adminDb) {
        await runKnexMigrationsWithLock(adminDb);
        await adminDb.raw(
          'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restomax_runtime',
        );
        await adminDb.raw(
          'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restomax_runtime',
        );
        await adminDb.raw(
          'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO restomax_runtime',
        );
      } else {
        await runKnexMigrationsWithLock(db);
      }

      const refundRls = await db.raw(
        `SELECT c.relrowsecurity, c.relforcerowsecurity,
                EXISTS (
                  SELECT 1 FROM pg_policies p
                  WHERE p.schemaname = n.nspname
                    AND p.tablename = c.relname
                    AND p.policyname = 'tenant_isolation_policy'
                ) AS has_tenant_policy
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = current_schema()
           AND c.relname = 'payment_refunds'`,
      );
      assert.equal(refundRls.rows?.length, 1, 'Refund idempotency ledger must exist');
      assert.equal(refundRls.rows[0].relrowsecurity, true, 'Refund ledger must enable RLS');
      assert.equal(refundRls.rows[0].relforcerowsecurity, true, 'Refund ledger must FORCE RLS');
      assert.equal(refundRls.rows[0].has_tenant_policy, true, 'Refund ledger must have tenant isolation policy');

      // Internal Knex/rate-limit tables must remain usable by the dedicated
      // runtime role while being unavailable to Supabase API-facing roles.
      const internalTables = ['knex_migrations', 'knex_migrations_lock', 'rate_limit_buckets'];
      const internalCatalog = await db.raw(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
                has_table_privilege(current_user, c.oid, 'SELECT') AS can_select,
                has_table_privilege(current_user, c.oid, 'INSERT') AS can_insert,
                has_table_privilege(current_user, c.oid, 'UPDATE') AS can_update,
                has_table_privilege(current_user, c.oid, 'DELETE') AS can_delete
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = current_schema() AND c.relname = ANY(?::text[])`,
        [internalTables],
      );
      assert.equal(internalCatalog.rows?.length, internalTables.length,
        'All internal infrastructure tables must exist after migrations');
      for (const table of internalCatalog.rows || []) {
        assert.equal(table.relrowsecurity, true, `${table.relname} must enable RLS`);
        assert.equal(table.relforcerowsecurity, true, `${table.relname} must FORCE RLS`);
        for (const privilege of ['can_select', 'can_insert', 'can_update', 'can_delete']) {
          assert.equal(table[privilege], true,
            `Runtime role must retain ${privilege} on ${table.relname}`);
        }
      }
      const exposedRoles = await db('pg_roles')
        .select('rolname')
        .whereIn('rolname', ['anon', 'authenticated']);
      for (const { rolname } of exposedRoles as Array<{ rolname: string }>) {
        for (const tableName of internalTables) {
          const access = await db.raw(
            'SELECT has_table_privilege(?, ?, \'SELECT\') AS allowed',
            [rolname, tableName],
          );
          assert.equal(access.rows?.[0]?.allowed, false,
            `${rolname} must not read internal table ${tableName}`);
        }
        for (const tableName of ['restaurants', 'dining_tables']) {
          const access = await db.raw(
            'SELECT has_table_privilege(?, ?, \'SELECT\') AS allowed',
            [rolname, `public.${tableName}`],
          );
          assert.equal(access.rows?.[0]?.allowed, false,
            `${rolname} must not directly read sensitive tenant table ${tableName}`);
        }
      }

      const runtimeAccess = await db.raw(
        `SELECT has_table_privilege(current_user, 'public.restaurants', 'SELECT') AS restaurants_select,
                has_table_privilege(current_user, 'public.dining_tables', 'SELECT') AS tables_select`,
      );
      assert.equal(runtimeAccess.rows?.[0]?.restaurants_select, true,
        'Dedicated runtime must retain access to restaurant records');
      assert.equal(runtimeAccess.rows?.[0]?.tables_select, true,
        'Dedicated runtime must retain access to table records');

      const publicDirectoryPolicies = await db.raw(
        `SELECT tablename, roles FROM pg_policies
         WHERE schemaname = current_schema()
           AND policyname IN ('public_reservation_directory_read', 'public_reservation_table_count_read')`,
      );
      assert.equal(publicDirectoryPolicies.rows?.length, 2,
        'Public reservation directory policies must remain available to the server runtime');
      for (const policy of publicDirectoryPolicies.rows || []) {
        const policyRoles = Array.isArray(policy.roles)
          ? policy.roles
          : String(policy.roles || '').replace(/[{}]/g, '').split(',').filter(Boolean);
        assert.deepEqual(policyRoles, ['restomax_runtime'],
          `Public directory policy on ${policy.tablename} must not target API-facing roles`);
      }

      const pinnedFunctions = await db.raw(
        `SELECT proname, proconfig FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = current_schema()
           AND proname IN ('app_current_tenant_id', 'app_bypass_rls', 'app_is_super_admin')`,
      );
      assert.equal(pinnedFunctions.rows?.length, 3,
        'All RLS helper functions must exist');
      for (const fn of pinnedFunctions.rows || []) {
        assert.ok((fn.proconfig || []).includes('search_path=pg_catalog'),
          `RLS helper ${fn.proname} must pin its search_path`);
      }

      const protectedTables = [
        'restaurants', 'tenants', 'users', 'sessions', 'auth_tokens',
        'payment_webhook_events', 'restaurant_members', 'subscriptions',
        'platform_invoices', 'menu_categories', 'menu_items', 'dining_tables',
        'qr_codes', 'qr_table_sessions', 'orders', 'payments', 'stocks',
        'stock_movements', 'stock_alert_settings', 'notifications', 'customers',
        'reservations', 'expenses', 'support_tickets', 'audit_logs',
        'purchase_orders', 'whatsapp_logs', 'menu_combos', 'promotions',
        'cash_register_sessions', 'table_calls', 'loyalty_transactions',
        'customer_reviews', 'inventory_counts', 'staff_shifts', 'staff_time_clocks',
        'b2b_invoices', 'restaurant_counters', 'order_items',
        'purchase_order_items', 'ticket_messages', 'inventory_count_lines',
        'menu_item_recipes', 'plans', 'platform_settings', 'contact_leads',
      ];
      const rlsCatalog = await db.raw(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = current_schema()
           AND c.relkind = 'r'
           AND c.relname = ANY(?::text[])`,
        [protectedTables],
      );
      const rlsByTable = new Map<
        string,
        {
          relname: string;
          relrowsecurity: boolean;
          relforcerowsecurity: boolean;
        }
      >(
        (rlsCatalog.rows || []).map(
          (row: {
            relname: string;
            relrowsecurity: boolean;
            relforcerowsecurity: boolean;
          }) => [row.relname, row],
        ),
      );
      const missingRls = protectedTables.filter(
        (name) => !rlsByTable.get(name)?.relrowsecurity,
      );
      const missingForceRls = protectedTables.filter(
        (name) => !rlsByTable.get(name)?.relforcerowsecurity,
      );
      assert.deepEqual(
        missingRls,
        [],
        'Every business and platform table must enable RLS',
      );
      assert.deepEqual(
        missingForceRls,
        [],
        'Every business and platform table must FORCE RLS',
      );

      const policies = await db.raw(
        `SELECT tablename, COALESCE(qual, '') AS qual, COALESCE(with_check, '') AS with_check
         FROM pg_policies WHERE schemaname = current_schema()`,
      );
      const permissiveNullPolicies = (policies.rows || []).filter(
        (policy: { qual: string; with_check: string }) =>
          /current_tenant_id\(\)\s+IS\s+NULL\s+OR/i.test(policy.qual) ||
          /current_tenant_id\(\)\s+IS\s+NULL\s+OR/i.test(policy.with_check),
      );
      assert.deepEqual(
        permissiveNullPolicies,
        [],
        'No active policy may grant tenant access when the tenant context is missing',
      );

      const publicSettingsPolicy = await db.raw(
        `SELECT qual FROM pg_policies
         WHERE schemaname = current_schema()
           AND tablename = 'platform_settings'
           AND policyname = 'platform_public_settings_read'`,
      );
      assert.equal(
        publicSettingsPolicy.rows?.length,
        1,
        'Public settings policy must exist',
      );
      const settingsQual = String(publicSettingsPolicy.rows[0].qual || '');
      assert.match(settingsQual, /contact_email/i);
      assert.match(settingsQual, /platform_announcement/i);
      assert.doesNotMatch(
        settingsQual,
        /^\s*\(?\s*true\s*\)?\s*$/i,
        'Public settings policy must never grant unrestricted SELECT',
      );

      const roleResult = await db.raw(
        `SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls
         FROM pg_roles r WHERE r.rolname = current_user`,
      );
      const role = roleResult.rows?.[0];
      assert.ok(role, 'PostgreSQL runtime role must exist');
      assert.equal(
        role.rolsuper,
        false,
        'Application DB role must not be SUPERUSER',
      );
      assert.equal(
        role.rolbypassrls,
        false,
        'Application DB role must not have BYPASSRLS',
      );

      // 1. Real application-table RLS isolation check (restaurants, menu_categories, orders, platform_settings)
      const nowIso = new Date().toISOString();
      await runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          for (const [id, name, slug] of [
            [alphaRestoId, 'RLS Alpha Resto', `rls-alpha-${runId}`],
            [betaRestoId, 'RLS Beta Resto', `rls-beta-${runId}`],
          ] as const) {
            await trx('tenants').insert({
              id,
              name,
              status: 'ACTIVE',
              created_at: nowIso,
            });
            await trx('restaurants').insert({
              id,
              tenant_id: id,
              name,
              slug,
              status: 'ACTIVE',
              storefront_enabled: 0,
              reservation_enabled: 0,
              delivery_enabled: 0,
              created_at: nowIso,
            });
          }

          const existingPub = await trx('platform_settings')
            .where({ key: publicSettingKey })
            .first();
          if (existingPub) {
            hadExistingPublicKey = true;
            previousPublicVal = String(existingPub.value ?? '');
          } else {
            await trx('platform_settings').insert({
              key: publicSettingKey,
              value: 'contact@restomax.ci',
              updated_at: nowIso,
            });
          }
          await trx('platform_settings').insert({
            key: secretSettingKey,
            value: 'super-secret-smtp-token',
            updated_at: nowIso,
          });
        }, db),
      );

      await withTenantTransaction(alphaRestoId, async (trx) => {
        await trx('menu_categories').insert({
          id: alphaCatId,
          restaurant_id: alphaRestoId,
          name: 'Entrées Alpha',
          sort_order: 1,
          active: 1,
        });
        await trx('orders').insert({
          id: alphaOrderId,
          restaurant_id: alphaRestoId,
          order_number: `ALP-${runId}`,
          order_type: 'DINE_IN',
          channel: 'POS',
          status: 'CONFIRMED',
          total_xof: 5000,
          created_at: nowIso,
        });
      }, db);

      await withTenantTransaction(betaRestoId, async (trx) => {
        await trx('menu_categories').insert({
          id: betaCatId,
          restaurant_id: betaRestoId,
          name: 'Entrées Beta',
          sort_order: 1,
          active: 1,
        });
        await trx('orders').insert({
          id: betaOrderId,
          restaurant_id: betaRestoId,
          order_number: `BET-${runId}`,
          order_type: 'DINE_IN',
          channel: 'POS',
          status: 'CONFIRMED',
          total_xof: 8000,
          created_at: nowIso,
        });
      }, db);

      await withTenantTransaction(alphaRestoId, async (trx) => {
        const visibleOrders = await trx('orders')
          .whereIn('id', [alphaOrderId, betaOrderId])
          .select('id', 'restaurant_id');
        assert.deepEqual(visibleOrders, [
          { id: alphaOrderId, restaurant_id: alphaRestoId },
        ]);

        const visibleCats = await trx('menu_categories')
          .whereIn('id', [alphaCatId, betaCatId])
          .select('id');
        assert.deepEqual(visibleCats, [{ id: alphaCatId }]);

        const crossUpdate = await trx('orders')
          .where({ id: betaOrderId })
          .update({ total_xof: 1 });
        assert.equal(
          crossUpdate,
          0,
          'Alpha tenant must not update Beta tenant real orders',
        );

        await assert.rejects(
          trx.transaction(async (savepointTrx) =>
            savepointTrx('orders').insert({
              id: `rls_forbid_${runId}`,
              restaurant_id: betaRestoId,
              order_number: 'FORBIDDEN',
              order_type: 'DINE_IN',
              channel: 'POS',
              status: 'CONFIRMED',
              total_xof: 1000,
              created_at: nowIso,
            }),
          ),
          /row-level security|policy/i,
        );

        await withTenantTransaction(betaRestoId, async (nestedTrx) => {
          const nestedOrders = await nestedTrx('orders')
            .whereIn('id', [alphaOrderId, betaOrderId])
            .select('id');
          assert.deepEqual(nestedOrders, [{ id: betaOrderId }]);
        });

        // Releasing the nested savepoint must restore Alpha's GUC on the parent transaction.
        const afterNested = await trx('orders')
          .whereIn('id', [alphaOrderId, betaOrderId])
          .select('id');
        assert.deepEqual(afterNested, [{ id: alphaOrderId }]);
      }, db);

      const unscopedRealOrders = await db('orders')
        .whereIn('id', [alphaOrderId, betaOrderId])
        .select('id');
      assert.deepEqual(
        unscopedRealOrders,
        [],
        'Unscoped reads on real orders table must fail closed',
      );

      // platform_settings secret keys must never be readable outside SUPER_ADMIN scope
      const unscopedSettings = await db('platform_settings')
        .whereIn('key', [publicSettingKey, secretSettingKey])
        .select('key');
      assert.deepEqual(
        unscopedSettings.map((r) => r.key),
        [publicSettingKey],
        'Public scope on platform_settings must expose allow-listed public keys only',
      );

      // 2. Synthetic nested savepoint table isolation check
      await db.raw(
        `CREATE TABLE ${quotedTable} (id text PRIMARY KEY, restaurant_id text NOT NULL, payload text NOT NULL)`,
      );
      await db.raw(`ALTER TABLE ${quotedTable} ENABLE ROW LEVEL SECURITY`);
      await db.raw(`ALTER TABLE ${quotedTable} FORCE ROW LEVEL SECURITY`);
      await db.raw(`
        CREATE POLICY tenant_isolation_test ON ${quotedTable}
        USING (
          restaurant_id = NULLIF(current_setting('app.current_tenant_id', true), '')
          OR current_setting('app.current_global_role', true) = 'SUPER_ADMIN'
        )
        WITH CHECK (
          restaurant_id = NULLIF(current_setting('app.current_tenant_id', true), '')
          OR current_setting('app.current_global_role', true) = 'SUPER_ADMIN'
        )
      `);

      await withTenantTransaction('restaurant_alpha', async (trx) => {
        await trx(table).insert({
          id: 'alpha-row',
          restaurant_id: 'restaurant_alpha',
          payload: 'alpha',
        });
      }, db);
      await withTenantTransaction('restaurant_beta', async (trx) => {
        await trx(table).insert({
          id: 'beta-row',
          restaurant_id: 'restaurant_beta',
          payload: 'beta',
        });
      }, db);

      await withTenantTransaction('restaurant_alpha', async (trx) => {
        const visible = await trx(table).select('id', 'restaurant_id');
        assert.deepEqual(visible, [
          { id: 'alpha-row', restaurant_id: 'restaurant_alpha' },
        ]);

        const crossTenantUpdate = await trx(table)
          .where({ id: 'beta-row' })
          .update({ payload: 'tampered' });
        assert.equal(
          crossTenantUpdate,
          0,
          'Restaurant alpha must not update restaurant beta',
        );

        await assert.rejects(
          trx.transaction(async (savepointTrx) =>
            savepointTrx(table).insert({
              id: 'forbidden-row',
              restaurant_id: 'restaurant_beta',
              payload: 'cross-tenant',
            }),
          ),
          /row-level security|policy/i,
        );

        await withTenantTransaction('restaurant_beta', async (nestedTrx) => {
          const nestedRows = await nestedTrx(table).select('id');
          assert.deepEqual(nestedRows, [{ id: 'beta-row' }]);
        });

        const afterNested = await trx(table).select('id');
        assert.deepEqual(afterNested, [{ id: 'alpha-row' }]);
      }, db);

      const superAdminRows = await runWithSuperAdminContext(() =>
        withTransaction(
          async (trx) => trx(table).select('id').orderBy('id'),
          db,
        ),
      );
      assert.deepEqual(
        superAdminRows.map((row) => row.id),
        ['alpha-row', 'beta-row'],
        'Super-Admin scope must access all tenants without BYPASSRLS privilege',
      );

      // Audit writes passed a root Knex instance must still inherit the active
      // Super-Admin RLS context through a transaction on that same connection.
      const auditTargetId = `rls-audit-${randomUUID()}`;
      await runWithSuperAdminContext(() =>
        recordAudit(db, {
          actorUserId: null,
          actorEmail: 'rls-test@restomax.invalid',
          actorRole: 'SUPER_ADMIN',
          restaurantId: null,
          action: 'RLS_AUDIT_TEST',
          targetType: 'TEST',
          targetId: auditTargetId,
        }),
      );
      await runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          const auditRow = await trx('audit_logs')
            .where({ target_id: auditTargetId, action: 'RLS_AUDIT_TEST' })
            .first();
          assert.ok(
            auditRow,
            'Super-Admin audit write must persist under FORCE RLS',
          );
          await trx('audit_logs').where({ target_id: auditTargetId }).delete();
        }, db),
      );

      const withoutTenant = await db(table).select('id');
      assert.deepEqual(
        withoutTenant,
        [],
        'Queries without tenant context must fail closed',
      );
    } finally {
      const cleanupDb = adminDb || db;
      await runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          await trx('orders')
            .whereIn('id', [alphaOrderId, betaOrderId])
            .delete()
            .catch(() => undefined);
          await trx('menu_categories')
            .whereIn('id', [alphaCatId, betaCatId])
            .delete()
            .catch(() => undefined);
          await trx('restaurants')
            .whereIn('id', [alphaRestoId, betaRestoId])
            .delete()
            .catch(() => undefined);
          await trx('tenants')
            .whereIn('id', [alphaRestoId, betaRestoId])
            .delete()
            .catch(() => undefined);
          await trx('platform_settings')
            .where({ key: secretSettingKey })
            .delete()
            .catch(() => undefined);
          if (!hadExistingPublicKey && previousPublicVal === null) {
            await trx('platform_settings')
              .where({ key: publicSettingKey })
              .delete()
              .catch(() => undefined);
          }
        }, cleanupDb),
      ).catch(() => undefined);
      await db.raw(`DROP TABLE IF EXISTS ${quotedTable}`).catch(() => undefined);
      await db.destroy();
      if (adminDb) {
        await adminDb.destroy();
      }
    }
  },
);


test(
  'PostgreSQL purchase-order sequence allocation is atomic under concurrency and isolated per restaurant',
  { skip: !databaseUrl ? 'RLS_TEST_DATABASE_URL is not configured' : false },
  async () => {
    const db = createKnexInstance({ postgresUrl: databaseUrl });
    const repository = new RestaurantRepository();
    const suffix = randomUUID().replaceAll('-', '');
    const restaurantA = `po_concurrency_a_${suffix}`;
    const restaurantB = `po_concurrency_b_${suffix}`;
    const now = new Date().toISOString();

    try {
      await runKnexMigrationsWithLock(db);

      // Minimal real tenant fixtures; the counters table has a FK to restaurants.
      await runWithSuperAdminContext(() =>
        withTransaction(async (trx) => {
          await trx('restaurants').insert([
            {
              id: restaurantA,
              name: 'PO concurrency test A',
              slug: `po-concurrency-a-${suffix}`,
              email: `po-a-${suffix}@restomax.invalid`,
              created_at: now,
            },
            {
              id: restaurantB,
              name: 'PO concurrency test B',
              slug: `po-concurrency-b-${suffix}`,
              email: `po-b-${suffix}@restomax.invalid`,
              created_at: now,
            },
          ]);
        }, db),
      );

      // Every call owns a separate PostgreSQL transaction and races through
      // the actual repository method, including the first-row seed conflict.
      const [allocationsA, allocationsB] = await Promise.all([
        Promise.all(
          Array.from({ length: 8 }, () =>
            withTenantTransaction(
              restaurantA,
              (trx) => repository.allocateNextSequence(restaurantA, 'purchaseOrder', trx),
              db,
            ),
          ),
        ),
        Promise.all(
          Array.from({ length: 4 }, () =>
            withTenantTransaction(
              restaurantB,
              (trx) => repository.allocateNextSequence(restaurantB, 'purchaseOrder', trx),
              db,
            ),
          ),
        ),
      ]);

      assert.equal(new Set(allocationsA).size, 8, 'Restaurant A must receive eight distinct numbers');
      assert.equal(new Set(allocationsB).size, 4, 'Restaurant B must receive four distinct numbers');
      assert.deepEqual([...allocationsA].sort((a, b) => a - b), [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008]);
      assert.deepEqual([...allocationsB].sort((a, b) => a - b), [1001, 1002, 1003, 1004]);

      const counters = await runWithSuperAdminContext(() =>
        withTransaction(
          async (trx) =>
            trx('restaurant_counters')
              .select('restaurant_id', 'po_seq')
              .whereIn('restaurant_id', [restaurantA, restaurantB])
              .orderBy('restaurant_id'),
          db,
        ),
      );
      assert.deepEqual(
        counters.map((row) => ({ restaurant_id: row.restaurant_id, po_seq: Number(row.po_seq) })),
        [
          { restaurant_id: restaurantA, po_seq: 1008 },
          { restaurant_id: restaurantB, po_seq: 1004 },
        ].sort((a, b) => a.restaurant_id.localeCompare(b.restaurant_id)),
        'Each restaurant must retain its own independent sequence counter',
      );
    } finally {
      await runWithSuperAdminContext(() =>
        withTransaction(
          async (trx) => {
            await trx('restaurants').whereIn('id', [restaurantA, restaurantB]).delete();
          },
          db,
        ),
      ).catch(() => undefined);
      await db.destroy();
    }
  },
);
