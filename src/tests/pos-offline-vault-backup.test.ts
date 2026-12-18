import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import type { AuthContext } from '../server/auth.ts';
import { createKnexInstance, runWithTenantContext, setKnexInstance } from '../server/knex.ts';
import { posOfflineVaultRouter } from '../server/routes/posOfflineVault.ts';
import { createHash, randomUUID } from 'node:crypto';

test('POS encrypted backup API is chunked, idempotent, integrity checked and user scoped', async () => {
  const kx = createKnexInstance({ filename: ':memory:', forceSqlite: true });
  setKnexInstance(kx);
  await kx.schema.createTable('rate_limit_buckets', table => {
    table.string('bucket_key').primary();
    table.integer('hits').notNullable().defaultTo(0);
    table.bigInteger('reset_at_ms').notNullable();
    table.string('updated_at').notNullable();
  });
  await kx.schema.createTable('pos_offline_vault_backups', table => {
    table.string('id').primary();
    table.string('restaurant_id').notNullable();
    table.string('user_id').notNullable();
    table.integer('chunk_count').notNullable();
    table.integer('total_bytes').notNullable();
    table.string('sha256').notNullable();
    table.string('status').notNullable();
    table.string('created_at').notNullable();
    table.string('completed_at').nullable();
  });
  await kx.schema.createTable('pos_offline_vault_backup_chunks', table => {
    table.string('id').primary();
    table.string('backup_id').notNullable();
    table.string('restaurant_id').notNullable();
    table.string('user_id').notNullable();
    table.integer('chunk_index').notNullable();
    table.text('payload').notNullable();
    table.integer('byte_length').notNullable();
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((req, _res, next) => {
    const userId = String(req.header('x-test-user') || 'user-a');
    const restaurantId = String(req.header('x-test-restaurant') || 'restaurant-a');
    req.auth = {
      sessionId: 'test-session',
      userId,
      email: userId + '@example.test',
      emailAddress: userId + '@example.test',
      username: userId,
      fullName: 'POS test',
      role: 'CASHIER',
      userStatus: 'ACTIVE',
      restaurantId,
      restaurantName: 'Restaurant test',
      restaurantSlug: 'restaurant-test',
      restaurantLogoUrl: null,
      restaurantStatus: 'ACTIVE',
      permissions: ['pos:use'],
    } as unknown as AuthContext;
    runWithTenantContext(restaurantId, () => next());
  });
  app.use(posOfflineVaultRouter);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;

  const request = async (path: string, init: RequestInit = {}, user = 'user-a', restaurant = 'restaurant-a') => {
    const headers = new Headers(init.headers || {});
    headers.set('x-test-user', user);
    headers.set('x-test-restaurant', restaurant);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const response = await fetch(base + path, { ...init, headers });
    const raw = await response.text();
    let data: unknown = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = raw; }
    return { status: response.status, data };
  };

  try {
    const opaqueBytes = new TextEncoder().encode(JSON.stringify({
      formatVersion: 1,
      envelopes: { passphrase: { ciphertext: 'wrapped-key' }, recovery: { ciphertext: 'wrapped-key' } },
      queue: [{ ciphertext: 'authenticated-ciphertext-only' }],
    }));
    const payload = Buffer.from(opaqueBytes).toString('base64');
    const backupId = randomUUID();
    const digest = createHash('sha256').update(opaqueBytes).digest('hex');
    const started = await request('/', {
      method: 'POST',
      body: JSON.stringify({ backupId, chunkCount: 1, totalBytes: opaqueBytes.length, sha256: digest }),
    });
    assert.equal(started.status, 201);

    const chunkBody = JSON.stringify({ payload, byteLength: opaqueBytes.length });
    const firstChunk = await request('/' + backupId + '/chunks/0', { method: 'PUT', body: chunkBody });
    assert.equal(firstChunk.status, 201);
    const retryChunk = await request('/' + backupId + '/chunks/0', { method: 'PUT', body: chunkBody });
    assert.equal(retryChunk.status, 200);

    const completed = await request('/' + backupId + '/complete', { method: 'POST', body: '{}' });
    assert.equal(completed.status, 200);
    const latest = await request('/latest');
    assert.equal(latest.status, 200);
    const latestBody = latest.data as { backupId: string; chunks: Array<{ payload: string }> };
    assert.equal(latestBody.backupId, backupId);
    assert.equal(latestBody.chunks[0].payload, payload);

    const otherUser = await request('/latest', {}, 'user-b');
    assert.equal(otherUser.status, 404);
    const otherRestaurant = await request('/latest', {}, 'user-a', 'restaurant-b');
    assert.equal(otherRestaurant.status, 404);

    const incompleteId = randomUUID();
    const incomplete = await request('/', {
      method: 'POST',
      body: JSON.stringify({ backupId: incompleteId, chunkCount: 1, totalBytes: opaqueBytes.length, sha256: digest }),
    });
    assert.equal(incomplete.status, 201);
    const rejected = await request('/' + incompleteId + '/complete', { method: 'POST', body: '{}' });
    assert.equal(rejected.status, 409);
    const stillLatest = await request('/latest');
    assert.equal(stillLatest.status, 200);
    assert.equal((stillLatest.data as { backupId: string }).backupId, backupId);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    setKnexInstance(null);
    await kx.destroy();
  }
});
