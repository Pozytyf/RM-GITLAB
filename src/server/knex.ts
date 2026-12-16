import { AsyncLocalStorage } from 'node:async_hooks';
import knex, { type Knex } from 'knex';
import {
  buildPostgresKnexConfig,
  resolveActiveKnexConfig,
} from './db/knexfile.ts';

export interface DbScopeContext {
  tenantId?: string | null;
  globalRole?: string | null;
  bypassRls?: boolean;
  trx?: Knex.Transaction;
}

const dbScopeStorage = new AsyncLocalStorage<DbScopeContext>();

declare global {
  var __restomaxKnex: Knex | undefined;
}

let singletonKnex: Knex | null = null;

function attachKnexListeners(instance: Knex): void {
  instance.on('query-error', (error: unknown, obj: { sql?: string } | undefined) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[DB Query Error]', message, obj?.sql ? `| SQL: ${obj.sql.slice(0, 120)}` : '');
  });

  const pool = (instance.client as { pool?: { on?: (ev: string, cb: (err: Error) => void) => void } })?.pool;
  if (pool && typeof pool.on === 'function') {
    pool.on('error', (err: Error) => {
      console.error('[DB Pool Error]', err.message);
    });
  }
}

export function createKnexInstance(options?: {
  filename?: string;
  forceSqlite?: boolean;
  postgresUrl?: string;
}): Knex {
  const cfg = options?.postgresUrl
    ? buildPostgresKnexConfig(options.postgresUrl)
    : resolveActiveKnexConfig(options);
  const instance = knex(cfg);
  attachKnexListeners(instance);
  return instance;
}

export function getKnex(): Knex {
  if (singletonKnex) {
    return singletonKnex;
  }
  if (globalThis.__restomaxKnex) {
    singletonKnex = globalThis.__restomaxKnex;
    return singletonKnex;
  }

  singletonKnex = createKnexInstance();
  globalThis.__restomaxKnex = singletonKnex;
  return singletonKnex;
}

export function setKnexInstance(instance: Knex | null): void {
  singletonKnex = instance;
  globalThis.__restomaxKnex = instance ?? undefined;
  if (instance) {
    attachKnexListeners(instance);
  }
}

export function getDbClientType(kx?: Knex): 'pg' | 'sqlite' {
  const instance = kx || getKnex();
  const clientName = String(instance.client?.config?.client || '').toLowerCase();
  if (clientName === 'pg' || clientName === 'postgres' || clientName === 'postgresql') {
    return 'pg';
  }
  return 'sqlite';
}

export function getDbScope(): DbScopeContext | undefined {
  return dbScopeStorage.getStore();
}

export function getActiveTransaction(): Knex.Transaction | undefined {
  return dbScopeStorage.getStore()?.trx;
}

export function runWithDbContext<T>(
  context: Omit<DbScopeContext, 'trx'>,
  fn: () => T,
): T {
  const current = dbScopeStorage.getStore();
  return dbScopeStorage.run(
    {
      ...context,
      trx: current?.trx,
    },
    fn,
  );
}

export function runWithTenantContext<T>(tenantId: string, fn: () => T): T {
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim().length === 0) {
    throw new Error('Contexte tenant obligatoire pour runWithTenantContext.');
  }
  return runWithDbContext(
    { tenantId: tenantId.trim(), globalRole: null, bypassRls: false },
    fn,
  );
}

export function runWithSuperAdminContext<T>(fn: () => T): T {
  return runWithDbContext(
    { tenantId: null, globalRole: 'SUPER_ADMIN', bypassRls: false },
    fn,
  );
}

export function runWithBypassRls<T>(fn: () => T): T {
  return runWithDbContext(
    { tenantId: null, globalRole: null, bypassRls: true },
    fn,
  );
}

/**
 * Propage de manière atomique et locale à la transaction PostgreSQL les GUC RLS
 * (`app.current_tenant_id`, `app.current_global_role`, `app.bypass_rls`).
 */
export async function applyPgRlsSettings(
  trx: Knex.Transaction,
  scope?: DbScopeContext,
): Promise<void> {
  if (getDbClientType(trx) !== 'pg') return;
  const active = scope || dbScopeStorage.getStore();
  const tenantId = active?.tenantId ? String(active.tenantId).trim() : '';
  const globalRole = active?.globalRole ? String(active.globalRole).trim() : '';
  const bypassRls = active?.bypassRls ? 'true' : 'false';

  await trx.raw(
    "SELECT set_config('app.current_tenant_id', ?, true), set_config('app.current_global_role', ?, true), set_config('app.bypass_rls', ?, true)",
    [tenantId, globalRole, bypassRls],
  );
}

export async function withTransaction<T>(
  fn: (trx: Knex.Transaction) => Promise<T>,
  kxOrTrx?: Knex | Knex.Transaction,
): Promise<T> {
  const currentScope = dbScopeStorage.getStore();

  if (kxOrTrx && 'isTransaction' in kxOrTrx && kxOrTrx.isTransaction) {
    const existingTrx = kxOrTrx as Knex.Transaction;
    const nestedScope: DbScopeContext = { ...currentScope, trx: existingTrx };
    return dbScopeStorage.run(nestedScope, async () => {
      // A caller may have changed tenant/super-admin scope while reusing an
      // existing transaction. Re-apply the GUCs on that exact connection.
      await applyPgRlsSettings(existingTrx, nestedScope);
      try {
        return await fn(existingTrx);
      } finally {
        // Restore the caller's scope before control returns to its code.
        await applyPgRlsSettings(existingTrx, currentScope);
      }
    });
  }

  if (!kxOrTrx && currentScope?.trx) {
    return currentScope.trx.transaction(async (savepointTrx) => {
      const nestedScope: DbScopeContext = { ...currentScope, trx: savepointTrx };
      // Establish the active scope on the savepoint's connection.
      await applyPgRlsSettings(savepointTrx, nestedScope);
      try {
        return await dbScopeStorage.run(nestedScope, () => fn(savepointTrx));
      } finally {
        // SET LOCAL survives RELEASE SAVEPOINT. Restore the parent tenant
        // before releasing it, otherwise subsequent parent queries run as the
        // nested tenant.
        await applyPgRlsSettings(savepointTrx, currentScope);
      }
    });
  }

  const base = kxOrTrx || getKnex();
  const runTx = () =>
    base.transaction(async (trx) => {
      await applyPgRlsSettings(trx, currentScope);
      return dbScopeStorage.run({ ...currentScope, trx }, () => fn(trx));
    });

  if (getDbClientType(base) === 'sqlite') {
    const maxAttempts = 6;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await runTx();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        const isSqliteBusy =
          code === 'SQLITE_BUSY' || /database is locked|SQLITE_BUSY/i.test(msg);
        if (!isSqliteBusy || attempt === maxAttempts - 1) {
          throw err;
        }
        const jitterMs = 20 + Math.floor(Math.random() * 45) * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, jitterMs));
      }
    }
  }

  return runTx();
}

/**
 * Ouvre une transaction scopée sur un tenant précis et propage
 * `app.current_tenant_id` (portée transactionnelle locale) sur PostgreSQL
 * afin d'activer les politiques RLS au niveau SGBD.
 */
export async function withTenantTransaction<T>(
  tenantId: string,
  fn: (trx: Knex.Transaction) => Promise<T>,
  kxOrTrx?: Knex | Knex.Transaction,
): Promise<T> {
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim().length === 0) {
    throw new Error('Contexte tenant obligatoire pour la transaction.');
  }
  const cleanTenantId = tenantId.trim();
  const parentScope = dbScopeStorage.getStore();
  const explicitTrx =
    kxOrTrx && 'isTransaction' in kxOrTrx && kxOrTrx.isTransaction
      ? (kxOrTrx as Knex.Transaction)
      : undefined;
  try {
    return await runWithTenantContext(cleanTenantId, () =>
      withTransaction(async (trx) => {
        await applyPgRlsSettings(trx, {
          tenantId: cleanTenantId,
          globalRole: null,
          bypassRls: false,
        });
        return fn(trx);
      }, kxOrTrx),
    );
  } finally {
    // runWithTenantContext deliberately isolates the child scope. Restore the
    // parent GUC after its savepoint has been released, because PostgreSQL
    // preserves SET LOCAL values from a successfully released savepoint.
    const restoreTrx = parentScope?.trx || explicitTrx;
    if (restoreTrx) {
      await applyPgRlsSettings(restoreTrx, parentScope);
    }
  }
}

export async function runKnexMigrationsWithLock(kx?: Knex): Promise<void> {
  const instance = kx || getKnex();
  const clientType = getDbClientType(instance);

  if (clientType === 'pg') {
    const lockId = 842910421;
    await instance.raw('SELECT pg_advisory_lock(?)', [lockId]);
    try {
      await instance.migrate.latest();
    } finally {
      try {
        await instance.raw('SELECT pg_advisory_unlock(?)', [lockId]);
      } catch (unlockErr) {
        console.error('[DB] Échec libération advisory lock PG:', unlockErr);
      }
    }
    return;
  }

  await instance.raw('PRAGMA foreign_keys = ON');
  await instance.raw('PRAGMA busy_timeout = 5000');
  await instance.migrate.latest();
}

export async function verifyDatabaseReady(
  kx?: Knex,
): Promise<{ connected: boolean; client: 'pg' | 'sqlite'; latencyMs: number }> {
  const instance = kx || getKnex();
  const client = getDbClientType(instance);
  const start = Date.now();
  await instance.raw('SELECT 1');

  // RLS is not a security boundary when the application connects as a
  // PostgreSQL SUPERUSER or BYPASSRLS role. Fail closed in production rather
  // than reporting a healthy database with ineffective tenant isolation.
  if (client === 'pg' && (process.env.NODE_ENV === 'production' || process.env.VERCEL)) {
    const roleResult = await instance.raw(`
      SELECT r.rolname, r.rolsuper, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    const role = roleResult.rows?.[0] as
      | { rolname: string; rolsuper: boolean; rolbypassrls: boolean }
      | undefined;
    if (!role || role.rolsuper || role.rolbypassrls) {
      throw new Error(
        'Rôle PostgreSQL non sûr pour la production : utilisez un rôle applicatif dédié sans SUPERUSER ni BYPASSRLS.',
      );
    }
  }

  return {
    connected: true,
    client,
    latencyMs: Date.now() - start,
  };
}

export async function closeDatabase(): Promise<void> {
  const target = singletonKnex || globalThis.__restomaxKnex;
  singletonKnex = null;
  globalThis.__restomaxKnex = undefined;
  if (target) {
    await target.destroy();
  }
}

/**
 * Helper d'isolation multi-tenant sur QueryBuilder Knex :
 * interdit toute requête dépourvue d'un `tenantId` valide.
 */
export function scopeByTenant<
  TRecord extends Record<string, unknown>,
  TResult,
>(
  qb: Knex.QueryBuilder<TRecord, TResult>,
  tenantId: string | null | undefined,
  tenantColumn = 'restaurant_id',
): Knex.QueryBuilder<TRecord, TResult> {
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim().length === 0) {
    throw new Error(
      `Isolation multi-tenant requise : identifiant tenant manquant pour la colonne "${tenantColumn}".`,
    );
  }
  return qb.where(tenantColumn, tenantId.trim() as never);
}

/**
 * Raccourci Knex pré-scopé pour une table métier isolée par `restaurant_id`.
 */
export function forTenant<TRecord extends Record<string, unknown> = Record<string, unknown>>(
  tableName: string,
  tenantId: string | null | undefined,
  tenantColumn = 'restaurant_id',
  kx?: Knex,
) {
  return scopeByTenant((kx || getKnex())<TRecord>(tableName), tenantId, tenantColumn);
}

/**
 * Garde applicative vérifiant qu'une ressource chargée appartient bien au tenant actif.
 */
export function assertSameTenant(
  recordTenantId: string | null | undefined,
  expectedTenantId: string,
): void {
  if (!expectedTenantId || !recordTenantId || recordTenantId !== expectedTenantId) {
    throw new Error('Accès inter-tenant refusé.');
  }
}
