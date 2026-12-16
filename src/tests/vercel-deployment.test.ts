import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import { staticMigrationSource } from '../server/db/migrationSource.ts';
import { buildPostgresKnexConfig } from '../server/db/knexfile.ts';
import { resolveSafeBaseUrl } from '../server/controllers/authController.ts';
import { resetDatabaseForTests } from '../server/db.ts';
import handler, { getVercelExpressApp } from '../../api/index.ts';

test('staticMigrationSource matches every migration file on disk in sorted order', async () => {
  const migrationsDir = path.resolve(process.cwd(), 'src/server/migrations');
  const diskMigrations = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.ts'))
    .sort();

  const bundledMigrations = await staticMigrationSource.getMigrations([]);
  assert.deepEqual(bundledMigrations, diskMigrations);

  for (const name of bundledMigrations) {
    const mod = await staticMigrationSource.getMigration(name);
    assert.equal(typeof mod.up, 'function', `Missing up() in ${name}`);
    assert.equal(typeof mod.down, 'function', `Missing down() in ${name}`);
  }
});

test('buildPostgresKnexConfig adapts pool sizing for Vercel serverless', () => {
  const prevVercel = process.env.VERCEL;
  const prevMin = process.env.DB_POOL_MIN;
  const prevMax = process.env.DB_POOL_MAX;

  try {
    delete process.env.DB_POOL_MIN;
    delete process.env.DB_POOL_MAX;

    process.env.VERCEL = '1';
    const vercelCfg = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/restomax');
    assert.equal(vercelCfg.pool?.min, 0);
    assert.equal(vercelCfg.pool?.max, 3);
    assert.ok(vercelCfg.migrations?.migrationSource);

    delete process.env.VERCEL;
    const serverCfg = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/restomax');
    assert.equal(serverCfg.pool?.min, 2);
    assert.equal(serverCfg.pool?.max, 15);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevMin === undefined) delete process.env.DB_POOL_MIN;
    else process.env.DB_POOL_MIN = prevMin;
    if (prevMax === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = prevMax;
  }
});

test('resolveSafeBaseUrl falls back to Vercel domain when APP_URL is omitted on Vercel', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevVercel = process.env.VERCEL;
  const prevProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const prevVercelUrl = process.env.VERCEL_URL;

  try {
    delete process.env.APP_URL;
    process.env.NODE_ENV = 'production';
    process.env.VERCEL = '1';
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'restomax-app.vercel.app';
    process.env.VERCEL_URL = 'restomax-app-git-main.vercel.app';

    const fakeReq = {
      get: () => undefined,
      headers: {},
      secure: true,
    } as unknown as Request;

    assert.equal(resolveSafeBaseUrl(fakeReq), 'https://restomax-app.vercel.app');

    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    assert.equal(
      resolveSafeBaseUrl(fakeReq),
      'https://restomax-app-git-main.vercel.app',
    );

    delete process.env.VERCEL;
    delete process.env.VERCEL_URL;
    assert.throws(() => resolveSafeBaseUrl(fakeReq), /APP_URL/);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevProdUrl === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevProdUrl;
    if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = prevVercelUrl;
  }
});

test('Vercel serverless handler serves /api/health and caches Express instance', async () => {
  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_CLIENT: process.env.DATABASE_CLIENT,
    DATABASE_PATH: process.env.DATABASE_PATH,
    JWT_SECRET: process.env.JWT_SECRET,
  };

  try {
    await resetDatabaseForTests();
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_CLIENT = 'sqlite';
    process.env.DATABASE_PATH = ':memory:';
    process.env.JWT_SECRET = 'a'.repeat(64);

    const app1 = await getVercelExpressApp();
    const app2 = await getVercelExpressApp();
    assert.equal(app1, app2);

    const request = (await import('supertest')).default;
    const res = await request(app1).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.service, 'restomax');
    assert.equal(typeof handler, 'function');
  } finally {
    await resetDatabaseForTests();
    if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.DATABASE_CLIENT === undefined) delete process.env.DATABASE_CLIENT;
    else process.env.DATABASE_CLIENT = prevEnv.DATABASE_CLIENT;
    if (prevEnv.DATABASE_PATH === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = prevEnv.DATABASE_PATH;
    if (prevEnv.JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevEnv.JWT_SECRET;
  }
});
