import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requirePermission } from '../auth.ts';
import { withTransaction } from '../knex.ts';
import { consumeRateLimit } from '../rateLimit.ts';
import { validateBody } from '../validation/validate.ts';
import { AppError } from '../services/errors.ts';

const MAX_BACKUP_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const MAX_CHUNKS = MAX_BACKUP_BYTES / CHUNK_BYTES;
const BASE64_CHUNK_MAX = Math.ceil(CHUNK_BYTES / 3) * 4;

const beginSchema = z.object({
  backupId: z.string().uuid(),
  chunkCount: z.number().int().min(1).max(MAX_CHUNKS),
  totalBytes: z.number().int().min(1).max(MAX_BACKUP_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
}).strict().refine(value => value.chunkCount === Math.ceil(value.totalBytes / CHUNK_BYTES), {
  message: 'Nombre de fragments incohérent avec la taille annoncée.',
});

const chunkSchema = z.object({
  payload: z.string().min(4).max(BASE64_CHUNK_MAX).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  byteLength: z.number().int().min(1).max(CHUNK_BYTES),
}).strict();

function scopeOf(req: import('express').Request) {
  const auth = req.auth;
  if (!auth?.restaurantId || !auth.userId) throw new AppError(403, 'Contexte POS absent.');
  return { restaurantId: auth.restaurantId, userId: auth.userId };
}

function rateKey(action: string, userId: string): string {
  return `pos-vault-backup:${action}:${createHash('sha256').update(userId).digest('hex')}`;
}

async function limit(action: string, userId: string, max: number, windowMs: number) {
  await consumeRateLimit(rateKey(action, userId), max, windowMs, 'Trop de demandes de sauvegarde POS. Réessayez plus tard.');
}

export const posOfflineVaultRouter = Router();
posOfflineVaultRouter.use(requirePermission('pos:use'));

posOfflineVaultRouter.get('/latest', async (req, res, next) => {
  try {
    const { restaurantId, userId } = scopeOf(req);
    await limit('read', userId, 60, 60_000);
    const backup = await withTransaction(async trx => {
      const meta = await trx('pos_offline_vault_backups')
        .where({ restaurant_id: restaurantId, user_id: userId, status: 'READY' })
        .orderBy('completed_at', 'desc')
        .first();
      if (!meta) return null;
      const chunks = await trx('pos_offline_vault_backup_chunks')
        .select('chunk_index', 'payload', 'byte_length')
        .where({ backup_id: meta.id, restaurant_id: restaurantId, user_id: userId })
        .orderBy('chunk_index', 'asc');
      return { meta, chunks };
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!backup) {
      res.status(404).json({ error: 'Aucune sauvegarde POS disponible pour ce profil.' });
      return;
    }
    res.json({
      backupId: backup.meta.id,
      chunkCount: Number(backup.meta.chunk_count),
      totalBytes: Number(backup.meta.total_bytes),
      sha256: String(backup.meta.sha256),
      completedAt: backup.meta.completed_at,
      chunks: backup.chunks.map(row => ({
        index: Number(row.chunk_index),
        payload: String(row.payload),
        byteLength: Number(row.byte_length),
      })),
    });
  } catch (error) { next(error); }
});

posOfflineVaultRouter.post('/', validateBody(beginSchema), async (req, res, next) => {
  try {
    const { restaurantId, userId } = scopeOf(req);
    await limit('begin', userId, 8, 60 * 60_000);
    const { backupId, chunkCount, totalBytes, sha256 } = req.body as z.infer<typeof beginSchema>;
    const outcome = await withTransaction(async trx => {
      const existing = await trx('pos_offline_vault_backups')
        .where({ id: backupId, restaurant_id: restaurantId, user_id: userId })
        .first();
      if (existing) {
        if (Number(existing.chunk_count) !== chunkCount || Number(existing.total_bytes) !== totalBytes || String(existing.sha256) !== sha256.toLowerCase()) {
          return { kind: 'conflict' as const };
        }
        return { kind: 'existing' as const, status: String(existing.status) };
      }
      // Keep at most one incomplete upload per user and restaurant.
      await trx('pos_offline_vault_backups')
        .where({ restaurant_id: restaurantId, user_id: userId, status: 'UPLOADING' })
        .del();
      await trx('pos_offline_vault_backups').insert({
        id: backupId,
        restaurant_id: restaurantId,
        user_id: userId,
        chunk_count: chunkCount,
        total_bytes: totalBytes,
        sha256: sha256.toLowerCase(),
        status: 'UPLOADING',
        created_at: new Date().toISOString(),
        completed_at: null,
      });
      return { kind: 'created' as const };
    });
    if (outcome.kind === 'conflict') {
      res.status(409).json({ error: 'Identifiant de sauvegarde déjà utilisé avec un contenu différent.' });
      return;
    }
    if (outcome.kind === 'created') {
      res.status(201).json({ backupId, status: 'UPLOADING' });
      return;
    }
    res.json({ backupId, status: outcome.status });
  } catch (error) { next(error); }
});

posOfflineVaultRouter.put('/:backupId/chunks/:index', validateBody(chunkSchema), async (req, res, next) => {
  try {
    const { restaurantId, userId } = scopeOf(req);
    await limit('chunk', userId, 600, 60 * 60_000);
    const backupId = String(req.params.backupId);
    const index = Number(req.params.index);
    const body = req.body as z.infer<typeof chunkSchema>;
    const bytes = Buffer.from(body.payload, 'base64');
    if (!Number.isSafeInteger(index) || index < 0 || bytes.length !== body.byteLength || bytes.toString('base64') !== body.payload) {
      res.status(400).json({ error: 'Fragment de sauvegarde invalide.' });
      return;
    }
    const outcome = await withTransaction(async trx => {
      const backup = await trx('pos_offline_vault_backups')
        .where({ id: backupId, restaurant_id: restaurantId, user_id: userId, status: 'UPLOADING' })
        .first();
      if (!backup) return { kind: 'not_found' as const };
      if (index >= Number(backup.chunk_count) || bytes.length > CHUNK_BYTES ||
          (index < Number(backup.chunk_count) - 1 && bytes.length !== CHUNK_BYTES)) {
        return { kind: 'invalid' as const };
      }
      const id = `${backupId}:${index}`;
      const existing = await trx('pos_offline_vault_backup_chunks')
        .where({ id, restaurant_id: restaurantId, user_id: userId })
        .first();
      if (existing) {
        if (String(existing.payload) !== body.payload || Number(existing.byte_length) !== bytes.length) {
          return { kind: 'conflict' as const };
        }
        return { kind: 'existing' as const };
      }
      await trx('pos_offline_vault_backup_chunks').insert({
        id, backup_id: backupId, restaurant_id: restaurantId, user_id: userId,
        chunk_index: index, payload: body.payload, byte_length: bytes.length,
      });
      return { kind: 'created' as const };
    });
    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'Session de sauvegarde introuvable ou terminée.' });
    } else if (outcome.kind === 'invalid') {
      res.status(400).json({ error: 'Taille ou index de fragment incohérent.' });
    } else if (outcome.kind === 'conflict') {
      res.status(409).json({ error: 'Ce fragment a déjà été reçu avec un contenu différent.' });
    } else if (outcome.kind === 'created') {
      res.status(201).json({ received: index });
    } else {
      res.json({ received: index });
    }
  } catch (error) { next(error); }
});

posOfflineVaultRouter.post('/:backupId/complete', async (req, res, next) => {
  try {
    const { restaurantId, userId } = scopeOf(req);
    await limit('complete', userId, 12, 60 * 60_000);
    const backupId = String(req.params.backupId);
    const outcome = await withTransaction(async trx => {
      const backup = await trx('pos_offline_vault_backups')
        .where({ id: backupId, restaurant_id: restaurantId, user_id: userId })
        .first();
      if (!backup) return { kind: 'not_found' as const };
      if (backup.status === 'READY') {
        return { kind: 'ready' as const, completedAt: backup.completed_at };
      }
      const chunks = await trx('pos_offline_vault_backup_chunks')
        .where({ backup_id: backupId, restaurant_id: restaurantId, user_id: userId })
        .orderBy('chunk_index', 'asc');
      if (chunks.length !== Number(backup.chunk_count) || chunks.some((row, index) => Number(row.chunk_index) !== index)) {
        return { kind: 'incomplete' as const };
      }
      const bytes = Buffer.concat(chunks.map(row => Buffer.from(String(row.payload), 'base64')));
      if (bytes.length !== Number(backup.total_bytes) ||
          createHash('sha256').update(bytes).digest('hex') !== String(backup.sha256)) {
        return { kind: 'integrity' as const };
      }
      const completedAt = new Date().toISOString();
      await trx('pos_offline_vault_backups')
        .where({ restaurant_id: restaurantId, user_id: userId, status: 'READY' })
        .whereNot('id', backupId)
        .del();
      const updated = await trx('pos_offline_vault_backups')
        .where({ id: backupId, restaurant_id: restaurantId, user_id: userId, status: 'UPLOADING' })
        .update({ status: 'READY', completed_at: completedAt });
      if (updated !== 1) throw new Error('La session de sauvegarde a changé avant sa publication.');
      return { kind: 'ready' as const, completedAt };
    });
    if (outcome.kind === 'not_found') {
      res.status(404).json({ error: 'Session de sauvegarde introuvable.' });
    } else if (outcome.kind === 'incomplete') {
      res.status(409).json({ error: 'La sauvegarde est incomplète : certains fragments manquent.' });
    } else if (outcome.kind === 'integrity') {
      res.status(422).json({ error: 'Intégrité de la sauvegarde non vérifiée.' });
    } else {
      res.json({ backupId, status: 'READY', completedAt: outcome.completedAt });
    }
  } catch (error) { next(error); }
});

posOfflineVaultRouter.delete('/latest', async (req, res, next) => {
  try {
    const { restaurantId, userId } = scopeOf(req);
    await limit('delete', userId, 5, 60 * 60_000);
    await withTransaction(async trx => {
      await trx('pos_offline_vault_backups')
        .where({ restaurant_id: restaurantId, user_id: userId })
        .del();
    });
    res.json({ deleted: true });
  } catch (error) { next(error); }
});
