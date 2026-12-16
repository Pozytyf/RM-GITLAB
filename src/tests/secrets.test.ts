import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '../server/secrets.ts';

test('application secrets are encrypted with authenticated AES-256-GCM envelopes', () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  try {
    const secret = 'private-provider-token-DO-NOT-STORE-PLAINTEXT';
    const encrypted = encryptSecret(secret);
    assert.notEqual(encrypted, secret);
    assert.equal(isEncryptedSecret(encrypted), true);
    assert.equal(encrypted.includes(secret), false);
    assert.equal(decryptSecret(encrypted), secret);
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});

test('legacy plaintext secrets remain readable during the zero-downtime migration', () => {
  assert.equal(decryptSecret('legacy-secret-value'), 'legacy-secret-value');
  assert.equal(decryptSecret(''), '');
});

test('production never stores a new secret in plaintext when the key is missing', () => {
  const previous = {
    key: process.env.APP_ENCRYPTION_KEY,
    nodeEnv: process.env.NODE_ENV,
    vercel: process.env.VERCEL,
  };
  delete process.env.APP_ENCRYPTION_KEY;
  process.env.NODE_ENV = 'production';
  delete process.env.VERCEL;
  try {
    assert.throws(() => encryptSecret('must-not-be-plaintext'), /APP_ENCRYPTION_KEY/);
  } finally {
    if (previous.key === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous.key;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous.vercel;
  }
});

test('encrypted secrets fail closed when the encryption key is incorrect', () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  try {
    process.env.APP_ENCRYPTION_KEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const encrypted = encryptSecret('sensitive-value');
    process.env.APP_ENCRYPTION_KEY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    assert.throws(() => decryptSecret(encrypted));
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});
