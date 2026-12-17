import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPostgresKnexConfig,
  shouldEnablePostgresSsl,
} from '../server/db/knexfile.ts';

test('PostgreSQL TLS defaults to enabled for remote hosts and disabled for local/private hosts', () => {
  const previous = process.env.DATABASE_SSL;
  try {
    delete process.env.DATABASE_SSL;
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@localhost:5432/app'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@127.0.0.1:5432/app'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@db.internal:5432/app'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@db.example.com:5432/app'),
      true,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@db.example.com:5432/app?sslmode=disable'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@db.example.com:5432/app?sslmode=require'),
      true,
    );
    process.env.DATABASE_SSL = 'false';
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pass@db.example.com:5432/app'),
      false,
    );
  } finally {
    if (previous === undefined) delete process.env.DATABASE_SSL;
    else process.env.DATABASE_SSL = previous;
  }
});

test('PostgreSQL connection pool has explicit persistent-server defaults', () => {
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
  } finally {
    if (prevMin === undefined) delete process.env.DB_POOL_MIN;
    else process.env.DB_POOL_MIN = prevMin;
    if (prevMax === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = prevMax;
  }
});

test('Docker production runtime is self-contained and starts the Node server', () => {
  const root = process.cwd();
  const pkg = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { engines?: { node?: string }; dependencies?: Record<string, string>; scripts?: Record<string, string> };
  assert.ok(pkg.engines?.node);
  assert.ok(pkg.dependencies?.tsx);
  assert.equal(pkg.scripts?.start, 'NODE_ENV=production tsx server.ts');
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /FROM node:22-bookworm-slim/);
  assert.match(dockerfile, /npm run build/);
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /CMD \["node", "--import", "tsx", "server\.ts"\]/);
});
