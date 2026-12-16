import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';
import { generateId, getKnex } from '../db.ts';
import { getDbClientType } from '../knex.ts';

let cachedDevAuditHmacSecret: string | null = null;

export function getAuditHmacSecret(): string {
  const explicit =
    process.env.AUDIT_HMAC_SECRET?.trim() || process.env.JWT_SECRET?.trim();
  const isProdRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const allowEphemeral = process.env.ALLOW_EPHEMERAL_JWT_SECRET === 'true';

  if (explicit && explicit.length > 0) {
    return explicit;
  }
  if (isProdRuntime && !allowEphemeral) {
    throw new Error(
      'Configuration sécurité critique : AUDIT_HMAC_SECRET ou JWT_SECRET requis en production.',
    );
  }
  if (!cachedDevAuditHmacSecret) {
    if (!allowEphemeral && process.env.NODE_ENV !== 'test') {
      try {
        const secretPath = path.resolve(process.cwd(), 'data/.dev-audit-hmac-secret');
        if (fs.existsSync(secretPath)) {
          const existing = fs.readFileSync(secretPath, 'utf8').trim();
          if (existing.length >= 32) {
            cachedDevAuditHmacSecret = existing;
            return cachedDevAuditHmacSecret;
          }
        }
        const generated = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(secretPath), { recursive: true });
        fs.writeFileSync(secretPath, generated, { mode: 0o600 });
        cachedDevAuditHmacSecret = generated;
        return cachedDevAuditHmacSecret;
      } catch {
        // Fallback to in-memory random secret if filesystem is read-only
      }
    }
    cachedDevAuditHmacSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevAuditHmacSecret;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
    .join(',')}}`;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hmacSha256Hex(secret: string, input: string): string {
  return crypto.createHmac('sha256', secret).update(input, 'utf8').digest('hex');
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function resolveAuditChainScope(restaurantId: string | null): string {
  return restaurantId ? `TENANT:${restaurantId}` : 'PLATFORM';
}

export function computeAuditEntryHash(payload: {
  id: string;
  chainScope: string;
  chainSeq: number;
  prevHash: string;
  actorUserId: string | null;
  actorEmail: string;
  actorRole: string;
  restaurantId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}): string {
  return sha256Hex(canonicalJson(payload));
}

export function computeAuditSignatureHmac(
  chainScope: string,
  chainSeq: number,
  entryHash: string,
): string {
  return hmacSha256Hex(
    getAuditHmacSecret(),
    `${chainScope}:${chainSeq}:${entryHash}`,
  );
}

export async function appendChainedAuditLog(
  trx: Knex | Knex.Transaction,
  params: {
    actorUserId: string | null;
    actorEmail: string;
    actorRole: string;
    restaurantId: string | null;
    action: string;
    targetType: string;
    targetId: string;
    details?: string;
  },
) {
  const id = generateId('aud');
  const createdAt = new Date().toISOString();
  const details = params.details || '';
  const chainScope = resolveAuditChainScope(params.restaurantId);

  await trx('audit_chain_heads')
    .insert({
      chain_scope: chainScope,
      restaurant_id: params.restaurantId,
      last_seq: 0,
      last_hash: 'GENESIS',
      updated_at: createdAt,
    })
    .onConflict('chain_scope')
    .ignore();

  const headQuery = trx('audit_chain_heads')
    .select('chain_scope', 'last_seq', 'last_hash')
    .where('chain_scope', chainScope);
  if (getDbClientType(trx) === 'pg') {
    headQuery.forUpdate();
  }
  const head = (await headQuery.first()) as
    | { chain_scope: string; last_seq: number | string; last_hash: string }
    | undefined;

  const prevSeq = Number(head?.last_seq || 0);
  const prevHash = String(head?.last_hash || 'GENESIS');
  const chainSeq = prevSeq + 1;

  const entryHash = computeAuditEntryHash({
    id,
    chainScope,
    chainSeq,
    prevHash,
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    restaurantId: params.restaurantId,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    details,
    createdAt,
  });

  const signatureHmac = computeAuditSignatureHmac(chainScope, chainSeq, entryHash);

  await trx('audit_logs').insert({
    id,
    actor_user_id: params.actorUserId,
    actor_email: params.actorEmail,
    actor_role: params.actorRole,
    restaurant_id: params.restaurantId,
    action: params.action,
    target_type: params.targetType,
    target_id: params.targetId,
    details,
    created_at: createdAt,
    chain_scope: chainScope,
    chain_seq: chainSeq,
    prev_hash: prevHash,
    entry_hash: entryHash,
    signature_hmac: signatureHmac,
  });

  await trx('audit_chain_heads')
    .where('chain_scope', chainScope)
    .update({
      last_seq: chainSeq,
      last_hash: entryHash,
      updated_at: createdAt,
    });

  return {
    id,
    chainScope,
    chainSeq,
    prevHash,
    entryHash,
    signatureHmac,
    createdAt,
  };
}

export interface AuditChainBrokenLink {
  id: string;
  chainScope: string;
  chainSeq: number | null;
  reason: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  legacyCount: number;
  scopesChecked: string[];
  brokenLinks: AuditChainBrokenLink[];
  headHashes: Record<string, { lastSeq: number; lastHash: string }>;
  verifiedAt: string;
}

export async function verifyAuditChain(
  options: {
    restaurantId?: string | null;
    scope?: 'TENANT' | 'PLATFORM' | 'ALL';
  } = {},
  kx?: Knex | Knex.Transaction,
): Promise<AuditChainVerificationResult> {
  const conn = kx || getKnex();
  const rowsQuery = conn('audit_logs').select(
    'id',
    'actor_user_id',
    'actor_email',
    'actor_role',
    'restaurant_id',
    'action',
    'target_type',
    'target_id',
    'details',
    'created_at',
    'chain_scope',
    'chain_seq',
    'prev_hash',
    'entry_hash',
    'signature_hmac',
  );

  const headsQuery = conn('audit_chain_heads').select(
    'chain_scope',
    'last_seq',
    'last_hash',
  );

  if (options.scope === 'PLATFORM') {
    rowsQuery.whereNull('restaurant_id');
    headsQuery.where('chain_scope', 'PLATFORM');
  } else if (options.restaurantId) {
    const scopeKey = resolveAuditChainScope(options.restaurantId);
    rowsQuery.where('restaurant_id', options.restaurantId);
    headsQuery.where('chain_scope', scopeKey);
  }

  const rows = (await rowsQuery
    .orderBy('chain_scope', 'asc')
    .orderBy('chain_seq', 'asc')
    .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

  const heads = (await headsQuery) as Array<{
    chain_scope: string;
    last_seq: number | string;
    last_hash: string;
  }>;

  const headMap = new Map<string, { lastSeq: number; lastHash: string }>();
  for (const h of heads) {
    headMap.set(String(h.chain_scope), {
      lastSeq: Number(h.last_seq || 0),
      lastHash: String(h.last_hash || 'GENESIS'),
    });
  }

  let legacyCount = 0;
  let checkedCount = 0;
  const brokenLinks: AuditChainBrokenLink[] = [];
  const rowsByScope = new Map<string, Array<Record<string, unknown>>>();

  for (const row of rows) {
    if (!row.entry_hash || !row.chain_scope || row.chain_seq === null || row.chain_seq === undefined) {
      legacyCount += 1;
      continue;
    }
    const scope = String(row.chain_scope);
    const list = rowsByScope.get(scope) || [];
    list.push(row);
    rowsByScope.set(scope, list);
  }

  const scopesChecked = Array.from(
    new Set([...rowsByScope.keys(), ...headMap.keys()]),
  ).sort();

  for (const scope of scopesChecked) {
    const list = rowsByScope.get(scope) || [];
    let expectedSeq = 1;
    let expectedPrevHash = 'GENESIS';

    for (const row of list) {
      checkedCount += 1;
      const id = String(row.id);
      const seq = Number(row.chain_seq);
      const prevHash = String(row.prev_hash || '');
      const storedHash = String(row.entry_hash || '');
      const storedSig = String(row.signature_hmac || '');

      if (seq !== expectedSeq) {
        brokenLinks.push({
          id,
          chainScope: scope,
          chainSeq: seq,
          reason: `Séquence rompue (attendu ${expectedSeq}, reçu ${seq}).`,
        });
      }

      if (prevHash !== expectedPrevHash) {
        brokenLinks.push({
          id,
          chainScope: scope,
          chainSeq: seq,
          reason: 'Empreinte précédente incohérente (prev_hash).',
        });
      }

      const recomputedHash = computeAuditEntryHash({
        id,
        chainScope: scope,
        chainSeq: seq,
        prevHash,
        actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
        actorEmail: String(row.actor_email || ''),
        actorRole: String(row.actor_role || ''),
        restaurantId: row.restaurant_id ? String(row.restaurant_id) : null,
        action: String(row.action || ''),
        targetType: String(row.target_type || ''),
        targetId: String(row.target_id || ''),
        details: String(row.details || ''),
        createdAt: String(row.created_at || ''),
      });

      if (!timingSafeHexEquals(recomputedHash, storedHash)) {
        brokenLinks.push({
          id,
          chainScope: scope,
          chainSeq: seq,
          reason: 'Empreinte SHA-256 invalide (entrée altérée).',
        });
      }

      const expectedSig = computeAuditSignatureHmac(scope, seq, storedHash);
      if (!timingSafeHexEquals(expectedSig, storedSig)) {
        brokenLinks.push({
          id,
          chainScope: scope,
          chainSeq: seq,
          reason: 'Signature HMAC invalide.',
        });
      }

      expectedSeq = seq + 1;
      expectedPrevHash = storedHash;
    }

    const recordedHead = headMap.get(scope);
    if (recordedHead && list.length > 0) {
      const tailRow = list[list.length - 1];
      const tailSeq = Number(tailRow.chain_seq);
      const tailHash = String(tailRow.entry_hash || '');
      if (
        recordedHead.lastSeq !== tailSeq ||
        !timingSafeHexEquals(recordedHead.lastHash, tailHash)
      ) {
        brokenLinks.push({
          id: String(tailRow.id),
          chainScope: scope,
          chainSeq: tailSeq,
          reason: 'Tête de chaîne incohérente (suppression ou troncature potentielle).',
        });
      }
    } else if (recordedHead && recordedHead.lastSeq > 0 && list.length === 0) {
      brokenLinks.push({
        id: scope,
        chainScope: scope,
        chainSeq: recordedHead.lastSeq,
        reason: 'Journal chaîné manquant par rapport à la tête enregistrée.',
      });
    }
  }

  const headHashes: Record<string, { lastSeq: number; lastHash: string }> = {};
  for (const [k, v] of headMap.entries()) {
    headHashes[k] = v;
  }

  return {
    valid: brokenLinks.length === 0,
    checkedCount,
    legacyCount,
    scopesChecked,
    brokenLinks,
    headHashes,
    verifiedAt: new Date().toISOString(),
  };
}
