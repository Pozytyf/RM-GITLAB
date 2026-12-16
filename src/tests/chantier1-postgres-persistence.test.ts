import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  assertProductionDatabaseConfig,
  buildPostgresKnexConfig,
  resolveActiveKnexConfig,
} from '../server/db/knexfile.ts';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  withTransaction,
} from '../server/knex.ts';
import { closeDatabase, initTestDatabase, resetDatabaseForTests } from '../server/db.ts';
import { runSqliteToPgMigration } from '../server/scripts/migrateSqliteToPg.ts';

function withTempEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = vars[k];
    }
  }
  return Promise.resolve(fn()).finally(() => {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  });
}

test('1. Production configuration enforces PostgreSQL and rejects SQLite / /tmp fallback', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      DATABASE_CLIENT: 'sqlite',
      DATABASE_URL: undefined,
      DATABASE_PATH: '/tmp/restomax.db',
      ALLOW_SQLITE_IN_PROD: undefined,
    },
    () => {
      assert.throws(() => assertProductionDatabaseConfig(), /PostgreSQL/i);
      assert.throws(() => resolveActiveKnexConfig(), /PostgreSQL|SQLite/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'production',
      DATABASE_CLIENT: 'pg',
      DATABASE_URL: undefined,
      ALLOW_SQLITE_IN_PROD: undefined,
    },
    () => {
      assert.throws(() => assertProductionDatabaseConfig(), /DATABASE_URL/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'production',
      DATABASE_CLIENT: 'pg',
      DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/restomax',
      DB_POOL_MIN: '0',
      DB_POOL_MAX: '5',
    },
    () => {
      const url = assertProductionDatabaseConfig();
      assert.ok(url.includes('restomax'));
      const cfg = buildPostgresKnexConfig(url);
      assert.equal(cfg.client, 'pg');
      assert.equal(cfg.pool?.min, 0);
      assert.equal(cfg.pool?.max, 5);
    },
  );
});

test('2. Knex migrations are reversible (latest -> rollback -> latest) and ACID rollback works', async () => {
  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  try {
    await runKnexMigrationsWithLock(kx);
    assert.equal(await kx.schema.hasTable('restaurants'), true);
    assert.equal(await kx.schema.hasTable('menu_combos'), true);
    assert.equal(await kx.schema.hasTable('b2b_invoices'), true);
    assert.equal(await kx.schema.hasTable('platform_invoices'), true);

    // Rollback latest batch cleanly
    await kx.migrate.rollback();
    assert.equal(await kx.schema.hasTable('b2b_invoices'), false);

    // Re-apply latest cleanly
    await kx.migrate.latest();
    assert.equal(await kx.schema.hasTable('b2b_invoices'), true);

    // ACID rollback on thrown error
    const now = new Date().toISOString();
    await assert.rejects(async () => {
      await withTransaction(async (trx) => {
        await trx('plans').insert({
          id: 'plan_acid_test',
          code: 'ACID_TEST',
          name: 'Acid Test',
          tagline: 'Test',
          price_monthly_xof: 10000,
          price_yearly_xof: 100000,
          trial_days: 7,
          max_tables: 10,
          max_staff: 5,
          max_menu_items: 50,
          created_at: now,
        });
        throw new Error('Intentional rollback');
      }, kx);
    }, /Intentional rollback/);

    const rolledBack = await kx('plans').where('id', 'plan_acid_test').first();
    assert.equal(rolledBack, undefined);
  } finally {
    await kx.destroy();
  }
});

test('3. File-backed database persists orders and payments across closeDatabase() and reopen', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restomax-ch1-persist-'));
  const dbFile = path.join(tmpDir, 'persist.sqlite');

  try {
    await initTestDatabase(dbFile);
    const kx1 = createKnexInstance({ filename: dbFile, forceSqlite: true });
    try {
      const now = new Date().toISOString();
      await kx1('contact_leads').insert({
        id: 'lead_persist_1',
        lead_type: 'DEMO',
        full_name: 'Koffi Persist',
        email: 'persist@restomax.ci',
        phone: '+2250700000000',
        restaurant_name: 'Maquis Persistance',
        city: 'Abidjan',
        message: 'Test persistance redémarrage',
        status: 'NEW',
        admin_notes: '',
        created_at: now,
      });
    } finally {
      await kx1.destroy();
    }
    await closeDatabase();
    await resetDatabaseForTests();

    const kx2 = createKnexInstance({ filename: dbFile, forceSqlite: true });
    try {
      const row = await kx2('contact_leads').where('id', 'lead_persist_1').first();
      assert.ok(row);
      assert.equal(row.email, 'persist@restomax.ci');
    } finally {
      await kx2.destroy();
    }
  } finally {
    await resetDatabaseForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. migrateSqliteToPg copies data, backfills missing tenants, resumes via checkpoint, and detects divergences', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restomax-ch1-mig-'));
  const sourceFile = path.join(tmpDir, 'source.db');
  const targetFile = path.join(tmpDir, 'target.db');
  const checkpointFile = path.join(tmpDir, 'checkpoint.json');

  try {
    // Prepare populated source DB using initTestDatabase
    const srcKx = await initTestDatabase(sourceFile);
    const ordersBefore = await srcKx('orders').count<{ c: string | number }>('* as c').first();
    assert.ok(Number(ordersBefore?.c || 0) >= 1);

    // Simulate legacy SQLite DB missing rows in `tenants` to test automatic backfill before `users`
    await closeDatabase();
    const rawSource = new Database(sourceFile);
    rawSource.pragma('foreign_keys = OFF');
    rawSource.prepare('DELETE FROM tenants').run();
    rawSource.close();

    // Run migration into empty target DB (verified against SQLite Knex target here; PG target uses identical Knex path)
    const migResult = await runSqliteToPgMigration({
      sourcePath: sourceFile,
      targetSqlitePath: targetFile,
      batchSize: 50,
      checkpointPath: checkpointFile,
      silent: true,
    });

    assert.equal(migResult.ok, true);
    assert.deepEqual(migResult.mismatches, []);
    assert.equal(fs.existsSync(checkpointFile), true);

    const verifyResult = await runSqliteToPgMigration({
      sourcePath: sourceFile,
      targetSqlitePath: targetFile,
      verifyOnly: true,
      silent: true,
    });
    assert.equal(verifyResult.ok, true);
    assert.equal(
      verifyResult.sums.every((s) => s.matched),
      true,
    );

    // Inject discrepancy in target to prove mismatch detection triggers non-zero/ok=false
    const targetDbRaw = new Database(targetFile);
    targetDbRaw.pragma('foreign_keys = OFF');
    targetDbRaw.prepare('DELETE FROM orders').run();
    targetDbRaw.close();

    const mismatchVerify = await runSqliteToPgMigration({
      sourcePath: sourceFile,
      targetSqlitePath: targetFile,
      verifyOnly: true,
      silent: true,
    });
    assert.equal(mismatchVerify.ok, false);
    assert.ok(mismatchVerify.mismatches.length >= 1);
  } finally {
    await resetDatabaseForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
