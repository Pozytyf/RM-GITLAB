import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import { getDbClientType } from '../knex.ts';
import { AppError } from '../services/errors.ts';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';
import type {
  B2bInvoice,
  CashRegisterSession,
  CustomerReview,
  InventoryCount,
  MenuCombo,
  PaymentMethod,
  Promotion,
  RegisterDailySummary,
  RegisterGlobalSummary,
  RevenueCalendarDay,
  RevenueCalendarDayPayment,
  RevenueCalendarResponse,
  StaffShift,
  StaffTimeClock,
  TableCall,
} from '../../types/index.ts';
import { mapPromotionRow } from '../services/pricingEngine.ts';

export class OperationsRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'restaurants', tenantColumn: 'restaurant_id' });
  }

  // ── 1. Combos / Formules ─────────────────────────────────────────────────
  async findCombos(
    rid: string,
    onlyActive = false,
    trx?: Knex | Knex.Transaction,
  ): Promise<MenuCombo[]> {
    const qb = this.kx(trx)('menu_combos')
      .select('*')
      .where('restaurant_id', rid);
    if (onlyActive) {
      qb.andWhere('active', 1);
    }
    const rows = (await qb
      .orderBy('is_daily_special', 'desc')
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      name: String(r.name),
      description: String(r.description || ''),
      basePriceXof: Number(r.base_price_xof || r.price_xof || 0),
      discountPercent: Number(r.discount_percent || 0),
      priceXof: Number(r.price_xof),
      imageUrl: r.image_url ? String(r.image_url) : null,
      isDailySpecial: Boolean(r.is_daily_special),
      active: Boolean(r.active),
      items: JSON.parse(String(r.items_json || '[]')),
      createdAt: String(r.created_at),
    }));
  }

  async findComboById(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<MenuCombo | null> {
    const r = (await this.kx(trx)('menu_combos')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      name: String(r.name),
      description: String(r.description || ''),
      basePriceXof: Number(r.base_price_xof || r.price_xof || 0),
      discountPercent: Number(r.discount_percent || 0),
      priceXof: Number(r.price_xof),
      imageUrl: r.image_url ? String(r.image_url) : null,
      isDailySpecial: Boolean(r.is_daily_special),
      active: Boolean(r.active),
      items: JSON.parse(String(r.items_json || '[]')),
      createdAt: String(r.created_at),
    };
  }

  async createCombo(
    params: {
      rid: string;
      name: string;
      description: string;
      basePriceXof?: number;
      discountPercent?: number;
      priceXof: number;
      imageUrl: string | null;
      isDailySpecial: boolean;
      active?: boolean;
      items: Array<{
        label: string;
        quantity: number;
        menuItemId?: string;
        unitPriceXof?: number;
      }>;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const id = generateId('cmb');
    await this.kx(trx)('menu_combos').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      description: params.description,
      base_price_xof: Math.max(0, Math.round(Number(params.basePriceXof ?? params.priceXof))),
      discount_percent: Math.min(20, Math.max(0, Number(params.discountPercent ?? 0))),
      price_xof: params.priceXof,
      image_url: params.imageUrl,
      is_daily_special: params.isDailySpecial ? 1 : 0,
      items_json: JSON.stringify(params.items),
      active: params.active === false ? 0 : 1,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async updateCombo(
    id: string,
    rid: string,
    updates: {
      name?: string;
      description?: string;
      basePriceXof?: number;
      discountPercent?: number;
      priceXof?: number;
      imageUrl?: string | null;
      isDailySpecial?: boolean;
      active?: boolean;
      items?: Array<{
        label: string;
        quantity: number;
        menuItemId?: string;
        unitPriceXof?: number;
      }>;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.description !== undefined) patch.description = updates.description;
    if (updates.basePriceXof !== undefined) {
      patch.base_price_xof = Math.max(0, Math.round(updates.basePriceXof));
    }
    if (updates.discountPercent !== undefined) {
      patch.discount_percent = Math.min(20, Math.max(0, Number(updates.discountPercent)));
    }
    if (updates.priceXof !== undefined) patch.price_xof = updates.priceXof;
    if (updates.imageUrl !== undefined) patch.image_url = updates.imageUrl;
    if (typeof updates.isDailySpecial === 'boolean') {
      patch.is_daily_special = updates.isDailySpecial ? 1 : 0;
    }
    if (typeof updates.active === 'boolean') {
      patch.active = updates.active ? 1 : 0;
    }
    if (updates.items !== undefined) {
      patch.items_json = JSON.stringify(updates.items);
    }
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('menu_combos')
        .where({ id, restaurant_id: rid })
        .update(patch);
    }
  }

  async deleteCombo(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('menu_combos').where({ id, restaurant_id: rid }).del(),
    );
  }

  // ── 2. Promotions & Happy Hour ───────────────────────────────────────────
  async findPromotions(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<Promotion[]> {
    const rows = (await this.kx(trx)('promotions')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    return rows.map(mapPromotionRow);
  }

  async createPromotion(
    params: {
      rid: string;
      name: string;
      code: string | null;
      promoType: 'HAPPY_HOUR' | 'PROMO_CODE';
      discountType: 'PERCENT' | 'FIXED_XOF';
      discountValue: number;
      minOrderXof: number;
      days: number[];
      startTime: string;
      endTime: string;
      categoryId: string | null;
      maxUses: number | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const id = generateId('prm');
    await this.kx(trx)('promotions').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      code: params.code,
      promo_type: params.promoType,
      discount_type: params.discountType,
      discount_value: params.discountValue,
      min_order_xof: params.minOrderXof,
      days_json: JSON.stringify(params.days),
      start_time: params.startTime,
      end_time: params.endTime,
      category_id: params.categoryId,
      max_uses: params.maxUses,
      uses_count: 0,
      active: 1,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async updatePromotion(
    id: string,
    rid: string,
    updates: {
      name?: string;
      code?: string | null;
      active?: boolean;
      discountType?: 'PERCENT' | 'FIXED_XOF';
      discountValue?: number;
      minOrderXof?: number;
      days?: number[];
      startTime?: string;
      endTime?: string;
      categoryId?: string | null;
      maxUses?: number | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.code !== undefined) patch.code = updates.code;
    if (typeof updates.active === 'boolean') patch.active = updates.active ? 1 : 0;
    if (updates.discountType !== undefined) patch.discount_type = updates.discountType;
    if (updates.discountValue !== undefined) patch.discount_value = updates.discountValue;
    if (updates.minOrderXof !== undefined) patch.min_order_xof = updates.minOrderXof;
    if (updates.days !== undefined) patch.days_json = JSON.stringify(updates.days);
    if (updates.startTime !== undefined) patch.start_time = updates.startTime;
    if (updates.endTime !== undefined) patch.end_time = updates.endTime;
    if (updates.categoryId !== undefined) patch.category_id = updates.categoryId;
    if (updates.maxUses !== undefined) patch.max_uses = updates.maxUses;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('promotions')
        .where({ id, restaurant_id: rid })
        .update(patch);
    }
  }

  async deletePromotion(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('promotions').where({ id, restaurant_id: rid }).del(),
    );
  }

  // ── 3. Cash Register & Z-Reports ─────────────────────────────────────────
  private mapRegisterRow(r: Record<string, unknown>): CashRegisterSession {
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      zNumber: String(r.z_number || ''),
      openedByUserId: r.opened_by_user_id ? String(r.opened_by_user_id) : null,
      openedByName: String(r.opened_by_name),
      openingFloatXof: Number(r.opening_float_xof || 0),
      openedAt: String(r.opened_at),
      closedByUserId: r.closed_by_user_id ? String(r.closed_by_user_id) : null,
      closedByName: r.closed_by_name ? String(r.closed_by_name) : null,
      closedAt: r.closed_at ? String(r.closed_at) : null,
      status: r.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
      expectedCashXof: Number(r.expected_cash_xof || 0),
      expectedMobileXof: Number(r.expected_mobile_xof || 0),
      expectedCardXof: Number(r.expected_card_xof || 0),
      countedCashXof: Number(r.counted_cash_xof || 0),
      countedMobileXof: Number(r.counted_mobile_xof || 0),
      countedCardXof: Number(r.counted_card_xof || 0),
      varianceXof: Number(r.variance_xof || 0),
      totalSalesXof: Number(r.total_sales_xof || 0),
      refundsXof: Number(r.refunds_xof || 0),
      ordersCount: Number(r.orders_count || 0),
      notes: String(r.notes || ''),
    };
  }

  async findOpenRegister(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession | null> {
    const conn = this.kx(trx);
    const qb = conn('cash_register_sessions')
      .select('*')
      .where({ restaurant_id: rid, status: 'OPEN' })
      .orderBy('opened_at', 'desc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as Record<string, unknown> | undefined;
    return row ? this.mapRegisterRow(row) : null;
  }

  async findClosedRegisters(
    rid: string,
    limit = 30,
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession[]> {
    const rows = (await this.kx(trx)('cash_register_sessions')
      .select('*')
      .where({ restaurant_id: rid, status: 'CLOSED' })
      .orderBy('closed_at', 'desc')
      .limit(limit)) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRegisterRow(r));
  }

  async computeRegisterLiveTotals(
    rid: string,
    sinceIso: string,
    openingFloatXof: number,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const payRows = (await conn('payments')
      .select(
        'method',
        'status',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COALESCE(SUM(refunded_amount_xof), 0) as refunded_total'),
      )
      .where('restaurant_id', rid)
      .andWhere('created_at', '>=', sinceIso)
      .groupBy('method', 'status')) as Array<{
      method: string;
      status: string;
      total: number | string;
      refunded_total: number | string;
    }>;

    let cashSales = 0;
    let mobileSales = 0;
    let cardSales = 0;
    let cashRefunds = 0;
    let totalRefunds = 0;

    for (const row of payRows) {
      const amt = Number(row.total || 0);
      const refundedAmt = Number(row.refunded_total || 0);
      if (row.status === 'REFUNDED') {
        totalRefunds += amt;
        if (row.method === 'CASH') cashRefunds += amt;
        continue;
      }
      if (row.status !== 'PAID' && row.status !== 'PARTIALLY_REFUNDED') continue;
      if (row.status === 'PARTIALLY_REFUNDED') {
        totalRefunds += refundedAmt;
        if (row.method === 'CASH') cashRefunds += refundedAmt;
      }
      if (row.method === 'CASH') cashSales += amt;
      else if (row.method === 'CARD') cardSales += amt;
      else mobileSales += amt;
    }

    const ordersRow = (await conn('orders')
      .where('restaurant_id', rid)
      .andWhere('created_at', '>=', sinceIso)
      .andWhereNot('status', 'CANCELLED')
      .count<{ c: string | number }>('* as c')
      .first());

    return {
      expectedCashXof: openingFloatXof + cashSales - cashRefunds,
      expectedMobileXof: mobileSales,
      expectedCardXof: cardSales,
      totalSalesXof: cashSales + mobileSales + cardSales,
      refundsXof: totalRefunds,
      ordersCount: Number(ordersRow?.c || 0),
    };
  }

  async computeDailyAndGlobalRevenue(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<{
    dailySummary: RegisterDailySummary;
    globalSummary: RegisterGlobalSummary;
  }> {
    const conn = this.kx(trx);
    const todayDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Abidjan',
    }).format(new Date());

    const dailyPayRows = (await conn('payments')
      .select(
        'method',
        'status',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COALESCE(SUM(refunded_amount_xof), 0) as refunded_total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .whereRaw('substr(created_at, 1, 10) = ?', [todayDate])
      .groupBy('method', 'status')) as Array<{
      method: string;
      status: string;
      total: number | string;
      refunded_total: number | string;
      cnt: number | string;
    }>;

    let dailyCash = 0;
    let dailyMobile = 0;
    let dailyCard = 0;
    let dailyRefunds = 0;
    let dailyPaymentsCount = 0;

    for (const row of dailyPayRows) {
      const amt = Number(row.total || 0);
      const refundedAmt = Number(row.refunded_total || 0);
      if (row.status === 'REFUNDED') {
        dailyRefunds += amt;
        continue;
      }
      if (row.status !== 'PAID' && row.status !== 'PARTIALLY_REFUNDED') continue;
      if (row.status === 'PARTIALLY_REFUNDED') {
        dailyRefunds += refundedAmt;
      }
      dailyPaymentsCount += Number(row.cnt || 0);
      if (row.method === 'CASH') dailyCash += amt;
      else if (row.method === 'CARD') dailyCard += amt;
      else dailyMobile += amt;
    }

    const dailyOrdersRow = (await conn('orders')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as c'),
      )
      .where('restaurant_id', rid)
      .whereRaw('substr(created_at, 1, 10) = ?', [todayDate])
      .andWhereNot('status', 'CANCELLED')
      .first()) as unknown as { sales_xof: number | string; c: number | string };

    const dailyCollected = dailyCash + dailyMobile + dailyCard;

    const globalPayRows = (await conn('payments')
      .select(
        'status',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COALESCE(SUM(refunded_amount_xof), 0) as refunded_total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .groupBy('status')) as Array<{
      status: string;
      total: number | string;
      refunded_total: number | string;
      cnt: number | string;
    }>;

    let globalCollected = 0;
    let globalRefunds = 0;
    let globalPaymentsCount = 0;
    for (const row of globalPayRows) {
      if (row.status === 'PAID' || row.status === 'PARTIALLY_REFUNDED') {
        globalCollected += Number(row.total || 0);
        if (row.status === 'PARTIALLY_REFUNDED') {
          globalRefunds += Number(row.refunded_total || 0);
        }
        globalPaymentsCount += Number(row.cnt || 0);
      } else if (row.status === 'REFUNDED') {
        globalRefunds += Number(row.total || 0);
      }
    }

    const globalOrdersRow = (await conn('orders')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as c'),
      )
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .first()) as unknown as { sales_xof: number | string; c: number | string };

    return {
      dailySummary: {
        date: todayDate,
        collectedXof: dailyCollected,
        refundsXof: dailyRefunds,
        netCollectedXof: dailyCollected - dailyRefunds,
        cashXof: dailyCash,
        mobileXof: dailyMobile,
        cardXof: dailyCard,
        salesXof: Number(dailyOrdersRow?.sales_xof || 0),
        ordersCount: Number(dailyOrdersRow?.c || 0),
        paymentsCount: dailyPaymentsCount,
      },
      globalSummary: {
        collectedXof: globalCollected,
        refundsXof: globalRefunds,
        netCollectedXof: globalCollected - globalRefunds,
        salesXof: Number(globalOrdersRow?.sales_xof || 0),
        ordersCount: Number(globalOrdersRow?.c || 0),
        paymentsCount: globalPaymentsCount,
      },
    };
  }

  async findRevenueCalendarMonth(
    rid: string,
    yearMonth: string,
    selectedDay: string | null = null,
    trx?: Knex | Knex.Transaction,
  ): Promise<RevenueCalendarResponse> {
    const conn = this.kx(trx);

    const payRows = (await conn('payments')
      .select(
        conn.raw('substr(created_at, 1, 10) as day'),
        'method',
        'status',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COALESCE(SUM(refunded_amount_xof), 0) as refunded_total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .whereRaw('substr(created_at, 1, 7) = ?', [yearMonth])
      .groupByRaw('substr(created_at, 1, 10), method, status')) as Array<{
      day: string;
      method: string;
      status: string;
      total: number | string;
      refunded_total: number | string;
      cnt: number | string;
    }>;

    const orderRows = (await conn('orders')
      .select(
        conn.raw('substr(created_at, 1, 10) as day'),
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .whereRaw('substr(created_at, 1, 7) = ?', [yearMonth])
      .groupByRaw('substr(created_at, 1, 10)')) as Array<{
      day: string;
      sales_xof: number | string;
      cnt: number | string;
    }>;

    const byDay = new Map<string, RevenueCalendarDay>();
    const ensureDay = (date: string): RevenueCalendarDay => {
      let existing = byDay.get(date);
      if (!existing) {
        existing = {
          date,
          collectedXof: 0,
          refundsXof: 0,
          netXof: 0,
          cashXof: 0,
          mobileXof: 0,
          cardXof: 0,
          ordersSalesXof: 0,
          ordersCount: 0,
          paymentsCount: 0,
        };
        byDay.set(date, existing);
      }
      return existing;
    };

    for (const row of payRows) {
      const entry = ensureDay(String(row.day));
      const amt = Number(row.total || 0);
      const refundedAmt = Number(row.refunded_total || 0);
      if (row.status === 'REFUNDED') {
        entry.refundsXof += amt;
      } else if (row.status === 'PAID' || row.status === 'PARTIALLY_REFUNDED') {
        entry.collectedXof += amt;
        if (row.status === 'PARTIALLY_REFUNDED') {
          entry.refundsXof += refundedAmt;
        }
        entry.paymentsCount += Number(row.cnt || 0);
        if (row.method === 'CASH') entry.cashXof += amt;
        else if (row.method === 'CARD') entry.cardXof += amt;
        else entry.mobileXof += amt;
      }
    }

    for (const row of orderRows) {
      const entry = ensureDay(String(row.day));
      entry.ordersSalesXof = Number(row.sales_xof || 0);
      entry.ordersCount = Number(row.cnt || 0);
    }

    const days = Array.from(byDay.values())
      .map((d) => ({ ...d, netXof: d.collectedXof - d.refundsXof }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const monthTotalCollectedXof = days.reduce((s, d) => s + d.collectedXof, 0);
    const monthTotalRefundsXof = days.reduce((s, d) => s + d.refundsXof, 0);
    const monthOrdersCount = days.reduce((s, d) => s + d.ordersCount, 0);
    const monthPaymentsCount = days.reduce((s, d) => s + d.paymentsCount, 0);

    let dayPayments: RevenueCalendarDayPayment[] = [];
    if (selectedDay) {
      const rawPayments = (await conn('payments as p')
        .leftJoin('orders as o', function () {
          this.on('o.id', '=', 'p.order_id').andOn(
            'o.restaurant_id',
            '=',
            'p.restaurant_id',
          );
        })
        .leftJoin('dining_tables as dt', function () {
          this.on('dt.id', '=', 'o.table_id').andOn(
            'dt.restaurant_id',
            '=',
            'p.restaurant_id',
          );
        })
        .select(
          'p.id',
          'p.order_id as orderId',
          conn.raw("COALESCE(o.order_number, '—') as \"orderNumber\""),
          conn.raw("COALESCE(o.customer_name, 'Client') as \"customerName\""),
          'dt.label as tableLabel',
          'p.amount_xof as amountXof',
          'p.method',
          'p.status',
          'p.reference',
          'p.created_at as createdAt',
        )
        .where('p.restaurant_id', rid)
        .whereRaw('substr(p.created_at, 1, 10) = ?', [selectedDay])
        .orderBy('p.created_at', 'desc')) as Array<Record<string, unknown>>;

      dayPayments = rawPayments.map((r) => ({
        id: String(r.id),
        orderId: String(r.orderId || ''),
        orderNumber: String(r.orderNumber || '—'),
        customerName: String(r.customerName || 'Client'),
        tableLabel: r.tableLabel ? String(r.tableLabel) : null,
        amountXof: Number(r.amountXof || 0),
        method: String(r.method || 'CASH') as PaymentMethod,
        status: String(r.status || 'PAID') as RevenueCalendarDayPayment['status'],
        reference: String(r.reference || ''),
        createdAt: String(r.createdAt),
      }));
    }

    return {
      month: yearMonth,
      monthTotalCollectedXof,
      monthTotalRefundsXof,
      monthNetXof: monthTotalCollectedXof - monthTotalRefundsXof,
      monthOrdersCount,
      monthPaymentsCount,
      days,
      selectedDay,
      dayPayments,
    };
  }

  async openRegisterSession(
    params: {
      rid: string;
      userId: string;
      userName: string;
      openingFloatXof: number;
      notes: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession> {
    const id = generateId('reg');
    const now = new Date().toISOString();
    await this.kx(trx)('cash_register_sessions').insert({
      id,
      restaurant_id: params.rid,
      z_number: '',
      opened_by_user_id: params.userId,
      opened_by_name: params.userName,
      opening_float_xof: params.openingFloatXof,
      opened_at: now,
      status: 'OPEN',
      notes: params.notes,
    });
    const session = await this.findOpenRegister(params.rid, trx);
    return session!;
  }

  async closeRegisterSession(
    params: {
      id: string;
      rid: string;
      zNumber: string;
      userId: string;
      userName: string;
      expectedCashXof: number;
      expectedMobileXof: number;
      expectedCardXof: number;
      countedCashXof: number;
      countedMobileXof: number;
      countedCardXof: number;
      varianceXof: number;
      totalSalesXof: number;
      refundsXof: number;
      ordersCount: number;
      notes: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const updated = Number(
      await conn('cash_register_sessions')
        .where({ id: params.id, restaurant_id: params.rid, status: 'OPEN' })
        .update({
          status: 'CLOSED',
          z_number: params.zNumber,
          closed_by_user_id: params.userId,
          closed_by_name: params.userName,
          closed_at: now,
          expected_cash_xof: params.expectedCashXof,
          expected_mobile_xof: params.expectedMobileXof,
          expected_card_xof: params.expectedCardXof,
          counted_cash_xof: params.countedCashXof,
          counted_mobile_xof: params.countedMobileXof,
          counted_card_xof: params.countedCardXof,
          variance_xof: params.varianceXof,
          total_sales_xof: params.totalSalesXof,
          refunds_xof: params.refundsXof,
          orders_count: params.ordersCount,
          notes: params.notes,
        }),
    );
    if (updated === 0) {
      throw new AppError(409, 'Cette session de caisse vient déjà d’être clôturée.');
    }
    const row = (await conn('cash_register_sessions')
      .select('*')
      .where({ id: params.id, restaurant_id: params.rid })
      .first()) as Record<string, unknown>;
    return this.mapRegisterRow(row);
  }

  // ── 4. Table Calls (Appeler serveur / Addition) ──────────────────────────
  async findTableCalls(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<TableCall[]> {
    const rows = (await this.kx(trx)('table_calls')
      .select('*')
      .where('restaurant_id', rid)
      .orderByRaw("CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END")
      .orderBy('created_at', 'desc')
      .limit(50)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      tableId: String(r.table_id),
      tableLabel: String(r.table_label),
      callType: r.call_type === 'BILL' ? 'BILL' : 'WAITER',
      note: String(r.note || ''),
      status: r.status === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'PENDING',
      acknowledgedByName: r.acknowledged_by_name ? String(r.acknowledged_by_name) : null,
      acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  async acknowledgeTableCall(
    id: string,
    rid: string,
    userName: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const now = new Date().toISOString();
    return Number(
      await this.kx(trx)('table_calls')
        .where({ id, restaurant_id: rid })
        .update({
          status: 'ACKNOWLEDGED',
          acknowledged_by_name: userName,
          acknowledged_at: now,
        }),
    );
  }

  // ── 5. Loyalty History & Adjustment ──────────────────────────────────────
  async findLoyaltyTransactions(
    rid: string,
    customerId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return await this.kx(trx)('loyalty_transactions')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'customer_id as customerId',
        'order_id as orderId',
        'points_delta as pointsDelta',
        'reason',
        'created_at as createdAt',
      )
      .where({ restaurant_id: rid, customer_id: customerId })
      .orderBy('created_at', 'desc')
      .limit(50);
  }

  // ── 6. Customer Reviews ──────────────────────────────────────────────────
  async findCustomerReviews(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<CustomerReview[]> {
    const rows = (await this.kx(trx)('customer_reviews')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const rating = Number(r.rating);
      return {
        id: String(r.id),
        restaurantId: String(r.restaurant_id),
        orderId: r.order_id ? String(r.order_id) : null,
        orderNumber: String(r.order_number || ''),
        tableLabel: String(r.table_label || ''),
        customerName: String(r.customer_name || 'Client'),
        rating,
        serviceRating: Number(r.service_rating || rating),
        foodRating: Number(r.food_rating || rating),
        speedRating: Number(r.speed_rating || rating),
        waiterName: String(r.waiter_name || ''),
        channel: String(r.channel || 'QR_ORDER'),
        comment: String(r.comment || ''),
        reply: String(r.reply || ''),
        createdAt: String(r.created_at),
      };
    });
  }

  async replyToReview(
    id: string,
    rid: string,
    reply: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('customer_reviews')
        .where({ id, restaurant_id: rid })
        .update({ reply }),
    );
  }

  // ── 7. Inventory Counts & Waste ──────────────────────────────────────────
  async findInventoryCounts(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<InventoryCount[]> {
    const conn = this.kx(trx);
    const headers = (await conn('inventory_counts')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(30)) as Array<Record<string, unknown>>;

    if (headers.length === 0) return [];

    const headerIds = headers.map((h) => String(h.id));
    const allLines = (await conn('inventory_count_lines as l')
      .leftJoin('stocks as s', 's.id', 'l.stock_id')
      .select(
        'l.id',
        'l.inventory_count_id as inventoryCountId',
        'l.stock_id as stockId',
        'l.stock_name as stockName',
        conn.raw("COALESCE(s.stock_section, 'KITCHEN') as \"stockSection\""),
        'l.unit',
        'l.expected_qty as expectedQty',
        'l.counted_qty as countedQty',
        'l.variance_qty as varianceQty',
        'l.unit_cost_xof as unitCostXof',
        'l.variance_xof as varianceXof',
      )
      .whereIn('l.inventory_count_id', headerIds)
      .orderBy('l.stock_name', 'asc')) as Array<Record<string, unknown>>;

    const linesByHeader = new Map<string, InventoryCount['lines']>();
    for (const line of allLines) {
      const hid = String(line.inventoryCountId);
      const bucket = linesByHeader.get(hid) || [];
      bucket.push(line as unknown as InventoryCount['lines'][number]);
      linesByHeader.set(hid, bucket);
    }

    return headers.map((h) => ({
      id: String(h.id),
      restaurantId: String(h.restaurant_id),
      title: String(h.title),
      stockSection:
        h.stock_section === 'KITCHEN' || h.stock_section === 'BEVERAGE'
          ? h.stock_section
          : 'ALL',
      status: h.status === 'PENDING_VALIDATION' ? 'PENDING_VALIDATION' : 'VALIDATED',
      notes: String(h.notes || ''),
      totalVarianceXof: Number(h.total_variance_xof || 0),
      createdByName: String(h.created_by_name || ''),
      validatedAt: h.validated_at ? String(h.validated_at) : null,
      createdAt: String(h.created_at),
      lines: linesByHeader.get(String(h.id)) || [],
    }));
  }

  // ── 8. Staff Shifts & PIN Time Clock ─────────────────────────────────────
  async findStaffShifts(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<StaffShift[]> {
    return (await this.kx(trx)('staff_shifts')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'user_id as userId',
        'staff_name as staffName',
        'role',
        'shift_date as shiftDate',
        'start_time as startTime',
        'end_time as endTime',
        'notes',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('shift_date', 'desc')
      .orderBy('start_time', 'asc')
      .limit(120)) as StaffShift[];
  }

  async findStaffTimeClocks(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<StaffTimeClock[]> {
    return (await this.kx(trx)('staff_time_clocks')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'user_id as userId',
        'staff_name as staffName',
        'role',
        'clock_in_at as clockInAt',
        'clock_out_at as clockOutAt',
        'duration_minutes as durationMinutes',
        'notes',
      )
      .where('restaurant_id', rid)
      .orderBy('clock_in_at', 'desc')
      .limit(120)) as StaffTimeClock[];
  }

  // ── 9. B2B Proforma & Invoices ───────────────────────────────────────────
  private mapB2bInvoiceRow(r: Record<string, unknown>): B2bInvoice {
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      invoiceNumber: String(r.invoice_number),
      docType: r.doc_type === 'INVOICE' ? 'INVOICE' : 'PROFORMA',
      clientName: String(r.client_name),
      clientCompany: String(r.client_company || ''),
      clientTaxId: String(r.client_tax_id || ''),
      clientEmail: String(r.client_email || ''),
      clientPhone: String(r.client_phone || ''),
      clientAddress: String(r.client_address || ''),
      items: JSON.parse(String(r.items_json || '[]')),
      subtotalHtXof: Number(r.subtotal_ht_xof || 0),
      taxRatePercent: Number(r.tax_rate_percent || 18),
      taxXof: Number(r.tax_xof || 0),
      totalTtcXof: Number(r.total_ttc_xof || 0),
      status: String(r.status || 'DRAFT') as B2bInvoice['status'],
      dueDate: r.due_date ? String(r.due_date) : null,
      notes: String(r.notes || ''),
      convertedInvoiceId: r.converted_invoice_id
        ? String(r.converted_invoice_id)
        : null,
      sourceProformaId: r.source_proforma_id
        ? String(r.source_proforma_id)
        : null,
      createdAt: String(r.created_at),
    };
  }

  async findB2bInvoices(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<B2bInvoice[]> {
    const rows = (await this.kx(trx)('b2b_invoices')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapB2bInvoiceRow(r));
  }

  async findB2bInvoiceById(
    rid: string,
    id: string,
    trx?: Knex | Knex.Transaction,
    lockForUpdate = false,
  ): Promise<B2bInvoice | undefined> {
    const conn = this.kx(trx);
    const qb = conn('b2b_invoices')
      .select('*')
      .where({ id, restaurant_id: rid });
    if (lockForUpdate && trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as Record<string, unknown> | undefined;
    return row ? this.mapB2bInvoiceRow(row) : undefined;
  }
}

export const operationsRepository = createScopedRepositoryProxy(new OperationsRepository());
