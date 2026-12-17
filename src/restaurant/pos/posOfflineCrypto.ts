/**
 * Client-side cryptographic primitives for the POS offline vault.
 *
 * No secret is persisted by this module. Persist only the returned envelopes.
 * The caller must keep the recovery code out of logs, telemetry and server APIs.
 */
const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const DEK_BYTES = 32;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface WrappedKey {
  version: 1;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface PosOfflineKeyEnvelopes {
  version: 1;
  passphrase: WrappedKey;
  recovery: {
    version: 1;
    algorithm: 'AES-GCM';
    iv: string;
    ciphertext: string;
  };
}

export interface PosOfflineVaultSetup {
  envelopes: PosOfflineKeyEnvelopes;
  recoveryCode: string;
}

let activeDek: CryptoKey | null = null;
let activeScope: string | null = null;

function webCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('WebCrypto indisponible : impossible de sécuriser le stockage POS hors ligne.');
  }
  return globalThis.crypto;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  return fromBase64(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
}

function randomBytes(length: number): Uint8Array {
  return webCrypto().getRandomValues(new Uint8Array(length));
}

function aad(scope: string, purpose: string): Uint8Array {
  return encoder.encode(`restomax-pos-v1|${scope}|${purpose}`);
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (passphrase.length < 12) {
    throw new Error('La phrase secrète doit contenir au moins 12 caractères.');
  }
  const material = await webCrypto().subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return webCrypto().subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
  additionalData: Uint8Array,
): Promise<{ iv: string; ciphertext: string }> {
  const iv = randomBytes(IV_BYTES);
  const encrypted = await webCrypto().subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData, tagLength: 128 },
    key,
    plaintext,
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)) };
}

async function decryptBytes(
  key: CryptoKey,
  iv: string,
  ciphertext: string,
  additionalData: Uint8Array,
): Promise<Uint8Array> {
  const plaintext = await webCrypto().subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv), additionalData, tagLength: 128 },
    key,
    fromBase64(ciphertext),
  );
  return new Uint8Array(plaintext);
}

async function importDek(raw: Uint8Array): Promise<CryptoKey> {
  return webCrypto().subtle.importKey(
    'raw',
    raw,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrapWithPassphrase(
  rawDek: Uint8Array,
  passphrase: string,
  scope: string,
): Promise<WrappedKey> {
  const salt = randomBytes(SALT_BYTES);
  const wrappingKey = await derivePassphraseKey(passphrase, salt);
  const encrypted = await encryptBytes(wrappingKey, rawDek, aad(scope, 'dek-passphrase'));
  return {
    version: 1,
    algorithm: 'AES-GCM',
    kdf: 'PBKDF2-SHA-256',
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    ...encrypted,
  };
}

function formatRecoveryCode(raw: Uint8Array): string {
  const encoded = Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return encoded.match(/.{1,4}/g)?.join('-') ?? encoded;
}

function parseRecoveryCode(code: string): Uint8Array {
  const compact = code.replace(/-/g, '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(compact)) {
    throw new Error('Code de secours invalide.');
  }
  return Uint8Array.from(compact.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16));
}

export async function createPosOfflineVault(
  scope: string,
  passphrase: string,
): Promise<PosOfflineVaultSetup> {
  if (!scope.trim()) throw new Error('Identifiant de profil POS manquant.');
  const rawDek = randomBytes(DEK_BYTES);
  const recoverySecret = randomBytes(DEK_BYTES);
  const dek = await importDek(rawDek);
  const passphraseEnvelope = await wrapWithPassphrase(rawDek, passphrase, scope);
  const recoveryKey = await importDek(recoverySecret);
  const recoveryEnvelope = await encryptBytes(
    recoveryKey,
    rawDek,
    aad(scope, 'dek-recovery'),
  );
  activeDek = dek;
  activeScope = scope;
  return {
    envelopes: {
      version: 1,
      passphrase: passphraseEnvelope,
      recovery: { version: 1, algorithm: 'AES-GCM', ...recoveryEnvelope },
    },
    recoveryCode: formatRecoveryCode(recoverySecret),
  };
}

export async function unlockPosOfflineVault(
  scope: string,
  passphrase: string,
  envelopes: PosOfflineKeyEnvelopes,
): Promise<void> {
  try {
    const wrappingKey = await derivePassphraseKey(
      passphrase,
      fromBase64(envelopes.passphrase.salt),
      envelopes.passphrase.iterations,
    );
    const rawDek = await decryptBytes(
      wrappingKey,
      envelopes.passphrase.iv,
      envelopes.passphrase.ciphertext,
      aad(scope, 'dek-passphrase'),
    );
    activeDek = await importDek(rawDek);
    activeScope = scope;
  } catch {
    throw new Error('Phrase secrète incorrecte ou enveloppe de clé altérée.');
  }
}

export async function recoverPosOfflineVault(
  scope: string,
  recoveryCode: string,
  envelopes: PosOfflineKeyEnvelopes,
  newPassphrase: string,
): Promise<PosOfflineKeyEnvelopes> {
  let rawDek: Uint8Array;
  try {
    const recoveryKey = await importDek(parseRecoveryCode(recoveryCode));
    rawDek = await decryptBytes(
      recoveryKey,
      envelopes.recovery.iv,
      envelopes.recovery.ciphertext,
      aad(scope, 'dek-recovery'),
    );
  } catch {
    throw new Error('Code de secours incorrect ou enveloppe de récupération altérée.');
  }
  const nextPassphraseEnvelope = await wrapWithPassphrase(rawDek, newPassphrase, scope);
  activeDek = await importDek(rawDek);
  activeScope = scope;
  return { ...envelopes, passphrase: nextPassphraseEnvelope };
}

export function lockPosOfflineVault(): void {
  activeDek = null;
  activeScope = null;
}

export function isPosOfflineVaultUnlocked(scope: string): boolean {
  return activeDek !== null && activeScope === scope;
}

export async function encryptPosOfflineRecord<T>(
  scope: string,
  store: 'snapshots' | 'queue',
  recordId: string,
  value: T,
): Promise<{ version: 1; scope: string; store: string; recordId: string; iv: string; ciphertext: string }> {
  if (!activeDek || activeScope !== scope) {
    throw new Error('Le coffre POS hors ligne est verrouillé.');
  }
  const encrypted = await encryptBytes(
    activeDek,
    encoder.encode(JSON.stringify(value)),
    aad(scope, `${store}|${recordId}`),
  );
  return { version: 1, scope, store, recordId, ...encrypted };
}

export async function decryptPosOfflineRecord<T>(
  scope: string,
  store: 'snapshots' | 'queue',
  record: { version: 1; scope: string; store: string; recordId: string; iv: string; ciphertext: string },
): Promise<T> {
  if (!activeDek || activeScope !== scope) {
    throw new Error('Le coffre POS hors ligne est verrouillé.');
  }
  if (record.version !== 1 || record.scope !== scope || record.store !== store) {
    throw new Error('Enregistrement POS hors périmètre ou version inconnue.');
  }
  try {
    const plaintext = await decryptBytes(
      activeDek,
      record.iv,
      record.ciphertext,
      aad(scope, `${store}|${record.recordId}`),
    );
    return JSON.parse(decoder.decode(plaintext)) as T;
  } catch {
    throw new Error('Données POS chiffrées altérées ou associées à un autre profil.');
  }
}
