import type { Knex } from 'knex';
import { getDbClientType } from '../knex.ts';

export const config = { transaction: false };

interface SqlitePragmaColumn {
  name: string;
  notnull: number;
}

interface SqliteDbHandle {
  pragma: (sql: string) => unknown;
  exec: (sql: string) => unknown;
  prepare: (sql: string) => {
    all: (...params: unknown[]) => unknown[];
    get: (...params: unknown[]) => unknown;
  };
}

/**
 * Migration réversible :
 * - Ajoute `users.username` (identifiant de connexion simple pour les employés sans e-mail, ex. serveurs/cuisiniers)
 * - Rend `users.email` nullable afin de ne pas imposer d'adresse e-mail aux employés concernés
 * - Ajoute des index uniques insensibles à la casse sur `lower(username)` et `lower(email)` (valeurs non nulles)
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;

  if (getDbClientType(knex) === 'pg') {
    await knex.transaction(async (trx) => {
      if (!(await trx.schema.hasColumn('users', 'username'))) {
        await trx.raw('ALTER TABLE users ADD COLUMN username TEXT');
      }
      await trx.raw('ALTER TABLE users ALTER COLUMN email DROP NOT NULL');
      await trx.raw('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_unique');
      await trx.raw('ALTER TABLE users DROP CONSTRAINT IF EXISTS uq_users_tenant_email');
      await trx.raw('DROP INDEX IF EXISTS users_email_unique');
      await trx.raw('DROP INDEX IF EXISTS uq_users_tenant_email');
      await trx.raw(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_ci ON users (lower(email)) WHERE email IS NOT NULL',
      );
      await trx.raw(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_ci ON users (lower(username)) WHERE username IS NOT NULL',
      );
      await trx.raw(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_tenant_email ON users (tenant_id, email) WHERE email IS NOT NULL',
      );
    });
    return;
  }

  // SQLite : `ALTER COLUMN email DROP NOT NULL` n'est pas supporté nativement.
  // On reconstruit `users` hors transaction sous `PRAGMA foreign_keys = OFF` sur la même connexion
  // afin de préserver toutes les données et clés étrangères existantes.
  const client = knex.client as unknown as {
    acquireConnection: () => Promise<SqliteDbHandle>;
    releaseConnection: (conn: SqliteDbHandle) => Promise<void>;
  };
  const db = await client.acquireConnection();
  try {
    const columns = db.prepare("PRAGMA table_info('users')").all() as SqlitePragmaColumn[];
    const emailCol = columns.find((c) => c.name === 'email');

    if (emailCol && emailCol.notnull === 1) {
      const tableRow = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
        .get() as { sql?: string } | undefined;

      if (tableRow?.sql) {
        const patchedTableSql = tableRow.sql
          .replace(
            /create\s+table\s+(?:[`"\[]?users[`"\]]?)/i,
            'CREATE TABLE users_rebuild_tmp',
          )
          .replace(
            /([`"]?email[`"]?\s+(?:varchar\([^)]+\)|text|string))\s+not\s+null/i,
            '$1',
          );

        if (patchedTableSql !== tableRow.sql) {
          const indexes = db
            .prepare(
              "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'users' AND sql IS NOT NULL",
            )
            .all() as Array<{ name: string; sql: string }>;
          const colList = columns.map((c) => `"${c.name}"`).join(', ');

          db.pragma('foreign_keys = OFF');
          try {
            db.exec('BEGIN IMMEDIATE');
            db.exec(patchedTableSql);
            db.exec(
              `INSERT INTO users_rebuild_tmp (${colList}) SELECT ${colList} FROM users`,
            );
            db.exec('DROP TABLE users');
            db.exec('ALTER TABLE users_rebuild_tmp RENAME TO users');
            for (const idx of indexes) {
              db.exec(idx.sql);
            }
            db.exec('COMMIT');
          } catch (err) {
            try {
              db.exec('ROLLBACK');
            } catch {
              // ignore rollback error
            }
            throw err;
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
      }
    }
  } finally {
    await client.releaseConnection(db);
  }

  if (!(await knex.schema.hasColumn('users', 'username'))) {
    await knex.raw('ALTER TABLE users ADD COLUMN username TEXT');
  }
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_ci ON users (lower(email)) WHERE email IS NOT NULL',
  );
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_ci ON users (lower(username)) WHERE username IS NOT NULL',
  );
}

export async function down(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('users'))) return;

  if (getDbClientType(knex) === 'pg') {
    await knex.transaction(async (trx) => {
      await trx.raw('DROP INDEX IF EXISTS uq_users_username_ci');
      await trx.raw('DROP INDEX IF EXISTS uq_users_email_ci');
      if (await trx.schema.hasColumn('users', 'username')) {
        await trx.raw('ALTER TABLE users DROP COLUMN username');
      }
      const nullCountRow = await trx('users')
        .whereNull('email')
        .count<{ count: string | number }>('* as count')
        .first();
      if (Number(nullCountRow?.count || 0) === 0) {
        await trx.raw('ALTER TABLE users ALTER COLUMN email SET NOT NULL');
      }
    });
    return;
  }

  await knex.raw('DROP INDEX IF EXISTS uq_users_username_ci');
  await knex.raw('DROP INDEX IF EXISTS uq_users_email_ci');
  if (await knex.schema.hasColumn('users', 'username')) {
    await knex.raw('ALTER TABLE users DROP COLUMN username');
  }
}
