import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPosOfflineVault,
  lockPosOfflineVault,
  recoverPosOfflineVault,
  unlockPosOfflineVault,
} from '../restaurant/pos/posOfflineCrypto.ts';
import {
  exportEncryptedPosOfflineVault,
  importEncryptedPosOfflineVault,
  listOfflineQueue,
  loadPosSnapshot,
  putOfflineQueueEntry,
  savePosOfflineKeyEnvelopes,
  savePosSnapshot,
} from '../restaurant/pos/posOfflineVaultStorage.ts';

function createMockIdbFactory(): { factory: IDBFactory; rows: Map<string, { keyPath: string; rows: Map<string, Record<string, unknown>> }> } {
  const stores = new Map<string, { keyPath: string; rows: Map<string, Record<string, unknown>> }>();
  const request = <T>(fn: () => T): IDBRequest<T> => {
    const req: Record<string, unknown> = { onsuccess: null, onerror: null, result: undefined, error: null };
    queueMicrotask(() => {
      try {
        req.result = fn();
        (req.onsuccess as ((event: Event) => void) | null)?.(new Event('success'));
      } catch (error) {
        req.error = error;
        (req.onerror as ((event: Event) => void) | null)?.(new Event('error'));
      }
    });
    return req as unknown as IDBRequest<T>;
  };
  const factory = {
    open(): IDBOpenDBRequest {
      const req: Record<string, unknown> = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      const db = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore(name: string, options: { keyPath: string }) {
          const data = { keyPath: options.keyPath, rows: new Map<string, Record<string, unknown>>() };
          stores.set(name, data);
          return { createIndex: () => undefined };
        },
        transaction(names: string | string[]) {
          const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort() { queueMicrotask(() => (tx.onabort as (() => void) | null)?.()); } };
          return Object.assign(tx, {
            objectStore(name: string) {
              const store = stores.get(name)!;
              return {
                put(value: Record<string, unknown>) {
                  return request(() => {
                    const key = String(value[store.keyPath]);
                    store.rows.set(key, structuredClone(value));
                    setTimeout(() => (tx.oncomplete as (() => void) | null)?.(), 0);
                    return key;
                  });
                },
                get(key: string) {
                  return request(() => {
                    const value = store.rows.get(String(key));
                    return value ? structuredClone(value) : undefined;
                  });
                },
                delete(key: string) {
                  return request(() => {
                    store.rows.delete(String(key));
                    queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                    return undefined;
                  });
                },
                index() {
                  return {
                    getAll(value: string) {
                      return request(() => Array.from(store.rows.values())
                        .filter(row => row.restaurantId === value)
                        .map(row => structuredClone(row)));
                    },
                  };
                },
              };
            },
          }) as unknown as IDBTransaction;
        },
        close() {},
      };
      req.result = db;
      queueMicrotask(() => {
        (req.onupgradeneeded as (() => void) | null)?.();
        (req.onsuccess as (() => void) | null)?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  };
  return { factory: factory as unknown as IDBFactory, rows: stores };
}

test('POS IndexedDB vault encrypts snapshots and queue, and isolates user scopes', async () => {
  const mock = createMockIdbFactory();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: mock.factory });
  try {
    const scopeA = 'restaurant-vault-test:user-a';
    const setupA = await createPosOfflineVault(scopeA, 'phrase secrète suffisamment longue A');
    await savePosOfflineKeyEnvelopes(scopeA, setupA.envelopes);
    const snapshot = {
      restaurantId: 'restaurant-vault-test',
      categories: [],
      items: [{ id: 'secret-menu-item', name: 'Plat confidentiel' }],
      tables: [],
      openOrders: [],
      updatedAt: '2026-12-17T12:00:00.000Z',
    };
    await savePosSnapshot(snapshot as never, scopeA);
    const queueEntry = {
      localId: 'vault-queue-a',
      restaurantId: 'restaurant-vault-test',
      kind: 'PAY_ORDER' as const,
      targetOrderId: 'order-a',
      targetOrderNumber: 'CMD-A',
      payload: { amountXof: 1500, method: 'CASH' as const, idempotencyKey: 'idem-a' },
      reference: 'offline-a',
      status: 'PENDING' as const,
      attempts: 0,
      lastError: null,
      createdAt: '2026-12-17T12:01:00.000Z',
    };
    await putOfflineQueueEntry(queueEntry, scopeA);

    const rawSnapshot = JSON.stringify(Array.from(mock.rows.values()).flatMap(store => Array.from(store.rows.values())));
    assert.equal(rawSnapshot.includes('Plat confidentiel'), false);
    assert.equal(rawSnapshot.includes('secret-menu-item'), false);

    lockPosOfflineVault();
    await assert.rejects(loadPosSnapshot('restaurant-vault-test', scopeA), /verrouillé/);
    await unlockPosOfflineVault(scopeA, 'phrase secrète suffisamment longue A', setupA.envelopes);
    const restored = await loadPosSnapshot('restaurant-vault-test', scopeA);
    assert.equal(restored?.items[0].name, 'Plat confidentiel');
    assert.equal((await listOfflineQueue('restaurant-vault-test', scopeA))[0].localId, 'vault-queue-a');

    const scopeB = 'restaurant-vault-test:user-b';
    const setupB = await createPosOfflineVault(scopeB, 'autre phrase secrète suffisamment longue B');
    await savePosOfflineKeyEnvelopes(scopeB, setupB.envelopes);
    await savePosSnapshot({ ...snapshot, items: [{ id: 'scope-b-item', name: 'Autre profil' }] } as never, scopeB);
    assert.deepEqual(await listOfflineQueue('restaurant-vault-test', scopeB), []);
    await unlockPosOfflineVault(scopeA, 'phrase secrète suffisamment longue A', setupA.envelopes);
    const stillIsolated = await loadPosSnapshot('restaurant-vault-test', scopeA);
    assert.equal(stillIsolated?.items[0].name, 'Plat confidentiel');

    const remoteBundle = await exportEncryptedPosOfflineVault(scopeA, 'restaurant-vault-test');
    assert.equal(remoteBundle.queue.length, 1);
    assert.equal(JSON.stringify(remoteBundle).includes('Plat confidentiel'), false);
    lockPosOfflineVault();

    // Simulate a clean second device: only the opaque remote bundle and recovery code cross devices.
    const secondDevice = createMockIdbFactory();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: secondDevice.factory });
    const rotated = await recoverPosOfflineVault(
      scopeA,
      setupA.recoveryCode,
      remoteBundle.envelopes,
      'phrase secrète renouvelée sur appareil B',
    );
    await importEncryptedPosOfflineVault(remoteBundle, scopeA, 'restaurant-vault-test', rotated);
    const restoredSnapshot = await loadPosSnapshot('restaurant-vault-test', scopeA);
    const restoredQueue = await listOfflineQueue('restaurant-vault-test', scopeA);
    assert.equal(restoredSnapshot?.items[0].name, 'Plat confidentiel');
    assert.equal(restoredQueue[0].localId, 'vault-queue-a');
    await assert.rejects(
      importEncryptedPosOfflineVault(remoteBundle, scopeA, 'restaurant-vault-test', rotated),
      /déjà des données POS chiffrées/,
    );
  } finally {
    lockPosOfflineVault();
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});
