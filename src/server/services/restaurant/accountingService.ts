import type { Knex } from 'knex';
import { withTransaction, getKnex, generateId } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import { assertTenantId, escapeCsvCell, parseDateFilter } from './shared.ts';
import type {
  AccountingAccount,
  AccountingCategory,
  AccountingEntry,
  AccountingEntryLine,
  AccountingIncomeStatement,
  AccountingJournalCode,
  AccountingLedgerMovement,
  AccountingTrialBalanceRow,
} from '../../../types/index.ts';

interface SyscohadaSeedDef {
  code: string;
  label: string;
  accountClass: number;
  category: AccountingCategory;
  normalSide: 'DEBIT' | 'CREDIT';
}

const DEFAULT_SYSCOHADA_ACCOUNTS: SyscohadaSeedDef[] = [
  { code: '101', label: 'Capital social', accountClass: 1, category: 'EQUITY', normalSide: 'CREDIT' },
  { code: '121', label: 'Report à nouveau', accountClass: 1, category: 'EQUITY', normalSide: 'CREDIT' },
  { code: '162', label: 'Emprunts & dettes assimilées', accountClass: 1, category: 'LIABILITY', normalSide: 'CREDIT' },
  { code: '401', label: 'Fournisseurs d’exploitation', accountClass: 4, category: 'LIABILITY', normalSide: 'CREDIT' },
  { code: '411', label: 'Clients & comptes rattachés', accountClass: 4, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '4431', label: 'TVA facturée sur ventes', accountClass: 4, category: 'LIABILITY', normalSide: 'CREDIT' },
  { code: '4441', label: 'État, TVA due à décaisser', accountClass: 4, category: 'LIABILITY', normalSide: 'CREDIT' },
  { code: '4452', label: 'TVA récupérable sur achats & charges', accountClass: 4, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '521', label: 'Banques locales (CB & virements)', accountClass: 5, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '531', label: 'Mobile Money (Wave / Orange / MTN)', accountClass: 5, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '571', label: 'Caisse principale espèces', accountClass: 5, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '5711', label: 'Coffre & réserve espèces', accountClass: 5, category: 'ASSET', normalSide: 'DEBIT' },
  { code: '601', label: 'Achats matières premières & marchandises', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '605', label: 'Autres achats (eau, électricité, gaz)', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '622', label: 'Locations & charges locatives', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '624', label: 'Entretien, réparations & matériel', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '627', label: 'Publicité, marketing & communication', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '641', label: 'Impôts, patentes & taxes locales', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '661', label: 'Rémunérations & primes du personnel', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '671', label: 'Frais financiers & commissions', accountClass: 6, category: 'EXPENSE', normalSide: 'DEBIT' },
  { code: '701', label: 'Ventes restaurant, bar & sur place', accountClass: 7, category: 'REVENUE', normalSide: 'CREDIT' },
  { code: '706', label: 'Prestations traiteur & facturation B2B', accountClass: 7, category: 'REVENUE', normalSide: 'CREDIT' },
  { code: '707', label: 'Produits accessoires & livraisons', accountClass: 7, category: 'REVENUE', normalSide: 'CREDIT' },
];

function inferCategoryAndSide(accountClass: number): {
  category: AccountingCategory;
  normalSide: 'DEBIT' | 'CREDIT';
} {
  switch (accountClass) {
    case 1:
      return { category: 'EQUITY', normalSide: 'CREDIT' };
    case 2:
    case 3:
    case 5:
      return { category: 'ASSET', normalSide: 'DEBIT' };
    case 4:
      return { category: 'LIABILITY', normalSide: 'CREDIT' };
    case 6:
    case 8:
      return { category: 'EXPENSE', normalSide: 'DEBIT' };
    case 7:
      return { category: 'REVENUE', normalSide: 'CREDIT' };
    default:
      return { category: 'ASSET', normalSide: 'DEBIT' };
  }
}

function mapAccountRow(row: Record<string, unknown>): AccountingAccount {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    code: String(row.code),
    label: String(row.label),
    accountClass: Number(row.account_class),
    category: String(row.category) as AccountingCategory,
    normalSide: row.normal_side === 'CREDIT' ? 'CREDIT' : 'DEBIT',
    isSystem: Boolean(Number(row.is_system || 0)),
    active: Boolean(Number(row.active ?? 1)),
    createdAt: String(row.created_at),
  };
}

export async function ensureDefaultChartOfAccounts(
  rid: string,
  conn: Knex | Knex.Transaction,
): Promise<AccountingAccount[]> {
  const now = new Date().toISOString();
  const rowsToInsert = DEFAULT_SYSCOHADA_ACCOUNTS.map((def) => ({
    id: generateId('acc'),
    restaurant_id: rid,
    code: def.code,
    label: def.label,
    account_class: def.accountClass,
    category: def.category,
    normal_side: def.normalSide,
    is_system: 1,
    active: 1,
    created_at: now,
  }));

  for (const row of rowsToInsert) {
    await conn('accounting_accounts')
      .insert(row)
      .onConflict(['restaurant_id', 'code'])
      .ignore();
  }

  const all = (await conn('accounting_accounts')
    .select('*')
    .where('restaurant_id', rid)
    .orderBy('code', 'asc')) as Array<Record<string, unknown>>;
  return all.map(mapAccountRow);
}

interface InternalLineInput {
  accountId: string;
  label?: string;
  debitXof: number;
  creditXof: number;
}

async function postJournalEntryTx(
  params: {
    rid: string;
    entryDate: string;
    journalCode: AccountingJournalCode;
    reference?: string;
    description: string;
    sourceType?: string;
    sourceId?: string | null;
    createdByUserId: string | null;
    lines: InternalLineInput[];
  },
  trx: Knex | Knex.Transaction,
  accountMapById?: Map<string, AccountingAccount>,
): Promise<AccountingEntry> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.entryDate)) {
    throw new AppError(400, 'Date d’écriture invalide (format attendu YYYY-MM-DD).');
  }
  if (!Array.isArray(params.lines) || params.lines.length < 2) {
    throw new AppError(400, 'Une écriture comptable doit contenir au moins 2 lignes.');
  }

  const accById =
    accountMapById ||
    new Map(
      (await ensureDefaultChartOfAccounts(params.rid, trx)).map((a) => [a.id, a]),
    );

  let totalDebit = 0;
  let totalCredit = 0;
  const resolvedLines: Array<{
    id: string;
    account: AccountingAccount;
    label: string;
    debitXof: number;
    creditXof: number;
    lineOrder: number;
  }> = [];

  params.lines.forEach((ln, idx) => {
    const account = accById.get(ln.accountId);
    if (!account) {
      throw new AppError(404, `Compte comptable introuvable (${ln.accountId}).`);
    }
    if (!account.active) {
      throw new AppError(
        409,
        `Le compte ${account.code} (${account.label}) est désactivé.`,
      );
    }
    const debit = Math.max(0, Math.round(Number(ln.debitXof || 0)));
    const credit = Math.max(0, Math.round(Number(ln.creditXof || 0)));
    if ((debit === 0 && credit === 0) || (debit > 0 && credit > 0)) {
      throw new AppError(
        400,
        `Ligne ${idx + 1} invalide sur le compte ${account.code} : renseignez soit un Débit soit un Crédit positif.`,
      );
    }
    totalDebit += debit;
    totalCredit += credit;
    resolvedLines.push({
      id: generateId('acl'),
      account,
      label: (ln.label || params.description).trim().slice(0, 200),
      debitXof: debit,
      creditXof: credit,
      lineOrder: idx + 1,
    });
  });

  if (totalDebit <= 0 || totalDebit !== totalCredit) {
    throw new AppError(
      400,
      `Écriture déséquilibrée : Total Débit (${totalDebit} FCFA) ≠ Total Crédit (${totalCredit} FCFA).`,
    );
  }

  const seq = await restaurantRepository.allocateNextSequence(params.rid, 'acc', trx);
  const year = params.entryDate.slice(0, 4);
  const entryNumber = `EC-${params.journalCode}-${year}-${String(seq).padStart(5, '0')}`;
  const entryId = generateId('ace');
  const nowIso = new Date().toISOString();

  await trx('accounting_entries').insert({
    id: entryId,
    restaurant_id: params.rid,
    entry_number: entryNumber,
    entry_date: params.entryDate,
    journal_code: params.journalCode,
    reference: (params.reference || '').trim().slice(0, 80),
    description: params.description.trim().slice(0, 240),
    source_type: params.sourceType || 'MANUAL',
    source_id: params.sourceId ?? null,
    status: 'POSTED',
    reversed_entry_id: null,
    total_debit_xof: totalDebit,
    total_credit_xof: totalCredit,
    created_by_user_id: params.createdByUserId,
    created_at: nowIso,
  });

  for (const ln of resolvedLines) {
    await trx('accounting_entry_lines').insert({
      id: ln.id,
      entry_id: entryId,
      restaurant_id: params.rid,
      account_id: ln.account.id,
      account_code: ln.account.code,
      account_label: ln.account.label,
      label: ln.label,
      debit_xof: ln.debitXof,
      credit_xof: ln.creditXof,
      line_order: ln.lineOrder,
    });
  }

  return {
    id: entryId,
    restaurantId: params.rid,
    entryNumber,
    entryDate: params.entryDate,
    journalCode: params.journalCode,
    reference: (params.reference || '').trim().slice(0, 80),
    description: params.description.trim().slice(0, 240),
    sourceType: params.sourceType || 'MANUAL',
    sourceId: params.sourceId ?? null,
    status: 'POSTED',
    reversedEntryId: null,
    totalDebitXof: totalDebit,
    totalCreditXof: totalCredit,
    createdAt: nowIso,
    lines: resolvedLines.map((ln) => ({
      id: ln.id,
      entryId,
      accountId: ln.account.id,
      accountCode: ln.account.code,
      accountLabel: ln.account.label,
      label: ln.label,
      debitXof: ln.debitXof,
      creditXof: ln.creditXof,
      lineOrder: ln.lineOrder,
    })),
  };
}

function resolveExpenseAccountCode(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('approv') || c.includes('achat') || c.includes('ingrédient') || c.includes('stock')) {
    return '601';
  }
  if (c.includes('électr') || c.includes('eau') || c.includes('gaz') || c.includes('charbon') || c.includes('énergie')) {
    return '605';
  }
  if (c.includes('loyer') || c.includes('locat')) return '622';
  if (c.includes('maint') || c.includes('entret') || c.includes('répar') || c.includes('équip')) return '624';
  if (c.includes('market') || c.includes('pub') || c.includes('communic')) return '627';
  if (c.includes('salair') || c.includes('prime') || c.includes('personn') || c.includes('paie')) return '661';
  if (c.includes('impôt') || c.includes('taxe') || c.includes('patente')) return '641';
  if (c.includes('frais banc') || c.includes('intérêt')) return '671';
  return '605';
}

function resolvePaymentTreasuryCode(method: string): string {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH') return '571';
  if (m === 'SAFE') return '5711';
  if (m === 'CARD' || m === 'BANK' || m === 'TRANSFER' || m === 'CHECK') return '521';
  return '531';
}

async function resolveTreasurySyscohadaCode(
  trx: Knex | Knex.Transaction,
  rid: string,
  treasuryAccountId: unknown,
  fallbackMethod: unknown,
): Promise<string> {
  if (typeof treasuryAccountId === 'string' && treasuryAccountId.trim()) {
    const accRow = (await trx('treasury_accounts')
      .select('syscohada_code')
      .where({ id: treasuryAccountId.trim(), restaurant_id: rid })
      .first()) as { syscohada_code?: string } | undefined;
    if (accRow?.syscohada_code) return String(accRow.syscohada_code);
  }
  return resolvePaymentTreasuryCode(String(fallbackMethod || 'CASH'));
}

async function postExpenseRowInTx(
  trx: Knex | Knex.Transaction,
  rid: string,
  actorUserId: string | null,
  ex: Record<string, unknown>,
  acc: (code: string) => AccountingAccount,
  byId: Map<string, AccountingAccount>,
): Promise<boolean> {
  if (ex.purchase_order_id) return false;
  const amount = Math.max(0, Math.round(Number(ex.amount_xof || 0)));
  if (amount <= 0) return false;

  const id = String(ex.id);
  const expAcc = acc(resolveExpenseAccountCode(String(ex.category || '')));
  const isPending = String(ex.status || 'PAID').toUpperCase() === 'PENDING';
  const creditCode = isPending
    ? '401'
    : await resolveTreasurySyscohadaCode(
        trx,
        rid,
        ex.treasury_account_id,
        ex.payment_method || 'CASH',
      );
  const creditAcc = acc(byId.has(acc(creditCode).id) ? creditCode : '571');
  await postJournalEntryTx(
    {
      rid,
      entryDate: String(ex.expense_date || new Date().toISOString()).slice(0, 10),
      journalCode: isPending ? 'AC' : 'TR',
      reference: String(ex.reference || ex.category || 'DEPENSE').slice(0, 40),
      description: `Charge : ${String(ex.description || ex.category)}`,
      sourceType: 'EXPENSE',
      sourceId: id,
      createdByUserId: actorUserId,
      lines: [
        {
          accountId: expAcc.id,
          label: String(ex.description || ex.category),
          debitXof: amount,
          creditXof: 0,
        },
        {
          accountId: creditAcc.id,
          label: isPending
            ? `Charge à payer · ${String(ex.description || '')}`.trim()
            : `Règlement ${creditAcc.label} · ${String(ex.description || '')}`.trim(),
          debitXof: 0,
          creditXof: amount,
        },
      ],
    },
    trx,
    byId,
  );
  return true;
}

export async function reverseAccountingEntriesBySourceTx(
  trx: Knex | Knex.Transaction,
  rid: string,
  actorUserId: string | null,
  sourceTypes: string[],
  sourceId: string,
): Promise<number> {
  if (!sourceId || sourceTypes.length === 0) return 0;
  const activeEntries = (await trx('accounting_entries')
    .select('*')
    .where({ restaurant_id: rid, source_id: sourceId })
    .whereIn('source_type', sourceTypes)
    .whereNot('status', 'REVERSED')
    .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

  if (activeEntries.length === 0) return 0;

  const accounts = await ensureDefaultChartOfAccounts(rid, trx);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const today = new Date().toISOString().slice(0, 10);
  let reversedCount = 0;

  for (const original of activeEntries) {
    const entryId = String(original.id);
    const origLines = (await trx('accounting_entry_lines')
      .select('*')
      .where({ entry_id: entryId, restaurant_id: rid })
      .orderBy('line_order', 'asc')) as Array<Record<string, unknown>>;
    if (origLines.length < 2) continue;

    const reversal = await postJournalEntryTx(
      {
        rid,
        entryDate: today,
        journalCode: 'OD',
        reference: String(original.entry_number),
        description: `Extourne auto ${String(original.entry_number)} · ${String(original.description)}`,
        sourceType: 'REVERSAL',
        sourceId: entryId,
        createdByUserId: actorUserId,
        lines: origLines.map((ln) => ({
          accountId: String(ln.account_id),
          label: `Extourne : ${String(ln.label || '')}`,
          debitXof: Number(ln.credit_xof || 0),
          creditXof: Number(ln.debit_xof || 0),
        })),
      },
      trx,
      byId,
    );

    await trx('accounting_entries')
      .where({ id: entryId, restaurant_id: rid })
      .update({
        status: 'REVERSED',
        reversed_entry_id: reversal.id,
      });
    reversedCount += 1;
  }

  return reversedCount;
}

export async function repostExpenseAccountingTx(
  trx: Knex | Knex.Transaction,
  rid: string,
  actorUserId: string | null,
  expenseId: string,
): Promise<boolean> {
  if (!expenseId) return false;
  const restRow = (await trx('restaurants')
    .select('auto_accounting_sync')
    .where('id', rid)
    .first()) as { auto_accounting_sync?: number | null } | undefined;
  if (Number(restRow?.auto_accounting_sync ?? 1) === 0) {
    await reverseAccountingEntriesBySourceTx(
      trx,
      rid,
      actorUserId,
      ['EXPENSE', 'EXPENSE_SETTLEMENT'],
      expenseId,
    );
    return false;
  }

  await reverseAccountingEntriesBySourceTx(
    trx,
    rid,
    actorUserId,
    ['EXPENSE', 'EXPENSE_SETTLEMENT'],
    expenseId,
  );

  const ex = (await trx('expenses')
    .select('*')
    .where({ id: expenseId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;
  if (!ex) return false;

  const accounts = await ensureDefaultChartOfAccounts(rid, trx);
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const acc = (code: string): AccountingAccount => {
    const found = byCode.get(code) || byCode.get('571');
    if (!found) throw new AppError(500, `Compte système ${code} absent.`);
    return found;
  };

  return postExpenseRowInTx(trx, rid, actorUserId, ex, acc, byId);
}

async function resolveCustomerCreditAdjustmentDirectionTx(
  trx: Knex | Knex.Transaction,
  rid: string,
  txRow: Record<string, unknown>,
): Promise<'INCREASE' | 'DECREASE'> {
  const prevRow = (await trx('customer_credit_transactions')
    .select('balance_after_xof')
    .where({
      restaurant_id: rid,
      customer_id: String(txRow.customer_id),
    })
    .whereNot('id', String(txRow.id))
    .andWhere('created_at', '<=', String(txRow.created_at))
    .orderBy('created_at', 'desc')
    .first()) as { balance_after_xof?: number | string } | undefined;

  const prevBal = Number(prevRow?.balance_after_xof ?? 0);
  const afterBal = Number(txRow.balance_after_xof ?? 0);
  return afterBal < prevBal ? 'DECREASE' : 'INCREASE';
}

export async function autoPostOperationalSourceInTx(
  params: {
    rid: string;
    actorUserId: string | null;
    sourceType:
      | 'ORDER'
      | 'PAYMENT'
      | 'REFUND'
      | 'EXPENSE'
      | 'EXPENSE_SETTLEMENT'
      | 'PURCHASE_ORDER'
      | 'SUPPLIER_PAYMENT'
      | 'PAYROLL'
      | 'CUSTOMER_CREDIT_TX'
      | 'TREASURY_TRANSFER'
      | 'B2B_INVOICE'
      | 'B2B_PAYMENT';
    sourceId: string;
  },
  trx: Knex | Knex.Transaction,
): Promise<boolean> {
  const { rid, actorUserId, sourceType, sourceId } = params;
  if (!sourceId) return false;

  const restRow = (await trx('restaurants')
    .select('auto_accounting_sync')
    .where('id', rid)
    .first()) as { auto_accounting_sync?: number | null } | undefined;
  if (Number(restRow?.auto_accounting_sync ?? 1) === 0) {
    return false;
  }

  const already = await trx('accounting_entries')
    .select('id')
    .where({ restaurant_id: rid, source_type: sourceType, source_id: sourceId })
    .first();
  if (already) return false;

  const accounts = await ensureDefaultChartOfAccounts(rid, trx);
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const acc = (code: string): AccountingAccount => {
    const found = byCode.get(code) || byCode.get('571');
    if (!found) throw new AppError(500, `Compte système ${code} absent.`);
    return found;
  };

  if (sourceType === 'PAYMENT') {
    const p = (await trx('payments as p')
      .leftJoin('orders as o', 'o.id', 'p.order_id')
      .select('p.id', 'p.amount_xof', 'p.method', 'p.reference', 'p.created_at', 'o.order_number')
      .where({ 'p.id': sourceId, 'p.restaurant_id': rid })
      .whereIn('p.status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .first()) as Record<string, unknown> | undefined;
    if (!p) return false;
    const amount = Math.max(0, Math.round(Number(p.amount_xof || 0)));
    if (amount <= 0) return false;
    const method = String(p.method || 'CASH');
    const treasuryAcc = acc(resolvePaymentTreasuryCode(method));
    const orderNum = String(p.order_number || p.reference || sourceId);
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(p.created_at).slice(0, 10),
        journalCode: 'TR',
        reference: String(p.reference || orderNum),
        description: `Encaissement ${method} · ${orderNum}`,
        sourceType: 'PAYMENT',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          {
            accountId: treasuryAcc.id,
            label: `Encaissement ${method} (${orderNum})`,
            debitXof: amount,
            creditXof: 0,
          },
          {
            accountId: acc('411').id,
            label: `Règlement client (${orderNum})`,
            debitXof: 0,
            creditXof: amount,
          },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'ORDER') {
    const o = (await trx('orders')
      .select('id', 'order_number', 'customer_name', 'total_xof', 'tax_xof', 'delivery_fee_xof', 'created_at', 'status')
      .where({ id: sourceId, restaurant_id: rid })
      .whereNot('status', 'CANCELLED')
      .first()) as Record<string, unknown> | undefined;
    if (!o) return false;
    const total = Math.max(0, Math.round(Number(o.total_xof || 0)));
    if (total <= 0) return false;
    const tax = Math.min(total, Math.max(0, Math.round(Number(o.tax_xof || 0))));
    const deliveryFee = Math.max(0, Math.round(Number(o.delivery_fee_xof || 0)));
    const netProductAndDelivery = total - tax;
    const deliveryCredit = Math.min(deliveryFee, netProductAndDelivery);
    const salesCredit = netProductAndDelivery - deliveryCredit;
    const creditLines: InternalLineInput[] = [];
    if (salesCredit > 0) {
      creditLines.push({ accountId: acc('701').id, label: `Vente ${String(o.order_number)}`, debitXof: 0, creditXof: salesCredit });
    }
    if (deliveryCredit > 0) {
      creditLines.push({ accountId: acc('707').id, label: `Livraison ${String(o.order_number)}`, debitXof: 0, creditXof: deliveryCredit });
    }
    if (tax > 0) {
      creditLines.push({ accountId: acc('4431').id, label: `TVA collectée ${String(o.order_number)}`, debitXof: 0, creditXof: tax });
    }
    if (creditLines.length === 0) return false;
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(o.created_at).slice(0, 10),
        journalCode: 'VE',
        reference: String(o.order_number),
        description: `Commande ${String(o.order_number)} · ${String(o.customer_name || 'Client')}`,
        sourceType: 'ORDER',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: acc('411').id, label: `Client ${String(o.customer_name || 'Comptoir')}`, debitXof: total, creditXof: 0 },
          ...creditLines,
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'REFUND') {
    const rf = (await trx('payment_refunds as pr')
      .leftJoin('payments as p', 'p.id', 'pr.payment_id')
      .leftJoin('orders as o', 'o.id', 'pr.order_id')
      .select('pr.id', 'pr.amount_xof', 'pr.reason', 'pr.created_at', 'p.method', 'o.order_number')
      .where({ 'pr.id': sourceId, 'pr.restaurant_id': rid })
      .first()) as Record<string, unknown> | undefined;
    if (!rf) return false;
    const amount = Math.max(0, Math.round(Number(rf.amount_xof || 0)));
    if (amount <= 0) return false;
    const method = String(rf.method || 'CASH');
    const treasuryAcc = acc(resolvePaymentTreasuryCode(method));
    const orderNum = String(rf.order_number || sourceId);
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(rf.created_at).slice(0, 10),
        journalCode: 'TR',
        reference: orderNum,
        description: `Remboursement client · ${orderNum}`,
        sourceType: 'REFUND',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: acc('701').id, label: String(rf.reason || `Remboursement ${orderNum}`), debitXof: amount, creditXof: 0 },
          { accountId: treasuryAcc.id, label: `Sortie ${method} · Remboursement`, debitXof: 0, creditXof: amount },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'EXPENSE') {
    const ex = (await trx('expenses')
      .select('*')
      .where({ id: sourceId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!ex) return false;
    return postExpenseRowInTx(trx, rid, actorUserId, ex, acc, byId);
  }

  if (sourceType === 'EXPENSE_SETTLEMENT') {
    const ex = (await trx('expenses')
      .select('*')
      .where({ id: sourceId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!ex || ex.purchase_order_id || String(ex.status || 'PAID').toUpperCase() !== 'PAID') {
      return false;
    }
    const amount = Math.max(0, Math.round(Number(ex.amount_xof || 0)));
    if (amount <= 0) return false;

    const existingExpenseEntry = (await trx('accounting_entries')
      .select('id')
      .where({ restaurant_id: rid, source_type: 'EXPENSE', source_id: sourceId })
      .whereNot('status', 'REVERSED')
      .first()) as { id: string } | undefined;

    if (!existingExpenseEntry) {
      return postExpenseRowInTx(trx, rid, actorUserId, ex, acc, byId);
    }

    const credited401 = await trx('accounting_entry_lines')
      .select('id')
      .where({
        restaurant_id: rid,
        entry_id: existingExpenseEntry.id,
        account_code: '401',
      })
      .andWhere('credit_xof', '>', 0)
      .first();
    if (!credited401) return false;

    const trCode = await resolveTreasurySyscohadaCode(
      trx,
      rid,
      ex.treasury_account_id,
      ex.payment_method || 'CASH',
    );
    const treasuryAcc = acc(trCode);
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(ex.expense_date || new Date().toISOString()).slice(0, 10),
        journalCode: 'TR',
        reference: String(ex.reference || ex.category || 'REG-DEP').slice(0, 40),
        description: `Règlement charge : ${String(ex.description || ex.category)}`,
        sourceType: 'EXPENSE_SETTLEMENT',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          {
            accountId: acc('401').id,
            label: `Apurement charge · ${String(ex.description || ex.category)}`,
            debitXof: amount,
            creditXof: 0,
          },
          {
            accountId: treasuryAcc.id,
            label: `Règlement ${treasuryAcc.label}`,
            debitXof: 0,
            creditXof: amount,
          },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'PURCHASE_ORDER') {
    const po = (await trx('purchase_orders')
      .select('id', 'po_number', 'supplier_name', 'total_cost_xof', 'received_at', 'created_at', 'status')
      .where({ id: sourceId, restaurant_id: rid, status: 'RECEIVED' })
      .first()) as Record<string, unknown> | undefined;
    if (!po) return false;
    const amount = Math.max(0, Math.round(Number(po.total_cost_xof || 0)));
    if (amount <= 0) return false;
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(po.received_at || po.created_at).slice(0, 10),
        journalCode: 'AC',
        reference: String(po.po_number),
        description: `Achat fournisseur ${String(po.supplier_name)} (${String(po.po_number)})`,
        sourceType: 'PURCHASE_ORDER',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: acc('601').id, label: `Approvisionnement ${String(po.po_number)}`, debitXof: amount, creditXof: 0 },
          { accountId: acc('401').id, label: `Fournisseur ${String(po.supplier_name)}`, debitXof: 0, creditXof: amount },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'SUPPLIER_PAYMENT') {
    const sp = (await trx('supplier_payments')
      .select('*')
      .where({ id: sourceId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!sp) return false;
    const amount = Math.max(0, Math.round(Number(sp.amount_xof || 0)));
    if (amount <= 0) return false;
    const trCode = await resolveTreasurySyscohadaCode(trx, rid, sp.treasury_account_id, sp.payment_method);
    const treasuryAcc = acc(trCode);
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(sp.paid_at || sp.created_at).slice(0, 10),
        journalCode: 'TR',
        reference: String(sp.reference || 'REG-FOURN').slice(0, 80),
        description: `Règlement fournisseur · ${String(sp.supplier_name)}`,
        sourceType: 'SUPPLIER_PAYMENT',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: acc('401').id, label: `Apurement dette ${String(sp.supplier_name)}`, debitXof: amount, creditXof: 0 },
          { accountId: treasuryAcc.id, label: `Sortie ${treasuryAcc.label}`, debitXof: 0, creditXof: amount },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'PAYROLL') {
    const py = (await trx('payroll_entries')
      .select('*')
      .where({ id: sourceId, restaurant_id: rid, status: 'PAID' })
      .first()) as Record<string, unknown> | undefined;
    if (!py) return false;
    const amount = Math.max(0, Math.round(Number(py.net_amount_xof || 0)));
    if (amount <= 0) return false;
    const trCode = await resolveTreasurySyscohadaCode(trx, rid, py.treasury_account_id, py.payment_method);
    const treasuryAcc = acc(trCode);
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(py.paid_at || py.updated_at || py.created_at).slice(0, 10),
        journalCode: 'TR',
        reference: `PAIE-${String(py.period_month)}`,
        description: `Paiement salaire ${String(py.staff_name)} (${String(py.period_month)})`,
        sourceType: 'PAYROLL',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: acc('661').id, label: `Rémunération ${String(py.staff_name)}`, debitXof: amount, creditXof: 0 },
          { accountId: treasuryAcc.id, label: `Décaissement paie (${treasuryAcc.label})`, debitXof: 0, creditXof: amount },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'CUSTOMER_CREDIT_TX') {
    const txRow = (await trx('customer_credit_transactions as t')
      .leftJoin('customers as c', 'c.id', 't.customer_id')
      .select('t.*', 'c.full_name as customer_name')
      .where({ 't.id': sourceId, 't.restaurant_id': rid })
      .first()) as Record<string, unknown> | undefined;
    if (!txRow) return false;
    const amount = Math.max(0, Math.round(Number(txRow.amount_xof || 0)));
    if (amount <= 0) return false;
    const cName = String(txRow.customer_name || 'Client');
    if (txRow.tx_type === 'REPAYMENT') {
      const trCode = await resolveTreasurySyscohadaCode(trx, rid, txRow.treasury_account_id, txRow.payment_method);
      const treasuryAcc = acc(trCode);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(txRow.created_at).slice(0, 10),
          journalCode: 'TR',
          reference: String(txRow.reference || 'REG-ARDOISE').slice(0, 80),
          description: `Remboursement ardoise client · ${cName}`,
          sourceType: 'CUSTOMER_CREDIT_TX',
          sourceId,
          createdByUserId: actorUserId,
          lines: [
            { accountId: treasuryAcc.id, label: `Encaissement ardoise ${cName}`, debitXof: amount, creditXof: 0 },
            { accountId: acc('411').id, label: `Apurement créance ${cName}`, debitXof: 0, creditXof: amount },
          ],
        },
        trx,
        byId,
      );
      return true;
    }
    if (txRow.tx_type === 'CHARGE' && !txRow.order_id) {
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(txRow.created_at).slice(0, 10),
          journalCode: 'VE',
          reference: String(txRow.reference || 'ARDOISE').slice(0, 80),
          description: `Crédit client / Ardoise · ${cName}`,
          sourceType: 'CUSTOMER_CREDIT_TX',
          sourceId,
          createdByUserId: actorUserId,
          lines: [
            { accountId: acc('411').id, label: `Créance ${cName}`, debitXof: amount, creditXof: 0 },
            { accountId: acc('701').id, label: `Consommation à crédit · ${cName}`, debitXof: 0, creditXof: amount },
          ],
        },
        trx,
        byId,
      );
      return true;
    }
    if (txRow.tx_type === 'ADJUSTMENT') {
      const dir = await resolveCustomerCreditAdjustmentDirectionTx(trx, rid, txRow);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(txRow.created_at).slice(0, 10),
          journalCode: 'OD',
          reference: String(txRow.reference || 'AJUST-ARDOISE').slice(0, 80),
          description: `Ajustement ardoise (${dir === 'DECREASE' ? 'remise/réduction' : 'majoration'}) · ${cName}`,
          sourceType: 'CUSTOMER_CREDIT_TX',
          sourceId,
          createdByUserId: actorUserId,
          lines:
            dir === 'DECREASE'
              ? [
                  { accountId: acc('701').id, label: `Réduction créance ${cName}`, debitXof: amount, creditXof: 0 },
                  { accountId: acc('411').id, label: `Ajustement ardoise ${cName}`, debitXof: 0, creditXof: amount },
                ]
              : [
                  { accountId: acc('411').id, label: `Ajustement créance ${cName}`, debitXof: amount, creditXof: 0 },
                  { accountId: acc('701').id, label: `Régularisation ardoise ${cName}`, debitXof: 0, creditXof: amount },
                ],
        },
        trx,
        byId,
      );
      return true;
    }
    return false;
  }

  if (sourceType === 'TREASURY_TRANSFER') {
    const legs = (await trx('treasury_movements as m')
      .join('treasury_accounts as a', 'a.id', 'm.treasury_account_id')
      .select('m.direction', 'm.amount_xof', 'm.label', 'm.reference', 'm.movement_date', 'a.syscohada_code', 'a.label as acc_label')
      .where({ 'm.restaurant_id': rid, 'm.transfer_pair_id': sourceId })) as Array<Record<string, unknown>>;
    const outLeg = legs.find((l) => l.direction === 'OUT');
    const inLeg = legs.find((l) => l.direction === 'IN');
    if (!outLeg || !inLeg) return false;
    const amount = Math.max(0, Math.round(Number(inLeg.amount_xof || 0)));
    if (amount <= 0) return false;
    const srcAcc = acc(String(outLeg.syscohada_code || '571'));
    const destAcc = acc(String(inLeg.syscohada_code || '521'));
    await postJournalEntryTx(
      {
        rid,
        entryDate: String(inLeg.movement_date || new Date().toISOString()).slice(0, 10),
        journalCode: 'TR',
        reference: String(inLeg.reference || 'VIR-INT').slice(0, 80),
        description: String(inLeg.label || `Virement interne ${srcAcc.code} -> ${destAcc.code}`),
        sourceType: 'TREASURY_TRANSFER',
        sourceId,
        createdByUserId: actorUserId,
        lines: [
          { accountId: destAcc.id, label: `Entrée ${String(inLeg.acc_label)}`, debitXof: amount, creditXof: 0 },
          { accountId: srcAcc.id, label: `Sortie ${String(outLeg.acc_label)}`, debitXof: 0, creditXof: amount },
        ],
      },
      trx,
      byId,
    );
    return true;
  }

  if (sourceType === 'B2B_INVOICE' || sourceType === 'B2B_PAYMENT') {
    const b2b = (await trx('b2b_invoices')
      .select('id', 'invoice_number', 'client_name', 'client_company', 'subtotal_ht_xof', 'tax_xof', 'total_ttc_xof', 'status', 'created_at')
      .where({ id: sourceId, restaurant_id: rid, doc_type: 'INVOICE' })
      .whereNot('status', 'CANCELLED')
      .first()) as Record<string, unknown> | undefined;
    if (!b2b) return false;
    const total = Math.max(0, Math.round(Number(b2b.total_ttc_xof || 0)));
    const ht = Math.max(0, Math.round(Number(b2b.subtotal_ht_xof || 0)));
    const tax = Math.max(0, total - ht);
    const entryDate = String(b2b.created_at).slice(0, 10);
    const label = String(b2b.client_company || b2b.client_name || 'Client B2B');
    if (sourceType === 'B2B_INVOICE' && total > 0) {
      const creditLines: InternalLineInput[] = [];
      if (ht > 0) creditLines.push({ accountId: acc('706').id, label: `Facturation B2B ${String(b2b.invoice_number)}`, debitXof: 0, creditXof: ht });
      if (tax > 0) creditLines.push({ accountId: acc('4431').id, label: `TVA facturée B2B ${String(b2b.invoice_number)}`, debitXof: 0, creditXof: tax });
      if (creditLines.length === 0) return false;
      await postJournalEntryTx(
        {
          rid,
          entryDate,
          journalCode: 'VE',
          reference: String(b2b.invoice_number),
          description: `Facture B2B ${String(b2b.invoice_number)} · ${label}`,
          sourceType: 'B2B_INVOICE',
          sourceId,
          createdByUserId: actorUserId,
          lines: [{ accountId: acc('411').id, label, debitXof: total, creditXof: 0 }, ...creditLines],
        },
        trx,
        byId,
      );
      return true;
    }
    if (sourceType === 'B2B_PAYMENT' && b2b.status === 'PAID' && total > 0) {
      await postJournalEntryTx(
        {
          rid,
          entryDate: new Date().toISOString().slice(0, 10),
          journalCode: 'TR',
          reference: String(b2b.invoice_number),
          description: `Règlement B2B ${String(b2b.invoice_number)} · ${label}`,
          sourceType: 'B2B_PAYMENT',
          sourceId,
          createdByUserId: actorUserId,
          lines: [
            { accountId: acc('521').id, label: `Encaissement banque B2B (${String(b2b.invoice_number)})`, debitXof: total, creditXof: 0 },
            { accountId: acc('411').id, label: `Solde client ${label}`, debitXof: 0, creditXof: total },
          ],
        },
        trx,
        byId,
      );
      return true;
    }
  }

  return false;
}

export async function syncOperationsToAccounting(auth: AuthContext) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  return withTransaction(async (trx) => {
    const accounts = await ensureDefaultChartOfAccounts(rid, trx);
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const acc = (code: string): AccountingAccount => {
      const found = byCode.get(code) || byCode.get('571');
      if (!found) throw new AppError(500, `Compte système ${code} absent.`);
      return found;
    };

    const existingSources = (await trx('accounting_entries')
      .select('source_type', 'source_id')
      .where('restaurant_id', rid)
      .whereNotNull('source_id')) as Array<{ source_type: string; source_id: string }>;
    const postedKeys = new Set(
      existingSources.map((r) => `${r.source_type}::${r.source_id}`),
    );

    let createdCount = 0;

    // 1. Orders (Sales journal VE)
    const orders = (await trx('orders')
      .select(
        'id',
        'order_number',
        'customer_name',
        'total_xof',
        'tax_xof',
        'delivery_fee_xof',
        'created_at',
      )
      .where('restaurant_id', rid)
      .whereNot('status', 'CANCELLED')
      .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const o of orders) {
      const id = String(o.id);
      const total = Math.max(0, Math.round(Number(o.total_xof || 0)));
      if (total <= 0 || postedKeys.has(`ORDER::${id}`)) continue;

      const tax = Math.min(total, Math.max(0, Math.round(Number(o.tax_xof || 0))));
      const deliveryFee = Math.max(0, Math.round(Number(o.delivery_fee_xof || 0)));
      const netProductAndDelivery = total - tax;
      const deliveryCredit = Math.min(deliveryFee, netProductAndDelivery);
      const salesCredit = netProductAndDelivery - deliveryCredit;

      const creditLines: InternalLineInput[] = [];
      if (salesCredit > 0) {
        creditLines.push({
          accountId: acc('701').id,
          label: `Vente ${String(o.order_number)}`,
          debitXof: 0,
          creditXof: salesCredit,
        });
      }
      if (deliveryCredit > 0) {
        creditLines.push({
          accountId: acc('707').id,
          label: `Livraison ${String(o.order_number)}`,
          debitXof: 0,
          creditXof: deliveryCredit,
        });
      }
      if (tax > 0) {
        creditLines.push({
          accountId: acc('4431').id,
          label: `TVA collectée ${String(o.order_number)}`,
          debitXof: 0,
          creditXof: tax,
        });
      }
      if (creditLines.length === 0) continue;

      await postJournalEntryTx(
        {
          rid,
          entryDate: String(o.created_at).slice(0, 10),
          journalCode: 'VE',
          reference: String(o.order_number),
          description: `Commande ${String(o.order_number)} · ${String(o.customer_name || 'Client')}`,
          sourceType: 'ORDER',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            {
              accountId: acc('411').id,
              label: `Client ${String(o.customer_name || 'Comptoir')}`,
              debitXof: total,
              creditXof: 0,
            },
            ...creditLines,
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`ORDER::${id}`);
      createdCount += 1;
    }

    // 2. Payments (Treasury journal TR)
    const payments = (await trx('payments as p')
      .leftJoin('orders as o', 'o.id', 'p.order_id')
      .select(
        'p.id',
        'p.amount_xof',
        'p.method',
        'p.reference',
        'p.created_at',
        'o.order_number',
      )
      .where('p.restaurant_id', rid)
      .whereIn('p.status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .orderBy('p.created_at', 'asc')) as Array<Record<string, unknown>>;

    const paymentMethodById = new Map<string, string>();
    for (const p of payments) {
      const id = String(p.id);
      const method = String(p.method || 'CASH');
      paymentMethodById.set(id, method);
      const amount = Math.max(0, Math.round(Number(p.amount_xof || 0)));
      if (amount <= 0 || postedKeys.has(`PAYMENT::${id}`)) continue;

      const treasuryAcc = acc(resolvePaymentTreasuryCode(method));
      const orderNum = String(p.order_number || p.reference || id);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(p.created_at).slice(0, 10),
          journalCode: 'TR',
          reference: String(p.reference || orderNum),
          description: `Encaissement ${method} · ${orderNum}`,
          sourceType: 'PAYMENT',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            {
              accountId: treasuryAcc.id,
              label: `Encaissement ${method} (${orderNum})`,
              debitXof: amount,
              creditXof: 0,
            },
            {
              accountId: acc('411').id,
              label: `Règlement client (${orderNum})`,
              debitXof: 0,
              creditXof: amount,
            },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`PAYMENT::${id}`);
      createdCount += 1;
    }

    // 3. Payment Refunds (Treasury journal TR)
    const refunds = (await trx('payment_refunds as pr')
      .leftJoin('payments as p', 'p.id', 'pr.payment_id')
      .leftJoin('orders as o', 'o.id', 'pr.order_id')
      .select(
        'pr.id',
        'pr.payment_id',
        'pr.amount_xof',
        'pr.reason',
        'pr.created_at',
        'p.method',
        'o.order_number',
      )
      .where('pr.restaurant_id', rid)
      .orderBy('pr.created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const rf of refunds) {
      const id = String(rf.id);
      const amount = Math.max(0, Math.round(Number(rf.amount_xof || 0)));
      if (amount <= 0 || postedKeys.has(`REFUND::${id}`)) continue;

      const method = String(rf.method || paymentMethodById.get(String(rf.payment_id)) || 'CASH');
      const treasuryAcc = acc(resolvePaymentTreasuryCode(method));
      const orderNum = String(rf.order_number || id);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(rf.created_at).slice(0, 10),
          journalCode: 'TR',
          reference: orderNum,
          description: `Remboursement client · ${orderNum}`,
          sourceType: 'REFUND',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            {
              accountId: acc('701').id,
              label: String(rf.reason || `Remboursement ${orderNum}`),
              debitXof: amount,
              creditXof: 0,
            },
            {
              accountId: treasuryAcc.id,
              label: `Sortie ${method} · Remboursement`,
              debitXof: 0,
              creditXof: amount,
            },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`REFUND::${id}`);
      createdCount += 1;
    }

    // 4. Expenses (excluding PO auto-generated shadow rows, handled by step 5)
    const expenses = (await trx('expenses')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('expense_date', 'asc')) as Array<Record<string, unknown>>;

    const activeExpense401Ids = new Set<string>();
    const activeExp401Rows = (await trx('accounting_entries as e')
      .join('accounting_entry_lines as l', 'l.entry_id', 'e.id')
      .select('e.source_id')
      .where({
        'e.restaurant_id': rid,
        'e.source_type': 'EXPENSE',
        'l.account_code': '401',
      })
      .whereNot('e.status', 'REVERSED')
      .andWhere('l.credit_xof', '>', 0)) as Array<{ source_id: string | null }>;
    for (const r of activeExp401Rows) {
      if (r.source_id) activeExpense401Ids.add(String(r.source_id));
    }

    for (const ex of expenses) {
      const id = String(ex.id);
      if (ex.purchase_order_id) continue;
      if (!postedKeys.has(`EXPENSE::${id}`)) {
        const posted = await postExpenseRowInTx(trx, rid, auth.userId, ex, acc, byId);
        if (posted) {
          postedKeys.add(`EXPENSE::${id}`);
          createdCount += 1;
        }
      } else if (
        String(ex.status || 'PAID').toUpperCase() === 'PAID' &&
        activeExpense401Ids.has(id) &&
        !postedKeys.has(`EXPENSE_SETTLEMENT::${id}`)
      ) {
        const amount = Math.max(0, Math.round(Number(ex.amount_xof || 0)));
        if (amount > 0) {
          const trCode = await resolveTreasurySyscohadaCode(
            trx,
            rid,
            ex.treasury_account_id,
            ex.payment_method || 'CASH',
          );
          const treasuryAcc = acc(trCode);
          await postJournalEntryTx(
            {
              rid,
              entryDate: String(ex.expense_date || new Date().toISOString()).slice(0, 10),
              journalCode: 'TR',
              reference: String(ex.reference || ex.category || 'REG-DEP').slice(0, 40),
              description: `Règlement charge : ${String(ex.description || ex.category)}`,
              sourceType: 'EXPENSE_SETTLEMENT',
              sourceId: id,
              createdByUserId: auth.userId,
              lines: [
                {
                  accountId: acc('401').id,
                  label: `Apurement charge · ${String(ex.description || ex.category)}`,
                  debitXof: amount,
                  creditXof: 0,
                },
                {
                  accountId: treasuryAcc.id,
                  label: `Règlement ${treasuryAcc.label}`,
                  debitXof: 0,
                  creditXof: amount,
                },
              ],
            },
            trx,
            byId,
          );
          postedKeys.add(`EXPENSE_SETTLEMENT::${id}`);
          createdCount += 1;
        }
      }
    }

    // 5. Received Purchase Orders (Purchases journal AC)
    const purchaseOrders = (await trx('purchase_orders')
      .select('id', 'po_number', 'supplier_name', 'total_cost_xof', 'received_at', 'created_at')
      .where({ restaurant_id: rid, status: 'RECEIVED' })
      .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const po of purchaseOrders) {
      const id = String(po.id);
      const amount = Math.max(0, Math.round(Number(po.total_cost_xof || 0)));
      if (amount <= 0 || postedKeys.has(`PURCHASE_ORDER::${id}`)) continue;

      const entryDate = String(po.received_at || po.created_at).slice(0, 10);
      await postJournalEntryTx(
        {
          rid,
          entryDate,
          journalCode: 'AC',
          reference: String(po.po_number),
          description: `Achat fournisseur ${String(po.supplier_name)} (${String(po.po_number)})`,
          sourceType: 'PURCHASE_ORDER',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            {
              accountId: acc('601').id,
              label: `Approvisionnement ${String(po.po_number)}`,
              debitXof: amount,
              creditXof: 0,
            },
            {
              accountId: acc('401').id,
              label: `Fournisseur ${String(po.supplier_name)}`,
              debitXof: 0,
              creditXof: amount,
            },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`PURCHASE_ORDER::${id}`);
      createdCount += 1;
    }

    // 6. Supplier Payments (401 -> 5xx)
    const supplierPayments = (await trx('supplier_payments')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('paid_at', 'asc')) as Array<Record<string, unknown>>;
    for (const sp of supplierPayments) {
      const id = String(sp.id);
      const amount = Math.max(0, Math.round(Number(sp.amount_xof || 0)));
      if (amount <= 0 || postedKeys.has(`SUPPLIER_PAYMENT::${id}`)) continue;
      const trCode = await resolveTreasurySyscohadaCode(trx, rid, sp.treasury_account_id, sp.payment_method);
      const treasuryAcc = acc(trCode);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(sp.paid_at || sp.created_at).slice(0, 10),
          journalCode: 'TR',
          reference: String(sp.reference || 'REG-FOURN').slice(0, 80),
          description: `Règlement fournisseur · ${String(sp.supplier_name)}`,
          sourceType: 'SUPPLIER_PAYMENT',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            { accountId: acc('401').id, label: `Apurement dette ${String(sp.supplier_name)}`, debitXof: amount, creditXof: 0 },
            { accountId: treasuryAcc.id, label: `Sortie ${treasuryAcc.label}`, debitXof: 0, creditXof: amount },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`SUPPLIER_PAYMENT::${id}`);
      createdCount += 1;
    }

    // 7. Paid Payroll Entries (661 -> 5xx)
    const payrolls = (await trx('payroll_entries')
      .select('*')
      .where({ restaurant_id: rid, status: 'PAID' })
      .orderBy('paid_at', 'asc')) as Array<Record<string, unknown>>;
    for (const py of payrolls) {
      const id = String(py.id);
      const amount = Math.max(0, Math.round(Number(py.net_amount_xof || 0)));
      if (amount <= 0 || postedKeys.has(`PAYROLL::${id}`)) continue;
      const trCode = await resolveTreasurySyscohadaCode(trx, rid, py.treasury_account_id, py.payment_method);
      const treasuryAcc = acc(trCode);
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(py.paid_at || py.updated_at || py.created_at).slice(0, 10),
          journalCode: 'TR',
          reference: `PAIE-${String(py.period_month)}`,
          description: `Paiement salaire ${String(py.staff_name)} (${String(py.period_month)})`,
          sourceType: 'PAYROLL',
          sourceId: id,
          createdByUserId: auth.userId,
          lines: [
            { accountId: acc('661').id, label: `Rémunération ${String(py.staff_name)}`, debitXof: amount, creditXof: 0 },
            { accountId: treasuryAcc.id, label: `Décaissement paie (${treasuryAcc.label})`, debitXof: 0, creditXof: amount },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`PAYROLL::${id}`);
      createdCount += 1;
    }

    // 8. Customer Credit Transactions (Ardoises)
    const creditTxs = (await trx('customer_credit_transactions as t')
      .leftJoin('customers as c', 'c.id', 't.customer_id')
      .select('t.*', 'c.full_name as customer_name')
      .where('t.restaurant_id', rid)
      .orderBy('t.created_at', 'asc')) as Array<Record<string, unknown>>;
    const lastCreditBalanceByCustomer = new Map<string, number>();
    for (const txRow of creditTxs) {
      const id = String(txRow.id);
      const custId = String(txRow.customer_id);
      const prevBal = lastCreditBalanceByCustomer.get(custId) ?? 0;
      const afterBal = Number(txRow.balance_after_xof ?? prevBal);
      lastCreditBalanceByCustomer.set(custId, afterBal);

      const amount = Math.max(0, Math.round(Number(txRow.amount_xof || 0)));
      if (amount <= 0 || postedKeys.has(`CUSTOMER_CREDIT_TX::${id}`)) continue;
      const cName = String(txRow.customer_name || 'Client');
      if (txRow.tx_type === 'REPAYMENT') {
        const trCode = await resolveTreasurySyscohadaCode(trx, rid, txRow.treasury_account_id, txRow.payment_method);
        const treasuryAcc = acc(trCode);
        await postJournalEntryTx(
          {
            rid,
            entryDate: String(txRow.created_at).slice(0, 10),
            journalCode: 'TR',
            reference: String(txRow.reference || 'REG-ARDOISE').slice(0, 80),
            description: `Remboursement ardoise client · ${cName}`,
            sourceType: 'CUSTOMER_CREDIT_TX',
            sourceId: id,
            createdByUserId: auth.userId,
            lines: [
              { accountId: treasuryAcc.id, label: `Encaissement ardoise ${cName}`, debitXof: amount, creditXof: 0 },
              { accountId: acc('411').id, label: `Apurement créance ${cName}`, debitXof: 0, creditXof: amount },
            ],
          },
          trx,
          byId,
        );
        postedKeys.add(`CUSTOMER_CREDIT_TX::${id}`);
        createdCount += 1;
      } else if (txRow.tx_type === 'CHARGE' && !txRow.order_id) {
        await postJournalEntryTx(
          {
            rid,
            entryDate: String(txRow.created_at).slice(0, 10),
            journalCode: 'VE',
            reference: String(txRow.reference || 'ARDOISE').slice(0, 80),
            description: `Crédit client / Ardoise · ${cName}`,
            sourceType: 'CUSTOMER_CREDIT_TX',
            sourceId: id,
            createdByUserId: auth.userId,
            lines: [
              { accountId: acc('411').id, label: `Créance ${cName}`, debitXof: amount, creditXof: 0 },
              { accountId: acc('701').id, label: `Consommation à crédit · ${cName}`, debitXof: 0, creditXof: amount },
            ],
          },
          trx,
          byId,
        );
        postedKeys.add(`CUSTOMER_CREDIT_TX::${id}`);
        createdCount += 1;
      } else if (txRow.tx_type === 'ADJUSTMENT') {
        const isDecrease = afterBal < prevBal;
        await postJournalEntryTx(
          {
            rid,
            entryDate: String(txRow.created_at).slice(0, 10),
            journalCode: 'OD',
            reference: String(txRow.reference || 'AJUST-ARDOISE').slice(0, 80),
            description: `Ajustement ardoise (${isDecrease ? 'remise/réduction' : 'majoration'}) · ${cName}`,
            sourceType: 'CUSTOMER_CREDIT_TX',
            sourceId: id,
            createdByUserId: auth.userId,
            lines: isDecrease
              ? [
                  { accountId: acc('701').id, label: `Réduction créance ${cName}`, debitXof: amount, creditXof: 0 },
                  { accountId: acc('411').id, label: `Ajustement ardoise ${cName}`, debitXof: 0, creditXof: amount },
                ]
              : [
                  { accountId: acc('411').id, label: `Ajustement créance ${cName}`, debitXof: amount, creditXof: 0 },
                  { accountId: acc('701').id, label: `Régularisation ardoise ${cName}`, debitXof: 0, creditXof: amount },
                ],
          },
          trx,
          byId,
        );
        postedKeys.add(`CUSTOMER_CREDIT_TX::${id}`);
        createdCount += 1;
      }
    }

    // 9. Treasury Transfers
    const transferRows = (await trx('treasury_movements as m')
      .join('treasury_accounts as a', 'a.id', 'm.treasury_account_id')
      .select('m.transfer_pair_id', 'm.direction', 'm.amount_xof', 'm.label', 'm.reference', 'm.movement_date', 'a.syscohada_code', 'a.label as acc_label')
      .where({ 'm.restaurant_id': rid, 'm.source_type': 'TRANSFER' })
      .whereNotNull('m.transfer_pair_id')) as Array<Record<string, unknown>>;
    const byPair = new Map<string, Array<Record<string, unknown>>>();
    for (const r of transferRows) {
      const pid = String(r.transfer_pair_id);
      const list = byPair.get(pid) || [];
      list.push(r);
      byPair.set(pid, list);
    }
    for (const [pairId, legs] of byPair.entries()) {
      if (postedKeys.has(`TREASURY_TRANSFER::${pairId}`)) continue;
      const outLeg = legs.find((l) => l.direction === 'OUT');
      const inLeg = legs.find((l) => l.direction === 'IN');
      if (!outLeg || !inLeg) continue;
      const amount = Math.max(0, Math.round(Number(inLeg.amount_xof || 0)));
      if (amount <= 0) continue;
      const srcAcc = acc(String(outLeg.syscohada_code || '571'));
      const destAcc = acc(String(inLeg.syscohada_code || '521'));
      await postJournalEntryTx(
        {
          rid,
          entryDate: String(inLeg.movement_date || new Date().toISOString()).slice(0, 10),
          journalCode: 'TR',
          reference: String(inLeg.reference || 'VIR-INT').slice(0, 80),
          description: String(inLeg.label || `Virement interne ${srcAcc.code} -> ${destAcc.code}`),
          sourceType: 'TREASURY_TRANSFER',
          sourceId: pairId,
          createdByUserId: auth.userId,
          lines: [
            { accountId: destAcc.id, label: `Entrée ${String(inLeg.acc_label)}`, debitXof: amount, creditXof: 0 },
            { accountId: srcAcc.id, label: `Sortie ${String(outLeg.acc_label)}`, debitXof: 0, creditXof: amount },
          ],
        },
        trx,
        byId,
      );
      postedKeys.add(`TREASURY_TRANSFER::${pairId}`);
      createdCount += 1;
    }

    // 10. B2B Invoices (docType = 'INVOICE')
    const b2bInvoices = (await trx('b2b_invoices')
      .select(
        'id',
        'invoice_number',
        'client_name',
        'client_company',
        'subtotal_ht_xof',
        'tax_xof',
        'total_ttc_xof',
        'status',
        'created_at',
      )
      .where({ restaurant_id: rid, doc_type: 'INVOICE' })
      .whereNot('status', 'CANCELLED')
      .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

    for (const b2b of b2bInvoices) {
      const id = String(b2b.id);
      const total = Math.max(0, Math.round(Number(b2b.total_ttc_xof || 0)));
      const ht = Math.max(0, Math.round(Number(b2b.subtotal_ht_xof || 0)));
      const tax = Math.max(0, total - ht);
      const entryDate = String(b2b.created_at).slice(0, 10);
      const label = String(b2b.client_company || b2b.client_name || 'Client B2B');

      if (total > 0 && !postedKeys.has(`B2B_INVOICE::${id}`)) {
        const creditLines: InternalLineInput[] = [];
        if (ht > 0) {
          creditLines.push({
            accountId: acc('706').id,
            label: `Facturation B2B ${String(b2b.invoice_number)}`,
            debitXof: 0,
            creditXof: ht,
          });
        }
        if (tax > 0) {
          creditLines.push({
            accountId: acc('4431').id,
            label: `TVA facturée B2B ${String(b2b.invoice_number)}`,
            debitXof: 0,
            creditXof: tax,
          });
        }
        if (creditLines.length > 0) {
          await postJournalEntryTx(
            {
              rid,
              entryDate,
              journalCode: 'VE',
              reference: String(b2b.invoice_number),
              description: `Facture B2B ${String(b2b.invoice_number)} · ${label}`,
              sourceType: 'B2B_INVOICE',
              sourceId: id,
              createdByUserId: auth.userId,
              lines: [
                {
                  accountId: acc('411').id,
                  label,
                  debitXof: total,
                  creditXof: 0,
                },
                ...creditLines,
              ],
            },
            trx,
            byId,
          );
          postedKeys.add(`B2B_INVOICE::${id}`);
          createdCount += 1;
        }
      }

      if (b2b.status === 'PAID' && total > 0 && !postedKeys.has(`B2B_PAYMENT::${id}`)) {
        await postJournalEntryTx(
          {
            rid,
            entryDate,
            journalCode: 'TR',
            reference: String(b2b.invoice_number),
            description: `Règlement B2B ${String(b2b.invoice_number)} · ${label}`,
            sourceType: 'B2B_PAYMENT',
            sourceId: id,
            createdByUserId: auth.userId,
            lines: [
              {
                accountId: acc('521').id,
                label: `Encaissement banque B2B (${String(b2b.invoice_number)})`,
                debitXof: total,
                creditXof: 0,
              },
              {
                accountId: acc('411').id,
                label: `Solde client ${label}`,
                debitXof: 0,
                creditXof: total,
              },
            ],
          },
          trx,
          byId,
        );
        postedKeys.add(`B2B_PAYMENT::${id}`);
        createdCount += 1;
      }
    }

    if (createdCount > 0) {
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'ACCOUNTING_SYNCED',
        targetType: 'ACCOUNTING',
        targetId: rid,
        details: `${createdCount} écriture(s) comptable(s) générée(s).`,
      });
    }

    return { postedCount: createdCount };
  });
}

export async function getAccountingWorkspace(
  rid: string,
  query?: {
    startDate?: unknown;
    endDate?: unknown;
    journalCode?: unknown;
    accountId?: unknown;
  },
) {
  assertTenantId(rid);
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);
  const journalFilter =
    typeof query?.journalCode === 'string' &&
    ['VE', 'AC', 'TR', 'OD', 'AN'].includes(query.journalCode.trim().toUpperCase())
      ? (query.journalCode.trim().toUpperCase() as AccountingJournalCode)
      : undefined;

  const conn = getKnex();
  const accounts = await ensureDefaultChartOfAccounts(rid, conn);
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const entriesQb = conn('accounting_entries')
    .select('*')
    .where('restaurant_id', rid);
  if (startDate) entriesQb.andWhere('entry_date', '>=', startDate);
  if (endDate) entriesQb.andWhere('entry_date', '<=', endDate);
  if (journalFilter) entriesQb.andWhere('journal_code', journalFilter);

  const entryRows = (await entriesQb
    .orderBy('entry_date', 'desc')
    .orderBy('created_at', 'desc')
    .limit(400)) as Array<Record<string, unknown>>;

  const entryIds = entryRows.map((e) => String(e.id));
  const linesByEntry = new Map<string, AccountingEntryLine[]>();
  if (entryIds.length > 0) {
    const lineRows = (await conn('accounting_entry_lines')
      .select('*')
      .where('restaurant_id', rid)
      .whereIn('entry_id', entryIds)
      .orderBy('line_order', 'asc')) as Array<Record<string, unknown>>;
    for (const ln of lineRows) {
      const eid = String(ln.entry_id);
      const bucket = linesByEntry.get(eid) || [];
      bucket.push({
        id: String(ln.id),
        entryId: eid,
        accountId: String(ln.account_id),
        accountCode: String(ln.account_code),
        accountLabel: String(ln.account_label),
        label: String(ln.label || ''),
        debitXof: Number(ln.debit_xof || 0),
        creditXof: Number(ln.credit_xof || 0),
        lineOrder: Number(ln.line_order || 0),
      });
      linesByEntry.set(eid, bucket);
    }
  }

  const entries: AccountingEntry[] = entryRows.map((e) => ({
    id: String(e.id),
    restaurantId: String(e.restaurant_id),
    entryNumber: String(e.entry_number),
    entryDate: String(e.entry_date),
    journalCode: String(e.journal_code) as AccountingJournalCode,
    reference: String(e.reference || ''),
    description: String(e.description),
    sourceType: String(e.source_type || 'MANUAL'),
    sourceId: e.source_id ? String(e.source_id) : null,
    status: e.status === 'REVERSED' ? 'REVERSED' : 'POSTED',
    reversedEntryId: e.reversed_entry_id ? String(e.reversed_entry_id) : null,
    totalDebitXof: Number(e.total_debit_xof || 0),
    totalCreditXof: Number(e.total_credit_xof || 0),
    createdAt: String(e.created_at),
    lines: linesByEntry.get(String(e.id)) || [],
  }));

  // Aggregate all period lines (regardless of journal filter) for Trial Balance & Statements
  const aggQb = conn('accounting_entry_lines as l')
    .join('accounting_entries as e', 'e.id', 'l.entry_id')
    .select(
      'l.account_id as accountId',
      conn.raw('COALESCE(SUM(l.debit_xof), 0) as debitTotal'),
      conn.raw('COALESCE(SUM(l.credit_xof), 0) as creditTotal'),
    )
    .where('l.restaurant_id', rid);
  if (startDate) aggQb.andWhere('e.entry_date', '>=', startDate);
  if (endDate) aggQb.andWhere('e.entry_date', '<=', endDate);

  const aggRows = (await aggQb.groupBy('l.account_id')) as Array<{
    accountId: string;
    debitTotal: number | string;
    creditTotal: number | string;
  }>;

  const totalsByAccountId = new Map<string, { debit: number; credit: number }>();
  for (const r of aggRows) {
    totalsByAccountId.set(String(r.accountId), {
      debit: Number(r.debitTotal || 0),
      credit: Number(r.creditTotal || 0),
    });
  }

  const trialBalance: AccountingTrialBalanceRow[] = [];
  for (const acc of accounts) {
    const mv = totalsByAccountId.get(acc.id);
    const debitTotalXof = mv?.debit || 0;
    const creditTotalXof = mv?.credit || 0;
    if (debitTotalXof === 0 && creditTotalXof === 0) continue;
    const net = debitTotalXof - creditTotalXof;
    trialBalance.push({
      accountId: acc.id,
      code: acc.code,
      label: acc.label,
      accountClass: acc.accountClass,
      category: acc.category,
      normalSide: acc.normalSide,
      debitTotalXof,
      creditTotalXof,
      debitBalanceXof: net > 0 ? net : 0,
      creditBalanceXof: net < 0 ? -net : 0,
    });
  }

  // Grand Livre (General Ledger)
  const requestedAccountId =
    typeof query?.accountId === 'string' && accountById.has(query.accountId)
      ? query.accountId
      : trialBalance[0]?.accountId || accounts[0]?.id || '';

  let ledger: AccountingLedgerMovement[] = [];
  if (requestedAccountId && accountById.has(requestedAccountId)) {
    const selectedAcc = accountById.get(requestedAccountId)!;
    const ledgerQb = conn('accounting_entry_lines as l')
      .join('accounting_entries as e', 'e.id', 'l.entry_id')
      .select(
        'e.id as entryId',
        'e.entry_number as entryNumber',
        'e.entry_date as entryDate',
        'e.journal_code as journalCode',
        'e.reference',
        'e.description',
        'e.status',
        'l.label as lineLabel',
        'l.debit_xof as debitXof',
        'l.credit_xof as creditXof',
      )
      .where({
        'l.restaurant_id': rid,
        'l.account_id': requestedAccountId,
      });
    if (startDate) ledgerQb.andWhere('e.entry_date', '>=', startDate);
    if (endDate) ledgerQb.andWhere('e.entry_date', '<=', endDate);

    const ledgerRows = (await ledgerQb
      .orderBy('e.entry_date', 'asc')
      .orderBy('e.created_at', 'asc')
      .orderBy('l.line_order', 'asc')) as Array<Record<string, unknown>>;

    let running = 0;
    ledger = ledgerRows.map((row) => {
      const debitXof = Number(row.debitXof || 0);
      const creditXof = Number(row.creditXof || 0);
      running +=
        selectedAcc.normalSide === 'DEBIT'
          ? debitXof - creditXof
          : creditXof - debitXof;
      return {
        entryId: String(row.entryId),
        entryNumber: String(row.entryNumber),
        entryDate: String(row.entryDate),
        journalCode: String(row.journalCode) as AccountingJournalCode,
        reference: String(row.reference || ''),
        description: String(row.description),
        lineLabel: String(row.lineLabel || ''),
        debitXof,
        creditXof,
        runningBalanceXof: running,
        status: String(row.status),
      };
    });
  }

  // Compte de Résultat & TVA & Trésorerie
  const revenues = trialBalance
    .filter((r) => r.accountClass === 7)
    .map((r) => ({
      code: r.code,
      label: r.label,
      amountXof: r.creditTotalXof - r.debitTotalXof,
    }));
  const expenses = trialBalance
    .filter((r) => r.accountClass === 6)
    .map((r) => ({
      code: r.code,
      label: r.label,
      amountXof: r.debitTotalXof - r.creditTotalXof,
    }));

  const totalRevenueXof = revenues.reduce((s, r) => s + r.amountXof, 0);
  const totalExpenseXof = expenses.reduce((s, r) => s + r.amountXof, 0);
  const vatCollectedRow = trialBalance.find((r) => r.code === '4431');
  const vatDeductibleRow = trialBalance.find((r) => r.code === '4452');
  const vatCollectedXof = vatCollectedRow
    ? vatCollectedRow.creditTotalXof - vatCollectedRow.debitTotalXof
    : 0;
  const vatDeductibleXof = vatDeductibleRow
    ? vatDeductibleRow.debitTotalXof - vatDeductibleRow.creditTotalXof
    : 0;
  const vatPayableXof = vatCollectedXof - vatDeductibleXof;

  const treasuryBalances = accounts
    .filter((a) => a.accountClass === 5)
    .map((a) => {
      const mv = totalsByAccountId.get(a.id);
      return {
        code: a.code,
        label: a.label,
        balanceXof: (mv?.debit || 0) - (mv?.credit || 0),
      };
    });

  const incomeStatement: AccountingIncomeStatement = {
    period: {
      startDate: startDate || null,
      endDate: endDate || null,
    },
    revenues,
    expenses,
    totalRevenueXof,
    totalExpenseXof,
    netResultXof: totalRevenueXof - totalExpenseXof,
    vatCollectedXof,
    vatDeductibleXof,
    vatPayableXof,
    treasuryBalances,
  };

  return {
    accounts,
    entries,
    trialBalance,
    selectedAccountId: requestedAccountId,
    ledger,
    incomeStatement,
  };
}

export async function createAccountingAccount(
  auth: AuthContext,
  body: Record<string, unknown>,
): Promise<AccountingAccount> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!/^\d{3,8}$/.test(code)) {
    throw new AppError(400, 'Le code compte SYSCOHADA doit comporter 3 à 8 chiffres.');
  }
  if (label.length < 2) {
    throw new AppError(400, 'Libellé du compte requis (min. 2 caractères).');
  }
  const accountClass = Number(code[0]);
  if (accountClass < 1 || accountClass > 8) {
    throw new AppError(400, 'Classe comptable SYSCOHADA invalide (1 à 8).');
  }
  const defaults = inferCategoryAndSide(accountClass);
  const category = (
    ['ASSET', 'LIABILITY', 'EQUITY', 'EXPENSE', 'REVENUE'].includes(String(body.category))
      ? String(body.category)
      : defaults.category
  ) as AccountingCategory;
  const normalSide =
    body.normalSide === 'CREDIT' || body.normalSide === 'DEBIT'
      ? body.normalSide
      : defaults.normalSide;

  return withTransaction(async (trx) => {
    await ensureDefaultChartOfAccounts(rid, trx);
    const dup = await trx('accounting_accounts')
      .select('id')
      .where({ restaurant_id: rid, code })
      .first();
    if (dup) {
      throw new AppError(409, `Le compte ${code} existe déjà dans le plan comptable.`);
    }
    const id = generateId('acc');
    const now = new Date().toISOString();
    await trx('accounting_accounts').insert({
      id,
      restaurant_id: rid,
      code,
      label: label.slice(0, 140),
      account_class: accountClass,
      category,
      normal_side: normalSide,
      is_system: 0,
      active: 1,
      created_at: now,
    });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'ACCOUNTING_ACCOUNT_CREATED',
      targetType: 'ACCOUNTING_ACCOUNT',
      targetId: id,
      details: `${code} - ${label}`,
    });
    const row = (await trx('accounting_accounts')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return mapAccountRow(row);
  });
}

export async function toggleAccountingAccountActive(
  auth: AuthContext,
  accountId: string,
  active: boolean,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const existing = (await trx('accounting_accounts')
      .select('*')
      .where({ id: accountId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Compte comptable introuvable.');
    await trx('accounting_accounts')
      .where({ id: accountId, restaurant_id: rid })
      .update({ active: active ? 1 : 0 });
    return mapAccountRow({ ...existing, active: active ? 1 : 0 });
  });
}

export async function createAccountingEntry(
  auth: AuthContext,
  body: Record<string, unknown>,
): Promise<AccountingEntry> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  const entryDate =
    typeof body.entryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entryDate.trim())
      ? body.entryDate.trim()
      : new Date().toISOString().slice(0, 10);
  const journalCode = (
    ['VE', 'AC', 'TR', 'OD', 'AN'].includes(String(body.journalCode))
      ? String(body.journalCode)
      : 'OD'
  ) as AccountingJournalCode;
  const description =
    typeof body.description === 'string' && body.description.trim()
      ? body.description.trim()
      : '';
  if (description.length < 2) {
    throw new AppError(400, 'Libellé de l’écriture comptable requis.');
  }
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const rawLines = Array.isArray(body.lines) ? body.lines : [];

  return withTransaction(async (trx) => {
    const entry = await postJournalEntryTx(
      {
        rid,
        entryDate,
        journalCode,
        reference,
        description,
        sourceType: 'MANUAL',
        sourceId: null,
        createdByUserId: auth.userId,
        lines: rawLines.map((ln) => {
          const r = ln as Record<string, unknown>;
          return {
            accountId: String(r.accountId || ''),
            label: typeof r.label === 'string' ? r.label : undefined,
            debitXof: Number(r.debitXof || 0),
            creditXof: Number(r.creditXof || 0),
          };
        }),
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'ACCOUNTING_ENTRY_POSTED',
      targetType: 'ACCOUNTING_ENTRY',
      targetId: entry.id,
      details: `${entry.entryNumber} (${entry.journalCode}) · ${entry.totalDebitXof} FCFA`,
    });

    return entry;
  });
}

export async function reverseAccountingEntry(
  auth: AuthContext,
  entryId: string,
): Promise<AccountingEntry> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  return withTransaction(async (trx) => {
    const original = (await trx('accounting_entries')
      .select('*')
      .where({ id: entryId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!original) {
      throw new AppError(404, 'Écriture comptable introuvable.');
    }
    if (original.status === 'REVERSED') {
      throw new AppError(409, 'Cette écriture a déjà fait l’objet d’une contre-passation.');
    }

    const origLines = (await trx('accounting_entry_lines')
      .select('*')
      .where({ entry_id: entryId, restaurant_id: rid })
      .orderBy('line_order', 'asc')) as Array<Record<string, unknown>>;

    if (origLines.length < 2) {
      throw new AppError(400, 'Écriture source incomplète pour contre-passation.');
    }

    const today = new Date().toISOString().slice(0, 10);
    const reversal = await postJournalEntryTx(
      {
        rid,
        entryDate: today,
        journalCode: 'OD',
        reference: String(original.entry_number),
        description: `Contre-passation de ${String(original.entry_number)} · ${String(original.description)}`,
        sourceType: 'REVERSAL',
        sourceId: entryId,
        createdByUserId: auth.userId,
        lines: origLines.map((ln) => ({
          accountId: String(ln.account_id),
          label: `Extourne : ${String(ln.label || '')}`,
          debitXof: Number(ln.credit_xof || 0),
          creditXof: Number(ln.debit_xof || 0),
        })),
      },
      trx,
    );

    await trx('accounting_entries')
      .where({ id: entryId, restaurant_id: rid })
      .update({
        status: 'REVERSED',
        reversed_entry_id: reversal.id,
      });

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'ACCOUNTING_ENTRY_REVERSED',
      targetType: 'ACCOUNTING_ENTRY',
      targetId: entryId,
      details: `${String(original.entry_number)} -> ${reversal.entryNumber}`,
    });

    return reversal;
  });
}

export async function exportAccountingCsv(
  rid: string,
  query?: { startDate?: unknown; endDate?: unknown; journalCode?: unknown },
): Promise<string> {
  const workspace = await getAccountingWorkspace(rid, query);
  const header =
    'Journal,Numero_Piece,Date_Ecriture,Compte,Libelle_Compte,Reference,Libelle_Ligne,Debit_FCFA,Credit_FCFA,Statut';
  const rows: string[] = [header];
  for (const entry of workspace.entries) {
    for (const ln of entry.lines) {
      rows.push(
        [
          escapeCsvCell(entry.journalCode),
          escapeCsvCell(entry.entryNumber),
          escapeCsvCell(entry.entryDate),
          escapeCsvCell(ln.accountCode),
          escapeCsvCell(ln.accountLabel),
          escapeCsvCell(entry.reference),
          escapeCsvCell(ln.label),
          ln.debitXof,
          ln.creditXof,
          escapeCsvCell(entry.status),
        ].join(','),
      );
    }
  }
  return `\uFEFF${rows.join('\n')}`;
}

export {
  createAccountingArchive,
  exportAccountingArchiveJson,
  listAccountingArchives,
  verifyAccountingArchive,
} from './accountingArchiveService.ts';

