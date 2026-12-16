import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { closeDatabase, getDbClientType, getKnex } from '../db.ts';
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
} from '../secrets.ts';

type SecretRow = { id: string; payment_secret_key?: string | null; payment_webhook_secret?: string | null; whatsapp_access_token?: string | null };
type StockAlertRow = { restaurant_id: string; smtp_pass: string | null };
type PlatformSettingRow = { key: string; value: string | null };

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const backupVerified = args.includes('--backup-verified');
const backupFileArg = args.find((arg) => arg.startsWith('--backup-file='));
const backupFile = backupFileArg?.slice('--backup-file='.length);

function candidate(value: string | null | undefined): value is string {
  if (!value) return false;
  if (isEncryptedSecret(value)) {
    // Validate existing envelopes during the dry-run too; never silently skip
    // corrupted ciphertext that would break the application's transparent read.
    decryptSecret(value);
    return false;
  }
  if (value.startsWith('enc:')) {
    throw new Error('Un format de secret chiffré non pris en charge a été rencontré. Aucune modification effectuée.');
  }
  return true;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

function verifyBackup(path: string): { size: number; sha256: string } {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size < 1024) {
    throw new Error('Le fichier de sauvegarde est absent, invalide ou trop petit.');
  }
  const check = spawnSync('pg_restore', ['--list', path], { encoding: 'utf8' });
  if (check.error || check.status !== 0) {
    throw new Error('pg_restore --list n’a pas pu valider l’archive. Aucune modification effectuée.');
  }
  return { size: stat.size, sha256: '' };
}

async function main() {
  if (getDbClientType() !== 'pg') {
    throw new Error('Cette procédure est réservée à PostgreSQL. SQLite est refusé.');
  }
  if (!process.env.APP_ENCRYPTION_KEY || !/^[a-fA-F0-9]{64}$/.test(process.env.APP_ENCRYPTION_KEY.trim())) {
    throw new Error('APP_ENCRYPTION_KEY doit être configurée (64 caractères hexadécimaux).');
  }

  let backup: { size: number; sha256: string } | null = null;
  if (apply) {
    if (!backupFile || !backupVerified) {
      throw new Error('Mode écriture refusé : fournir --backup-file=/chemin/backup.dump et --backup-verified après vérification/restauration de la sauvegarde.');
    }
    backup = verifyBackup(backupFile);
    backup.sha256 = await sha256File(backupFile);
  }

  const db = getKnex();
  const restaurantRows = await db('restaurants').select(
    'id', 'payment_secret_key', 'payment_webhook_secret', 'whatsapp_access_token',
  ) as SecretRow[];
  const stockRows = await db('stock_alert_settings').select(
    'restaurant_id', 'smtp_pass',
  ) as StockAlertRow[];
  const platformRows = await db('platform_settings')
    .select('key', 'value')
    .whereIn('key', ['smtp_pass', 'payment_secret_key', 'payment_webhook_secret']) as PlatformSettingRow[];

  const operations: Array<{
    table: string;
    keyColumn: string;
    key: string;
    column: string;
    original: string;
  }> = [];

  for (const row of restaurantRows) {
    for (const column of ['payment_secret_key', 'payment_webhook_secret', 'whatsapp_access_token'] as const) {
      if (candidate(row[column])) operations.push({ table: 'restaurants', keyColumn: 'id', key: row.id, column, original: row[column]! });
    }
  }
  for (const row of stockRows) {
    if (candidate(row.smtp_pass)) operations.push({ table: 'stock_alert_settings', keyColumn: 'restaurant_id', key: row.restaurant_id, column: 'smtp_pass', original: row.smtp_pass });
  }
  for (const row of platformRows) {
    if (candidate(row.value)) operations.push({ table: 'platform_settings', keyColumn: 'key', key: row.key, column: 'value', original: row.value });
  }

  const grouped = operations.reduce<Record<string, number>>((acc, op) => {
    const label = op.table + '.' + op.column;
    acc[label] = (acc[label] || 0) + 1;
    return acc;
  }, {});

  console.log(JSON.stringify({
    mode: apply ? 'APPLY' : 'DRY_RUN',
    scanned: {
      restaurants: restaurantRows.length,
      stockAlertSettings: stockRows.length,
      platformSettings: platformRows.length,
    },
    plaintextCandidates: operations.length,
    candidatesByField: grouped,
    backup: backup ? { sizeBytes: backup.size, sha256: backup.sha256, archiveReadableByPgRestore: true } : null,
    secretsPrinted: false,
  }, null, 2));

  if (!apply || operations.length === 0) return;

  const trx = await db.transaction();
  try {
    let updated = 0;
    for (const op of operations) {
      const encrypted = encryptSecret(op.original);
      if (!isEncryptedSecret(encrypted) || decryptSecret(encrypted) !== op.original) {
        throw new Error('Contrôle cryptographique préalable échoué. Transaction annulée.');
      }
      const count = await trx(op.table)
        .where(op.keyColumn, op.key)
        .andWhere(op.column, op.original)
        .update({ [op.column]: encrypted });
      if (Number(count) !== 1) {
        throw new Error('Conflit concurrent détecté pendant le rechiffrement. Transaction annulée.');
      }
      updated += Number(count);
    }

    for (const op of operations) {
      const row = await trx(op.table)
        .select(op.column)
        .where(op.keyColumn, op.key)
        .first() as Record<string, string | null> | undefined;
      const stored = row?.[op.column];
      if (!stored || !isEncryptedSecret(stored) || decryptSecret(stored) !== op.original) {
        throw new Error('Vérification après écriture échouée. Transaction annulée.');
      }
    }

    await trx.commit();
    console.log(JSON.stringify({
      result: 'COMMITTED',
      updated,
      verified: operations.length,
      plaintextSecretsPrinted: false,
    }, null, 2));
  } catch (error) {
    await trx.rollback();
    throw error;
  }
}

main()
  .catch((error) => {
    console.error('[secret-reencryption] aborted:', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase().catch(() => undefined);
  });
