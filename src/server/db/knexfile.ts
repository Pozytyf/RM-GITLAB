import fs from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';
import { staticMigrationSource } from './migrationSource.ts';

// Defer accessing staticMigrationSource until Knex runs migrations so
// circular imports (knexfile -> migrationSource -> migrations -> knex -> knexfile)
// never hit an ESM Temporal Dead Zone at module evaluation time.
const lazyStaticMigrationSource: Knex.MigrationSource<string> = {
  getMigrations: (loadExtensions) =>
    staticMigrationSource.getMigrations(loadExtensions),
  getMigrationName: (migration) =>
    staticMigrationSource.getMigrationName(migration),
  getMigration: (migration) =>
    staticMigrationSource.getMigration(migration),
};

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function resolvePostgresConnectionUrl(explicitUrl?: string): string {
  return (
    explicitUrl?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ''
  );
}

/**
 * Vérifie que la configuration de base de données en production impose PostgreSQL.
 * Refuse tout démarrage silencieux sur SQLite ou /tmp/restomax.db en production.
 */
export function assertProductionDatabaseConfig(explicitUrl?: string): string {
  const allowSqliteOverride = process.env.ALLOW_SQLITE_IN_PROD === 'true';
  const clientEnv = (process.env.DATABASE_CLIENT || '').trim().toLowerCase();
  const pgUrl = resolvePostgresConnectionUrl(explicitUrl);

  if (clientEnv && !['pg', 'postgres', 'postgresql'].includes(clientEnv)) {
    if (!allowSqliteOverride) {
      throw new Error(
        `Configuration base de données invalide en production : DATABASE_CLIENT="${clientEnv}" interdit. PostgreSQL (DATABASE_CLIENT=pg) est obligatoire en production.`,
      );
    }
  }

  if (!pgUrl) {
    if (!allowSqliteOverride) {
      throw new Error(
        'Configuration PostgreSQL manquante en production : définissez DATABASE_URL (fallback SQLite /tmp/restomax.db désactivé).',
      );
    }
  }

  return pgUrl;
}

function resolveDefaultDbPath(): string {
  if (isProductionRuntime() && process.env.ALLOW_SQLITE_IN_PROD !== 'true') {
    throw new Error(
      'SQLite interdit en production : configurez DATABASE_CLIENT=pg et DATABASE_URL.',
    );
  }
  const configured = process.env.DATABASE_PATH?.trim();
  const dbPath =
    configured || path.resolve(process.cwd(), 'data/restomax.db');
  if (dbPath !== ':memory:') {
    ensureDir(path.dirname(dbPath));
  }
  return dbPath;
}

export function buildSqliteKnexConfig(
  filename?: string,
  poolMax = 5,
): Knex.Config {
  const target = filename || resolveDefaultDbPath();
  if (target !== ':memory:') {
    ensureDir(path.dirname(target));
  }
  return {
    client: 'better-sqlite3',
    connection: { filename: target },
    useNullAsDefault: true,
    pool: {
      min: 1,
      max: 1,
      afterCreate: (
        conn: { pragma?: (sql: string) => void },
        done: (err: Error | null, conn: unknown) => void,
      ) => {
        try {
          if (typeof conn.pragma === 'function') {
            conn.pragma('foreign_keys = ON');
            conn.pragma('busy_timeout = 10000');
            if (target !== ':memory:') {
              conn.pragma('journal_mode = WAL');
            }
          }
          done(null, conn);
        } catch (err) {
          done(err as Error, conn);
        }
      },
    },
    migrations: {
      migrationSource: lazyStaticMigrationSource,
    },
  };
}

export function resolvePostgresSslConfig(useSsl: boolean): false | {
  rejectUnauthorized: boolean;
  ca?: string;
} {
  if (!useSsl) return false;
  const rawCa = (process.env.PG_SSL_CA || process.env.DATABASE_SSL_CA || '').trim();
  const ca = rawCa ? rawCa.replace(/\\n/g, '\n') : undefined;
  const rejectUnauthorized =
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false';
  return ca ? { rejectUnauthorized, ca } : { rejectUnauthorized };
}

export function shouldEnablePostgresSsl(connectionUrl?: string): boolean {
  const rawSetting = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (rawSetting === 'true') return true;
  if (rawSetting === 'false') return false;

  const rawUrl = (connectionUrl || process.env.DATABASE_URL || '').trim();
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const explicitSslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    const explicitSsl = parsed.searchParams.get('ssl')?.toLowerCase();
    if (explicitSslMode === 'disable' || explicitSsl === 'false') return false;
    if (explicitSslMode && explicitSslMode !== 'disable') return true;
    if (explicitSsl === 'true') return true;
    const host = parsed.hostname.toLowerCase();
    return !(
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.internal')
    );
  } catch {
    throw new Error('DATABASE_URL invalide : impossible de déterminer la configuration TLS.');
  }
}

export function buildPostgresKnexConfig(connectionUrl?: string): Knex.Config {
  const rawUrl = resolvePostgresConnectionUrl(connectionUrl);
  const useSsl = shouldEnablePostgresSsl(rawUrl);

  const defaultMin = 2;
  const defaultMax = 15;
  const parsedMin = Number(process.env.DB_POOL_MIN ?? defaultMin);
  const parsedMax = Number(process.env.DB_POOL_MAX ?? defaultMax);
  const poolMin = Number.isFinite(parsedMin) && parsedMin >= 0 ? parsedMin : defaultMin;
  const poolMax = Number.isFinite(parsedMax) && parsedMax >= 1 ? parsedMax : defaultMax;

  return {
    client: 'pg',
    connection: rawUrl
      ? {
          connectionString: rawUrl,
          ssl: resolvePostgresSslConfig(useSsl),
          connectionTimeoutMillis: 15_000,
          statement_timeout: 15_000,
          query_timeout: 15_000,
        }
      : undefined,
    pool: {
      min: poolMin,
      max: Math.max(poolMax, poolMin),
      acquireTimeoutMillis: 30_000,
      createTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      reapIntervalMillis: 1_000,
      propagateCreateError: false,
      afterCreate: (
        conn: {
          query: (
            sql: string,
            cb: (err: Error | null) => void,
          ) => void;
        },
        done: (err: Error | null, conn: unknown) => void,
      ) => {
        conn.query(
          "SET statement_timeout = 15000; SET lock_timeout = 5000; SET idle_in_transaction_session_timeout = 30000; SET TIME ZONE 'UTC';",
          (err) => done(err, conn),
        );
      },
    },
    migrations: {
      migrationSource: lazyStaticMigrationSource,
    },
  };
}

export function resolveActiveKnexConfig(options?: {
  filename?: string;
  forceSqlite?: boolean;
}): Knex.Config {
  if (options?.forceSqlite || options?.filename) {
    return buildSqliteKnexConfig(
      options?.filename,
      options?.filename === ':memory:' ? 1 : 5,
    );
  }

  const clientEnv = (process.env.DATABASE_CLIENT || '').trim().toLowerCase();
  const pgUrl = resolvePostgresConnectionUrl();
  const isProd = isProductionRuntime();

  if (isProd && process.env.ALLOW_SQLITE_IN_PROD !== 'true') {
    const validatedUrl = assertProductionDatabaseConfig();
    return buildPostgresKnexConfig(validatedUrl);
  }

  if (['pg', 'postgres', 'postgresql'].includes(clientEnv) || (!clientEnv && pgUrl)) {
    if (!pgUrl) {
      throw new Error(
        'DATABASE_CLIENT=pg configuré sans DATABASE_URL.',
      );
    }
    return buildPostgresKnexConfig(pgUrl);
  }

  return buildSqliteKnexConfig(undefined, 5);
}

const knexConfig: Record<string, Knex.Config> = {
  development: {
    client: 'better-sqlite3',
    connection: {
      filename:
        process.env.DATABASE_PATH?.trim() ||
        path.resolve(process.cwd(), 'data/restomax.db'),
    },
    useNullAsDefault: true,
    pool: { min: 1, max: 5 },
    migrations: {
      migrationSource: lazyStaticMigrationSource,
    },
  },
  test: {
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
    pool: { min: 1, max: 1 },
    migrations: {
      migrationSource: lazyStaticMigrationSource,
    },
  },
  production: buildPostgresKnexConfig(),
};

export default knexConfig;
