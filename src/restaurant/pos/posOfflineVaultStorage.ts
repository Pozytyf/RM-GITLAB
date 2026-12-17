import {
  decryptPosOfflineRecord,
  encryptPosOfflineRecord,
  isPosOfflineVaultUnlocked,
  type PosOfflineKeyEnvelopes,
} from './posOfflineCrypto';
import type {
  OfflineQueueEntry,
  PosSnapshot,
} from './posOfflineDb';

const DB_NAME = 'restomax_pos_offline_vault';
const DB_VERSION = 1;
const VAULTS = 'vaults';
const SNAPSHOTS = 'snapshots';
const QUEUE = 'queue';
const QUEUE_INDEX = 'byRestaurant';

interface EncryptedRow {
  recordId: string;
  restaurantId: string;
  version: 1;
  scope: string;
  store: 'snapshots' | 'queue';
  iv: string;
  ciphertext: string;
}

interface VaultRow {
  scope: string;
  envelopes: PosOfflineKeyEnvelopes;
  updatedAt: string;
}

function factory(): IDBFactory {
  const idb = typeof window !== 'undefined' ? window.indexedDB : globalThis.indexedDB;
  if (!idb) throw new Error("IndexedDB indisponible : le stockage POS sécurisé ne peut pas fonctionner.");
  return idb;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory().open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VAULTS)) db.createObjectStore(VAULTS, { keyPath: 'scope' });
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: 'recordId' });
      if (!db.objectStoreNames.contains(QUEUE)) {
        const store = db.createObjectStore(QUEUE, { keyPath: 'recordId' });
        store.createIndex(QUEUE_INDEX, 'restaurantId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Ouverture du coffre IndexedDB impossible.'));
    request.onblocked = () => reject(new Error('Mise à niveau du coffre bloquée par un autre onglet POS.'));
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Erreur IndexedDB.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Transaction IndexedDB échouée.'));
    tx.onabort = () => reject(tx.error || new Error('Transaction IndexedDB annulée.'));
  });
}

export async function getPosOfflineKeyEnvelopes(scope: string): Promise<PosOfflineKeyEnvelopes | null> {
  const db = await openDb();
  try {
    const tx = db.transaction(VAULTS, 'readonly');
    const row = await requestValue<VaultRow | undefined>(tx.objectStore(VAULTS).get(scope));
    return row?.envelopes ?? null;
  } finally { db.close(); }
}

export async function savePosOfflineKeyEnvelopes(scope: string, envelopes: PosOfflineKeyEnvelopes): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(VAULTS, 'readwrite');
    tx.objectStore(VAULTS).put({ scope, envelopes, updatedAt: new Date().toISOString() } satisfies VaultRow);
    await transactionDone(tx);
  } finally { db.close(); }
}

async function putEncrypted<T>(
  scope: string,
  storeName: 'snapshots' | 'queue',
  recordId: string,
  restaurantId: string,
  value: T,
): Promise<void> {
  const encrypted = await encryptPosOfflineRecord(scope, storeName, recordId, value);
  const row: EncryptedRow = { ...encrypted, recordId, restaurantId, scope, store: storeName };
  const db = await openDb();
  try {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(row);
    await transactionDone(tx);
  } finally { db.close(); }
}

async function getEncrypted<T>(
  scope: string,
  storeName: 'snapshots' | 'queue',
  recordId: string,
): Promise<T | null> {
  const db = await openDb();
  try {
    const tx = db.transaction(storeName, 'readonly');
    const row = await requestValue<EncryptedRow | undefined>(tx.objectStore(storeName).get(recordId));
    if (!row) return null;
    return await decryptPosOfflineRecord<T>(scope, storeName, row);
  } finally { db.close(); }
}

async function getEncryptedQueue(scope: string, restaurantId: string): Promise<OfflineQueueEntry[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(QUEUE, 'readonly');
    const rows = await requestValue<EncryptedRow[]>(tx.objectStore(QUEUE).index(QUEUE_INDEX).getAll(restaurantId));
    const decoded = await Promise.all(rows.filter(row => row.scope === scope).map(row => decryptPosOfflineRecord<OfflineQueueEntry>(scope, 'queue', row)));
    return decoded.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally { db.close(); }
}

function getLegacyPosLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export async function migrateLegacyPosOfflineData(scope: string, restaurantId: string): Promise<{ migratedSnapshots: number; migratedQueue: number }> {
  // Read both historical persistence paths. Older clients could fall back to
  // localStorage when IndexedDB was unavailable, so disabling that fallback
  // alone would leave plaintext orders behind on the device.
  const legacyStorage = getLegacyPosLocalStorage();
  const legacySnapshotKey = `restomax_pos_snapshot_v1:${restaurantId}`;
  const legacyQueueKey = `restomax_pos_queue_v1:${restaurantId}`;
  let localSnapshot: PosSnapshot | undefined;
  let localQueue: OfflineQueueEntry[] = [];
  let hadLocalSnapshot = false;
  let hadLocalQueue = false;

  if (legacyStorage) {
    const rawSnapshot = legacyStorage.getItem(legacySnapshotKey);
    hadLocalSnapshot = rawSnapshot !== null;
    if (rawSnapshot !== null) {
      try {
        localSnapshot = JSON.parse(rawSnapshot) as PosSnapshot;
      } catch {
        throw new Error('Le snapshot POS historique localStorage est illisible ; il est conservé sans suppression.');
      }
      if (!localSnapshot || localSnapshot.restaurantId !== restaurantId) {
        throw new Error('Le snapshot POS historique localStorage ne correspond pas au restaurant ; il est conservé.');
      }
    }

    const rawQueue = legacyStorage.getItem(legacyQueueKey);
    hadLocalQueue = rawQueue !== null;
    if (rawQueue !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawQueue);
      } catch {
        throw new Error('La file POS historique localStorage est illisible ; elle est conservée sans suppression.');
      }
      if (!Array.isArray(parsed) || parsed.some((entry) =>
        !entry || typeof entry.localId !== 'string' || !entry.localId ||
        entry.restaurantId !== restaurantId,
      )) {
        throw new Error('La file POS historique localStorage contient des entrées invalides ; elle est conservée.');
      }
      localQueue = parsed as OfflineQueueEntry[];
    }
  }

  const legacyFactory = factory();
  const legacy = await new Promise<IDBDatabase | null>((resolve, reject) => {
    let createdDuringMigration = false;
    const req = legacyFactory.open('restomax_pos_offline', 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      if (createdDuringMigration) resolve(null);
      else reject(req.error || new Error('Lecture du cache POS historique impossible.'));
    };
    req.onupgradeneeded = () => {
      // Abort the implicit creation: there is no legacy database to migrate.
      createdDuringMigration = true;
      req.transaction?.abort();
    };
  });

  let snapshot: PosSnapshot | undefined;
  let indexedDbQueue: OfflineQueueEntry[] = [];
  if (legacy) {
    try {
      const names = Array.from(legacy.objectStoreNames);
      if (names.includes('snapshots')) {
        const tx = legacy.transaction('snapshots', 'readonly');
        snapshot = await requestValue<PosSnapshot | undefined>(tx.objectStore('snapshots').get(restaurantId));
      }
      if (names.includes('queue')) {
        const tx = legacy.transaction('queue', 'readonly');
        const store = tx.objectStore('queue');
        if (!store.indexNames.contains(QUEUE_INDEX)) {
          throw new Error('Le format de la file POS historique est inconnu ; les données sont conservées.');
        }
        indexedDbQueue = await requestValue<OfflineQueueEntry[]>(store.index(QUEUE_INDEX).getAll(restaurantId));
      }
    } finally {
      legacy.close();
    }
  }

  if (snapshot && snapshot.restaurantId !== restaurantId) {
    throw new Error('Le snapshot IndexedDB historique ne correspond pas au restaurant ; il est conservé.');
  }
  if (indexedDbQueue.some(entry => !entry || entry.restaurantId !== restaurantId || typeof entry.localId !== 'string' || !entry.localId)) {
    throw new Error('La file IndexedDB historique contient des entrées hors périmètre ; elle est conservée.');
  }
  if (snapshot && localSnapshot && JSON.stringify(snapshot) !== JSON.stringify(localSnapshot)) {
    throw new Error('Deux snapshots POS historiques différents ont été trouvés. Aucune donnée n’a été supprimée ; contactez le support avant migration.');
  }
  snapshot = snapshot ?? localSnapshot;

  const queueById = new Map<string, OfflineQueueEntry>();
  for (const entry of [...indexedDbQueue, ...localQueue]) {
    const existing = queueById.get(entry.localId);
    if (existing && JSON.stringify(existing) !== JSON.stringify(entry)) {
      throw new Error('Deux versions différentes d’une commande POS historique ont été trouvées. Aucune donnée n’a été supprimée.');
    }
    queueById.set(entry.localId, entry);
  }
  const queue = Array.from(queueById.values());

  if (!snapshot && queue.length === 0) return { migratedSnapshots: 0, migratedQueue: 0 };

  // Write and read back every encrypted record before removing either plaintext source.
  if (snapshot) {
    await putEncrypted(scope, 'snapshots', `${scope}::${restaurantId}`, restaurantId, snapshot);
    const check = await getEncrypted<PosSnapshot>(scope, 'snapshots', `${scope}::${restaurantId}`);
    if (!check || JSON.stringify(check) !== JSON.stringify(snapshot)) {
      throw new Error('Vérification du cache menu chiffré échouée ; les données historiques sont conservées.');
    }
  }
  for (const entry of queue) {
    await putEncrypted(scope, 'queue', `${scope}::${entry.localId}`, restaurantId, entry);
    const check = await getEncrypted<OfflineQueueEntry>(scope, 'queue', `${scope}::${entry.localId}`);
    if (!check || JSON.stringify(check) !== JSON.stringify(entry)) {
      throw new Error('Vérification de la file POS chiffrée échouée ; les données historiques sont conservées.');
    }
  }

  // Remove legacy localStorage values only after verified encrypted copies exist.
  if (legacyStorage) {
    if (hadLocalSnapshot) legacyStorage.removeItem(legacySnapshotKey);
    if (hadLocalQueue) legacyStorage.removeItem(legacyQueueKey);
  }

  // Delete only this restaurant's rows from the legacy IndexedDB, after verification.
  if (legacy) {
    const legacyAgain = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = legacyFactory.open('restomax_pos_offline', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Réouverture du cache historique impossible.'));
    });
    try {
      const stores = ['snapshots', 'queue'].filter(name => legacyAgain.objectStoreNames.contains(name));
      if (stores.length) {
        const tx = legacyAgain.transaction(stores, 'readwrite');
        if (stores.includes('snapshots')) tx.objectStore('snapshots').delete(restaurantId);
        if (stores.includes('queue')) {
          const q = tx.objectStore('queue');
          const rows = await requestValue<OfflineQueueEntry[]>(q.index(QUEUE_INDEX).getAll(restaurantId));
          rows.forEach(entry => q.delete(entry.localId));
        }
        await transactionDone(tx);
      }
    } finally {
      legacyAgain.close();
    }
  }

  return { migratedSnapshots: snapshot ? 1 : 0, migratedQueue: queue.length };
}

export async function savePosSnapshot(snapshot: PosSnapshot, scope: string): Promise<void> {
  await putEncrypted(scope, 'snapshots', `${scope}::${snapshot.restaurantId}`, snapshot.restaurantId, snapshot);
}

export async function loadPosSnapshot(restaurantId: string, scope: string): Promise<PosSnapshot | null> {
  return getEncrypted<PosSnapshot>(scope, 'snapshots', `${scope}::${restaurantId}`);
}

export async function putOfflineQueueEntry(entry: OfflineQueueEntry, scope: string): Promise<OfflineQueueEntry> {
  await putEncrypted(scope, 'queue', `${scope}::${entry.localId}`, entry.restaurantId, entry);
  return entry;
}

export async function listOfflineQueue(restaurantId: string, scope: string): Promise<OfflineQueueEntry[]> {
  return getEncryptedQueue(scope, restaurantId);
}

export async function getOfflineQueueEntry(localId: string, scope: string): Promise<OfflineQueueEntry | null> {
  return getEncrypted<OfflineQueueEntry>(scope, 'queue', `${scope}::${localId}`);
}

export async function attachPaymentToOfflineOrder(localId: string, payment: import('./posOfflineDb').OfflineAttachedPayment, scope: string): Promise<import('./posOfflineDb').OfflineCreateOrderEntry | null> {
  const current = await getOfflineQueueEntry(localId, scope);
  if (!current || current.kind !== 'CREATE_ORDER') return null;
  const updated = { ...current, pendingPayment: payment };
  await putOfflineQueueEntry(updated, scope);
  return updated;
}

export async function resetOfflineQueueEntryToPending(localId: string, scope: string): Promise<OfflineQueueEntry | null> {
  const current = await getOfflineQueueEntry(localId, scope);
  if (!current) return null;
  const updated = { ...current, status: 'PENDING' as const, lastError: null, errorCode: null, errorStatus: null };
  await putOfflineQueueEntry(updated, scope);
  return updated;
}

export async function removeOfflineQueueEntry(localId: string, scope: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(QUEUE, 'readwrite');
    tx.objectStore(QUEUE).delete(`${scope}::${localId}`);
    await transactionDone(tx);
  } finally { db.close(); }
}

export async function purgeEncryptedPosOfflineStorage(scope: string, restaurantId: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction([SNAPSHOTS, QUEUE, VAULTS], 'readwrite');
    tx.objectStore(SNAPSHOTS).delete(`${scope}::${restaurantId}`);
    const q = tx.objectStore(QUEUE);
    const rows = await requestValue<EncryptedRow[]>(q.index(QUEUE_INDEX).getAll(restaurantId));
    rows.filter(row => row.scope === scope).forEach(row => q.delete(row.recordId));
    tx.objectStore(VAULTS).delete(scope);
    await transactionDone(tx);
  } finally { db.close(); }
}


export interface EncryptedPosOfflineVaultBackup {
  formatVersion: 1;
  scope: string;
  restaurantId: string;
  exportedAt: string;
  envelopes: PosOfflineKeyEnvelopes;
  snapshots: EncryptedRow[];
  queue: EncryptedRow[];
}

/** Export only authenticated ciphertext and wrapped key envelopes. */
export async function exportEncryptedPosOfflineVault(
  scope: string,
  restaurantId: string,
): Promise<EncryptedPosOfflineVaultBackup> {
  if (!isPosOfflineVaultUnlocked(scope)) throw new Error('Déverrouillez le coffre avant la sauvegarde.');
  const envelopes = await getPosOfflineKeyEnvelopes(scope);
  if (!envelopes) throw new Error('Enveloppes de clé du coffre introuvables.');
  const db = await openDb();
  try {
    const tx = db.transaction([SNAPSHOTS, QUEUE], 'readonly');
    const snapshotRequest = tx.objectStore(SNAPSHOTS).get(`${scope}::${restaurantId}`);
    const queueRequest = tx.objectStore(QUEUE).index(QUEUE_INDEX).getAll(restaurantId);
    const [snapshotRow, queueRows] = await Promise.all([
      requestValue<EncryptedRow | undefined>(snapshotRequest),
      requestValue<EncryptedRow[]>(queueRequest),
    ]);
    const snapshots = snapshotRow ? [snapshotRow] : [];
    const queue = queueRows.filter(row => row.scope === scope && row.restaurantId === restaurantId);
    if (snapshots.length > 1 || queue.length > 5000) throw new Error('Le coffre dépasse les limites de sauvegarde.');
    for (const row of snapshots) {
      const value = await decryptPosOfflineRecord<PosSnapshot>(scope, 'snapshots', row);
      if (value.restaurantId !== restaurantId) throw new Error('Le snapshot ne correspond pas au restaurant.');
    }
    for (const row of queue) {
      const value = await decryptPosOfflineRecord<OfflineQueueEntry>(scope, 'queue', row);
      if (value.restaurantId !== restaurantId) throw new Error('Une commande ne correspond pas au restaurant.');
    }
    return { formatVersion: 1, scope, restaurantId, exportedAt: new Date().toISOString(), envelopes, snapshots, queue };
  } finally { db.close(); }
}

/** Refuse remote restore when this browser still contains a legacy plaintext cache. */
export async function assertNoLegacyPosOfflineDataForRemoteRestore(
  restaurantId: string,
): Promise<void> {
  const legacyFactory = factory();
  const legacy = await new Promise<IDBDatabase | null>((resolve, reject) => {
    let createdDuringCheck = false;
    const req = legacyFactory.open('restomax_pos_offline', 1);
    req.onupgradeneeded = () => {
      createdDuringCheck = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      if (createdDuringCheck) resolve(null);
      else reject(req.error || new Error('Vérification du cache POS historique impossible.'));
    };
  });
  if (!legacy) return;
  try {
    let hasSnapshot = false;
    let hasQueue = false;
    if (legacy.objectStoreNames.contains('snapshots')) {
      const tx = legacy.transaction('snapshots', 'readonly');
      hasSnapshot = Boolean(await requestValue<PosSnapshot | undefined>(
        tx.objectStore('snapshots').get(restaurantId),
      ));
    }
    if (legacy.objectStoreNames.contains('queue')) {
      const tx = legacy.transaction('queue', 'readonly');
      const store = tx.objectStore('queue');
      if (!store.indexNames.contains(QUEUE_INDEX)) {
        throw new Error('Le format du cache POS historique est inconnu ; restauration distante bloquée pour préserver les données.');
      }
      const rows = await requestValue<OfflineQueueEntry[]>(
        store.index(QUEUE_INDEX).getAll(restaurantId),
      );
      hasQueue = rows.length > 0;
    }
    if (hasSnapshot || hasQueue) {
      throw new Error('Cet appareil contient encore un ancien cache POS local. Ouvrez d’abord le coffre local et synchronisez ses commandes avant de restaurer une sauvegarde distante.');
    }
  } finally { legacy.close(); }
}

/** Validate the entire remote bundle before replacing any local encrypted rows. */
export async function importEncryptedPosOfflineVault(
  bundle: EncryptedPosOfflineVaultBackup,
  scope: string,
  restaurantId: string,
  envelopes: PosOfflineKeyEnvelopes,
): Promise<void> {
  if (!isPosOfflineVaultUnlocked(scope)) throw new Error('Le coffre doit être déverrouillé avant la restauration.');
  if (bundle.formatVersion !== 1 || bundle.scope !== scope || bundle.restaurantId !== restaurantId ||
      !Array.isArray(bundle.snapshots) || !Array.isArray(bundle.queue) ||
      bundle.snapshots.length > 1 || bundle.queue.length > 5000) {
    throw new Error('La sauvegarde ne correspond pas à ce profil POS ou à ce format.');
  }
  const expectedSnapshotId = `${scope}::${restaurantId}`;
  for (const row of bundle.snapshots) {
    if (row.recordId !== expectedSnapshotId || row.scope !== scope || row.store !== 'snapshots' || row.restaurantId !== restaurantId) {
      throw new Error('Snapshot de sauvegarde hors périmètre.');
    }
    const value = await decryptPosOfflineRecord<PosSnapshot>(scope, 'snapshots', row);
    if (value.restaurantId !== restaurantId) throw new Error('Snapshot restauré invalide.');
  }
  const seen = new Set<string>();
  for (const row of bundle.queue) {
    if (row.scope !== scope || row.store !== 'queue' || row.restaurantId !== restaurantId ||
        !row.recordId.startsWith(`${scope}::`)) {
      throw new Error('Commande de sauvegarde hors périmètre.');
    }
    const value = await decryptPosOfflineRecord<OfflineQueueEntry>(scope, 'queue', row);
    if (value.restaurantId !== restaurantId || row.recordId !== `${scope}::${value.localId}` || seen.has(value.localId)) {
      throw new Error('Commande restaurée invalide ou dupliquée.');
    }
    seen.add(value.localId);
  }

  const db = await openDb();
  try {
    const tx = db.transaction([VAULTS, SNAPSHOTS, QUEUE], 'readwrite');
    const done = transactionDone(tx);
    const snapshotRequest = tx.objectStore(SNAPSHOTS).get(expectedSnapshotId);
    const queueRequest = tx.objectStore(QUEUE).index(QUEUE_INDEX).getAll(restaurantId);
    const [existingSnapshot, existingQueue] = await Promise.all([
      requestValue<EncryptedRow | undefined>(snapshotRequest),
      requestValue<EncryptedRow[]>(queueRequest),
    ]);
    if (existingSnapshot || existingQueue.some(row => row.scope === scope)) {
      tx.abort();
      await done.catch(() => undefined);
      throw new Error('Ce profil contient déjà des données POS chiffrées. Synchronisez-les ou choisissez un profil local vide avant la restauration distante.');
    }
    if (bundle.snapshots.length) tx.objectStore(SNAPSHOTS).put(bundle.snapshots[0]);
    bundle.queue.forEach(row => tx.objectStore(QUEUE).put(row));
    tx.objectStore(VAULTS).put({ scope, envelopes, updatedAt: new Date().toISOString() } satisfies VaultRow);
    await done;
  } finally { db.close(); }
}
