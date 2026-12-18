import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPostgresKnexConfig,
  shouldEnablePostgresSsl,
} from '../server/db/knexfile.ts';

test('shouldEnablePostgresSsl handles local vs SSL-required PostgreSQL URLs and explicit overrides', () => {
  const prevSsl = process.env.DATABASE_SSL;

  try {
    delete process.env.DATABASE_SSL;
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@localhost:5432/restomax'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@127.0.0.1:5432/restomax'),
      false,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pwd@db.example.com:5432/app?sslmode=require'),
      true,
    );
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pwd@db.example.com:5432/app?ssl=true'),
      true,
    );

    process.env.DATABASE_SSL = 'true';
    assert.equal(
      shouldEnablePostgresSsl('postgresql://postgres:pwd@localhost:5432/restomax'),
      true,
    );

    process.env.DATABASE_SSL = 'false';
    assert.equal(
      shouldEnablePostgresSsl('postgresql://user:pwd@db.example.com:5432/app?sslmode=require'),
      false,
    );

    delete process.env.DATABASE_SSL;
    const localCfg = buildPostgresKnexConfig(
      'postgresql://postgres:pwd@localhost:5432/restomax',
    );
    assert.equal((localCfg.connection as { ssl?: unknown })?.ssl, false);
  } finally {
    if (prevSsl === undefined) delete process.env.DATABASE_SSL;
    else process.env.DATABASE_SSL = prevSsl;
  }
}
);

test('Deployment container and server entry dependencies are configured properly', () => {
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    engines?: { node?: string };
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };
  assert.ok(pkg.engines?.node, 'package.json engines.node must be defined');
  assert.ok(pkg.dependencies?.tsx, 'tsx must be a dependency for npm run start');
  assert.equal(pkg.devDependencies?.tsx, undefined, 'tsx should not remain duplicated in devDependencies');
  assert.equal(pkg.scripts?.start, 'NODE_ENV=production tsx server.ts');

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /FROM node:22-bookworm-slim/);
  assert.match(dockerfile, /npm run build/);
  assert.match(dockerfile, /CMD \["node", "--import", "tsx", "server\.ts"\]/);
});
