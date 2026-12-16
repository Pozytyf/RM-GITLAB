import crypto from 'node:crypto';

const ENCRYPTED_PREFIX = 'enc:v1:';

function getEncryptionKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY?.trim() || '';
  if (!/^[a-fA-F0-9]{64}$/.test(raw)) {
    throw new Error('APP_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters (32 bytes).');
  }
  return Buffer.from(raw, 'hex');
}

export function assertEncryptionConfig(): void {
  const isProdRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  if (!isProdRuntime) return;
  getEncryptionKey();
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

/**
 * AES-256-GCM envelope encryption for credentials stored in PostgreSQL.
 * Legacy plaintext values remain readable so the rollout can be performed
 * without interrupting existing integrations; new writes are encrypted.
 */
export function encryptSecret(value: string | null | undefined): string {
  if (!value) return '';
  if (isEncryptedSecret(value)) return value;

  const configured = Boolean(process.env.APP_ENCRYPTION_KEY?.trim());
  if (!configured) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      throw new Error('APP_ENCRYPTION_KEY is required before storing application secrets.');
    }
    return value;
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'enc',
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

export function decryptSecret(value: string | null | undefined): string {
  if (!value) return '';
  if (!isEncryptedSecret(value)) return value;

  const key = getEncryptionKey();
  const parts = value.split(':');
  if (parts.length !== 5 || parts[0] !== 'enc' || parts[1] !== 'v1') {
    throw new Error('Unsupported encrypted secret format.');
  }
  const [, , ivPart, tagPart, ciphertextPart] = parts;
  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const ciphertext = Buffer.from(ciphertextPart, 'base64url');
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Invalid encrypted secret envelope.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}
