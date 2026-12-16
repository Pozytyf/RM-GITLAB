import type { Knex } from 'knex';
import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { AppError } from '../errors.ts';
import { assertTenantId, parseDateFilter } from './shared.ts';
import { autoPostOperationalSourceInTx } from './accountingService.ts';
import type {
  ControlAnomaly,
  CustomerCreditTransaction,
  FinancialSettings,
  ManagementOverview,
  PayrollEntry,
  ProfitabilityMetrics,
  Role,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
  TreasuryAccountType,
  TreasuryMovement,
} from '../../../types/index.ts';

interface DefaultWalletSpec {
  code: string;
  label: string;
  accountType: TreasuryAccountType;
  syscohadaCode: string;
  isDefault: number;
}

const DEFAULT_WALLETS: DefaultWalletSpec[] = [
  {
    code: 'CASH_MAIN',
    label: 'Caisse principale espèces',
    accountType: 'CASH',
    syscohadaCode: '571',
    isDefault: 1,
  },
  {
    code: 'SAFE',
    label: 'Coffre & réserve espèces',
    accountType: 'SAFE',
    syscohadaCode: '5711',
    isDefault: 0,
  },
  {
    code: 'BANK_MAIN',
    label: 'Compte bancaire / TPE',
    accountType: 'BANK',
    syscohadaCode: '521',
    isDefault: 0,
  },
  {
    code: 'MOBILE_MONEY',
    label: 'Mobile Money (Wave / Orange / MTN)',
    accountType: 'MOBILE_MONEY',
    syscohadaCode: '531',
    isDefault: 0,
  },
];

export function resolveDefaultWalletCodeForMethod(method: string): string {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH') return 'CASH_MAIN';
  if (m === 'SAFE') return 'SAFE';
  if (m === 'CARD' || m === 'BANK' || m === 'TRANSFER' || m === 'CHECK') return 'BANK_MAIN';
  if (m === 'WAVE' || m === 'ORANGE_MONEY' || m === 'MTN_MOMO' || m === 'MOBILE_MONEY') {
    return 'MOBILE_MONEY';
  }
  return 'CASH_MAIN';
}

function mapTreasuryAccountRow(row: Record<string, unknown>): TreasuryAccount {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    code: String(row.code),
    label: String(row.label),
    accountType: String(row.account_type || 'CASH') as TreasuryAccountType,
    syscohadaCode: String(row.syscohada_code || '571'),
    balanceXof: Number(row.balance_xof || 0),
    isDefault: Boolean(Number(row.is_default || 0)),
    active: Boolean(Number(row.active ?? 1)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapTreasuryMovementRow(row: Record<string, unknown>): TreasuryMovement {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    treasuryAccountId: String(row.treasury_account_id),
    accountCode: row.account_code ? String(row.account_code) : undefined,
    accountLabel: row.account_label ? String(row.account_label) : undefined,
    direction: row.direction === 'OUT' ? 'OUT' : 'IN',
    amountXof: Number(row.amount_xof || 0),
    category: String(row.category || 'MANUAL'),
    label: String(row.label || ''),
    reference: String(row.reference || ''),
    sourceType: String(row.source_type || 'MANUAL'),
    sourceId: row.source_id ? String(row.source_id) : null,
    transferPairId: row.transfer_pair_id ? String(row.transfer_pair_id) : null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    movementDate: String(row.movement_date),
    createdAt: String(row.created_at),
  };
}

export async function ensureDefaultTreasuryAccountsTx(
  rid: string,
  conn: Knex | Knex.Transaction,
): Promise<TreasuryAccount[]> {
  assertTenantId(rid);
  const existing = (await conn('treasury_accounts')
    .select('*')
    .where('restaurant_id', rid)
    .orderBy('is_default', 'desc')
    .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

  const now = new Date().toISOString();
  const existingCodes = new Set(existing.map((r) => String(r.code)));
  const wasEmpty = existing.length === 0;

  for (const w of DEFAULT_WALLETS) {
    if (existingCodes.has(w.code)) continue;
    await conn('treasury_accounts')
      .insert({
        id: generateId('tra'),
        restaurant_id: rid,
        code: w.code,
        label: w.label,
        account_type: w.accountType,
        syscohada_code: w.syscohadaCode,
        balance_xof: 0,
        is_default: w.isDefault,
        active: 1,
        created_at: now,
        updated_at: now,
      })
      .onConflict(['restaurant_id', 'code'])
      .ignore();
  }

  const accounts = (await conn('treasury_accounts')
    .select('*')
    .where('restaurant_id', rid)
    .orderBy('is_default', 'desc')
    .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

  // Backfill historical payments, refunds, and paid non-PO expenses once when wallets are first created
  if (wasEmpty && accounts.length > 0) {
    const byCode = new Map(accounts.map((a) => [String(a.code), String(a.id)]));
    const fallbackId = byCode.get('CASH_MAIN') || String(accounts[0].id);

    const histPayments = (await conn('payments as p')
      .leftJoin('orders as o', 'o.id', 'p.order_id')
      .select('p.id', 'p.amount_xof', 'p.method', 'p.reference', 'p.created_at', 'o.order_number')
      .where('p.restaurant_id', rid)
      .whereIn('p.status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .orderBy('p.created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const p of histPayments) {
      const amount = Math.max(0, Math.round(Number(p.amount_xof || 0)));
      if (amount <= 0) continue;
      const walletId = byCode.get(resolveDefaultWalletCodeForMethod(String(p.method || 'CASH'))) || fallbackId;
      await applyTreasuryMovementUnsafeTx(
        {
          rid,
          treasuryAccountId: walletId,
          direction: 'IN',
          amountXof: amount,
          category: 'POS_SALE',
          label: `Encaissement ${String(p.order_number || p.id)} (${String(p.method)})`,
          reference: String(p.reference || ''),
          sourceType: 'PAYMENT',
          sourceId: String(p.id),
          createdByUserId: null,
          movementDate: String(p.created_at || now).slice(0, 10),
          createdAt: String(p.created_at || now),
        },
        conn,
      );
    }

    const histRefunds = (await conn('payment_refunds as pr')
      .leftJoin('payments as p', 'p.id', 'pr.payment_id')
      .leftJoin('orders as o', 'o.id', 'pr.order_id')
      .select('pr.id', 'pr.amount_xof', 'pr.reason', 'pr.created_at', 'p.method', 'o.order_number')
      .where('pr.restaurant_id', rid)
      .orderBy('pr.created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const rf of histRefunds) {
      const amount = Math.max(0, Math.round(Number(rf.amount_xof || 0)));
      if (amount <= 0) continue;
      const walletId = byCode.get(resolveDefaultWalletCodeForMethod(String(rf.method || 'CASH'))) || fallbackId;
      await applyTreasuryMovementUnsafeTx(
        {
          rid,
          treasuryAccountId: walletId,
          direction: 'OUT',
          amountXof: amount,
          category: 'REFUND',
          label: `Remboursement ${String(rf.order_number || rf.id)}${rf.reason ? ` · ${String(rf.reason)}` : ''}`,
          reference: String(rf.order_number || ''),
          sourceType: 'REFUND',
          sourceId: String(rf.id),
          createdByUserId: null,
          movementDate: String(rf.created_at || now).slice(0, 10),
          createdAt: String(rf.created_at || now),
        },
        conn,
      );
    }

    const histExpenses = (await conn('expenses')
      .select('id', 'category', 'description', 'amount_xof', 'expense_date', 'created_at', 'purchase_order_id', 'status', 'payment_method', 'treasury_account_id')
      .where('restaurant_id', rid)
      .whereNull('purchase_order_id')
      .orderBy('expense_date', 'asc')) as Array<Record<string, unknown>>;

    for (const ex of histExpenses) {
      if (String(ex.status || 'PAID').toUpperCase() !== 'PAID') continue;
      const amount = Math.max(0, Math.round(Number(ex.amount_xof || 0)));
      if (amount <= 0) continue;
      const walletId =
        (ex.treasury_account_id ? String(ex.treasury_account_id) : null) ||
        byCode.get(resolveDefaultWalletCodeForMethod(String(ex.payment_method || 'CASH'))) ||
        fallbackId;
      await applyTreasuryMovementUnsafeTx(
        {
          rid,
          treasuryAccountId: walletId,
          direction: 'OUT',
          amountXof: amount,
          category: 'EXPENSE',
          label: `Charge : ${String(ex.description || ex.category)}`,
          reference: String(ex.category || ''),
          sourceType: 'EXPENSE',
          sourceId: String(ex.id),
          createdByUserId: null,
          movementDate: String(ex.expense_date || ex.created_at || now).slice(0, 10),
          createdAt: String(ex.created_at || now),
        },
        conn,
      );
    }

    const freshAccounts = (await conn('treasury_accounts')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('is_default', 'desc')
      .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;
    return freshAccounts.map(mapTreasuryAccountRow);
  }

  return accounts.map(mapTreasuryAccountRow);
}

async function applyTreasuryMovementUnsafeTx(
  params: {
    rid: string;
    treasuryAccountId: string;
    direction: 'IN' | 'OUT';
    amountXof: number;
    category: string;
    label: string;
    reference?: string;
    sourceType: string;
    sourceId: string | null;
    transferPairId?: string | null;
    createdByUserId: string | null;
    movementDate?: string;
    createdAt?: string;
  },
  conn: Knex | Knex.Transaction,
): Promise<TreasuryMovement | null> {
  const amount = Math.max(0, Math.round(Number(params.amountXof || 0)));
  if (amount <= 0) return null;

  if (params.sourceId && params.sourceType !== 'MANUAL') {
    const dup = await conn('treasury_movements')
      .select('id')
      .where({
        restaurant_id: params.rid,
        source_type: params.sourceType,
        source_id: params.sourceId,
        direction: params.direction,
      })
      .first();
    if (dup) return null;
  }

  const now = params.createdAt || new Date().toISOString();
  const movementDate = (params.movementDate || now).slice(0, 10);
  const delta = params.direction === 'IN' ? amount : -amount;
  const mvId = generateId('trm');

  try {
    await conn('treasury_movements').insert({
      id: mvId,
      restaurant_id: params.rid,
      treasury_account_id: params.treasuryAccountId,
      direction: params.direction,
      amount_xof: amount,
      category: params.category.slice(0, 40),
      label: params.label.slice(0, 220),
      reference: (params.reference || '').slice(0, 80),
      source_type: params.sourceType,
      source_id: params.sourceId,
      transfer_pair_id: params.transferPairId ?? null,
      created_by_user_id: params.createdByUserId,
      movement_date: movementDate,
      created_at: now,
    });
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === '23505' || code === 'SQLITE_CONSTRAINT' || code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return null;
    }
    throw err;
  }

  await conn('treasury_accounts')
    .where({ id: params.treasuryAccountId, restaurant_id: params.rid })
    .update({
      balance_xof: conn.raw('balance_xof + ?', [delta]),
      updated_at: new Date().toISOString(),
    });

  return {
    id: mvId,
    restaurantId: params.rid,
    treasuryAccountId: params.treasuryAccountId,
    direction: params.direction,
    amountXof: amount,
    category: params.category,
    label: params.label,
    reference: params.reference || '',
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    transferPairId: params.transferPairId ?? null,
    createdByUserId: params.createdByUserId,
    movementDate,
    createdAt: now,
  };
}

export async function recordTreasuryMovementTx(
  params: {
    rid: string;
    treasuryAccountId?: string | null;
    paymentMethod?: string;
    direction: 'IN' | 'OUT';
    amountXof: number;
    category: string;
    label: string;
    reference?: string;
    sourceType: string;
    sourceId: string | null;
    transferPairId?: string | null;
    createdByUserId: string | null;
    movementDate?: string;
  },
  trx: Knex | Knex.Transaction,
): Promise<{ accountId: string; movement: TreasuryMovement | null }> {
  const accounts = await ensureDefaultTreasuryAccountsTx(params.rid, trx);
  let target = params.treasuryAccountId
    ? accounts.find((a) => a.id === params.treasuryAccountId)
    : undefined;
  if (target && !target.active) {
    throw new AppError(409, `Le portefeuille « ${target.label} » est archivé.`);
  }
  if (!target) {
    const code = resolveDefaultWalletCodeForMethod(params.paymentMethod || 'CASH');
    target =
      accounts.find((a) => a.code === code && a.active) ||
      accounts.find((a) => a.isDefault && a.active) ||
      accounts.find((a) => a.active) ||
      accounts[0];
  }
  if (!target) {
    throw new AppError(500, 'Aucun compte de trésorerie disponible.');
  }
  const movement = await applyTreasuryMovementUnsafeTx(
    {
      rid: params.rid,
      treasuryAccountId: target.id,
      direction: params.direction,
      amountXof: params.amountXof,
      category: params.category,
      label: params.label,
      reference: params.reference,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      transferPairId: params.transferPairId ?? null,
      createdByUserId: params.createdByUserId,
      movementDate: params.movementDate,
    },
    trx,
  );
  return { accountId: target.id, movement };
}

// ── 1. TREASURY WORKSPACE ────────────────────────────────────────────────────

export async function listTreasury(
  rid: string,
  query?: {
    accountId?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    direction?: unknown;
    limit?: unknown;
    offset?: unknown;
  },
) {
  assertTenantId(rid);
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);
  const accountId =
    typeof query?.accountId === 'string' && query.accountId.trim()
      ? query.accountId.trim()
      : undefined;
  const direction =
    query?.direction === 'IN' || query?.direction === 'OUT'
      ? query.direction
      : undefined;
  const limitRaw = Number(query?.limit);
  const offsetRaw = Number(query?.offset);
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(500, Math.round(limitRaw)))
    : 100;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.round(offsetRaw)) : 0;

  return withTransaction(async (trx) => {
    const accounts = await ensureDefaultTreasuryAccountsTx(rid, trx);

    const applyFilters = (qb: Knex.QueryBuilder) => {
      qb.where('m.restaurant_id', rid);
      if (accountId) qb.andWhere('m.treasury_account_id', accountId);
      if (direction) qb.andWhere('m.direction', direction);
      if (startDate) qb.andWhere('m.movement_date', '>=', startDate);
      if (endDate) qb.andWhere('m.movement_date', '<=', endDate);
      return qb;
    };

    const [rows, aggRow] = await Promise.all([
      applyFilters(
        trx('treasury_movements as m')
          .leftJoin('treasury_accounts as a', 'a.id', 'm.treasury_account_id')
          .select('m.*', 'a.code as account_code', 'a.label as account_label'),
      )
        .orderBy('m.movement_date', 'desc')
        .orderBy('m.created_at', 'desc')
        .limit(limit)
        .offset(offset) as Promise<Array<Record<string, unknown>>>,
      applyFilters(trx('treasury_movements as m'))
        .select(
          trx.raw('COUNT(*) as total_count'),
          trx.raw("COALESCE(SUM(CASE WHEN m.direction = 'IN' THEN m.amount_xof ELSE 0 END), 0) as total_inflow"),
          trx.raw("COALESCE(SUM(CASE WHEN m.direction = 'OUT' THEN m.amount_xof ELSE 0 END), 0) as total_outflow"),
        )
        .first() as unknown as Promise<
        | {
            total_count: number | string;
            total_inflow: number | string;
            total_outflow: number | string;
          }
        | undefined
      >,
    ]);

    const movements = rows.map(mapTreasuryMovementRow);
    const totalCount = Number(aggRow?.total_count || 0);
    const totalBalanceXof = accounts.reduce((s, a) => s + a.balanceXof, 0);
    const totalInflowXof = Number(aggRow?.total_inflow || 0);
    const totalOutflowXof = Number(aggRow?.total_outflow || 0);

    return {
      accounts,
      movements,
      pagination: {
        limit,
        offset,
        totalCount,
        hasMore: offset + movements.length < totalCount,
      },
      summary: {
        totalBalanceXof,
        totalInflowXof,
        totalOutflowXof,
        netFlowXof: totalInflowXof - totalOutflowXof,
      },
    };
  });
}

export async function createTreasuryAccount(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (label.length < 2) throw new AppError(400, 'Libellé du compte requis.');
  const accountType = (
    ['CASH', 'SAFE', 'BANK', 'MOBILE_MONEY'].includes(String(body.accountType))
      ? String(body.accountType)
      : 'BANK'
  ) as TreasuryAccountType;
  const defaultSyscohada =
    accountType === 'CASH' ? '571' : accountType === 'SAFE' ? '5711' : accountType === 'MOBILE_MONEY' ? '531' : '521';
  const syscohadaCode =
    typeof body.syscohadaCode === 'string' && /^\d{3,8}$/.test(body.syscohadaCode.trim())
      ? body.syscohadaCode.trim()
      : defaultSyscohada;
  const initialBalance = Math.max(0, Math.round(Number(body.initialBalanceXof || 0)));

  return withTransaction(async (trx) => {
    await ensureDefaultTreasuryAccountsTx(rid, trx);
    const code = `WAL_${Date.now().toString(36).toUpperCase()}_${Math.floor(10 + Math.random() * 89)}`;
    const id = generateId('tra');
    const now = new Date().toISOString();
    await trx('treasury_accounts').insert({
      id,
      restaurant_id: rid,
      code,
      label: label.slice(0, 120),
      account_type: accountType,
      syscohada_code: syscohadaCode,
      balance_xof: 0,
      is_default: 0,
      active: 1,
      created_at: now,
      updated_at: now,
    });
    if (initialBalance > 0) {
      await applyTreasuryMovementUnsafeTx(
        {
          rid,
          treasuryAccountId: id,
          direction: 'IN',
          amountXof: initialBalance,
          category: 'OPENING',
          label: `Solde d'ouverture · ${label}`,
          reference: code,
          sourceType: 'MANUAL',
          sourceId: null,
          createdByUserId: auth.userId,
        },
        trx,
      );
    }
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TREASURY_ACCOUNT_CREATED',
      targetType: 'TREASURY_ACCOUNT',
      targetId: id,
      details: `${label} (${accountType}, SYSCOHADA ${syscohadaCode})`,
    });
    const row = (await trx('treasury_accounts').select('*').where({ id, restaurant_id: rid }).first()) as Record<
      string,
      unknown
    >;
    return mapTreasuryAccountRow(row);
  });
}

export async function updateTreasuryAccount(
  auth: AuthContext,
  accountId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const existing = (await trx('treasury_accounts')
      .select('*')
      .where({ id: accountId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) {
      throw new AppError(404, 'Compte de trésorerie introuvable.');
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.label === 'string') {
      const cleanLabel = body.label.trim();
      if (cleanLabel.length < 2) {
        throw new AppError(400, 'Libellé du compte requis (min. 2 caractères).');
      }
      patch.label = cleanLabel.slice(0, 120);
    }
    if (typeof body.active === 'boolean') {
      if (!body.active && Boolean(Number(existing.is_default || 0))) {
        throw new AppError(
          409,
          'Le portefeuille principal par défaut ne peut pas être archivé.',
        );
      }
      patch.active = body.active ? 1 : 0;
    }

    await trx('treasury_accounts')
      .where({ id: accountId, restaurant_id: rid })
      .update(patch);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TREASURY_ACCOUNT_UPDATED',
      targetType: 'TREASURY_ACCOUNT',
      targetId: accountId,
      details: JSON.stringify(patch),
    });

    const row = (await trx('treasury_accounts')
      .select('*')
      .where({ id: accountId, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return mapTreasuryAccountRow(row);
  });
}

export async function recordManualTreasuryMovement(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const treasuryAccountId = typeof body.treasuryAccountId === 'string' ? body.treasuryAccountId.trim() : '';
  const direction = body.direction === 'OUT' ? 'OUT' : body.direction === 'IN' ? 'IN' : null;
  const amountXof = Math.round(Number(body.amountXof || 0));
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'MANUAL';
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const movementDate =
    typeof body.movementDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.movementDate.trim())
      ? body.movementDate.trim()
      : new Date().toISOString().slice(0, 10);

  if (!direction) throw new AppError(400, 'Sens du mouvement invalide (IN ou OUT).');
  if (!Number.isFinite(amountXof) || amountXof <= 0) throw new AppError(400, 'Montant positif requis.');
  if (label.length < 2) throw new AppError(400, 'Libellé requis.');

  return withTransaction(async (trx) => {
    const accounts = await ensureDefaultTreasuryAccountsTx(rid, trx);
    const account = accounts.find((a) => a.id === treasuryAccountId);
    if (!account) throw new AppError(404, 'Compte de trésorerie introuvable.');
    if (!account.active) {
      throw new AppError(409, `Le portefeuille « ${account.label} » est archivé.`);
    }

    const movement = await applyTreasuryMovementUnsafeTx(
      {
        rid,
        treasuryAccountId: account.id,
        direction,
        amountXof,
        category,
        label,
        reference,
        sourceType: 'MANUAL',
        sourceId: null,
        createdByUserId: auth.userId,
        movementDate,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TREASURY_MOVEMENT_RECORDED',
      targetType: 'TREASURY_MOVEMENT',
      targetId: movement?.id || account.id,
      details: `${direction} ${amountXof} FCFA sur ${account.label} · ${label}`,
    });

    return movement;
  });
}

export async function transferTreasuryBetweenAccounts(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const fromAccountId = typeof body.fromAccountId === 'string' ? body.fromAccountId.trim() : '';
  const toAccountId = typeof body.toAccountId === 'string' ? body.toAccountId.trim() : '';
  const amountXof = Math.round(Number(body.amountXof || 0));
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const movementDate =
    typeof body.movementDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.movementDate.trim())
      ? body.movementDate.trim()
      : new Date().toISOString().slice(0, 10);

  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) {
    throw new AppError(400, 'Sélectionnez deux comptes distincts pour le transfert.');
  }
  if (!Number.isFinite(amountXof) || amountXof <= 0) {
    throw new AppError(400, 'Montant de transfert positif requis.');
  }

  return withTransaction(async (trx) => {
    const accounts = await ensureDefaultTreasuryAccountsTx(rid, trx);
    const fromAcc = accounts.find((a) => a.id === fromAccountId);
    const toAcc = accounts.find((a) => a.id === toAccountId);
    if (!fromAcc || !toAcc) throw new AppError(404, 'Compte source ou destination introuvable.');
    if (!fromAcc.active) {
      throw new AppError(409, `Le portefeuille source « ${fromAcc.label} » est archivé.`);
    }
    if (!toAcc.active) {
      throw new AppError(409, `Le portefeuille destination « ${toAcc.label} » est archivé.`);
    }

    const transferPairId = generateId('trp');
    const desc = notes ? `Virement ${fromAcc.label} -> ${toAcc.label} · ${notes}` : `Virement ${fromAcc.label} -> ${toAcc.label}`;

    await applyTreasuryMovementUnsafeTx(
      {
        rid,
        treasuryAccountId: fromAcc.id,
        direction: 'OUT',
        amountXof,
        category: 'TRANSFER',
        label: desc,
        reference,
        sourceType: 'TRANSFER',
        sourceId: `${transferPairId}:OUT`,
        transferPairId,
        createdByUserId: auth.userId,
        movementDate,
      },
      trx,
    );

    await applyTreasuryMovementUnsafeTx(
      {
        rid,
        treasuryAccountId: toAcc.id,
        direction: 'IN',
        amountXof,
        category: 'TRANSFER',
        label: desc,
        reference,
        sourceType: 'TRANSFER',
        sourceId: `${transferPairId}:IN`,
        transferPairId,
        createdByUserId: auth.userId,
        movementDate,
      },
      trx,
    );

    await autoPostOperationalSourceInTx(
      { rid, actorUserId: auth.userId, sourceType: 'TREASURY_TRANSFER', sourceId: transferPairId },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TREASURY_TRANSFER',
      targetType: 'TREASURY_ACCOUNT',
      targetId: transferPairId,
      details: `${amountXof} FCFA : ${fromAcc.label} -> ${toAcc.label}`,
    });

    return { transferPairId, fromAccountId, toAccountId, amountXof };
  });
}

// ── 2. SUPPLIERS & PAYABLES ─────────────────────────────────────────────────

export async function listSuppliersAndPayments(rid: string) {
  assertTenantId(rid);
  const conn = getKnex();

  const [supplierRows, poRows, paymentRows, directPaymentRows] = await Promise.all([
    conn('suppliers').select('*').where('restaurant_id', rid).orderBy('name', 'asc'),
    conn('purchase_orders').select('*').where('restaurant_id', rid).orderBy('created_at', 'desc'),
    conn('supplier_payments as sp')
      .leftJoin('purchase_orders as po', 'po.id', 'sp.purchase_order_id')
      .leftJoin('treasury_accounts as ta', 'ta.id', 'sp.treasury_account_id')
      .select('sp.*', 'po.po_number', 'ta.label as account_label')
      .where('sp.restaurant_id', rid)
      .orderBy('sp.paid_at', 'desc')
      .limit(120),
    conn('supplier_payments')
      .select('supplier_id', 'supplier_name', 'amount_xof')
      .where('restaurant_id', rid)
      .whereNull('purchase_order_id'),
  ]);

  const bySupplierId = new Map<string, { billed: number; paid: number; poCount: number }>();
  const bySupplierName = new Map<string, { billed: number; paid: number; poCount: number }>();

  for (const po of poRows as Array<Record<string, unknown>>) {
    if (po.status !== 'RECEIVED') continue;
    const cost = Math.max(0, Number(po.total_cost_xof || 0));
    const paid = Math.max(0, Number(po.paid_amount_xof || 0));
    const sid = po.supplier_id ? String(po.supplier_id) : '';
    const sName = String(po.supplier_name || '').trim().toLowerCase();
    if (sid) {
      const cur = bySupplierId.get(sid) || { billed: 0, paid: 0, poCount: 0 };
      cur.billed += cost;
      cur.paid += paid;
      cur.poCount += 1;
      bySupplierId.set(sid, cur);
    } else if (sName) {
      const cur = bySupplierName.get(sName) || { billed: 0, paid: 0, poCount: 0 };
      cur.billed += cost;
      cur.paid += paid;
      cur.poCount += 1;
      bySupplierName.set(sName, cur);
    }
  }

  // Include direct supplier payments (without purchase_order_id) in supplier balance & totals
  for (const dp of directPaymentRows as Array<Record<string, unknown>>) {
    const amount = Math.max(0, Number(dp.amount_xof || 0));
    if (amount <= 0) continue;
    const sid = dp.supplier_id ? String(dp.supplier_id) : '';
    const sName = String(dp.supplier_name || '').trim().toLowerCase();
    if (sid) {
      const cur = bySupplierId.get(sid) || { billed: 0, paid: 0, poCount: 0 };
      cur.paid += amount;
      bySupplierId.set(sid, cur);
    } else if (sName) {
      const cur = bySupplierName.get(sName) || { billed: 0, paid: 0, poCount: 0 };
      cur.paid += amount;
      bySupplierName.set(sName, cur);
    }
  }

  const matchedSupplierIds = new Set<string>();
  const matchedSupplierNames = new Set<string>();

  const suppliers: Supplier[] = (supplierRows as Array<Record<string, unknown>>).map((r) => {
    const id = String(r.id);
    const nameKey = String(r.name || '').trim().toLowerCase();
    matchedSupplierIds.add(id);
    if (nameKey) matchedSupplierNames.add(nameKey);
    const s1 = bySupplierId.get(id);
    const s2 = bySupplierName.get(nameKey);
    const billed = (s1?.billed || 0) + (s2?.billed || 0);
    const paid = (s1?.paid || 0) + (s2?.paid || 0);
    const poCount = (s1?.poCount || 0) + (s2?.poCount || 0);
    return {
      id,
      restaurantId: String(r.restaurant_id),
      name: String(r.name),
      contactName: String(r.contact_name || ''),
      phone: String(r.phone || ''),
      email: String(r.email || ''),
      address: String(r.address || ''),
      taxId: String(r.tax_id || ''),
      category: String(r.category || 'ALIMENTAIRE'),
      paymentTermsDays: Number(r.payment_terms_days ?? 15),
      notes: String(r.notes || ''),
      active: Boolean(Number(r.active ?? 1)),
      totalBilledXof: billed,
      totalPaidXof: paid,
      balanceDueXof: Math.max(0, billed - paid),
      poCount,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });

  // Also include net balances for ad-hoc suppliers without a directory record
  let unlinkedPayablesXof = 0;
  for (const [sid, agg] of bySupplierId.entries()) {
    if (!matchedSupplierIds.has(sid)) {
      unlinkedPayablesXof += Math.max(0, agg.billed - agg.paid);
    }
  }
  for (const [sName, agg] of bySupplierName.entries()) {
    if (!matchedSupplierNames.has(sName)) {
      unlinkedPayablesXof += Math.max(0, agg.billed - agg.paid);
    }
  }

  const supplierPayments: SupplierPayment[] = (paymentRows as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    restaurantId: String(r.restaurant_id),
    supplierId: r.supplier_id ? String(r.supplier_id) : null,
    purchaseOrderId: r.purchase_order_id ? String(r.purchase_order_id) : null,
    poNumber: r.po_number ? String(r.po_number) : null,
    supplierName: String(r.supplier_name || ''),
    treasuryAccountId: r.treasury_account_id ? String(r.treasury_account_id) : null,
    accountLabel: r.account_label ? String(r.account_label) : null,
    paymentMethod: String(r.payment_method || 'CASH'),
    amountXof: Number(r.amount_xof || 0),
    reference: String(r.reference || ''),
    notes: String(r.notes || ''),
    paidAt: String(r.paid_at),
    createdAt: String(r.created_at),
  }));

  const unpaidPurchaseOrders = (poRows as Array<Record<string, unknown>>)
    .filter((po) => po.status === 'RECEIVED' && Number(po.paid_amount_xof || 0) < Number(po.total_cost_xof || 0))
    .map((po) => ({
      id: String(po.id),
      poNumber: String(po.po_number),
      supplierId: po.supplier_id ? String(po.supplier_id) : null,
      supplierName: String(po.supplier_name),
      totalCostXof: Number(po.total_cost_xof || 0),
      paidAmountXof: Number(po.paid_amount_xof || 0),
      remainingXof: Math.max(0, Number(po.total_cost_xof || 0) - Number(po.paid_amount_xof || 0)),
      dueDate: po.due_date ? String(po.due_date) : null,
      receivedAt: po.received_at ? String(po.received_at) : null,
    }));

  const totalPayablesXof =
    suppliers.reduce((s, sup) => s + sup.balanceDueXof, 0) + unlinkedPayablesXof;

  return {
    suppliers,
    supplierPayments,
    unpaidPurchaseOrders,
    totalPayablesXof,
  };
}

export async function createSupplier(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2) throw new AppError(400, 'Nom du fournisseur requis (min. 2 caractères).');

  return withTransaction(async (trx) => {
    const restRow = (await trx('restaurants')
      .select('default_supplier_terms_days')
      .where('id', rid)
      .first()) as { default_supplier_terms_days?: number | null } | undefined;
    const defaultTerms = Number(restRow?.default_supplier_terms_days ?? 15);
    const id = generateId('sup');
    const now = new Date().toISOString();

    await trx('suppliers').insert({
      id,
      restaurant_id: rid,
      name: name.slice(0, 140),
      contact_name: String(body.contactName || '').trim().slice(0, 120),
      phone: String(body.phone || '').trim().slice(0, 40),
      email: String(body.email || '').trim().slice(0, 160),
      address: String(body.address || '').trim().slice(0, 240),
      tax_id: String(body.taxId || '').trim().slice(0, 80),
      category: String(body.category || 'ALIMENTAIRE').trim().slice(0, 60),
      payment_terms_days: Number.isFinite(Number(body.paymentTermsDays))
        ? Math.max(0, Math.min(365, Math.round(Number(body.paymentTermsDays))))
        : defaultTerms,
      notes: String(body.notes || '').trim().slice(0, 500),
      active: 1,
      created_at: now,
      updated_at: now,
    });

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SUPPLIER_CREATED',
      targetType: 'SUPPLIER',
      targetId: id,
      details: name,
    });

    return { id, name };
  });
}

export async function updateSupplier(auth: AuthContext, id: string, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const existing = await trx('suppliers').select('id').where({ id, restaurant_id: rid }).first();
    if (!existing) throw new AppError(404, 'Fournisseur introuvable.');
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.name === 'string' && body.name.trim().length >= 2) patch.name = body.name.trim().slice(0, 140);
    if (typeof body.contactName === 'string') patch.contact_name = body.contactName.trim().slice(0, 120);
    if (typeof body.phone === 'string') patch.phone = body.phone.trim().slice(0, 40);
    if (typeof body.email === 'string') patch.email = body.email.trim().slice(0, 160);
    if (typeof body.address === 'string') patch.address = body.address.trim().slice(0, 240);
    if (typeof body.taxId === 'string') patch.tax_id = body.taxId.trim().slice(0, 80);
    if (typeof body.category === 'string' && body.category.trim()) patch.category = body.category.trim().slice(0, 60);
    if (body.paymentTermsDays !== undefined && Number.isFinite(Number(body.paymentTermsDays))) {
      patch.payment_terms_days = Math.max(0, Math.min(365, Math.round(Number(body.paymentTermsDays))));
    }
    if (typeof body.notes === 'string') patch.notes = body.notes.trim().slice(0, 500);
    if (typeof body.active === 'boolean') patch.active = body.active ? 1 : 0;

    await trx('suppliers').where({ id, restaurant_id: rid }).update(patch);
    return { ok: true };
  });
}

export async function recordSupplierPayment(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const purchaseOrderId = typeof body.purchaseOrderId === 'string' && body.purchaseOrderId.trim() ? body.purchaseOrderId.trim() : null;
  const supplierIdInput = typeof body.supplierId === 'string' && body.supplierId.trim() ? body.supplierId.trim() : null;
  const treasuryAccountId = typeof body.treasuryAccountId === 'string' && body.treasuryAccountId.trim() ? body.treasuryAccountId.trim() : null;
  const paymentMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().toUpperCase() : 'CASH';
  const amountXof = Math.round(Number(body.amountXof || 0));
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const paidAt =
    typeof body.paidAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.paidAt.trim())
      ? body.paidAt.trim().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

  if (!Number.isFinite(amountXof) || amountXof <= 0) {
    throw new AppError(400, 'Montant de règlement fournisseur positif requis.');
  }

  return withTransaction(async (trx) => {
    let resolvedSupplierId = supplierIdInput;
    let resolvedSupplierName = typeof body.supplierName === 'string' ? body.supplierName.trim() : '';
    let poNumber = '';

    if (purchaseOrderId) {
      const po = (await trx('purchase_orders')
        .select('id', 'po_number', 'supplier_id', 'supplier_name', 'status', 'total_cost_xof', 'paid_amount_xof')
        .where({ id: purchaseOrderId, restaurant_id: rid })
        .first()) as Record<string, unknown> | undefined;
      if (!po) throw new AppError(404, 'Bon de commande fournisseur introuvable.');
      if (po.status !== 'RECEIVED') {
        throw new AppError(409, 'Seul un bon de commande réceptionné peut faire l’objet d’un règlement.');
      }
      const totalCost = Math.max(0, Number(po.total_cost_xof || 0));
      const alreadyPaid = Math.max(0, Number(po.paid_amount_xof || 0));
      const remaining = Math.max(0, totalCost - alreadyPaid);
      if (remaining <= 0) throw new AppError(409, 'Ce bon de commande est déjà intégralement réglé.');
      if (amountXof > remaining) {
        throw new AppError(400, `Le montant dépasse le solde fournisseur restant (${remaining} FCFA).`);
      }

      const nextPaid = alreadyPaid + amountXof;
      const nextPayStatus = nextPaid >= totalCost ? 'PAID' : 'PARTIAL';
      await trx('purchase_orders')
        .where({ id: purchaseOrderId, restaurant_id: rid })
        .update({
          paid_amount_xof: nextPaid,
          payment_status: nextPayStatus,
          updated_at: new Date().toISOString(),
        });

      poNumber = String(po.po_number);
      resolvedSupplierId = po.supplier_id ? String(po.supplier_id) : resolvedSupplierId;
      resolvedSupplierName = String(po.supplier_name || resolvedSupplierName);

      // Mark shadow PO expense as PAID when fully settled
      if (nextPayStatus === 'PAID') {
        await trx('expenses')
          .where({ restaurant_id: rid, purchase_order_id: purchaseOrderId })
          .update({ status: 'PAID' });
      }
    } else if (resolvedSupplierId) {
      const sup = (await trx('suppliers')
        .select('id', 'name')
        .where({ id: resolvedSupplierId, restaurant_id: rid })
        .first()) as { id: string; name: string } | undefined;
      if (!sup) throw new AppError(404, 'Fournisseur introuvable.');
      resolvedSupplierName = sup.name;
    }

    if (!resolvedSupplierName) {
      throw new AppError(400, 'Fournisseur ou bon de commande requis.');
    }

    const spId = generateId('spay');
    const { accountId } = await recordTreasuryMovementTx(
      {
        rid,
        treasuryAccountId,
        paymentMethod,
        direction: 'OUT',
        amountXof,
        category: 'SUPPLIER_PAYMENT',
        label: poNumber
          ? `Règlement ${resolvedSupplierName} (${poNumber})`
          : `Règlement fournisseur ${resolvedSupplierName}`,
        reference: reference || poNumber,
        sourceType: 'SUPPLIER_PAYMENT',
        sourceId: spId,
        createdByUserId: auth.userId,
        movementDate: paidAt,
      },
      trx,
    );

    const now = new Date().toISOString();
    await trx('supplier_payments').insert({
      id: spId,
      restaurant_id: rid,
      supplier_id: resolvedSupplierId,
      purchase_order_id: purchaseOrderId,
      supplier_name: resolvedSupplierName,
      treasury_account_id: accountId,
      payment_method: paymentMethod,
      amount_xof: amountXof,
      reference: reference.slice(0, 80),
      notes: notes.slice(0, 500),
      paid_at: paidAt,
      created_by_user_id: auth.userId,
      created_at: now,
    });

    await autoPostOperationalSourceInTx(
      { rid, actorUserId: auth.userId, sourceType: 'SUPPLIER_PAYMENT', sourceId: spId },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SUPPLIER_PAYMENT_RECORDED',
      targetType: 'SUPPLIER_PAYMENT',
      targetId: spId,
      details: `${resolvedSupplierName} · ${amountXof} FCFA${poNumber ? ` (${poNumber})` : ''}`,
    });

    return { id: spId, amountXof, supplierName: resolvedSupplierName };
  });
}

// ── 3. PAYROLL & COMPENSATION ────────────────────────────────────────────────

export async function listPayroll(rid: string, periodMonthRaw?: unknown) {
  assertTenantId(rid);
  const periodMonth =
    typeof periodMonthRaw === 'string' && /^\d{4}-\d{2}$/.test(periodMonthRaw.trim())
      ? periodMonthRaw.trim()
      : new Date().toISOString().slice(0, 7);

  const conn = getKnex();
  const [entryRows, memberRows] = await Promise.all([
    conn('payroll_entries')
      .select('*')
      .where({ restaurant_id: rid, period_month: periodMonth })
      .orderBy('staff_name', 'asc'),
    conn('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'rm.id',
        'rm.user_id as userId',
        'u.full_name as fullName',
        'rm.role',
        'rm.status',
        conn.raw("COALESCE(rm.employment_type, 'SALARIED') as \"employmentType\""),
        conn.raw('COALESCE(rm.base_salary_xof, 0) as "baseSalaryXof"'),
        conn.raw('COALESCE(rm.hourly_rate_xof, 0) as "hourlyRateXof"'),
        conn.raw('COALESCE(rm.default_bonus_xof, 0) as "defaultBonusXof"'),
      )
      .where({ 'rm.restaurant_id': rid, 'rm.status': 'ACTIVE' })
      .orderBy('u.full_name', 'asc'),
  ]);

  const entries: PayrollEntry[] = (entryRows as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    restaurantId: String(r.restaurant_id),
    memberId: r.member_id ? String(r.member_id) : null,
    userId: String(r.user_id),
    staffName: String(r.staff_name),
    role: String(r.role) as Role,
    periodMonth: String(r.period_month),
    workedHours: Number(r.worked_hours || 0),
    baseAmountXof: Number(r.base_amount_xof || 0),
    hoursAmountXof: Number(r.hours_amount_xof || 0),
    bonusXof: Number(r.bonus_xof || 0),
    advanceDeductionXof: Number(r.advance_deduction_xof || 0),
    otherDeductionXof: Number(r.other_deduction_xof || 0),
    netAmountXof: Number(r.net_amount_xof || 0),
    status: (r.status === 'PAID' ? 'PAID' : r.status === 'APPROVED' ? 'APPROVED' : 'DRAFT') as
      | 'DRAFT'
      | 'APPROVED'
      | 'PAID',
    treasuryAccountId: r.treasury_account_id ? String(r.treasury_account_id) : null,
    paymentMethod: String(r.payment_method || 'CASH'),
    paidAt: r.paid_at ? String(r.paid_at) : null,
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));

  const staffCompensation = (memberRows as Array<Record<string, unknown>>).map((m) => ({
    ...m,
    employmentType:
      m.employmentType === 'MONTHLY' ? 'SALARIED' : String(m.employmentType || 'SALARIED'),
  }));

  return {
    periodMonth,
    entries,
    staffCompensation,
    summary: {
      totalGrossXof: entries.reduce((s, e) => s + e.baseAmountXof + e.hoursAmountXof + e.bonusXof, 0),
      totalDeductionsXof: entries.reduce((s, e) => s + e.advanceDeductionXof + e.otherDeductionXof, 0),
      totalNetXof: entries.reduce((s, e) => s + e.netAmountXof, 0),
      totalPaidXof: entries.filter((e) => e.status === 'PAID').reduce((s, e) => s + e.netAmountXof, 0),
      totalHours: Math.round(entries.reduce((s, e) => s + e.workedHours, 0) * 100) / 100,
    },
  };
}

export async function generatePayrollForMonth(auth: AuthContext, periodMonthRaw: unknown) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const periodMonth =
    typeof periodMonthRaw === 'string' && /^\d{4}-\d{2}$/.test(periodMonthRaw.trim())
      ? periodMonthRaw.trim()
      : new Date().toISOString().slice(0, 7);

  return withTransaction(async (trx) => {
    const restRow = (await trx('restaurants')
      .select('payroll_overtime_multiplier')
      .where('id', rid)
      .first()) as { payroll_overtime_multiplier?: number | null } | undefined;
    const overtimeMult = Math.max(1, Number(restRow?.payroll_overtime_multiplier ?? 1.25));

    const members = (await trx('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'rm.id',
        'rm.user_id',
        'u.full_name',
        'rm.role',
        'rm.employment_type',
        'rm.base_salary_xof',
        'rm.hourly_rate_xof',
        'rm.default_bonus_xof',
      )
      .where({ 'rm.restaurant_id': rid, 'rm.status': 'ACTIVE' })) as Array<Record<string, unknown>>;

    const clockRows = (await trx('staff_time_clocks')
      .select('user_id', trx.raw('COALESCE(SUM(duration_minutes), 0) as total_mins'))
      .where('restaurant_id', rid)
      .whereNotNull('clock_out_at')
      .whereRaw('substr(clock_in_at, 1, 7) = ?', [periodMonth])
      .groupBy('user_id')) as Array<{ user_id: string; total_mins: number | string }>;

    const hoursByUser = new Map<string, number>();
    for (const c of clockRows) {
      hoursByUser.set(String(c.user_id), Math.round((Number(c.total_mins || 0) / 60) * 100) / 100);
    }

    const existingEntries = (await trx('payroll_entries')
      .select('*')
      .where({ restaurant_id: rid, period_month: periodMonth })) as Array<Record<string, unknown>>;
    const existingByUser = new Map(existingEntries.map((e) => [String(e.user_id), e]));

    const now = new Date().toISOString();
    let generatedCount = 0;

    for (const m of members) {
      const userId = String(m.user_id);
      const existing = existingByUser.get(userId);
      if (existing && existing.status !== 'DRAFT') continue;

      const empType = String(m.employment_type || 'SALARIED');
      const workedHours = hoursByUser.get(userId) || 0;
      const baseSalary = Math.max(0, Math.round(Number(m.base_salary_xof || 0)));
      const hourlyRate = Math.max(0, Math.round(Number(m.hourly_rate_xof || 0)));
      const bonus = existing ? Number(existing.bonus_xof || 0) : Math.max(0, Math.round(Number(m.default_bonus_xof || 0)));
      const advDed = existing ? Number(existing.advance_deduction_xof || 0) : 0;
      const otherDed = existing ? Number(existing.other_deduction_xof || 0) : 0;

      const baseAmount = empType === 'HOURLY' ? 0 : baseSalary;
      let hoursAmount = 0;
      if (empType === 'HOURLY' || empType === 'HYBRID') {
        const regularHours = Math.min(workedHours, 173.33);
        const overtimeHours = Math.max(0, workedHours - 173.33);
        hoursAmount = Math.round(regularHours * hourlyRate + overtimeHours * hourlyRate * overtimeMult);
      }

      const netAmount = Math.max(0, baseAmount + hoursAmount + bonus - advDed - otherDed);

      if (existing) {
        await trx('payroll_entries')
          .where({ id: String(existing.id), restaurant_id: rid })
          .update({
            worked_hours: workedHours,
            base_amount_xof: baseAmount,
            hours_amount_xof: hoursAmount,
            net_amount_xof: netAmount,
            updated_at: now,
          });
      } else {
        await trx('payroll_entries').insert({
          id: generateId('payr'),
          restaurant_id: rid,
          member_id: String(m.id),
          user_id: userId,
          staff_name: String(m.full_name),
          role: String(m.role),
          period_month: periodMonth,
          worked_hours: workedHours,
          base_amount_xof: baseAmount,
          hours_amount_xof: hoursAmount,
          bonus_xof: bonus,
          advance_deduction_xof: advDed,
          other_deduction_xof: otherDed,
          net_amount_xof: netAmount,
          status: 'DRAFT',
          treasury_account_id: null,
          payment_method: 'CASH',
          paid_at: null,
          notes: '',
          created_by_user_id: auth.userId,
          created_at: now,
          updated_at: now,
        });
      }
      generatedCount += 1;
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'PAYROLL_GENERATED',
      targetType: 'PAYROLL',
      targetId: periodMonth,
      details: `${generatedCount} fiche(s) calculée(s) pour ${periodMonth}`,
    });

    return { periodMonth, generatedCount };
  });
}

export async function updatePayrollEntry(auth: AuthContext, entryId: string, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const existing = (await trx('payroll_entries')
      .select('*')
      .where({ id: entryId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Fiche de paie introuvable.');
    if (existing.status === 'PAID') {
      throw new AppError(409, 'Une fiche de paie déjà versée ne peut plus être modifiée.');
    }

    const baseAmount =
      body.baseAmountXof !== undefined ? Math.max(0, Math.round(Number(body.baseAmountXof))) : Number(existing.base_amount_xof || 0);
    const hoursAmount =
      body.hoursAmountXof !== undefined ? Math.max(0, Math.round(Number(body.hoursAmountXof))) : Number(existing.hours_amount_xof || 0);
    const bonus = body.bonusXof !== undefined ? Math.max(0, Math.round(Number(body.bonusXof))) : Number(existing.bonus_xof || 0);
    const advDed =
      body.advanceDeductionXof !== undefined
        ? Math.max(0, Math.round(Number(body.advanceDeductionXof)))
        : Number(existing.advance_deduction_xof || 0);
    const otherDed =
      body.otherDeductionXof !== undefined
        ? Math.max(0, Math.round(Number(body.otherDeductionXof)))
        : Number(existing.other_deduction_xof || 0);
    const netAmount = Math.max(0, baseAmount + hoursAmount + bonus - advDed - otherDed);
    const nextStatus = body.status === 'APPROVED' ? 'APPROVED' : body.status === 'DRAFT' ? 'DRAFT' : String(existing.status);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : String(existing.notes || '');

    await trx('payroll_entries')
      .where({ id: entryId, restaurant_id: rid })
      .update({
        base_amount_xof: baseAmount,
        hours_amount_xof: hoursAmount,
        bonus_xof: bonus,
        advance_deduction_xof: advDed,
        other_deduction_xof: otherDed,
        net_amount_xof: netAmount,
        status: nextStatus,
        notes,
        updated_at: new Date().toISOString(),
      });

    return { ok: true, netAmountXof: netAmount, status: nextStatus };
  });
}

export async function payPayrollEntry(auth: AuthContext, entryId: string, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const treasuryAccountId = typeof body.treasuryAccountId === 'string' && body.treasuryAccountId.trim() ? body.treasuryAccountId.trim() : null;
  const paymentMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().toUpperCase() : 'CASH';

  return withTransaction(async (trx) => {
    const entry = (await trx('payroll_entries')
      .select('*')
      .where({ id: entryId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!entry) throw new AppError(404, 'Fiche de paie introuvable.');
    if (entry.status === 'PAID') throw new AppError(409, 'Ce salaire a déjà été payé.');

    const netAmount = Math.max(0, Math.round(Number(entry.net_amount_xof || 0)));
    if (netAmount <= 0) throw new AppError(400, 'Le net à payer doit être supérieur à 0 FCFA.');

    const paidAt = new Date().toISOString();
    const { accountId } = await recordTreasuryMovementTx(
      {
        rid,
        treasuryAccountId,
        paymentMethod,
        direction: 'OUT',
        amountXof: netAmount,
        category: 'PAYROLL',
        label: `Salaire ${String(entry.staff_name)} (${String(entry.period_month)})`,
        reference: `PAIE-${String(entry.period_month)}`,
        sourceType: 'PAYROLL',
        sourceId: entryId,
        createdByUserId: auth.userId,
        movementDate: paidAt.slice(0, 10),
      },
      trx,
    );

    const updated = await trx('payroll_entries')
      .where({ id: entryId, restaurant_id: rid })
      .whereNot('status', 'PAID')
      .update({
        status: 'PAID',
        treasury_account_id: accountId,
        payment_method: paymentMethod,
        paid_at: paidAt,
        updated_at: paidAt,
      });
    if (updated === 0) throw new AppError(409, 'Ce salaire a déjà été payé.');

    await autoPostOperationalSourceInTx(
      { rid, actorUserId: auth.userId, sourceType: 'PAYROLL', sourceId: entryId },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'PAYROLL_PAID',
      targetType: 'PAYROLL',
      targetId: entryId,
      details: `${String(entry.staff_name)} (${String(entry.period_month)}) · ${netAmount} FCFA`,
    });

    return { ok: true, id: entryId, netAmountXof: netAmount, paidAt };
  });
}

// ── 4. CUSTOMER CREDITS / ARDOISES ───────────────────────────────────────────

export async function listCustomerCredits(rid: string) {
  assertTenantId(rid);
  const conn = getKnex();
  const [customersRaw, txRaw] = await Promise.all([
    conn('customers')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'full_name as fullName',
        'phone',
        'email',
        'loyalty_points as loyaltyPoints',
        'total_spent_xof as totalSpentXof',
        'visits_count as visitsCount',
        conn.raw('COALESCE(credit_limit_xof, 50000) as "creditLimitXof"'),
        conn.raw('COALESCE(credit_balance_xof, 0) as "creditBalanceXof"'),
        'preferences',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('credit_balance_xof', 'desc')
      .orderBy('total_spent_xof', 'desc'),
    conn('customer_credit_transactions as t')
      .leftJoin('customers as c', 'c.id', 't.customer_id')
      .select('t.*', 'c.full_name as customer_name')
      .where('t.restaurant_id', rid)
      .orderBy('t.created_at', 'desc')
      .limit(120),
  ]);

  const transactions: CustomerCreditTransaction[] = (txRaw as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    restaurantId: String(r.restaurant_id),
    customerId: String(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    orderId: r.order_id ? String(r.order_id) : null,
    txType: (r.tx_type === 'REPAYMENT' ? 'REPAYMENT' : r.tx_type === 'ADJUSTMENT' ? 'ADJUSTMENT' : 'CHARGE') as
      | 'CHARGE'
      | 'REPAYMENT'
      | 'ADJUSTMENT',
    amountXof: Number(r.amount_xof || 0),
    balanceAfterXof: Number(r.balance_after_xof || 0),
    treasuryAccountId: r.treasury_account_id ? String(r.treasury_account_id) : null,
    paymentMethod: String(r.payment_method || 'CASH'),
    reference: String(r.reference || ''),
    notes: String(r.notes || ''),
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
  }));

  const totalReceivablesXof = (customersRaw as Array<{ creditBalanceXof: number }>).reduce(
    (s, c) => s + Math.max(0, Number(c.creditBalanceXof || 0)),
    0,
  );

  return {
    customers: customersRaw,
    transactions,
    totalReceivablesXof,
  };
}

export async function updateCustomerCreditLimit(
  auth: AuthContext,
  customerId: string,
  creditLimitXof: number,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const cleanLimit = Math.max(0, Math.round(Number(creditLimitXof || 0)));
  return withTransaction(async (trx) => {
    const existing = await trx('customers').select('id', 'full_name').where({ id: customerId, restaurant_id: rid }).first();
    if (!existing) throw new AppError(404, 'Client introuvable.');
    await trx('customers').where({ id: customerId, restaurant_id: rid }).update({ credit_limit_xof: cleanLimit });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'CUSTOMER_CREDIT_LIMIT_UPDATED',
      targetType: 'CUSTOMER',
      targetId: customerId,
      details: `${String(existing.full_name)} -> plafond ${cleanLimit} FCFA`,
    });
    return { ok: true, creditLimitXof: cleanLimit };
  });
}

export async function recordCustomerCreditTx(
  auth: AuthContext,
  customerId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const txType = body.txType === 'REPAYMENT' ? 'REPAYMENT' : body.txType === 'ADJUSTMENT' ? 'ADJUSTMENT' : 'CHARGE';
  const rawAmount = Math.round(Number(body.amountXof || 0));
  const treasuryAccountId = typeof body.treasuryAccountId === 'string' && body.treasuryAccountId.trim() ? body.treasuryAccountId.trim() : null;
  const paymentMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().toUpperCase() : 'CASH';
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const orderId = typeof body.orderId === 'string' && body.orderId.trim() ? body.orderId.trim() : null;
  const allowOverLimit = Boolean(body.allowOverLimit);

  if (!Number.isFinite(rawAmount) || rawAmount === 0) {
    throw new AppError(400, 'Montant de crédit / règlement invalide.');
  }
  if (txType !== 'ADJUSTMENT' && rawAmount < 0) {
    throw new AppError(400, 'Montant positif requis.');
  }

  return withTransaction(async (trx) => {
    const customer = (await trx('customers')
      .select('id', 'full_name', 'credit_limit_xof', 'credit_balance_xof')
      .where({ id: customerId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!customer) throw new AppError(404, 'Client introuvable.');

    const currentBalance = Math.max(0, Number(customer.credit_balance_xof || 0));
    const creditLimit = Math.max(0, Number(customer.credit_limit_xof ?? 50000));

    let nextBalance = currentBalance;
    if (txType === 'CHARGE') {
      nextBalance = currentBalance + rawAmount;
      if (!allowOverLimit && nextBalance > creditLimit) {
        throw new AppError(
          409,
          `Plafond d’ardoise dépassé (${nextBalance} FCFA > limite ${creditLimit} FCFA).`,
        );
      }
    } else if (txType === 'REPAYMENT') {
      if (rawAmount > currentBalance) {
        throw new AppError(400, `Le règlement (${rawAmount} FCFA) dépasse la dette client (${currentBalance} FCFA).`);
      }
      nextBalance = currentBalance - rawAmount;
    } else {
      if (rawAmount < 0 && currentBalance <= 0) {
        throw new AppError(400, 'Le solde d’ardoise de ce client est déjà à 0 FCFA.');
      }
      nextBalance = Math.max(0, currentBalance + rawAmount);
    }

    const txId = generateId('ctx');
    const now = new Date().toISOString();
    let usedAccountId: string | null = null;

    if (txType === 'REPAYMENT') {
      const mvRes = await recordTreasuryMovementTx(
        {
          rid,
          treasuryAccountId,
          paymentMethod,
          direction: 'IN',
          amountXof: rawAmount,
          category: 'CUSTOMER_CREDIT_REPAYMENT',
          label: `Remboursement ardoise · ${String(customer.full_name)}`,
          reference,
          sourceType: 'CUSTOMER_CREDIT_TX',
          sourceId: txId,
          createdByUserId: auth.userId,
          movementDate: now.slice(0, 10),
        },
        trx,
      );
      usedAccountId = mvRes.accountId;
    }

    await trx('customers')
      .where({ id: customerId, restaurant_id: rid })
      .update({ credit_balance_xof: nextBalance });

    await trx('customer_credit_transactions').insert({
      id: txId,
      restaurant_id: rid,
      customer_id: customerId,
      order_id: orderId,
      tx_type: txType,
      amount_xof: Math.abs(rawAmount),
      balance_after_xof: nextBalance,
      treasury_account_id: usedAccountId,
      payment_method: paymentMethod,
      reference: reference.slice(0, 80),
      notes: notes.slice(0, 500),
      created_by_user_id: auth.userId,
      created_at: now,
    });

    await autoPostOperationalSourceInTx(
      { rid, actorUserId: auth.userId, sourceType: 'CUSTOMER_CREDIT_TX', sourceId: txId },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: `CUSTOMER_CREDIT_${txType}`,
      targetType: 'CUSTOMER',
      targetId: customerId,
      details: `${String(customer.full_name)} : ${txType} ${rawAmount} FCFA -> solde ${nextBalance} FCFA`,
    });

    return { id: txId, txType, amountXof: Math.abs(rawAmount), balanceAfterXof: nextBalance };
  });
}

// ── 5. UNIFIED OVERVIEW, PROFITABILITY & CONTROLS ────────────────────────────

export async function getControlsAndAnomalies(
  rid: string,
  connArg?: Knex | Knex.Transaction,
): Promise<ControlAnomaly[]> {
  assertTenantId(rid);
  const conn = connArg || getKnex();
  const restRow = (await conn('restaurants')
    .select('cash_variance_tolerance_xof')
    .where('id', rid)
    .first()) as { cash_variance_tolerance_xof?: number | null } | undefined;
  const varianceTolerance = Math.max(0, Number(restRow?.cash_variance_tolerance_xof ?? 1000));
  const todayStr = new Date().toISOString().slice(0, 10);
  const anomalies: ControlAnomaly[] = [];

  // 1. Cash register variances
  const sessions = (await conn('cash_register_sessions')
    .select('id', 'z_number', 'variance_xof', 'closed_at')
    .where({ restaurant_id: rid, status: 'CLOSED' })
    .orderBy('closed_at', 'desc')
    .limit(10)) as Array<Record<string, unknown>>;

  for (const s of sessions) {
    const v = Number(s.variance_xof || 0);
    if (Math.abs(v) > varianceTolerance) {
      anomalies.push({
        id: `ano_reg_${String(s.id)}`,
        severity: Math.abs(v) >= varianceTolerance * 5 ? 'HIGH' : 'MEDIUM',
        category: 'CASH_VARIANCE',
        title: `Écart de caisse sur ${String(s.z_number)}`,
        description: `Écart détecté de ${v > 0 ? `+${v}` : v} FCFA (tolérance : ${varianceTolerance} FCFA).`,
        amountXof: Math.abs(v),
        targetSection: 'register',
        detectedAt: String(s.closed_at || new Date().toISOString()),
      });
    }
  }

  // 2. Inventory shrinkage & negative stocks
  const negStocks = (await conn('stocks')
    .select('id', 'name', 'quantity', 'unit')
    .where('restaurant_id', rid)
    .andWhere('quantity', '<', 0)) as Array<Record<string, unknown>>;
  if (negStocks.length > 0) {
    anomalies.push({
      id: 'ano_neg_stocks',
      severity: 'HIGH',
      category: 'STOCK_SHRINKAGE',
      title: `${negStocks.length} article(s) en stock négatif`,
      description: `Articles désynchronisés : ${negStocks.slice(0, 3).map((s) => `${String(s.name)} (${Number(s.quantity)} ${String(s.unit)})`).join(', ')}.`,
      targetSection: 'stocks',
      detectedAt: new Date().toISOString(),
    });
  }

  const invCounts = (await conn('inventory_counts')
    .select('id', 'title', 'total_variance_xof', 'created_at')
    .where('restaurant_id', rid)
    .orderBy('created_at', 'desc')
    .limit(5)) as Array<Record<string, unknown>>;
  for (const ic of invCounts) {
    const val = Number(ic.total_variance_xof || 0);
    if (val < -2000) {
      anomalies.push({
        id: `ano_inv_${String(ic.id)}`,
        severity: val < -25000 ? 'HIGH' : 'MEDIUM',
        category: 'STOCK_SHRINKAGE',
        title: `Démarque d'inventaire (${String(ic.title)})`,
        description: `Perte valorisée de ${Math.abs(val).toLocaleString('fr-FR')} FCFA constatée au comptage physique.`,
        amountXof: Math.abs(val),
        targetSection: 'stocks',
        detectedAt: String(ic.created_at),
      });
    }
  }

  // 3. Overdue supplier POs
  const unpaidPos = (await conn('purchase_orders')
    .select('id', 'po_number', 'supplier_name', 'total_cost_xof', 'paid_amount_xof', 'due_date', 'received_at')
    .where({ restaurant_id: rid, status: 'RECEIVED' })
    .whereRaw('COALESCE(paid_amount_xof, 0) < total_cost_xof')) as Array<Record<string, unknown>>;
  for (const po of unpaidPos) {
    const rem = Math.max(0, Number(po.total_cost_xof || 0) - Number(po.paid_amount_xof || 0));
    const due = po.due_date ? String(po.due_date).slice(0, 10) : null;
    if (due && due < todayStr && rem > 0) {
      anomalies.push({
        id: `ano_po_${String(po.id)}`,
        severity: 'MEDIUM',
        category: 'SUPPLIER_OVERDUE',
        title: `Facture fournisseur échue (${String(po.po_number)})`,
        description: `${String(po.supplier_name)} · Solde de ${rem.toLocaleString('fr-FR')} FCFA échu depuis le ${due}.`,
        amountXof: rem,
        targetSection: 'suppliers',
        detectedAt: String(po.received_at || new Date().toISOString()),
      });
    }
  }

  // 4. Customer credit limits
  const creditClients = (await conn('customers')
    .select('id', 'full_name', 'credit_limit_xof', 'credit_balance_xof')
    .where('restaurant_id', rid)
    .andWhere('credit_balance_xof', '>', 0)) as Array<Record<string, unknown>>;
  for (const c of creditClients) {
    const bal = Number(c.credit_balance_xof || 0);
    const lim = Math.max(0, Number(c.credit_limit_xof ?? 50000));
    if (lim > 0 && bal >= lim * 0.9) {
      anomalies.push({
        id: `ano_cred_${String(c.id)}`,
        severity: bal > lim ? 'HIGH' : 'LOW',
        category: 'CUSTOMER_CREDIT',
        title: bal > lim ? `Plafond dépassé : ${String(c.full_name)}` : `Plafond ardoise proche : ${String(c.full_name)}`,
        description: `Encours ${bal.toLocaleString('fr-FR')} FCFA / Plafond ${lim.toLocaleString('fr-FR')} FCFA.`,
        amountXof: bal,
        targetSection: 'customers',
        detectedAt: new Date().toISOString(),
      });
    }
  }

  // 5. Refund / cancellation ratio
  const [salesAgg, refundsAgg] = await Promise.all([
    conn('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select(conn.raw('COALESCE(SUM(total_xof), 0) as s'))
      .first() as unknown as Promise<{ s: number | string } | undefined>,
    conn('payment_refunds')
      .where('restaurant_id', rid)
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as r'))
      .first() as unknown as Promise<{ r: number | string } | undefined>,
  ]);
  const totalSales = Number(salesAgg?.s || 0);
  const totalRefunds = Number(refundsAgg?.r || 0);
  if (totalSales > 0 && totalRefunds / totalSales > 0.05) {
    anomalies.push({
      id: 'ano_refund_rate',
      severity: 'MEDIUM',
      category: 'REFUND_RATE',
      title: `Taux de remboursement élevé (${((totalRefunds / totalSales) * 100).toFixed(1)} %)`,
      description: `${totalRefunds.toLocaleString('fr-FR')} FCFA remboursés sur ${totalSales.toLocaleString('fr-FR')} FCFA encaissés.`,
      amountXof: totalRefunds,
      targetSection: 'register',
      detectedAt: new Date().toISOString(),
    });
  }

  return anomalies;
}

export async function getManagementOverview(
  rid: string,
  query?: { startDate?: unknown; endDate?: unknown },
): Promise<ManagementOverview> {
  assertTenantId(rid);
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);

  return withTransaction(async (trx) => {
    const accounts = await ensureDefaultTreasuryAccountsTx(rid, trx);
    const treasuryTotalXof = accounts.reduce((s, a) => s + a.balanceXof, 0);

    const salesQb = trx('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select(
        trx.raw('COALESCE(SUM(total_xof), 0) as gross_sales'),
        trx.raw('COUNT(*) as orders_count'),
      );
    if (startDate) salesQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) salesQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const salesRow = (await salesQb.first()) as unknown as { gross_sales: number | string; orders_count: number | string } | undefined;

    const refundsQb = trx('payment_refunds')
      .where('restaurant_id', rid)
      .select(trx.raw('COALESCE(SUM(amount_xof), 0) as refunds'));
    if (startDate) refundsQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) refundsQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const refundsRow = (await refundsQb.first()) as unknown as { refunds: number | string } | undefined;

    const cogsQb = trx('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .leftJoin('menu_items as mi', 'mi.id', 'oi.menu_item_id')
      .where('o.restaurant_id', rid)
      .andWhereNot('o.status', 'CANCELLED')
      .select(trx.raw('COALESCE(SUM(oi.quantity * COALESCE(oi.cost_price_xof, mi.cost_price_xof, 0)), 0) as cogs'));
    if (startDate) cogsQb.whereRaw('substr(o.created_at, 1, 10) >= ?', [startDate]);
    if (endDate) cogsQb.whereRaw('substr(o.created_at, 1, 10) <= ?', [endDate]);
    const cogsRow = (await cogsQb.first()) as unknown as { cogs: number | string } | undefined;

    const expQb = trx('expenses')
      .select('amount_xof', 'charge_type', 'status', 'purchase_order_id')
      .where('restaurant_id', rid)
      .whereNull('purchase_order_id');
    if (startDate) expQb.whereRaw('substr(expense_date, 1, 10) >= ?', [startDate]);
    if (endDate) expQb.whereRaw('substr(expense_date, 1, 10) <= ?', [endDate]);
    const expRows = (await expQb) as Array<Record<string, unknown>>;

    let operatingExpensesXof = 0;
    let fixedExpensesXof = 0;
    let variableExpensesXof = 0;
    let pendingExpensesXof = 0;
    for (const ex of expRows) {
      const amt = Math.max(0, Number(ex.amount_xof || 0));
      operatingExpensesXof += amt;
      if (String(ex.charge_type || 'VARIABLE').toUpperCase() === 'FIXED') fixedExpensesXof += amt;
      else variableExpensesXof += amt;
      if (String(ex.status || 'PAID').toUpperCase() === 'PENDING') pendingExpensesXof += amt;
    }

    const payQb = trx('payroll_entries')
      .select('net_amount_xof', 'status', 'period_month')
      .where('restaurant_id', rid);
    if (startDate) payQb.andWhere('period_month', '>=', startDate.slice(0, 7));
    if (endDate) payQb.andWhere('period_month', '<=', endDate.slice(0, 7));
    const payRows = (await payQb) as Array<Record<string, unknown>>;
    const payrollCostXof = payRows
      .filter((p) => p.status === 'PAID' || p.status === 'APPROVED')
      .reduce((s, p) => s + Math.max(0, Number(p.net_amount_xof || 0)), 0);
    const payrollPendingXof = payRows
      .filter((p) => p.status !== 'PAID')
      .reduce((s, p) => s + Math.max(0, Number(p.net_amount_xof || 0)), 0);

    const channelQb = trx('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select('order_type', trx.raw('COUNT(*) as cnt'), trx.raw('COALESCE(SUM(total_xof), 0) as rev'));
    if (startDate) channelQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) channelQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const channelRows = (await channelQb.groupBy('order_type')) as Array<Record<string, unknown>>;

    const itemProfitQb = trx('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .leftJoin('menu_items as mi', 'mi.id', 'oi.menu_item_id')
      .where('o.restaurant_id', rid)
      .andWhereNot('o.status', 'CANCELLED')
      .select(
        'oi.name',
        trx.raw('SUM(oi.quantity) as qty'),
        trx.raw('COALESCE(SUM(oi.line_total_xof), 0) as revenue_xof'),
        trx.raw('COALESCE(SUM(oi.quantity * COALESCE(oi.cost_price_xof, mi.cost_price_xof, 0)), 0) as cost_xof'),
      );
    if (startDate) itemProfitQb.whereRaw('substr(o.created_at, 1, 10) >= ?', [startDate]);
    if (endDate) itemProfitQb.whereRaw('substr(o.created_at, 1, 10) <= ?', [endDate]);
    const itemProfitRows = (await itemProfitQb.groupBy('oi.name').orderBy('revenue_xof', 'desc').limit(12)) as Array<
      Record<string, unknown>
    >;

    const grossSalesXof = Number(salesRow?.gross_sales || 0);
    const ordersCount = Number(salesRow?.orders_count || 0);
    const refundsXof = Number(refundsRow?.refunds || 0);
    const netSalesXof = Math.max(0, grossSalesXof - refundsXof);
    const cogsXof = Number(cogsRow?.cogs || 0);
    const grossMarginXof = netSalesXof - cogsXof;
    const grossMarginPercent = netSalesXof > 0 ? Math.round((grossMarginXof / netSalesXof) * 1000) / 10 : 0;
    const foodCostPercent = netSalesXof > 0 ? Math.round((cogsXof / netSalesXof) * 1000) / 10 : 0;
    const laborCostPercent = netSalesXof > 0 ? Math.round((payrollCostXof / netSalesXof) * 1000) / 10 : 0;
    const primeCostXof = cogsXof + payrollCostXof;
    const primeCostPercent = netSalesXof > 0 ? Math.round((primeCostXof / netSalesXof) * 1000) / 10 : 0;
    const netOperatingProfitXof = netSalesXof - cogsXof - operatingExpensesXof - payrollCostXof;
    const netMarginPercent = netSalesXof > 0 ? Math.round((netOperatingProfitXof / netSalesXof) * 1000) / 10 : 0;

    const totalChanRev = channelRows.reduce((s, r) => s + Number(r.rev || 0), 0);
    const byChannel = channelRows.map((r) => {
      const rev = Number(r.rev || 0);
      return {
        orderType: String(r.order_type || 'DINE_IN'),
        ordersCount: Number(r.cnt || 0),
        revenueXof: rev,
        sharePercent: totalChanRev > 0 ? Math.round((rev / totalChanRev) * 1000) / 10 : 0,
      };
    });

    const topMarginItems = itemProfitRows
      .map((r) => {
        const rev = Number(r.revenue_xof || 0);
        const cost = Number(r.cost_xof || 0);
        const margin = rev - cost;
        return {
          name: String(r.name),
          qty: Number(r.qty || 0),
          revenueXof: rev,
          costXof: cost,
          marginXof: margin,
          marginPercent: rev > 0 ? Math.round((margin / rev) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.marginXof - a.marginXof)
      .slice(0, 8);

    const profitability: ProfitabilityMetrics = {
      grossSalesXof,
      refundsXof,
      netSalesXof,
      cogsXof,
      grossMarginXof,
      grossMarginPercent,
      foodCostPercent,
      payrollCostXof,
      laborCostPercent,
      primeCostXof,
      primeCostPercent,
      operatingExpensesXof,
      fixedExpensesXof,
      variableExpensesXof,
      netOperatingProfitXof,
      netMarginPercent,
      avgTicketXof: ordersCount > 0 ? Math.round(grossSalesXof / ordersCount) : 0,
      ordersCount,
      byChannel,
      topMarginItems,
    };

    const [custRecRow, b2bRecRow, supplierRowsMin, poPayRowsMin, directSpRowsMin, stockValRow, lowStockRow, recentMvRows, anomalies] = await Promise.all([
      trx('customers').where('restaurant_id', rid).select(trx.raw('COALESCE(SUM(credit_balance_xof), 0) as s')).first() as unknown as Promise<{ s: number | string } | undefined>,
      trx('b2b_invoices')
        .where({ restaurant_id: rid, doc_type: 'INVOICE' })
        .whereNotIn('status', ['PAID', 'CANCELLED'])
        .select(trx.raw('COALESCE(SUM(total_ttc_xof), 0) as s'))
        .first() as unknown as Promise<{ s: number | string } | undefined>,
      trx('suppliers').where('restaurant_id', rid).select('id', 'name') as Promise<Array<{ id: string; name: string }>>,
      trx('purchase_orders')
        .where({ restaurant_id: rid, status: 'RECEIVED' })
        .select('supplier_id', 'supplier_name', 'total_cost_xof', 'paid_amount_xof') as Promise<Array<Record<string, unknown>>>,
      trx('supplier_payments')
        .where('restaurant_id', rid)
        .whereNull('purchase_order_id')
        .select('supplier_id', 'supplier_name', 'amount_xof') as Promise<Array<Record<string, unknown>>>,
      trx('stocks')
        .where('restaurant_id', rid)
        .select(trx.raw('COALESCE(SUM(CASE WHEN quantity > 0 THEN quantity * unit_cost_xof ELSE 0 END), 0) as val'))
        .first() as unknown as Promise<{ val: number | string } | undefined>,
      trx('stocks')
        .where('restaurant_id', rid)
        .whereRaw('quantity <= min_threshold')
        .count<{ c: number | string }>('* as c')
        .first(),
      trx('treasury_movements as m')
        .leftJoin('treasury_accounts as a', 'a.id', 'm.treasury_account_id')
        .select('m.*', 'a.code as account_code', 'a.label as account_label')
        .where('m.restaurant_id', rid)
        .orderBy('m.created_at', 'desc')
        .limit(12) as Promise<Array<Record<string, unknown>>>,
      getControlsAndAnomalies(rid, trx),
    ]);

    // Compute exact supplier net payables consistent with listSuppliersAndPayments
    const ovBySupId = new Map<string, { billed: number; paid: number }>();
    const ovBySupName = new Map<string, { billed: number; paid: number }>();
    for (const po of poPayRowsMin) {
      const sid = po.supplier_id ? String(po.supplier_id) : '';
      const sName = String(po.supplier_name || '').trim().toLowerCase();
      const billed = Math.max(0, Number(po.total_cost_xof || 0));
      const paid = Math.max(0, Number(po.paid_amount_xof || 0));
      if (sid) {
        const cur = ovBySupId.get(sid) || { billed: 0, paid: 0 };
        cur.billed += billed;
        cur.paid += paid;
        ovBySupId.set(sid, cur);
      } else if (sName) {
        const cur = ovBySupName.get(sName) || { billed: 0, paid: 0 };
        cur.billed += billed;
        cur.paid += paid;
        ovBySupName.set(sName, cur);
      }
    }
    for (const dp of directSpRowsMin) {
      const sid = dp.supplier_id ? String(dp.supplier_id) : '';
      const sName = String(dp.supplier_name || '').trim().toLowerCase();
      const amt = Math.max(0, Number(dp.amount_xof || 0));
      if (sid) {
        const cur = ovBySupId.get(sid) || { billed: 0, paid: 0 };
        cur.paid += amt;
        ovBySupId.set(sid, cur);
      } else if (sName) {
        const cur = ovBySupName.get(sName) || { billed: 0, paid: 0 };
        cur.paid += amt;
        ovBySupName.set(sName, cur);
      }
    }
    let netSupplierPayablesXof = 0;
    const seenSupIds = new Set<string>();
    const seenSupNames = new Set<string>();
    for (const s of supplierRowsMin) {
      const nameKey = String(s.name || '').trim().toLowerCase();
      seenSupIds.add(s.id);
      if (nameKey) seenSupNames.add(nameKey);
      const b1 = ovBySupId.get(s.id);
      const b2 = ovBySupName.get(nameKey);
      const billed = (b1?.billed || 0) + (b2?.billed || 0);
      const paid = (b1?.paid || 0) + (b2?.paid || 0);
      netSupplierPayablesXof += Math.max(0, billed - paid);
    }
    for (const [sid, agg] of ovBySupId.entries()) {
      if (!seenSupIds.has(sid)) netSupplierPayablesXof += Math.max(0, agg.billed - agg.paid);
    }
    for (const [sName, agg] of ovBySupName.entries()) {
      if (!seenSupNames.has(sName)) netSupplierPayablesXof += Math.max(0, agg.billed - agg.paid);
    }

    const receivablesXof = Number(custRecRow?.s || 0) + Number(b2bRecRow?.s || 0);
    const payablesXof = netSupplierPayablesXof + pendingExpensesXof;

    // Exact count of unsynced operations across all SYSCOHADA sources
    const [
      postedEntriesRows,
      syncOrdersRows,
      syncPaymentsRows,
      syncRefundsRows,
      syncExpensesRows,
      syncActiveExp401Rows,
      syncPoRows,
      syncSpRows,
      syncPayrollRows,
      syncCreditRows,
      syncTransferRows,
      syncB2bRows,
    ] = await Promise.all([
      trx('accounting_entries').where('restaurant_id', rid).whereNotNull('source_id').select('source_type', 'source_id') as Promise<Array<{ source_type: string; source_id: string }>>,
      trx('orders').where('restaurant_id', rid).whereNot('status', 'CANCELLED').andWhere('total_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('payments').where('restaurant_id', rid).whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED']).andWhere('amount_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('payment_refunds').where('restaurant_id', rid).andWhere('amount_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('expenses').where('restaurant_id', rid).whereNull('purchase_order_id').andWhere('amount_xof', '>', 0).select('id', 'status') as Promise<Array<{ id: string; status: string }>>,
      trx('accounting_entries as e')
        .join('accounting_entry_lines as l', 'l.entry_id', 'e.id')
        .where({ 'e.restaurant_id': rid, 'e.source_type': 'EXPENSE', 'l.account_code': '401' })
        .whereNot('e.status', 'REVERSED')
        .andWhere('l.credit_xof', '>', 0)
        .select('e.source_id') as Promise<Array<{ source_id: string | null }>>,
      trx('purchase_orders').where({ restaurant_id: rid, status: 'RECEIVED' }).andWhere('total_cost_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('supplier_payments').where('restaurant_id', rid).andWhere('amount_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('payroll_entries').where({ restaurant_id: rid, status: 'PAID' }).andWhere('net_amount_xof', '>', 0).select('id') as Promise<Array<{ id: string }>>,
      trx('customer_credit_transactions')
        .where('restaurant_id', rid)
        .andWhere('amount_xof', '>', 0)
        .select('id', 'tx_type', 'order_id') as Promise<Array<{ id: string; tx_type: string; order_id: string | null }>>,
      trx('treasury_movements')
        .where({ restaurant_id: rid, source_type: 'TRANSFER' })
        .whereNotNull('transfer_pair_id')
        .distinct('transfer_pair_id') as Promise<Array<{ transfer_pair_id: string }>>,
      trx('b2b_invoices')
        .where({ restaurant_id: rid, doc_type: 'INVOICE' })
        .whereNot('status', 'CANCELLED')
        .andWhere('total_ttc_xof', '>', 0)
        .select('id', 'status') as Promise<Array<{ id: string; status: string }>>,
    ]);

    const postedSet = new Set(postedEntriesRows.map((r) => `${r.source_type}::${r.source_id}`));
    const exp401Set = new Set(syncActiveExp401Rows.map((r) => String(r.source_id || '')).filter(Boolean));
    let unsyncedOperationsEstimate = 0;
    for (const r of syncOrdersRows) if (!postedSet.has(`ORDER::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncPaymentsRows) if (!postedSet.has(`PAYMENT::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncRefundsRows) if (!postedSet.has(`REFUND::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncExpensesRows) {
      if (!postedSet.has(`EXPENSE::${r.id}`)) {
        unsyncedOperationsEstimate += 1;
      } else if (
        String(r.status || 'PAID').toUpperCase() === 'PAID' &&
        exp401Set.has(r.id) &&
        !postedSet.has(`EXPENSE_SETTLEMENT::${r.id}`)
      ) {
        unsyncedOperationsEstimate += 1;
      }
    }
    for (const r of syncPoRows) if (!postedSet.has(`PURCHASE_ORDER::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncSpRows) if (!postedSet.has(`SUPPLIER_PAYMENT::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncPayrollRows) if (!postedSet.has(`PAYROLL::${r.id}`)) unsyncedOperationsEstimate += 1;
    for (const r of syncCreditRows) {
      const syncable =
        r.tx_type === 'REPAYMENT' ||
        r.tx_type === 'ADJUSTMENT' ||
        (r.tx_type === 'CHARGE' && !r.order_id);
      if (syncable && !postedSet.has(`CUSTOMER_CREDIT_TX::${r.id}`)) {
        unsyncedOperationsEstimate += 1;
      }
    }
    for (const r of syncTransferRows) {
      if (!postedSet.has(`TREASURY_TRANSFER::${r.transfer_pair_id}`)) {
        unsyncedOperationsEstimate += 1;
      }
    }
    for (const r of syncB2bRows) {
      if (!postedSet.has(`B2B_INVOICE::${r.id}`)) unsyncedOperationsEstimate += 1;
      if (r.status === 'PAID' && !postedSet.has(`B2B_PAYMENT::${r.id}`)) unsyncedOperationsEstimate += 1;
    }

    return {
      period: { startDate: startDate || null, endDate: endDate || null },
      treasuryTotalXof,
      treasuryAccounts: accounts,
      profitability,
      receivablesXof,
      payablesXof,
      stockValuationXof: Math.round(Number(stockValRow?.val || 0)),
      lowStockCount: Number(lowStockRow?.c || 0),
      pendingExpensesXof,
      payrollPendingXof,
      unsyncedOperationsEstimate,
      anomaliesCount: anomalies.length,
      anomalies,
      recentMovements: recentMvRows.map(mapTreasuryMovementRow),
    };
  });
}

// ── 6. FINANCIAL SETTINGS ────────────────────────────────────────────────────

export async function getFinancialSettings(rid: string): Promise<FinancialSettings> {
  assertTenantId(rid);
  const conn = getKnex();
  const row = (await conn('restaurants')
    .select(
      'auto_accounting_sync',
      'cash_variance_tolerance_xof',
      'default_customer_credit_limit_xof',
      'default_supplier_terms_days',
      'payroll_overtime_multiplier',
      'fiscal_year_start_month',
      'tax_rate_percent',
      'service_fee_percent',
      'payment_mode',
      'payment_provider',
      'fne_enabled',
      'fne_mode',
    )
    .where('id', rid)
    .first()) as Record<string, unknown> | undefined;

  if (!row) throw new AppError(404, 'Établissement introuvable.');
  return {
    autoAccountingSync: Number(row.auto_accounting_sync ?? 1) !== 0,
    cashVarianceToleranceXof: Number(row.cash_variance_tolerance_xof ?? 1000),
    defaultCustomerCreditLimitXof: Number(row.default_customer_credit_limit_xof ?? 50000),
    defaultSupplierTermsDays: Number(row.default_supplier_terms_days ?? 15),
    payrollOvertimeMultiplier: Number(row.payroll_overtime_multiplier ?? 1.25),
    fiscalYearStartMonth: Number(row.fiscal_year_start_month ?? 1),
    taxRatePercent: Number(row.tax_rate_percent ?? 18),
    serviceFeePercent: Number(row.service_fee_percent ?? 0),
    paymentMode: row.payment_mode === 'LIVE' ? 'LIVE' : 'TEST',
    paymentProvider: String(row.payment_provider || 'UNIVERSAL_API'),
    fneEnabled: Boolean(Number(row.fne_enabled || 0)),
    fneMode: row.fne_mode === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
  };
}

export async function updateFinancialSettings(
  auth: AuthContext,
  body: Record<string, unknown>,
): Promise<FinancialSettings> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const patch: Record<string, unknown> = {};
  if (typeof body.autoAccountingSync === 'boolean') {
    patch.auto_accounting_sync = body.autoAccountingSync ? 1 : 0;
  }
  if (body.cashVarianceToleranceXof !== undefined && Number.isFinite(Number(body.cashVarianceToleranceXof))) {
    patch.cash_variance_tolerance_xof = Math.max(0, Math.round(Number(body.cashVarianceToleranceXof)));
  }
  if (body.defaultCustomerCreditLimitXof !== undefined && Number.isFinite(Number(body.defaultCustomerCreditLimitXof))) {
    patch.default_customer_credit_limit_xof = Math.max(0, Math.round(Number(body.defaultCustomerCreditLimitXof)));
  }
  if (body.defaultSupplierTermsDays !== undefined && Number.isFinite(Number(body.defaultSupplierTermsDays))) {
    patch.default_supplier_terms_days = Math.max(0, Math.min(365, Math.round(Number(body.defaultSupplierTermsDays))));
  }
  if (body.payrollOvertimeMultiplier !== undefined && Number.isFinite(Number(body.payrollOvertimeMultiplier))) {
    patch.payroll_overtime_multiplier = Math.max(1, Math.min(3, Number(body.payrollOvertimeMultiplier)));
  }
  if (body.fiscalYearStartMonth !== undefined && Number.isFinite(Number(body.fiscalYearStartMonth))) {
    patch.fiscal_year_start_month = Math.max(1, Math.min(12, Math.round(Number(body.fiscalYearStartMonth))));
  }
  if (body.taxRatePercent !== undefined && Number.isFinite(Number(body.taxRatePercent))) {
    patch.tax_rate_percent = Math.max(0, Math.min(30, Number(body.taxRatePercent)));
  }
  if (body.serviceFeePercent !== undefined && Number.isFinite(Number(body.serviceFeePercent))) {
    patch.service_fee_percent = Math.max(0, Math.min(25, Number(body.serviceFeePercent)));
  }

  await withTransaction(async (trx) => {
    if (Object.keys(patch).length > 0) {
      await trx('restaurants').where('id', rid).update(patch);
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'FINANCIAL_SETTINGS_UPDATED',
        targetType: 'RESTAURANT',
        targetId: rid,
        details: JSON.stringify(patch),
      });
    }
  });

  return getFinancialSettings(rid);
}
