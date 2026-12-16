import { afterEach, describe, expect, it } from '@jest/globals';
import { buildPostgresKnexConfig } from '../db/knexfile.ts';

describe('PostgreSQL pool sizing', () => {
  const previous = {
    min: process.env.DB_POOL_MIN,
    max: process.env.DB_POOL_MAX,
  };

  afterEach(() => {
    if (previous.min === undefined) delete process.env.DB_POOL_MIN;
    else process.env.DB_POOL_MIN = previous.min;
    if (previous.max === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = previous.max;
  });

  it('uses standard standalone pool defaults when DB_POOL_* is unset', () => {
    delete process.env.DB_POOL_MIN;
    delete process.env.DB_POOL_MAX;

    const config = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/postgres');
    expect(config.pool).toMatchObject({ min: 2, max: 15 });
  });

  it('keeps an explicit pool size override available to operators', () => {
    process.env.DB_POOL_MIN = '0';
    process.env.DB_POOL_MAX = '4';

    const config = buildPostgresKnexConfig('postgres://user:pass@localhost:5432/postgres');
    expect(config.pool).toMatchObject({ min: 0, max: 4 });
  });
});
