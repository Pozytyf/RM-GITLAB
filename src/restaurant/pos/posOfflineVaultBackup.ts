import { apiFetch } from '../../services/api';
import { recoverPosOfflineVault } from './posOfflineCrypto';
import {
  assertNoLegacyPosOfflineDataForRemoteRestore,
  exportEncryptedPosOfflineVault,
  importEncryptedPosOfflineVault,
  type EncryptedPosOfflineVaultBackup,
} from './posOfflineVaultStorage';

const CHUNK_BYTES = 256 * 1024;
const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

interface RemoteChunk {
  index: number;
  payload: string;
  byteLength: number;
}

interface RemoteBackup {
  backupId: string;
  chunkCount: number;
  totalBytes: number;
  sha256: string;
  completedAt: string;
  chunks: RemoteChunk[];
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function backupPosOfflineVaultRemotely(
  scope: string,
  restaurantId: string,
): Promise<{ completedAt: string; totalBytes: number }> {
  const bundle = await exportEncryptedPosOfflineVault(scope, restaurantId);
  const bytes = new TextEncoder().encode(JSON.stringify(bundle));
  if (bytes.length === 0 || bytes.length > MAX_BACKUP_BYTES) {
    throw new Error('La sauvegarde dépasse la limite de 16 Mio. Synchronisez ou réduisez la file hors ligne avant de réessayer.');
  }
  const chunkCount = Math.ceil(bytes.length / CHUNK_BYTES);
  const backupId = crypto.randomUUID();
  const digest = await sha256(bytes);

  await apiFetch('/api/restaurant/pos-offline-vault', {
    method: 'POST',
    body: JSON.stringify({ backupId, chunkCount, totalBytes: bytes.length, sha256: digest }),
  });

  for (let index = 0; index < chunkCount; index += 1) {
    const part = bytes.subarray(index * CHUNK_BYTES, Math.min((index + 1) * CHUNK_BYTES, bytes.length));
    await apiFetch('/api/restaurant/pos-offline-vault/' + backupId + '/chunks/' + index, {
      method: 'PUT',
      body: JSON.stringify({ payload: toBase64(part), byteLength: part.length }),
    });
  }

  const completed = await apiFetch<{ backupId: string; status: string; completedAt: string }>(
    '/api/restaurant/pos-offline-vault/' + backupId + '/complete',
    { method: 'POST', body: JSON.stringify({}) },
  );
  if (completed.status !== 'READY') throw new Error('Le serveur n’a pas confirmé la sauvegarde.');
  return { completedAt: completed.completedAt, totalBytes: bytes.length };
}

/**
 * Fetches only ciphertext, verifies the transport checksum, rotates the local
 * passphrase envelope with the recovery code, then authenticates every record
 * before committing the restored vault to IndexedDB.
 */
export async function restorePosOfflineVaultRemotely(
  scope: string,
  restaurantId: string,
  recoveryCode: string,
  newPassphrase: string,
): Promise<void> {
  await assertNoLegacyPosOfflineDataForRemoteRestore(restaurantId);
  const remote = await apiFetch<RemoteBackup>('/api/restaurant/pos-offline-vault/latest');
  if (!remote || !Array.isArray(remote.chunks) || remote.chunks.length !== remote.chunkCount ||
      remote.chunkCount < 1 || remote.chunkCount > MAX_BACKUP_BYTES / CHUNK_BYTES ||
      remote.totalBytes < 1 || remote.totalBytes > MAX_BACKUP_BYTES) {
    throw new Error('Métadonnées de sauvegarde distantes invalides.');
  }
  const ordered = [...remote.chunks].sort((a, b) => a.index - b.index);
  const parts: Uint8Array[] = [];
  let receivedBytes = 0;
  for (let index = 0; index < ordered.length; index += 1) {
    const chunk = ordered[index];
    if (chunk.index !== index) throw new Error('Un fragment de sauvegarde est manquant.');
    const part = fromBase64(chunk.payload);
    if (part.length !== chunk.byteLength || part.length > CHUNK_BYTES ||
        (index < ordered.length - 1 && part.length !== CHUNK_BYTES)) {
      throw new Error('Taille de fragment de sauvegarde invalide.');
    }
    receivedBytes += part.length;
    parts.push(part);
  }
  if (receivedBytes !== remote.totalBytes) throw new Error('Taille totale de sauvegarde incohérente.');
  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  if (await sha256(bytes) !== remote.sha256.toLowerCase()) {
    throw new Error('La sauvegarde téléchargée a échoué au contrôle d’intégrité.');
  }

  let bundle: EncryptedPosOfflineVaultBackup;
  try {
    bundle = JSON.parse(new TextDecoder().decode(bytes)) as EncryptedPosOfflineVaultBackup;
  } catch {
    throw new Error('Le contenu de la sauvegarde est illisible.');
  }
  if (bundle.formatVersion !== 1 || bundle.scope !== scope || bundle.restaurantId !== restaurantId) {
    throw new Error('Cette sauvegarde ne correspond pas au restaurant et à l’utilisateur connectés.');
  }
  const rotatedEnvelopes = await recoverPosOfflineVault(
    scope,
    recoveryCode,
    bundle.envelopes,
    newPassphrase,
  );
  await importEncryptedPosOfflineVault(bundle, scope, restaurantId, rotatedEnvelopes);
}
