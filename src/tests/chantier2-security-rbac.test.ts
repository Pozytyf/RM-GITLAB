import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { assertJwtConfig, getJwtSecret } from '../server/auth.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { assertWithinRateLimit, clearRateLimit, recordRateLimitHit } from '../server/rateLimit.ts';

async function withTempEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = vars[k];
    }
  }
  try {
    await fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  }
}

test('1. Production JWT_SECRET validation rejects missing or short secret and accepts 64+ char secret', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      JWT_SECRET: undefined,
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.throws(() => assertJwtConfig(), /JWT_SECRET/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'production',
      JWT_SECRET: 'too-short-secret',
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.throws(() => assertJwtConfig(), /64/i);
    },
  );

  await withTempEnv(
    {
      NODE_ENV: 'production',
      JWT_SECRET: 'a'.repeat(64),
      ALLOW_EPHEMERAL_JWT_SECRET: undefined,
    },
    () => {
      assert.doesNotThrow(() => assertJwtConfig());
      assert.equal(getJwtSecret().length, 64);
    },
  );
});

