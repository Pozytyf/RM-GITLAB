import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';
import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { getDbClientType } from '../../knex.ts';
import { AppError } from '../errors.ts';
import {
  canonicalJson,
  hmacSha256Hex,
  sha256Hex,
  timingSafeHexEquals,
} from '../auditChainService.ts';
import { assertTenantId } from './shared.ts';
import type { AccountingArchive } from '../../../types/index.ts';

let cachedDevArchiveSecret: string | null = null;

function getArchiveHmacSecret(): string {
  const explicit =
    process.env.ACCOUNTING_ARCHIVE_HMAC_SECRET?.trim() ||
    process.env.AUDIT_HMAC_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();
  const isProdRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const allowEphemeral = process.env.ALLOW_EPHEMERAL_JWT_SECRET === 'true';

  if (explicit && explicit.length > 0) {
    return explicit;
  }
  if (isProdRuntime && !allowEphemeral) {
    throw new Error(
      'Configuration sécurité critique : ACCOUNTING_ARCHIVE_HMAC_SECRET ou JWT_SECRET requis en production.',
    );
  }
  if (!cachedDevArchiveSecret) {
    if (!allowEphemeral && process.env.NODE_ENV !== 'test') {
      try {
        const secretPath = path.resolve(process.cwd(), 'data/.dev-archive-hmac-secret');
        if (fs.existsSync(secretPath)) {
          const existing = fs.readFileSync(secretPath, 'utf8').trim();
          if (existing.length >= 32) {
            cachedDevArchiveSecret = existing;
            return cachedDevArchiveSecret;
          }
        }
        const generated = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(secretPath), { recursive: true });
        fs.writeFileSync(secretPath, generated, { mode: 0o600 });
        cachedDevArchiveSecret = generated;
        return cachedDevArchiveSecret;
      } catch {
        // Fallback to in-memory random secret if filesystem is read-only
      }
    }
    cachedDevArchiveSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevArchiveSecret;
}

function validateAndGetMonthRange(periodMonth: string): {
  periodMonth: string;
  periodStart: string;
  periodEnd: string;
} {
  const trimmed = String(periodMonth || '').trim();
  const match = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new AppError(400, 'Période comptable invalide (format YYYY-MM attendu).');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new AppError(400, 'Mois comptable invalide (01 à 12).');
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const ddEnd = String(lastDay).padStart(2, '0');
  return {
    periodMonth: `${year}-${mm}`,
    periodStart: `${year}-${mm}-01`,
    periodEnd: `${year}-${mm}-${ddEnd}`,
  };
}

function mapArchiveRow(row: Record<string, unknown>): AccountingArchive {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    periodMonth: String(row.period_month),
    periodStart: String(row.period_start),
    periodEnd: String(row.period_end),
    entryCount: Number(row.entry_count || 0),
    fneCount: Number(row.fne_count || 0),
    totalDebitXof: Number(row.total_debit_xof || 0),
    totalCreditXof: Number(row.total_credit_xof || 0),
    totalFneTtcXof: Number(row.total_fne_ttc_xof || 0),
    prevArchiveHash: String(row.prev_archive_hash || 'GENESIS'),
    payloadHash: String(row.payload_hash),
    archiveHash: String(row.archive_hash),
    signatureHmac: String(row.signature_hmac),
    triggerMode:
      row.trigger_mode === 'CRON' ? 'CRON' : 'MANUAL',
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
  };
}

async function buildFiscalSnapshot(
  conn: Knex | Knex.Transaction,
  rid: string,
  periodMonth: string,
  periodStart: string,
  periodEnd: string,
) {
  const entries = (await conn('accounting_entries')
    .select(
      'id',
      'entry_number',
      'entry_date',
      'journal_code',
      'reference',
      'description',
      'source_type',
      'source_id',
      'status',
      'reversed_entry_id',
      'total_debit_xof',
      'total_credit_xof',
      'created_by_user_id',
      'created_at',
    )
    .where('restaurant_id', rid)
    .andWhere('entry_date', '>=', periodStart)
    .andWhere('entry_date', '<=', periodEnd)
    .orderBy('entry_date', 'asc')
    .orderBy('entry_number', 'asc')
    .orderBy('id', 'asc')) as Array<Record<string, unknown>>;

  const entryIds = entries.map((e) => String(e.id));
  const lines =
    entryIds.length > 0
      ? ((await conn('accounting_entry_lines')
          .select(
            'id',
            'entry_id',
            'account_id',
            'account_code',
            'account_label',
            'label',
            'debit_xof',
            'credit_xof',
            'line_order',
          )
          .where('restaurant_id', rid)
          .whereIn('entry_id', entryIds)
          .orderBy('entry_id', 'asc')
          .orderBy('line_order', 'asc')
          .orderBy('id', 'asc')) as Array<Record<string, unknown>>)
      : [];

  const linesByEntry = new Map<string, Array<Record<string, unknown>>>();
  for (const line of lines) {
    const eid = String(line.entry_id);
    const arr = linesByEntry.get(eid) || [];
    arr.push({
      id: String(line.id),
      accountId: String(line.account_id),
      accountCode: String(line.account_code),
      accountLabel: String(line.account_label),
      label: String(line.label || ''),
      debitXof: Number(line.debit_xof || 0),
      creditXof: Number(line.credit_xof || 0),
      lineOrder: Number(line.line_order || 0),
    });
    linesByEntry.set(eid, arr);
  }

  const normalizedEntries = entries.map((e) => ({
    id: String(e.id),
    entryNumber: String(e.entry_number),
    entryDate: String(e.entry_date),
    journalCode: String(e.journal_code),
    reference: String(e.reference || ''),
    description: String(e.description),
    sourceType: String(e.source_type),
    sourceId: e.source_id ? String(e.source_id) : null,
    status: String(e.status),
    reversedEntryId: e.reversed_entry_id ? String(e.reversed_entry_id) : null,
    totalDebitXof: Number(e.total_debit_xof || 0),
    totalCreditXof: Number(e.total_credit_xof || 0),
    createdByUserId: e.created_by_user_id ? String(e.created_by_user_id) : null,
    createdAt: String(e.created_at),
    lines: linesByEntry.get(String(e.id)) || [],
  }));

  const fneRows = (await conn('fne_invoices')
    .select(
      'id',
      'fne_reference',
      'fne_token',
      'invoice_type',
      'source_type',
      'source_id',
      'parent_fne_id',
      'client_type',
      'client_name',
      'client_ncc',
      'payment_method',
      'currency',
      'items_json',
      'subtotal_ht_xof',
      'tax_rate_percent',
      'tax_xof',
      'other_taxes_xof',
      'total_ttc_xof',
      'mode',
      'status',
      'certified_at',
      'created_at',
    )
    .where('restaurant_id', rid)
    .whereRaw('substr(created_at, 1, 7) = ?', [periodMonth])
    .orderBy('created_at', 'asc')
    .orderBy('fne_reference', 'asc')
    .orderBy('id', 'asc')) as Array<Record<string, unknown>>;

  const normalizedFne = fneRows.map((f) => ({
    id: String(f.id),
    fneReference: String(f.fne_reference),
    fneToken: String(f.fne_token),
    invoiceType: String(f.invoice_type),
    sourceType: String(f.source_type),
    sourceId: f.source_id ? String(f.source_id) : null,
    parentFneId: f.parent_fne_id ? String(f.parent_fne_id) : null,
    clientType: String(f.client_type),
    clientName: String(f.client_name),
    clientNcc: String(f.client_ncc || ''),
    paymentMethod: String(f.payment_method),
    currency: String(f.currency),
    itemsJson: String(f.items_json),
    subtotalHtXof: Number(f.subtotal_ht_xof || 0),
    taxRatePercent: Number(f.tax_rate_percent || 0),
    taxXof: Number(f.tax_xof || 0),
    otherTaxesXof: Number(f.other_taxes_xof || 0),
    totalTtcXof: Number(f.total_ttc_xof || 0),
    mode: String(f.mode),
    status: String(f.status),
    certifiedAt: String(f.certified_at),
    createdAt: String(f.created_at),
  }));

  const totalDebitXof = normalizedEntries.reduce(
    (sum, item) => sum + item.totalDebitXof,
    0,
  );
  const totalCreditXof = normalizedEntries.reduce(
    (sum, item) => sum + item.totalCreditXof,
    0,
  );
  const totalFneTtcXof = normalizedFne.reduce(
    (sum, item) => sum + item.totalTtcXof,
    0,
  );

  return {
    version: 1,
    restaurantId: rid,
    periodMonth,
    periodStart,
    periodEnd,
    totals: {
      entryCount: normalizedEntries.length,
      fneCount: normalizedFne.length,
      totalDebitXof,
      totalCreditXof,
      totalFneTtcXof,
    },
    entries: normalizedEntries,
    fneInvoices: normalizedFne,
  };
}

export async function sealAccountingArchiveTx(params: {
  rid: string;
  periodMonth: string;
  actorUserId: string | null;
  actorEmail: string;
  actorRole: string;
  triggerMode: 'MANUAL' | 'CRON';
  trx: Knex.Transaction;
}) {
  const { periodMonth, periodStart, periodEnd } = validateAndGetMonthRange(
    params.periodMonth,
  );

  // Serialize archive sealing per restaurant on PostgreSQL.
  const restQuery = params.trx('restaurants')
    .select('id')
    .where('id', params.rid);
  if (getDbClientType(params.trx) === 'pg') {
    restQuery.forUpdate();
  }
  await restQuery.first();

  const existing = (await params.trx('accounting_archives')
    .select('id')
    .where({ restaurant_id: params.rid, period_month: periodMonth })
    .first()) as { id: string } | undefined;

  if (existing) {
    if (params.triggerMode === 'CRON') {
      return { skipped: true as const, archive: null };
    }
    throw new AppError(
      409,
      `Une archive comptable signée existe déjà pour la période ${periodMonth}.`,
    );
  }

  const snapshot = await buildFiscalSnapshot(
    params.trx,
    params.rid,
    periodMonth,
    periodStart,
    periodEnd,
  );
  const snapshotJson = canonicalJson(snapshot);
  const payloadHash = sha256Hex(snapshotJson);

  const prevArchive = (await params.trx('accounting_archives')
    .select('archive_hash')
    .where('restaurant_id', params.rid)
    .orderBy('period_month', 'desc')
    .orderBy('created_at', 'desc')
    .first()) as { archive_hash: string } | undefined;

  const prevArchiveHash = prevArchive?.archive_hash
    ? String(prevArchive.archive_hash)
    : 'GENESIS';

  const archiveHash = sha256Hex(
    canonicalJson({
      restaurantId: params.rid,
      periodMonth,
      prevArchiveHash,
      payloadHash,
    }),
  );

  const signatureHmac = hmacSha256Hex(
    getArchiveHmacSecret(),
    `${params.rid}:${periodMonth}:${archiveHash}`,
  );

  const id = generateId('arc');
  const now = new Date().toISOString();

  await params.trx('accounting_archives').insert({
    id,
    restaurant_id: params.rid,
    period_month: periodMonth,
    period_start: periodStart,
    period_end: periodEnd,
    entry_count: snapshot.totals.entryCount,
    fne_count: snapshot.totals.fneCount,
    total_debit_xof: snapshot.totals.totalDebitXof,
    total_credit_xof: snapshot.totals.totalCreditXof,
    total_fne_ttc_xof: snapshot.totals.totalFneTtcXof,
    prev_archive_hash: prevArchiveHash,
    payload_hash: payloadHash,
    archive_hash: archiveHash,
    signature_hmac: signatureHmac,
    snapshot_json: snapshotJson,
    created_by_user_id: params.actorUserId,
    trigger_mode: params.triggerMode,
    created_at: now,
  });

  await recordAudit(params.trx, {
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    restaurantId: params.rid,
    action: 'ACCOUNTING_ARCHIVE_CREATED',
    targetType: 'ACCOUNTING_ARCHIVE',
    targetId: id,
    details: `${periodMonth} · ${snapshot.totals.entryCount} écritures · ${snapshot.totals.fneCount} FNE · hash=${archiveHash.slice(0, 12)}`,
  });

  return {
    skipped: false as const,
    archive: mapArchiveRow({
      id,
      restaurant_id: params.rid,
      period_month: periodMonth,
      period_start: periodStart,
      period_end: periodEnd,
      entry_count: snapshot.totals.entryCount,
      fne_count: snapshot.totals.fneCount,
      total_debit_xof: snapshot.totals.totalDebitXof,
      total_credit_xof: snapshot.totals.totalCreditXof,
      total_fne_ttc_xof: snapshot.totals.totalFneTtcXof,
      prev_archive_hash: prevArchiveHash,
      payload_hash: payloadHash,
      archive_hash: archiveHash,
      signature_hmac: signatureHmac,
      created_by_user_id: params.actorUserId,
      trigger_mode: params.triggerMode,
      created_at: now,
    }),
  };
}

export async function createAccountingArchive(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const periodMonth = String(body?.periodMonth || '').trim();
  const res = await withTransaction((trx) =>
    sealAccountingArchiveTx({
      rid,
      periodMonth,
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      triggerMode: 'MANUAL',
      trx,
    }),
  );
  return res.archive!;
}

export async function listAccountingArchives(rid: string) {
  assertTenantId(rid);
  const rows = (await getKnex()('accounting_archives')
    .select(
      'id',
      'restaurant_id',
      'period_month',
      'period_start',
      'period_end',
      'entry_count',
      'fne_count',
      'total_debit_xof',
      'total_credit_xof',
      'total_fne_ttc_xof',
      'prev_archive_hash',
      'payload_hash',
      'archive_hash',
      'signature_hmac',
      'created_by_user_id',
      'trigger_mode',
      'created_at',
    )
    .where('restaurant_id', rid)
    .orderBy('period_month', 'desc')
    .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;

  return rows.map(mapArchiveRow);
}

export async function verifyAccountingArchive(rid: string, archiveId: string) {
  assertTenantId(rid);
  const conn = getKnex();
  const row = (await conn('accounting_archives')
    .select('*')
    .where({ id: archiveId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(404, 'Archive comptable introuvable.');
  }

  const snapshotJson = String(row.snapshot_json || '');
  let parsedSnapshot: Record<string, unknown> | null = null;
  let canonicalSnapshotValid = true;
  try {
    parsedSnapshot = JSON.parse(snapshotJson) as Record<string, unknown>;
  } catch {
    canonicalSnapshotValid = false;
  }

  const recomputedPayloadHash = sha256Hex(
    parsedSnapshot ? canonicalJson(parsedSnapshot) : snapshotJson,
  );
  const payloadHashMatch = timingSafeHexEquals(
    recomputedPayloadHash,
    String(row.payload_hash || ''),
  );

  const recomputedArchiveHash = sha256Hex(
    canonicalJson({
      restaurantId: String(row.restaurant_id),
      periodMonth: String(row.period_month),
      prevArchiveHash: String(row.prev_archive_hash || 'GENESIS'),
      payloadHash: String(row.payload_hash || ''),
    }),
  );
  const archiveHashMatch = timingSafeHexEquals(
    recomputedArchiveHash,
    String(row.archive_hash || ''),
  );

  const expectedSig = hmacSha256Hex(
    getArchiveHmacSecret(),
    `${String(row.restaurant_id)}:${String(row.period_month)}:${String(row.archive_hash || '')}`,
  );
  const signatureMatch = timingSafeHexEquals(
    expectedSig,
    String(row.signature_hmac || ''),
  );

  const liveSnapshot = await buildFiscalSnapshot(
    conn,
    rid,
    String(row.period_month),
    String(row.period_start),
    String(row.period_end),
  );
  const livePayloadHash = sha256Hex(canonicalJson(liveSnapshot));
  const liveLedgerMatch = timingSafeHexEquals(
    livePayloadHash,
    String(row.payload_hash || ''),
  );

  const reasons: string[] = [];
  if (!canonicalSnapshotValid) reasons.push('JSON instantané corrompu.');
  if (!payloadHashMatch) reasons.push('Empreinte SHA-256 du contenu invalide.');
  if (!archiveHashMatch) reasons.push('Chaînage cryptographique de l’archive rompu.');
  if (!signatureMatch) reasons.push('Signature HMAC de conformité invalide.');
  if (!liveLedgerMatch) {
    reasons.push(
      'Divergence détectée entre l’archive scellée et les écritures/FNE actuelles de la période.',
    );
  }

  const valid =
    canonicalSnapshotValid &&
    payloadHashMatch &&
    archiveHashMatch &&
    signatureMatch &&
    liveLedgerMatch;

  return {
    valid,
    sealValid: canonicalSnapshotValid && payloadHashMatch && archiveHashMatch && signatureMatch,
    liveLedgerMatch,
    reasons,
    archive: mapArchiveRow(row),
    verifiedAt: new Date().toISOString(),
  };
}

export async function exportAccountingArchiveJson(
  rid: string,
  archiveId: string,
) {
  const verification = await verifyAccountingArchive(rid, archiveId);
  const row = (await getKnex()('accounting_archives')
    .select('snapshot_json')
    .where({ id: archiveId, restaurant_id: rid })
    .first()) as { snapshot_json: string } | undefined;

  let snapshot: unknown = null;
  try {
    snapshot = JSON.parse(String(row?.snapshot_json || 'null'));
  } catch {
    snapshot = null;
  }

  return {
    exportedAt: new Date().toISOString(),
    standard: 'SYSCOHADA-FNE-ARCHIVE-V1',
    archive: verification.archive,
    verification: {
      valid: verification.valid,
      sealValid: verification.sealValid,
      liveLedgerMatch: verification.liveLedgerMatch,
      reasons: verification.reasons,
      verifiedAt: verification.verifiedAt,
    },
    snapshot,
  };
}
