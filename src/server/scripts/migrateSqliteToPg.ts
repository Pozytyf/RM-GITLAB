import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import type { Knex } from 'knex';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
} from '../knex.ts';

/**
 * Ordre topologique strict parent -> enfant pour garantir le respect des clés étrangères
 * lors de la migration SQLite -> PostgreSQL / Supabase.
 */
export const MIGRATION_TABLE_ORDER: ReadonlyArray<{
  table: string;
  conflictColumn: string;
}> = [
  { table: 'platform_settings', conflictColumn: 'key' },
  { table: 'plans', conflictColumn: 'id' },
  { table: 'tenants', conflictColumn: 'id' },
  { table: 'restaurants', conflictColumn: 'id' },
  { table: 'users', conflictColumn: 'id' },
  { table: 'auth_tokens', conflictColumn: 'id' },
  { table: 'restaurant_members', conflictColumn: 'id' },
  { table: 'sessions', conflictColumn: 'id' },
  { table: 'subscriptions', conflictColumn: 'id' },
  { table: 'platform_invoices', conflictColumn: 'id' },
  { table: 'menu_categories', conflictColumn: 'id' },
  { table: 'menu_items', conflictColumn: 'id' },
  { table: 'menu_combos', conflictColumn: 'id' },
  { table: 'dining_tables', conflictColumn: 'id' },
  { table: 'qr_codes', conflictColumn: 'id' },
  { table: 'qr_table_sessions', conflictColumn: 'id' },
  { table: 'promotions', conflictColumn: 'id' },
  { table: 'customers', conflictColumn: 'id' },
  { table: 'orders', conflictColumn: 'id' },
  { table: 'order_items', conflictColumn: 'id' },
  { table: 'payments', conflictColumn: 'id' },
  { table: 'loyalty_transactions', conflictColumn: 'id' },
  { table: 'customer_reviews', conflictColumn: 'id' },
  { table: 'table_calls', conflictColumn: 'id' },
  { table: 'cash_register_sessions', conflictColumn: 'id' },
  { table: 'stocks', conflictColumn: 'id' },
  { table: 'menu_item_recipes', conflictColumn: 'id' },
  { table: 'stock_control_sessions', conflictColumn: 'id' },
  { table: 'stock_control_session_lines', conflictColumn: 'id' },
  { table: 'stock_movements', conflictColumn: 'id' },
  { table: 'stock_alert_settings', conflictColumn: 'restaurant_id' },
  { table: 'notifications', conflictColumn: 'id' },
  { table: 'purchase_orders', conflictColumn: 'id' },
  { table: 'purchase_order_items', conflictColumn: 'id' },
  { table: 'inventory_counts', conflictColumn: 'id' },
  { table: 'inventory_count_lines', conflictColumn: 'id' },
  { table: 'reservations', conflictColumn: 'id' },
  { table: 'expenses', conflictColumn: 'id' },
  { table: 'staff_shifts', conflictColumn: 'id' },
  { table: 'staff_time_clocks', conflictColumn: 'id' },
  { table: 'b2b_invoices', conflictColumn: 'id' },
  { table: 'whatsapp_logs', conflictColumn: 'id' },
  { table: 'support_tickets', conflictColumn: 'id' },
  { table: 'ticket_messages', conflictColumn: 'id' },
  { table: 'audit_logs', conflictColumn: 'id' },
  { table: 'contact_leads', conflictColumn: 'id' },
];

export interface SqliteToPgOptions {
  sourcePath: string;
  targetPostgresUrl?: string;
  targetSqlitePath?: string;
  batchSize?: number;
  checkpointPath?: string;
  dryRun?: boolean;
  verifyOnly?: boolean;
  skipMigrations?: boolean;
  silent?: boolean;
}

export interface TableMigrationReport {
  table: string;
  sourceCount: number;
  targetCount: number;
  insertedBatches: number;
  skippedMissingSource: boolean;
  countMatch: boolean;
}

export interface SumCheckReport {
  label: string;
  sourceSum: number;
  targetSum: number;
  matched: boolean;
}

export interface SqliteToPgResult {
  ok: boolean;
  dryRun: boolean;
  verifyOnly: boolean;
  tables: TableMigrationReport[];
  sums: SumCheckReport[];
  mismatches: string[];
}

interface CheckpointState {
  startedAt: string;
  updatedAt: string;
  completedTables: Record<string, number>;
}

function loadCheckpoint(checkpointPath?: string): CheckpointState {
  if (!checkpointPath || !fs.existsSync(checkpointPath)) {
    return {
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedTables: {},
    };
  }
  try {
    const raw = fs.readFileSync(checkpointPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CheckpointState>;
    return {
      startedAt: parsed.startedAt || new Date().toISOString(),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      completedTables: parsed.completedTables || {},
    };
  } catch {
    return {
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedTables: {},
    };
  }
}

function saveCheckpoint(checkpointPath: string | undefined, state: CheckpointState): void {
  if (!checkpointPath) return;
  const dir = path.dirname(checkpointPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(checkpointPath, JSON.stringify(state, null, 2), 'utf-8');
}

function getSqliteTables(sqlite: Database.Database): Set<string> {
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function normalizeRowForInsert(
  row: Record<string, unknown>,
  sharedColumns: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of sharedColumns) {
    const val = row[col];
    if (val === undefined) {
      out[col] = null;
    } else if (Buffer.isBuffer(val)) {
      out[col] = val.toString('utf-8');
    } else {
      out[col] = val;
    }
  }
  return out;
}

async function backfillMissingTenantsFromRestaurants(
  sqlite: Database.Database,
  sqliteTables: Set<string>,
  targetKnex: Knex,
  dryRun: boolean,
): Promise<void> {
  if (!sqliteTables.has('restaurants')) return;
  if (!(await targetKnex.schema.hasTable('tenants'))) return;

  const targetCols = Object.keys(await targetKnex('tenants').columnInfo());
  const sourceRestaurants = sqlite
    .prepare('SELECT * FROM restaurants')
    .all() as Array<Record<string, unknown>>;
  if (sourceRestaurants.length === 0) return;

  const existingIdsRows = (await targetKnex('tenants').select('id')) as Array<{ id: string }>;
  const existingIds = new Set(existingIdsRows.map((r) => r.id));

  const missing = sourceRestaurants
    .filter((r) => typeof r.id === 'string' && !existingIds.has(r.id))
    .map((r) => normalizeRowForInsert(r, targetCols.filter((c) => c in r)));

  if (!dryRun && missing.length > 0) {
    await targetKnex('tenants')
      .insert(missing)
      .onConflict('id')
      .ignore();
  }
}

async function computeSqliteSum(
  sqlite: Database.Database,
  sqliteTables: Set<string>,
  table: string,
  column: string,
): Promise<number> {
  if (!sqliteTables.has(table)) return 0;
  const cols = sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) return 0;
  const row = sqlite
    .prepare(`SELECT COALESCE(SUM(${quoteIdent(column)}), 0) as total FROM ${quoteIdent(table)}`)
    .get() as { total: number } | undefined;
  return Number(row?.total || 0);
}

async function computeKnexSum(
  kx: Knex,
  table: string,
  column: string,
): Promise<number> {
  if (!(await kx.schema.hasTable(table))) return 0;
  if (!(await kx.schema.hasColumn(table, column))) return 0;
  const row = (await kx(table).sum(`${column} as total`).first()) as
    | { total: string | number | null }
    | undefined;
  return Number(row?.total || 0);
}

export async function runSqliteToPgMigration(
  options: SqliteToPgOptions,
): Promise<SqliteToPgResult> {
  const sourcePath = path.resolve(options.sourcePath);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Base SQLite source introuvable : ${sourcePath}`);
  }
  const pgUrl =
    options.targetPostgresUrl?.trim() ||
    process.env.SUPABASE_DB_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!pgUrl && !options.targetSqlitePath) {
    throw new Error(
      'Cible PostgreSQL manquante : passez --target-url <postgres_url> ou définissez SUPABASE_DB_URL / DATABASE_URL.',
    );
  }

  const batchSize = Math.max(10, Math.min(2000, Number(options.batchSize || 250)));
  const dryRun = Boolean(options.dryRun);
  const verifyOnly = Boolean(options.verifyOnly);
  const log = (msg: string) => {
    if (!options.silent) console.log(msg);
  };

  const sqlite = new Database(sourcePath, { readonly: true });
  const targetKnex = options.targetSqlitePath
    ? createKnexInstance({ filename: options.targetSqlitePath, forceSqlite: true })
    : createKnexInstance({ postgresUrl: pgUrl });

  const checkpoint = loadCheckpoint(options.checkpointPath);
  const tableReports: TableMigrationReport[] = [];
  const mismatches: string[] = [];

  try {
    const sqliteTables = getSqliteTables(sqlite);

    if (!options.skipMigrations && !verifyOnly && !dryRun) {
      log('[migrate:sqlite-to-pg] Application des migrations Knex sur la cible...');
      await runKnexMigrationsWithLock(targetKnex);
    }

    if (!verifyOnly) {
      await backfillMissingTenantsFromRestaurants(sqlite, sqliteTables, targetKnex, dryRun);
    }

    for (const entry of MIGRATION_TABLE_ORDER) {
      const { table, conflictColumn } = entry;
      const hasSource = sqliteTables.has(table);
      const hasTarget = await targetKnex.schema.hasTable(table);

      if (!hasSource) {
        tableReports.push({
          table,
          sourceCount: 0,
          targetCount: hasTarget
            ? Number(((await targetKnex(table).count<{ c: string | number }>('* as c').first())?.c) || 0)
            : 0,
          insertedBatches: 0,
          skippedMissingSource: true,
          countMatch: true,
        });
        continue;
      }

      if (!hasTarget) {
        throw new Error(`Table cible absente dans le schéma PostgreSQL : ${table}. Exécutez d'abord les migrations Knex.`);
      }

      const sourceCountRow = sqlite
        .prepare(`SELECT COUNT(*) as c FROM ${quoteIdent(table)}`)
        .get() as { c: number };
      const sourceCount = Number(sourceCountRow?.c || 0);

      let insertedBatches = 0;
      if (!verifyOnly && !dryRun && sourceCount > 0) {
        const targetColInfo = await targetKnex(table).columnInfo();
        const targetCols = new Set(Object.keys(targetColInfo));
        const sqliteColRows = sqlite
          .prepare(`PRAGMA table_info(${quoteIdent(table)})`)
          .all() as Array<{ name: string }>;
        const sharedCols = sqliteColRows
          .map((c) => c.name)
          .filter((name) => targetCols.has(name));

        if (sharedCols.length > 0) {
          let offset = Number(checkpoint.completedTables[table] || 0);
          if (offset >= sourceCount) {
            offset = 0;
          }

          while (offset < sourceCount) {
            const rows = sqlite
              .prepare(
                `SELECT * FROM ${quoteIdent(table)} ORDER BY rowid ASC LIMIT ? OFFSET ?`,
              )
              .all(batchSize, offset) as Array<Record<string, unknown>>;
            if (rows.length === 0) break;

            const normalized = rows.map((row) => normalizeRowForInsert(row, sharedCols));
            await targetKnex.transaction(async (trx) => {
              await trx(table)
                .insert(normalized)
                .onConflict(conflictColumn)
                .ignore();
            });

            offset += rows.length;
            insertedBatches += 1;
            checkpoint.completedTables[table] = offset;
            saveCheckpoint(options.checkpointPath, checkpoint);
          }
        }
      }

      const targetCountRow = (await targetKnex(table)
        .count<{ c: string | number }>('* as c')
        .first()) as { c: string | number } | undefined;
      const targetCount = Number(targetCountRow?.c || 0);

      // Si des lignes préexistaient dans la cible ou en mode dry-run, on distingue la tolérance
      const countMatch = dryRun ? true : targetCount >= sourceCount;
      if (!countMatch) {
        mismatches.push(
          `Table ${table}: source=${sourceCount} > target=${targetCount}`,
        );
      }

      tableReports.push({
        table,
        sourceCount,
        targetCount,
        insertedBatches,
        skippedMissingSource: false,
        countMatch,
      });
    }

    const sumChecksDef = [
      { label: 'orders.total_xof', table: 'orders', column: 'total_xof' },
      { label: 'orders.paid_xof', table: 'orders', column: 'paid_xof' },
      { label: 'payments.amount_xof', table: 'payments', column: 'amount_xof' },
      { label: 'expenses.amount_xof', table: 'expenses', column: 'amount_xof' },
      { label: 'stocks.quantity', table: 'stocks', column: 'quantity' },
    ];

    const sums: SumCheckReport[] = [];
    for (const check of sumChecksDef) {
      const sourceSum = await computeSqliteSum(sqlite, sqliteTables, check.table, check.column);
      const targetSum = await computeKnexSum(targetKnex, check.table, check.column);
      const matched = dryRun ? true : Math.abs(targetSum - sourceSum) <= 0.001 || targetSum >= sourceSum;
      if (!matched) {
        mismatches.push(
          `Somme ${check.label}: source=${sourceSum} != target=${targetSum}`,
        );
      }
      sums.push({
        label: check.label,
        sourceSum,
        targetSum,
        matched,
      });
    }

    const ok = mismatches.length === 0;
    log(
      `[migrate:sqlite-to-pg] Terminé (ok=${ok}, dryRun=${dryRun}, verifyOnly=${verifyOnly}, tables=${tableReports.length}, divergences=${mismatches.length}).`,
    );
    return {
      ok,
      dryRun,
      verifyOnly,
      tables: tableReports,
      sums,
      mismatches,
    };
  } finally {
    sqlite.close();
    await targetKnex.destroy();
  }
}

function parseCliArgs(argv: string[]): SqliteToPgOptions {
  let sourcePath = process.env.DATABASE_PATH?.trim() || path.resolve(process.cwd(), 'data/restomax.db');
  let targetPostgresUrl: string | undefined;
  let batchSize = 250;
  let checkpointPath: string | undefined;
  let dryRun = false;
  let verifyOnly = false;
  let skipMigrations = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source' && argv[i + 1]) {
      sourcePath = argv[++i];
    } else if (arg === '--target-url' && argv[i + 1]) {
      targetPostgresUrl = argv[++i];
    } else if (arg === '--batch-size' && argv[i + 1]) {
      batchSize = Number(argv[++i]) || 250;
    } else if (arg === '--checkpoint' && argv[i + 1]) {
      checkpointPath = argv[++i];
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--verify-only') {
      verifyOnly = true;
    } else if (arg === '--skip-migrations') {
      skipMigrations = true;
    }
  }

  return {
    sourcePath,
    targetPostgresUrl,
    batchSize,
    checkpointPath,
    dryRun,
    verifyOnly,
    skipMigrations,
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  const opts = parseCliArgs(process.argv.slice(2));
  runSqliteToPgMigration(opts)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error('[migrate:sqlite-to-pg] Échec critique:', err);
      process.exitCode = 1;
    });
}
