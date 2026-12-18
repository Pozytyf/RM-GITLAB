import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPosOfflineVault,
  decryptPosOfflineRecord,
  encryptPosOfflineRecord,
  isPosOfflineVaultUnlocked,
  lockPosOfflineVault,
  recoverPosOfflineVault,
  unlockPosOfflineVault,
} from '../restaurant/pos/posOfflineCrypto.ts';

const PASSPHRASE = 'une phrase secrete longue et unique 2026';

test('POS vault encrypts records, rejects wrong passphrase and recovers with one-time code', async () => {
  const scope = 'restaurant-1:cashier-device-1';
  const setup = await createPosOfflineVault(scope, PASSPHRASE);
  assert.equal(isPosOfflineVaultUnlocked(scope), true);

  const record = await encryptPosOfflineRecord(scope, 'queue', 'local-1', {
    order: 'commande confidentielle',
    amountXof: 12000,
  });
  assert.equal(JSON.stringify(record).includes('commande confidentielle'), false);
  assert.deepEqual(
    await decryptPosOfflineRecord(scope, 'queue', record),
    { order: 'commande confidentielle', amountXof: 12000 },
  );

  lockPosOfflineVault();
  assert.equal(isPosOfflineVaultUnlocked(scope), false);
  await assert.rejects(
    unlockPosOfflineVault(scope, 'mauvaise phrase secrete 2026', setup.envelopes),
    /incorrecte|altérée/,
  );

  const rotated = await recoverPosOfflineVault(
    scope,
    setup.recoveryCode,
    setup.envelopes,
    'nouvelle phrase secrete robuste 2026',
  );
  lockPosOfflineVault();
  await unlockPosOfflineVault(scope, 'nouvelle phrase secrete robuste 2026', rotated);
  assert.deepEqual(
    await decryptPosOfflineRecord(scope, 'queue', record),
    { order: 'commande confidentielle', amountXof: 12000 },
  );
});

test('POS vault binds ciphertext to profile and record identity and detects tampering', async () => {
  const scope = 'restaurant-2:device-a';
  const setup = await createPosOfflineVault(scope, PASSPHRASE);
  const record = await encryptPosOfflineRecord(scope, 'snapshots', 'snap-1', { value: 1 });

  await assert.rejects(
    decryptPosOfflineRecord('restaurant-2:device-b', 'snapshots', record),
    /verrouillé|périmètre/,
  );
  await assert.rejects(
    decryptPosOfflineRecord(scope, 'queue', record),
    /périmètre|altérées/,
  );
  await assert.rejects(
    decryptPosOfflineRecord(scope, 'snapshots', { ...record, ciphertext: record.ciphertext.slice(0, -4) + 'AAAA' }),
    /altérées/,
  );
  lockPosOfflineVault();
  await assert.rejects(
    recoverPosOfflineVault(scope, 'AAAA', setup.envelopes, 'une phrase secrete longue et unique 2027'),
    /Code de secours incorrect/,
  );
});
