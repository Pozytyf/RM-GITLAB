import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import {
  getActiveTransaction,
  getDbClientType,
  getDbScope,
  getKnex,
  scopeByTenant,
  withTransaction,
} from '../knex.ts';
import { AppError } from '../services/errors.ts';

export interface BaseRepositoryOptions {
  tableName?: string;
  tenantColumn?: string;
}

/**
 * Classe de base pour tous les repositories backend.
 * Utilise exclusivement Knex (PostgreSQL en production, SQLite local en dev/test)
 * avec isolation multi-tenant obligatoire et support des transactions propagées.
 */
export abstract class BaseRepository<
  TRecord extends Record<string, unknown> = Record<string, unknown>,
> {
  protected readonly tableName: string;
  protected readonly tenantColumn: string;

  constructor(options: BaseRepositoryOptions = {}) {
    this.tableName = options.tableName || '';
    this.tenantColumn = options.tenantColumn || 'restaurant_id';
  }

  protected get knex(): Knex {
    return getKnex();
  }

  protected kx(trx?: Knex | Knex.Transaction): Knex {
    return (trx || getActiveTransaction() || this.knex) as Knex;
  }

  protected nextId(prefix: string): string {
    return generateId(prefix);
  }

  /**
   * Valide qu'un identifiant de tenant non vide est présent avant toute requête isolée.
   */
  public requireTenantId(tenantId: string | null | undefined): string {
    if (!tenantId || typeof tenantId !== 'string' || tenantId.trim().length === 0) {
      throw new AppError(
        403,
        'Isolation multi-tenant : identifiant tenant manquant.',
      );
    }
    return tenantId.trim();
  }

  /**
   * Vérifie qu'un enregistrement appartient bien au tenant attendu.
   */
  public assertOwnership(
    recordTenantId: string | null | undefined,
    expectedTenantId: string,
  ): void {
    const validTenant = this.requireTenantId(expectedTenantId);
    if (!recordTenantId || recordTenantId !== validTenant) {
      throw new AppError(403, 'Accès inter-tenant interdit.');
    }
  }

  /**
   * Retourne un QueryBuilder Knex pré-filtré par `tenantId` sur la table du repository.
   */
  protected queryForTenant(
    tenantId: string | null | undefined,
    tableOverride?: string,
    columnOverride?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const targetTable = tableOverride || this.tableName;
    if (!targetTable) {
      throw new Error('BaseRepository: tableName requis pour queryForTenant.');
    }
    return scopeByTenant(
      this.kx(trx)<TRecord>(targetTable),
      this.requireTenantId(tenantId),
      columnOverride || this.tenantColumn,
    );
  }

  /**
   * Lecture asynchrone strictement bornée au tenant courant.
   */
  public async findAllByTenant(
    tenantId: string | null | undefined,
    orderByColumn?: string,
    direction: 'asc' | 'desc' = 'asc',
    trx?: Knex | Knex.Transaction,
  ): Promise<TRecord[]> {
    const qb = this.queryForTenant(tenantId, undefined, undefined, trx).select('*');
    if (orderByColumn) {
      qb.orderBy(orderByColumn, direction);
    }
    return (await qb) as TRecord[];
  }

  /**
   * Lecture d'un enregistrement par ID + tenantId (empêche toute fuite cross-tenant).
   */
  public async findByIdAndTenant(
    id: string,
    tenantId: string | null | undefined,
    trx?: Knex | Knex.Transaction,
  ): Promise<TRecord | undefined> {
    return (await this.queryForTenant(tenantId, undefined, undefined, trx)
      .where('id', id as never)
      .first()) as TRecord | undefined;
  }

  /**
   * Insertion sécurisée : force systématiquement la colonne tenant au `tenantId` actif.
   */
  public async insertForTenant(
    tenantId: string | null | undefined,
    data: Record<string, unknown>,
    trx?: Knex | Knex.Transaction,
  ): Promise<void> {
    const validTenant = this.requireTenantId(tenantId);
    await this.kx(trx)(this.tableName).insert({
      ...data,
      [this.tenantColumn]: validTenant,
    });
  }

  /**
   * Mise à jour strictement bornée au tenant (impossible de modifier `id` ou la colonne tenant).
   */
  public async updateByIdAndTenant(
    id: string,
    tenantId: string | null | undefined,
    patch: Record<string, unknown>,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const validTenant = this.requireTenantId(tenantId);
    const cleanPatch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k !== 'id' && k !== this.tenantColumn && v !== undefined) {
        cleanPatch[k] = v;
      }
    }
    if (Object.keys(cleanPatch).length === 0) return 0;

    return Number(
      await this.kx(trx)(this.tableName)
        .where({ id, [this.tenantColumn]: validTenant })
        .update(cleanPatch),
    );
  }

  /**
   * Suppression strictement bornée au tenant.
   */
  public async deleteByIdAndTenant(
    id: string,
    tenantId: string | null | undefined,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const validTenant = this.requireTenantId(tenantId);
    return Number(
      await this.kx(trx)(this.tableName)
        .where({ id, [this.tenantColumn]: validTenant })
        .del(),
    );
  }

  /**
   * Comptage strictement borné au tenant.
   */
  public async countByTenant(
    tenantId: string | null | undefined,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const validTenant = this.requireTenantId(tenantId);
    const row = (await this.kx(trx)(this.tableName)
      .where(this.tenantColumn, validTenant)
      .count<{ c: string | number }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  /**
   * Exécute un bloc dans une transaction ACID Knex (réutilise une transaction existante si fournie).
   */
  public async runInTransaction<T>(
    fn: (trx: Knex.Transaction) => Promise<T>,
    trx?: Knex | Knex.Transaction,
  ): Promise<T> {
    return withTransaction(fn, trx);
  }
}

/**
 * Enveloppe un repository afin que chaque appel asynchrone sur PostgreSQL
 * sans transaction active ouvre automatiquement une transaction scopée
 * propageant `SET LOCAL app.current_tenant_id / app.current_global_role / app.bypass_rls`.
 */
export function createScopedRepositoryProxy<T extends BaseRepository>(repo: T): T {
  return new Proxy(repo, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      const methodName = String(prop);
      if (
        methodName === 'requireTenantId' ||
        methodName === 'assertOwnership' ||
        methodName === 'runInTransaction'
      ) {
        return value.bind(target);
      }

      return function scopedMethod(this: unknown, ...args: unknown[]) {
        const result = value.apply(target, args);
        if (
          result &&
          typeof (result as Promise<unknown>).then === 'function' &&
          getDbClientType() === 'pg' &&
          getDbScope() &&
          !getActiveTransaction()
        ) {
          return withTransaction(() => value.apply(target, args));
        }
        return result;
      };
    },
  });
}

