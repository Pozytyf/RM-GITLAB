import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import { staticMigrationSource } from '../server/db/migrationSource.ts';
import { buildPostgresKnexConfig } from '../server/db/knexfile.ts';
import { resolveSafeBaseUrl } from '../server/controllers/authController.ts';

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

test('PostgreSQL pool defaults are suitable for a persistent Node.js server', () => {
  const prevMin = process.env.DB_POOL_MIN;
  const prevMax = process.env.DB_POOL_MAX;

  try {
    delete process.env.DB_POOL_MIN;
    delete process.env.DB_POOL_MAX;
    const config = buildPostgresKnexConfig(
      'postgres://user:pass@localhost:5432/restomax',
    );
    assert.equal(config.pool?.min, 2);
    assert.equal(config.pool?.max, 15);
    assert.ok(config.migrations?.migrationSource);
  } finally {
    if (prevMin === undefined) delete process.env.DB_POOL_MIN;
    else process.env.DB_POOL_MIN = prevMin;
    if (prevMax === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = prevMax;
  }
});

test('production canonical URL requires APP_URL or the configured public host', () => {
  const prev = {
    appUrl: process.env.APP_URL,
    nodeEnv: process.env.NODE_ENV,
    railwayDomain: process.env.RAILWAY_PUBLIC_DOMAIN,
  };

  try {
    delete process.env.APP_URL;
    delete process.env.RAILWAY_PUBLIC_DOMAIN;
    process.env.NODE_ENV = 'production';

    const fakeReq = {
      get: () => undefined,
      headers: {},
      secure: true,
    } as unknown as Request;

    assert.throws(() => resolveSafeBaseUrl(fakeReq), /APP_URL/);

    process.env.RAILWAY_PUBLIC_DOMAIN = 'restomax-prod.example.com';
    assert.equal(
      resolveSafeBaseUrl(fakeReq),
      'https://restomax-prod.example.com',
    );

    process.env.APP_URL = 'https://restomax.example.com/path';
    assert.equal(resolveSafeBaseUrl(fakeReq), 'https://restomax.example.com');
  } finally {
    if (prev.appUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prev.appUrl;
    if (prev.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prev.nodeEnv;
    if (prev.railwayDomain === undefined) delete process.env.RAILWAY_PUBLIC_DOMAIN;
    else process.env.RAILWAY_PUBLIC_DOMAIN = prev.railwayDomain;
  }
});

test('legacy hosted-platform and AI Studio manifests are absent', () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.join(root, 'vercel.json')), false);
  assert.equal(fs.existsSync(path.join(root, 'metadata.json')), false);
  assert.equal(fs.existsSync(path.join(root, 'api/index.ts')), false);
});
