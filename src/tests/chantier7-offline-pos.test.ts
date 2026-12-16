import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ApiError } from '../services/api.ts';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';
import {
  clearMemoryFallback,
  listOfflineQueue,
  loadPosSnapshot,
  putOfflineQueueEntry,
  resetOfflineQueueEntryToPending,
  savePosSnapshot,
  type OfflineCreateOrderEntry,
  type OfflinePayOrderEntry,
  type PosSnapshot,
} from '../restaurant/pos/posOfflineDb.ts';
import { syncOfflinePosQueue } from '../restaurant/pos/posOfflineSync.ts';

function makeOfflineOrder(
  localId: string,
  restaurantId: string,
  idempotencyKey: string,
  createdAt: string,
): OfflineCreateOrderEntry {
  return {
    localId,
    restaurantId,
    kind: 'CREATE_ORDER',
    localOrderNumber: `HL-777-${localId.slice(-4).toUpperCase()}`,
    payload: {
      orderType: 'TAKEAWAY',
      tableId: null,
      customerName: 'Client Offline Test',
      discountXof: 0,
      idempotencyKey,
      items: [
        {
          menuItemId: 'itm_capitaine',
          optionIds: [],
          quantity: 2,
          notes: 'Sans piment',
        },
      ],
    },
    preview: {
      tableLabel: null,
      customerName: 'Client Offline Test',
      totalXof: 100, // intentionally stale/tampered preview to verify server recalculates
      itemsSummary: [{ name: 'Capitaine', quantity: 2, lineTotalXof: 100 }],
    },
    pendingPayment: null,
    status: 'PENDING',
    attempts: 0,
    lastError: null,
    createdAt,
  };
}

test('1. Concurrent syncOfflinePosQueue calls share per-restaurant mutex lock and avoid duplicate requests', async () => {
  clearMemoryFallback();
  await putOfflineQueueEntry(
    makeOfflineOrder('off-mutex-1', 'rest_mutex', 'idem-mutex-1', '2026-11-29T10:00:00.000Z'),
  );

  let postCount = 0;
  const delayedFetch = async <T>(): Promise<T> => {
    postCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 40));
    return {
      order: { id: 'ord_srv_mutex', orderNumber: 'CMD-901', totalXof: 15000 },
    } as T;
  };

  const [resA, resB] = await Promise.all([
    syncOfflinePosQueue('rest_mutex', { fetchFn: delayedFetch }),
    syncOfflinePosQueue('rest_mutex', { fetchFn: delayedFetch }),
  ]);

  assert.equal(postCount, 1);
  assert.equal(resA.syncedCount, 1);
  assert.equal(resB.syncedCount, 1);
  assert.equal((await listOfflineQueue('rest_mutex')).length, 0);
});

test('2. 401 session expiration pauses sync without burning items as FAILED and resumes cleanly after re-auth', async () => {
  clearMemoryFallback();
  await putOfflineQueueEntry(
    makeOfflineOrder('off-auth-1', 'rest_auth', 'idem-auth-1', '2026-11-29T10:01:00.000Z'),
  );
  await putOfflineQueueEntry(
    makeOfflineOrder('off-auth-2', 'rest_auth', 'idem-auth-2', '2026-11-29T10:02:00.000Z'),
  );

  const firstRes = await syncOfflinePosQueue('rest_auth', {
    fetchFn: async () => {
      throw new ApiError('Session expirée', 401);
    },
  });

  assert.equal(firstRes.abortedAuth, true);
  assert.equal(firstRes.abortedOffline, false);
  assert.equal(firstRes.failedCount, 0);
  assert.equal(firstRes.remainingCount, 2);

  const afterPause = await listOfflineQueue('rest_auth');
  assert.equal(afterPause[0].status, 'PENDING');
  assert.equal(afterPause[0].errorCode, 'AUTH_EXPIRED');
  assert.equal(afterPause[0].errorStatus, 401);
  assert.equal(afterPause[1].status, 'PENDING');

  // After operator signs back in, pending items sync normally without needing includeFailed=true
  let seq = 1;
  const secondRes = await syncOfflinePosQueue('rest_auth', {
    fetchFn: async <T>() =>
      ({
        order: { id: `ord_auth_${seq++}`, orderNumber: `CMD-90${seq}` },
      }) as T,
  });
  assert.equal(secondRes.abortedAuth, false);
  assert.equal(secondRes.syncedCount, 2);
  assert.equal(secondRes.remainingCount, 0);
});

test('3. 409 business conflict classifies errorCode=CONFLICT and resetOfflineQueueEntryToPending allows clean retry', async () => {
  clearMemoryFallback();
  const payEntry: OfflinePayOrderEntry = {
    localId: 'off-conflict-pay-1',
    restaurantId: 'rest_conflict',
    kind: 'PAY_ORDER',
    targetOrderId: 'ord_conflict_1',
    targetOrderNumber: 'CMD-500',
    payload: {
      amountXof: 6000,
      method: 'WAVE',
      idempotencyKey: 'pay-conflict-1',
    },
    reference: 'HL-WAVE-500500',
    status: 'PENDING',
    attempts: 0,
    lastError: null,
    createdAt: '2026-11-29T10:03:00.000Z',
  };
  await putOfflineQueueEntry(payEntry);

  const conflictRes = await syncOfflinePosQueue('rest_conflict', {
    fetchFn: async () => {
      throw new ApiError('Stock ou paiement en conflit.', 409);
    },
  });

  assert.equal(conflictRes.failedCount, 1);
  const queued = await listOfflineQueue('rest_conflict');
  assert.equal(queued[0].status, 'FAILED');
  assert.equal(queued[0].errorCode, 'CONFLICT');
  assert.equal(queued[0].errorStatus, 409);
  assert.ok(queued[0].lastAttemptAt);

  const reset = await resetOfflineQueueEntryToPending(payEntry.localId);
  assert.equal(reset?.status, 'PENDING');
  assert.equal(reset?.errorCode, null);
  assert.equal(reset?.errorStatus, null);

  const recoveryRes = await syncOfflinePosQueue('rest_conflict', {
    fetchFn: async <T>() =>
      ({
        payment: { amountXof: 6000, reference: 'TEST-WAVE-500500' },
      }) as T,
  });
  assert.equal(recoveryRes.syncedCount, 1);
  assert.equal(recoveryRes.remainingCount, 0);
});

test('4. localStorage fallback persists offline snapshot and queue when IndexedDB is unavailable', async () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockStorage };

  try {
    clearMemoryFallback();
    const snap: PosSnapshot = {
      restaurantId: 'rest_ls_1',
      categories: [],
      items: [],
      tables: [],
      openOrders: [],
      updatedAt: '2026-11-29T10:10:00.000Z',
    };
    await savePosSnapshot(snap);
    await putOfflineQueueEntry(
      makeOfflineOrder('off-ls-1', 'rest_ls_1', 'idem-ls-1', '2026-11-29T10:10:05.000Z'),
    );

    // Clear in-memory Maps ONLY (simulate browser page reload) without wiping mockStorage
    const savedSnapshotRaw = mockStorage.getItem('restomax_pos_snapshot_v1:rest_ls_1');
    const savedQueueRaw = mockStorage.getItem('restomax_pos_queue_v1:rest_ls_1');
    assert.ok(savedSnapshotRaw);
    assert.ok(savedQueueRaw);

    clearMemoryFallback();
    mockStorage.setItem('restomax_pos_snapshot_v1:rest_ls_1', savedSnapshotRaw!);
    mockStorage.setItem('restomax_pos_queue_v1:rest_ls_1', savedQueueRaw!);

    const reloadedSnap = await loadPosSnapshot('rest_ls_1');
    const reloadedQueue = await listOfflineQueue('rest_ls_1');
    assert.equal(reloadedSnap?.updatedAt, '2026-11-29T10:10:00.000Z');
    assert.equal(reloadedQueue.length, 1);
    assert.equal(reloadedQueue[0].localId, 'off-ls-1');
  } finally {
    clearMemoryFallback();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('5. Real backend Express sync enforces server pricing, idempotency, and writes OFFLINE_ORDER_SYNCED audit trail', async () => {
  clearMemoryFallback();
  const kx = await initTestDatabase(':memory:');
  const app = createExpressApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'proprietaire@lesillage.ci',
        password: 'RestoMax2026!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };

    // Build real server-backed fetchFn mimicking apiFetch
    const serverFetch = async <T>(
      path: string,
      options: RequestInit = {},
    ): Promise<T> => {
      const headers = new Headers(options.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
      const data = await res.json();
      if (!res.ok) {
        throw new ApiError(data?.error || 'HTTP Error', res.status);
      }
      return data as T;
    };

    // Fetch real menu item price from DB so we verify server ignores client preview=100
    const menuItem = (await kx('menu_items')
      .select('id', 'price_xof')
      .where({ id: 'itm_capitaine', restaurant_id: 'rest_sillage_01' })
      .first()) as { id: string; price_xof: number };
    assert.ok(menuItem);

    const offlineOrd = makeOfflineOrder(
      'off-e2e-1',
      'rest_sillage_01',
      'idem-e2e-offline-1',
      '2026-11-29T10:15:00.000Z',
    );
    offlineOrd.pendingPayment = {
      amountXof: Number(menuItem.price_xof) * 2,
      method: 'CASH',
      idempotencyKey: 'idem-e2e-pay-1',
      reference: 'HL-CASH-123456',
      paidAt: '2026-11-29T10:15:30.000Z',
    };
    await putOfflineQueueEntry(offlineOrd);

    const syncRes = await syncOfflinePosQueue('rest_sillage_01', {
      fetchFn: serverFetch,
    });
    assert.equal(syncRes.syncedCount, 1);
    assert.equal(syncRes.failedCount, 0);
    assert.equal(syncRes.remainingCount, 0);

    const dbOrder = (await kx('orders')
      .where({
        restaurant_id: 'rest_sillage_01',
        idempotency_key: 'idem-e2e-offline-1',
      })
      .first()) as { id: string; total_xof: number; paid_xof: number; status: string };
    assert.ok(dbOrder);
    // Server computed exact price instead of preview 100 FCFA
    assert.equal(Number(dbOrder.total_xof), Number(menuItem.price_xof) * 2);
    assert.equal(Number(dbOrder.paid_xof), Number(menuItem.price_xof) * 2);

    const offlineAudit = await kx('audit_logs')
      .where({
        restaurant_id: 'rest_sillage_01',
        target_id: dbOrder.id,
        action: 'OFFLINE_ORDER_SYNCED',
      })
      .first();
    assert.ok(offlineAudit);

    const payAudit = (await kx('audit_logs')
      .where({
        restaurant_id: 'rest_sillage_01',
        target_id: dbOrder.id,
        action: 'PAYMENT_RECORDED',
      })
      .first()) as { details: string } | undefined;
    assert.ok(payAudit?.details.includes('Sync hors-ligne: ref=HL-CASH-123456'));

    // Replaying exact same idempotencyKey returns deduplicated=true and creates no extra payment
    const replayRes = await serverFetch<{ order: { id: string }; deduplicated?: boolean }>(
      '/api/restaurant/orders',
      {
        method: 'POST',
        body: JSON.stringify(offlineOrd.payload),
      },
    );
    assert.equal(replayRes.deduplicated, true);
    assert.equal(replayRes.order.id, dbOrder.id);
  } finally {
    await closeDatabase();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
