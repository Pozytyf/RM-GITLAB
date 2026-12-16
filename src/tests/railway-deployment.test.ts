import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import {
  buildPostgresKnexConfig,
  shouldEnablePostgresSsl,
} from '../server/db/knexfile.ts';
import { resolveSafeBaseUrl } from '../server/controllers/authController.ts';

test('resolveSafeBaseUrl falls back to RAILWAY_PUBLIC_DOMAIN when APP_URL is omitted on Railway', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevVercel = process.env.VERCEL;
  const prevRailwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;

  try {
    delete process.env.APP_URL;
    delete process.env.VERCEL;
    process.env.NODE_ENV = 'production';
    process.env.RAILWAY_PUBLIC_DOMAIN = 'restomax-prod.up.railway.app';

    const fakeReq = {
      get: () => undefined,
      headers: {},
      secure: true,
    } as unknown as Request;

    assert.equal(
      resolveSafeBaseUrl(fakeReq),
      'https://restomax-prod.up.railway.app',
    );
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevRailwayDomain === undefined) delete process.env.RAILWAY_PUBLIC_DOMAIN;
    else process.env.RAILWAY_PUBLIC_DOMAIN = prevRailwayDomain;
  }
});

test('shouldEnablePostgresSsl handles Railway internal vs public proxy URLs and explicit overrides', () => {
  const prevSsl = process.env.DATABASE_SSL;

  try {
    delete process.env.DATABASE_SSL;
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@postgres.railway.internal:5432/railway'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@viaduct.proxy.rlwy.net:12345/railway'),
      true,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pwd@db.example.com:5432/app?sslmode=require'),
      true,
    );

    process.env.DATABASE_SSL = 'true';
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@postgres.railway.internal:5432/railway'),
      true,
    );

    process.env.DATABASE_SSL = 'false';
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@viaduct.proxy.rlwy.net:12345/railway'),
      false,
    );

    delete process.env.DATABASE_SSL;
    const internalCfg = buildPostgresKnexConfig(
      'postgresql://postgres:pwd@postgres.railway.internal:5432/railway',
    );
    assert.equal((internalCfg.connection as { ssl?: unknown })?.ssl, false);
  } finally {
    if (prevSsl === undefined) delete process.env.DATABASE_SSL;
    else process.env.DATABASE_SSL = prevSsl;
  }
});

test('Railway deployment artifacts and runtime dependencies are configured properly', () => {
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    engines?: { node?: string };
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };
  assert.ok(pkg.engines?.node, 'package.json engines.node must be defined');
  assert.ok(pkg.dependencies?.tsx, 'tsx must be a runtime dependency for npm run start');
  assert.equal(pkg.devDependencies?.tsx, undefined, 'tsx should not remain duplicated in devDependencies');
  assert.equal(pkg.scripts?.start, 'NODE_ENV=production tsx server.ts');

  const toml = fs.readFileSync(path.join(root, 'railway.toml'), 'utf8');
  assert.match(toml, /builder\s*=\s*"DOCKERFILE"/);
  assert.match(toml, /healthcheckPath\s*=\s*"\/api\/health"/);

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /FROM node:22-bookworm-slim/);
  assert.match(dockerfile, /npm run build/);
  assert.match(dockerfile, /"npm", "run", "start"/);
});
