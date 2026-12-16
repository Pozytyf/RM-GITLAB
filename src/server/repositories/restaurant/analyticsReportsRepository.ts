import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class AnalyticsReportsRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'restaurants', tenantColumn: 'restaurant_id' });
  }

  async getDashboardMetrics(rid: string, trx?: Knex | Knex.Transaction) {
    this.requireTenantId(rid);
    const conn = this.kx(trx);

    const revRaw = (await conn('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as total_revenue'),
        conn.raw('COUNT(*) as orders_count'),
        conn.raw('COALESCE(AVG(total_xof), 0) as avg_basket'),
      )
      .first()) as unknown as {
      total_revenue: number | string;
      orders_count: number | string;
      avg_basket: number | string;
    };
    const revenueRow = {
      total_revenue: Number(revRaw?.total_revenue || 0),
      orders_count: Number(revRaw?.orders_count || 0),
      avg_basket: Number(revRaw?.avg_basket || 0),
    };

    const pendRaw = (await conn('orders')
      .where('restaurant_id', rid)
      .whereIn('status', ['PENDING', 'IN_PREPARATION', 'READY'])
      .count<{ c: number | string }>('* as c')
      .first());
    const pendingRow = { c: Number(pendRaw?.c || 0) };

    const tblRaw = (await conn('dining_tables')
      .where('restaurant_id', rid)
      .select(
        conn.raw('COUNT(*) as total'),
        conn.raw("SUM(CASE WHEN status = 'OCCUPIED' THEN 1 ELSE 0 END) as occupied"),
        conn.raw("SUM(CASE WHEN status = 'RESERVED' THEN 1 ELSE 0 END) as reserved"),
      )
      .first()) as unknown as {
      total: number | string;
      occupied: number | string | null;
      reserved: number | string | null;
    };
    const tablesStats = {
      total: Number(tblRaw?.total || 0),
      occupied: Number(tblRaw?.occupied || 0),
      reserved: Number(tblRaw?.reserved || 0),
    };

    const revSeriesRaw = (await conn('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select(
        conn.raw('substr(created_at, 1, 10) as day'),
        conn.raw('COALESCE(SUM(total_xof), 0) as revenue_xof'),
        conn.raw('COUNT(*) as orders'),
      )
      .groupByRaw('substr(created_at, 1, 10)')
      .orderBy('day', 'asc')
      .limit(14)) as unknown as Array<{
      day: string;
      revenue_xof: number | string;
      orders: number | string;
    }>;
    const revenueSeries = revSeriesRaw.map((r) => ({
      day: r.day,
      revenue_xof: Number(r.revenue_xof || 0),
      orders: Number(r.orders || 0),
    }));

    const topItemsRaw = (await conn('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .where('o.restaurant_id', rid)
      .andWhereNot('o.status', 'CANCELLED')
      .select(
        'oi.name',
        conn.raw('SUM(oi.quantity) as qty'),
        conn.raw('SUM(oi.line_total_xof) as revenue_xof'),
      )
      .groupBy('oi.name')
      .orderBy('revenue_xof', 'desc')
      .limit(5)) as Array<{
      name: string;
      qty: number | string;
      revenue_xof: number | string;
    }>;
    const topItems = topItemsRaw.map((r) => ({
      name: r.name,
      qty: Number(r.qty || 0),
      revenue_xof: Number(r.revenue_xof || 0),
    }));

    const lowStocks = await conn('stocks')
      .select('id', 'name', 'unit', 'quantity', 'min_threshold', 'supplier_name')
      .where('restaurant_id', rid)
      .whereRaw('quantity <= min_threshold')
      .orderByRaw('(quantity - min_threshold) ASC');

    const payBreakRaw = (await conn('payments')
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED'])
      .select(
        'method',
        conn.raw('COALESCE(SUM(amount_xof - COALESCE(refunded_amount_xof, 0)), 0) as total_xof'),
        conn.raw('COUNT(*) as count'),
      )
      .groupBy('method')) as Array<{
      method: string;
      total_xof: number | string;
      count: number | string;
    }>;
    const paymentBreakdown = payBreakRaw.map((r) => ({
      method: r.method,
      total_xof: Number(r.total_xof || 0),
      count: Number(r.count || 0),
    }));

    const recentOrders = await conn('orders as o')
      .leftJoin('dining_tables as t', 't.id', 'o.table_id')
      .select(
        'o.id',
        'o.order_number',
        'o.order_type',
        'o.customer_name',
        'o.status',
        'o.total_xof',
        'o.paid_xof',
        'o.created_at',
        't.label as table_label',
      )
      .where('o.restaurant_id', rid)
      .orderBy('o.created_at', 'desc')
      .limit(6);

    const staffActivity = await conn('audit_logs')
      .select('actor_email', 'actor_role', 'action', 'details', 'created_at')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(6);

    const expRaw = (await conn('expenses')
      .where('restaurant_id', rid)
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as total_expenses'))
      .first()) as unknown as { total_expenses: number | string };
    const expensesRow = { total_expenses: Number(expRaw?.total_expenses || 0) };

    const colRaw = (await conn('payments')
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED'])
      .select(conn.raw('COALESCE(SUM(amount_xof - COALESCE(refunded_amount_xof, 0)), 0) as total_paid'))
      .first()) as unknown as { total_paid: number | string };
    const collectedRow = { total_paid: Number(colRaw?.total_paid || 0) };

    const revStatsRaw = (await conn('customer_reviews')
      .where('restaurant_id', rid)
      .select(
        conn.raw('COUNT(*) as total'),
        conn.raw('ROUND(AVG(rating), 1) as avg_rating'),
        conn.raw('ROUND(AVG(COALESCE(service_rating, rating)), 1) as avg_service_rating'),
        conn.raw('ROUND(AVG(COALESCE(food_rating, rating)), 1) as avg_food_rating'),
        conn.raw('ROUND(AVG(COALESCE(speed_rating, rating)), 1) as avg_speed_rating'),
      )
      .first()) as unknown as {
      total: number | string;
      avg_rating: number | string | null;
      avg_service_rating: number | string | null;
      avg_food_rating: number | string | null;
      avg_speed_rating: number | string | null;
    };
    const reviewStatsRow = {
      total: Number(revStatsRaw?.total || 0),
      avg_rating: revStatsRaw?.avg_rating != null ? Number(revStatsRaw.avg_rating) : null,
      avg_service_rating:
        revStatsRaw?.avg_service_rating != null ? Number(revStatsRaw.avg_service_rating) : null,
      avg_food_rating:
        revStatsRaw?.avg_food_rating != null ? Number(revStatsRaw.avg_food_rating) : null,
      avg_speed_rating:
        revStatsRaw?.avg_speed_rating != null ? Number(revStatsRaw.avg_speed_rating) : null,
    };

    const recentReviewsRaw = (await conn('customer_reviews')
      .select(
        'id',
        'customer_name as customerName',
        'rating',
        conn.raw('COALESCE(service_rating, rating) as "serviceRating"'),
        conn.raw("COALESCE(waiter_name, '') as \"waiterName\""),
        'comment',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(3)) as Array<Record<string, unknown>>;

    const recentReviews = recentReviewsRaw.map((r) => ({
      id: String(r.id),
      customerName: String(r.customerName || 'Client'),
      rating: Number(r.rating),
      serviceRating: Number(r.serviceRating || r.rating),
      waiterName: String(r.waiterName || ''),
      comment: String(r.comment || ''),
      createdAt: String(r.createdAt),
    }));

    return {
      revenueRow,
      pendingRow,
      tablesStats,
      revenueSeries,
      topItems,
      lowStocks,
      paymentBreakdown,
      recentOrders,
      staffActivity,
      expensesRow,
      collectedRow,
      reviewStatsRow,
      recentReviews,
    };
  }

  async findFinanceSummary(
    rid: string,
    startDate?: string,
    endDate?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const todayDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Abidjan',
    }).format(new Date());
    const startOfTodayIso = `${todayDate}T00:00:00.000Z`;
    const endOfTodayIso = new Date(
      new Date(startOfTodayIso).getTime() + 86_400_000,
    ).toISOString();

    const salesQb = conn('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as gross_sales'),
        conn.raw('COALESCE(SUM(tax_xof), 0) as total_tax'),
      );
    if (startDate) salesQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) salesQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const salesRaw = (await salesQb.first()) as unknown as {
      gross_sales: number | string;
      total_tax: number | string;
    };

    const refundsCashOutQb = conn('payment_refunds')
      .where('restaurant_id', rid)
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as total_refunds'));
    if (startDate) refundsCashOutQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) refundsCashOutQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const refundsCashOutRaw = (await refundsCashOutQb.first()) as unknown as {
      total_refunds: number | string;
    };
    const refundsXof = Number(refundsCashOutRaw?.total_refunds || 0);

    const salesRefundsQb = conn('payment_refunds as pr')
      .join('orders as o', 'o.id', 'pr.order_id')
      .where('pr.restaurant_id', rid)
      .andWhereNot('o.status', 'CANCELLED')
      .select(conn.raw('COALESCE(SUM(pr.amount_xof), 0) as total_sales_refunds'));
    if (startDate) salesRefundsQb.whereRaw('substr(o.created_at, 1, 10) >= ?', [startDate]);
    if (endDate) salesRefundsQb.whereRaw('substr(o.created_at, 1, 10) <= ?', [endDate]);
    const salesRefundsRaw = (await salesRefundsQb.first()) as unknown as {
      total_sales_refunds: number | string;
    };
    const salesRefundsXof = Number(salesRefundsRaw?.total_sales_refunds || 0);

    const grossCollectedQb = conn('payments')
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as gross_collected'));
    if (startDate) grossCollectedQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) grossCollectedQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const grossCollectedRaw = (await grossCollectedQb.first()) as unknown as {
      gross_collected: number | string;
    };

    const sales = {
      gross_sales: Number(salesRaw?.gross_sales || 0),
      total_tax: Number(salesRaw?.total_tax || 0),
      collected: Number(grossCollectedRaw?.gross_collected || 0) - refundsXof,
    };

    const todaySalesRaw = (await conn('orders')
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .andWhere('created_at', '>=', startOfTodayIso)
      .andWhere('created_at', '<', endOfTodayIso)
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as revenue_xof'),
        conn.raw('COUNT(*) as orders_count'),
        conn.raw('COALESCE(AVG(total_xof), 0) as avg_basket'),
      )
      .first()) as unknown as {
      revenue_xof: number | string;
      orders_count: number | string;
      avg_basket: number | string;
    };
    const todaySales = {
      revenue_xof: Number(todaySalesRaw?.revenue_xof || 0),
      orders_count: Number(todaySalesRaw?.orders_count || 0),
      avg_basket: Number(todaySalesRaw?.avg_basket || 0),
    };

    const todayPayRaw = (await conn('payments')
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .andWhere('created_at', '>=', startOfTodayIso)
      .andWhere('created_at', '<', endOfTodayIso)
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as gross_collected_xof'))
      .first()) as unknown as { gross_collected_xof: number | string };
    const todayRefundsRaw = (await conn('payment_refunds')
      .where('restaurant_id', rid)
      .andWhere('created_at', '>=', startOfTodayIso)
      .andWhere('created_at', '<', endOfTodayIso)
      .select(conn.raw('COALESCE(SUM(amount_xof), 0) as refunded_xof'))
      .first()) as unknown as { refunded_xof: number | string };
    const todayPayments = {
      collected_xof:
        Number(todayPayRaw?.gross_collected_xof || 0) -
        Number(todayRefundsRaw?.refunded_xof || 0),
    };

    const cogsQb = conn('order_items as oi')
      .join('orders as o', 'o.id', 'oi.order_id')
      .leftJoin('menu_items as mi', 'mi.id', 'oi.menu_item_id')
      .where('o.restaurant_id', rid)
      .andWhereNot('o.status', 'CANCELLED')
      .select(
        conn.raw(
          'COALESCE(SUM(oi.quantity * COALESCE(oi.cost_price_xof, mi.cost_price_xof, 0)), 0) as total_cogs',
        ),
        conn.raw(
          'COALESCE(SUM(CASE WHEN oi.cost_price_xof IS NULL THEN 1 ELSE 0 END), 0) as estimated_legacy_lines',
        ),
      );
    if (startDate) cogsQb.whereRaw('substr(o.created_at, 1, 10) >= ?', [startDate]);
    if (endDate) cogsQb.whereRaw('substr(o.created_at, 1, 10) <= ?', [endDate]);
    const cogsRaw = (await cogsQb.first()) as unknown as {
      total_cogs: number | string;
      estimated_legacy_lines: number | string;
    };
    const cogsRow = {
      total_cogs: Number(cogsRaw?.total_cogs || 0),
      estimated_legacy_lines: Number(cogsRaw?.estimated_legacy_lines || 0),
    };

    const expQb = conn('expenses as e')
      .leftJoin('treasury_accounts as ta', 'ta.id', 'e.treasury_account_id')
      .leftJoin('suppliers as s', 's.id', 'e.supplier_id')
      .select(
        'e.id',
        'e.category',
        'e.description',
        'e.amount_xof as amountXof',
        'e.expense_date as expenseDate',
        'e.treasury_account_id as treasuryAccountId',
        'ta.label as accountLabel',
        conn.raw("COALESCE(e.payment_method, 'CASH') as \"paymentMethod\""),
        'e.supplier_id as supplierId',
        's.name as supplierName',
        conn.raw("COALESCE(e.charge_type, 'VARIABLE') as \"chargeType\""),
        conn.raw("COALESCE(e.status, 'PAID') as status"),
        conn.raw("COALESCE(e.reference, '') as reference"),
        conn.raw("COALESCE(e.notes, '') as notes"),
        'e.purchase_order_id as purchaseOrderId',
      )
      .where('e.restaurant_id', rid);
    if (startDate) expQb.whereRaw('substr(e.expense_date, 1, 10) >= ?', [startDate]);
    if (endDate) expQb.whereRaw('substr(e.expense_date, 1, 10) <= ?', [endDate]);
    const expenses = (await expQb.orderBy('e.expense_date', 'desc')) as Array<
      Record<string, unknown>
    >;

    const byMethodQb = conn('payments')
      .select(
        'method',
        conn.raw('COALESCE(SUM(amount_xof), 0) as "amountXof"'),
        conn.raw('COUNT(*) as count'),
      )
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED']);
    if (startDate) byMethodQb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) byMethodQb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    const byMethodRaw = (await byMethodQb.groupBy('method')) as Array<{
      method: string;
      amountXof: number | string;
      count: number | string;
    }>;

    const refundsByMethodQb = conn('payment_refunds as pr')
      .join('payments as p', 'p.id', 'pr.payment_id')
      .select(
        'p.method',
        conn.raw('COALESCE(SUM(pr.amount_xof), 0) as "refundedXof"'),
      )
      .where('pr.restaurant_id', rid);
    if (startDate) refundsByMethodQb.whereRaw('substr(pr.created_at, 1, 10) >= ?', [startDate]);
    if (endDate) refundsByMethodQb.whereRaw('substr(pr.created_at, 1, 10) <= ?', [endDate]);
    const refundsByMethodRaw = (await refundsByMethodQb.groupBy('p.method')) as Array<{
      method: string;
      refundedXof: number | string;
    }>;

    const methodMap = new Map<string, { amountXof: number; count: number }>();
    for (const m of byMethodRaw) {
      methodMap.set(m.method, {
        amountXof: Number(m.amountXof || 0),
        count: Number(m.count || 0),
      });
    }
    for (const r of refundsByMethodRaw) {
      const cur = methodMap.get(r.method) || { amountXof: 0, count: 0 };
      cur.amountXof -= Number(r.refundedXof || 0);
      methodMap.set(r.method, cur);
    }

    const byMethod = Array.from(methodMap.entries()).map(([method, val]) => ({
      method,
      amountXof: val.amountXof,
      count: val.count,
    }));

    return {
      sales,
      todayDate,
      todaySales,
      todayPayments,
      cogsRow,
      refundsXof,
      salesRefundsXof,
      expenses,
      byMethod,
    };
  }

  async findExpenseById(
    expenseId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('expenses')
      .select(
        'id',
        'category',
        'description',
        'amount_xof as amountXof',
        'expense_date as expenseDate',
        'treasury_account_id as treasuryAccountId',
        'payment_method as paymentMethod',
        'supplier_id as supplierId',
        'charge_type as chargeType',
        'status',
        'reference',
        'notes',
        'purchase_order_id as purchaseOrderId',
      )
      .where({ id: expenseId, restaurant_id: rid })
      .first()) as
      | {
          id: string;
          category: string;
          description: string;
          amountXof: number;
          expenseDate: string;
          treasuryAccountId: string | null;
          paymentMethod: string | null;
          supplierId: string | null;
          chargeType: string | null;
          status: string | null;
          reference: string | null;
          notes: string | null;
          purchaseOrderId: string | null;
        }
      | undefined;
  }

  async createExpense(
    params: {
      rid: string;
      category: string;
      description: string;
      amountXof: number;
      expenseDate?: string;
      treasuryAccountId?: string | null;
      paymentMethod?: string;
      supplierId?: string | null;
      chargeType?: 'FIXED' | 'VARIABLE';
      status?: 'PAID' | 'PENDING';
      reference?: string;
      notes?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('exp');
    const now = new Date().toISOString();
    await this.kx(trx)('expenses').insert({
      id,
      restaurant_id: params.rid,
      category: params.category,
      description: params.description,
      amount_xof: params.amountXof,
      expense_date: params.expenseDate || now,
      treasury_account_id: params.treasuryAccountId ?? null,
      payment_method: params.paymentMethod || 'CASH',
      supplier_id: params.supplierId ?? null,
      charge_type: params.chargeType || 'VARIABLE',
      status: params.status || 'PAID',
      reference: params.reference || '',
      notes: params.notes || '',
      created_at: now,
    });
    return id;
  }

  async updateExpense(
    expenseId: string,
    rid: string,
    updates: {
      category?: string;
      description?: string;
      amountXof?: number;
      expenseDate?: string;
      treasuryAccountId?: string | null;
      paymentMethod?: string;
      supplierId?: string | null;
      chargeType?: 'FIXED' | 'VARIABLE';
      status?: 'PAID' | 'PENDING';
      reference?: string;
      notes?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.category !== undefined) patch.category = updates.category;
    if (updates.description !== undefined) patch.description = updates.description;
    if (updates.amountXof !== undefined) patch.amount_xof = updates.amountXof;
    if (updates.expenseDate !== undefined) patch.expense_date = updates.expenseDate;
    if (updates.treasuryAccountId !== undefined) {
      patch.treasury_account_id = updates.treasuryAccountId;
    }
    if (updates.paymentMethod !== undefined) patch.payment_method = updates.paymentMethod;
    if (updates.supplierId !== undefined) patch.supplier_id = updates.supplierId;
    if (updates.chargeType !== undefined) patch.charge_type = updates.chargeType;
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.reference !== undefined) patch.reference = updates.reference;
    if (updates.notes !== undefined) patch.notes = updates.notes;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('expenses')
        .where({ id: expenseId, restaurant_id: rid })
        .update(patch);
    }
  }

  async deleteExpense(
    expenseId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('expenses')
      .where({ id: expenseId, restaurant_id: rid })
      .del();
  }

  async findOrdersForCsvExport(
    rid: string,
    startDate?: string,
    endDate?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('orders')
      .select(
        'order_number',
        'order_type',
        'customer_name',
        conn.raw("COALESCE(customer_phone, '') as customer_phone"),
        'status',
        'discount_xof',
        'delivery_fee_xof',
        'total_xof',
        'paid_xof',
        'created_at',
      )
      .where('restaurant_id', rid);
    if (startDate) qb.whereRaw('substr(created_at, 1, 10) >= ?', [startDate]);
    if (endDate) qb.whereRaw('substr(created_at, 1, 10) <= ?', [endDate]);
    return (await qb.orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
  }

  async findOrdersWithItemsPaginated(
    rid: string,
    filters: {
      page?: number;
      limit?: number;
      status?: string;
      orderType?: string;
      tableId?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
      includePhoneSearch?: boolean;
    } = {},
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const page = Math.max(1, Math.floor(Number(filters.page || 1)));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(filters.limit || 100))));
    const offset = (page - 1) * limit;
    const includePhoneSearch = filters.includePhoneSearch !== false;

    const applyFilters = (qb: Knex.QueryBuilder) => {
      qb.where('o.restaurant_id', rid);
      if (filters.status) {
        const statuses = filters.status
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        if (statuses.length === 1) {
          qb.where('o.status', statuses[0]);
        } else if (statuses.length > 1) {
          qb.whereIn('o.status', statuses);
        }
      }
      if (filters.orderType) {
        qb.where('o.order_type', filters.orderType.trim().toUpperCase());
      }
      if (filters.tableId) {
        qb.where('o.table_id', filters.tableId.trim());
      }
      if (filters.startDate) {
        qb.whereRaw('substr(o.created_at, 1, 10) >= ?', [filters.startDate]);
      }
      if (filters.endDate) {
        qb.whereRaw('substr(o.created_at, 1, 10) <= ?', [filters.endDate]);
      }
      if (filters.search?.trim()) {
        const pattern = `%${filters.search.trim().toLowerCase()}%`;
        if (includePhoneSearch) {
          qb.whereRaw(
            "(lower(o.order_number) LIKE ? OR lower(o.customer_name) LIKE ? OR lower(COALESCE(o.customer_phone, '')) LIKE ?)",
            [pattern, pattern, pattern],
          );
        } else {
          qb.whereRaw(
            '(lower(o.order_number) LIKE ? OR lower(o.customer_name) LIKE ?)',
            [pattern, pattern],
          );
        }
      }
      return qb;
    };

    const totalRow = (await applyFilters(conn('orders as o'))
      .count<{ c: number | string }>('* as c')
      .first());
    const total = Number(totalRow?.c || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const sortColumnMap: Record<string, string> = {
      createdAt: 'o.created_at',
      totalXof: 'o.total_xof',
      status: 'o.status',
      orderNumber: 'o.order_number',
    };
    const sortCol =
      sortColumnMap[String(filters.sortBy || '')] || 'o.created_at';
    const sortDir = filters.sortDir === 'asc' ? 'asc' : 'desc';

    const orders = (await applyFilters(
      conn('orders as o').leftJoin('dining_tables as t', 't.id', 'o.table_id'),
    )
      .select(
        'o.id',
        'o.restaurant_id as restaurantId',
        'o.order_number as orderNumber',
        'o.order_type as orderType',
        'o.table_id as tableId',
        't.label as tableLabel',
        't.zone as tableZone',
        'o.customer_name as customerName',
        conn.raw("COALESCE(o.customer_phone, '') as \"customerPhone\""),
        conn.raw("COALESCE(o.customer_email, '') as \"customerEmail\""),
        conn.raw("COALESCE(o.delivery_address, '') as \"deliveryAddress\""),
        conn.raw("COALESCE(o.delivery_zone, '') as \"deliveryZone\""),
        conn.raw('COALESCE(o.delivery_fee_xof, 0) as "deliveryFeeXof"'),
        'o.delivery_lat as deliveryLat',
        'o.delivery_lng as deliveryLng',
        conn.raw("COALESCE(o.delivery_place_id, '') as \"deliveryPlaceId\""),
        'o.delivery_distance_km as deliveryDistanceKm',
        'o.delivery_duration_min as deliveryDurationMin',
        conn.raw("COALESCE(o.scheduled_slot, '') as \"scheduledSlot\""),
        conn.raw("COALESCE(o.promo_code, '') as \"promoCode\""),
        conn.raw('COALESCE(o.loyalty_points_used, 0) as "loyaltyPointsUsed"'),
        conn.raw('COALESCE(o.loyalty_points_earned, 0) as "loyaltyPointsEarned"'),
        'o.status',
        conn.raw("COALESCE(o.service_status, 'OPEN') as \"serviceStatus\""),
        'o.subtotal_xof as subtotalXof',
        'o.discount_xof as discountXof',
        'o.tax_xof as taxXof',
        'o.total_xof as totalXof',
        'o.paid_xof as paidXof',
        'o.notes',
        'o.created_by_user_id as createdByUserId',
        'o.created_at as createdAt',
        'o.updated_at as updatedAt',
      )
      .orderBy(sortCol, sortDir)
      .limit(limit)
      .offset(offset)) as Array<Record<string, unknown>>;

    if (orders.length === 0) {
      return {
        orders: [],
        pagination: { total, page, limit, totalPages },
      };
    }

    const orderIds = orders.map((o) => String(o.id));
    const lines = (await conn('order_items')
      .select(
        'id',
        'order_id as orderId',
        'menu_item_id as menuItemId',
        'name',
        'station',
        'unit_price_xof as unitPriceXof',
        'options_summary as optionsSummary',
        'options_delta_xof as optionsDeltaXof',
        'quantity',
        'line_total_xof as lineTotalXof',
        'notes',
        'prep_status as prepStatus',
      )
      .whereIn('order_id', orderIds)) as Array<Record<string, unknown>>;

    const linesByOrder = new Map<string, Array<Record<string, unknown>>>();
    for (const line of lines) {
      const oid = String(line.orderId);
      const list = linesByOrder.get(oid) || [];
      list.push(line);
      linesByOrder.set(oid, list);
    }

    return {
      orders: orders.map((o) => ({
        ...o,
        deliveryLat:
          o.deliveryLat === null || o.deliveryLat === undefined
            ? null
            : Number(o.deliveryLat),
        deliveryLng:
          o.deliveryLng === null || o.deliveryLng === undefined
            ? null
            : Number(o.deliveryLng),
        deliveryDistanceKm:
          o.deliveryDistanceKm === null || o.deliveryDistanceKm === undefined
            ? null
            : Number(o.deliveryDistanceKm),
        deliveryDurationMin:
          o.deliveryDurationMin === null || o.deliveryDurationMin === undefined
            ? null
            : Number(o.deliveryDurationMin),
        items: linesByOrder.get(String(o.id)) || [],
      })),
      pagination: { total, page, limit, totalPages },
    };
  }

  async findPaymentsPaginated(
    rid: string,
    filters: {
      page?: number;
      limit?: number;
      status?: string;
      method?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
    } = {},
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const page = Math.max(1, Math.floor(Number(filters.page || 1)));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(filters.limit || 100))));
    const offset = (page - 1) * limit;

    const applyFilters = (qb: Knex.QueryBuilder) => {
      qb.where('p.restaurant_id', rid);
      if (filters.status) {
        qb.where('p.status', filters.status.trim().toUpperCase());
      }
      if (filters.method) {
        qb.where('p.method', filters.method.trim().toUpperCase());
      }
      if (filters.startDate) {
        qb.whereRaw('substr(p.created_at, 1, 10) >= ?', [filters.startDate]);
      }
      if (filters.endDate) {
        qb.whereRaw('substr(p.created_at, 1, 10) <= ?', [filters.endDate]);
      }
      if (filters.search?.trim()) {
        const pattern = `%${filters.search.trim().toLowerCase()}%`;
        qb.whereRaw(
          "(lower(p.reference) LIKE ? OR lower(o.order_number) LIKE ?)",
          [pattern, pattern],
        );
      }
      return qb;
    };

    const totalRow = (await applyFilters(
      conn('payments as p').join('orders as o', 'o.id', 'p.order_id'),
    )
      .count<{ c: number | string }>('* as c')
      .first());
    const total = Number(totalRow?.c || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const sortColumnMap: Record<string, string> = {
      createdAt: 'p.created_at',
      amountXof: 'p.amount_xof',
      status: 'p.status',
    };
    const sortCol =
      sortColumnMap[String(filters.sortBy || '')] || 'p.created_at';
    const sortDir = filters.sortDir === 'asc' ? 'asc' : 'desc';

    const payments = await applyFilters(
      conn('payments as p').join('orders as o', 'o.id', 'p.order_id'),
    )
      .select(
        'p.id',
        'p.restaurant_id as restaurantId',
        'p.order_id as orderId',
        'o.order_number as orderNumber',
        'p.amount_xof as amountXof',
        conn.raw('COALESCE(p.refunded_amount_xof, 0) as "refundedAmountXof"'),
        'p.method',
        'p.status',
        'p.mode',
        conn.raw("COALESCE(p.provider, 'POS') as provider"),
        'p.reference',
        'p.created_at as createdAt',
      )
      .orderBy(sortCol, sortDir)
      .limit(limit)
      .offset(offset);

    return {
      payments,
      pagination: { total, page, limit, totalPages },
    };
  }

  async findAuditLogsPaginated(
    rid: string,
    filters: {
      page?: number;
      limit?: number;
      action?: string;
      targetType?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
      sortDir?: 'asc' | 'desc';
    } = {},
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const page = Math.max(1, Math.floor(Number(filters.page || 1)));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(filters.limit || 50))));
    const offset = (page - 1) * limit;

    const applyFilters = (qb: Knex.QueryBuilder) => {
      qb.where('restaurant_id', rid);
      if (filters.action?.trim()) {
        qb.whereRaw('upper(action) LIKE ?', [
          `%${filters.action.trim().toUpperCase()}%`,
        ]);
      }
      if (filters.targetType?.trim()) {
        qb.whereRaw('upper(target_type) = ?', [
          filters.targetType.trim().toUpperCase(),
        ]);
      }
      if (filters.startDate) {
        qb.whereRaw('substr(created_at, 1, 10) >= ?', [filters.startDate]);
      }
      if (filters.endDate) {
        qb.whereRaw('substr(created_at, 1, 10) <= ?', [filters.endDate]);
      }
      if (filters.search?.trim()) {
        const pattern = `%${filters.search.trim().toLowerCase()}%`;
        qb.whereRaw(
          "(lower(actor_email) LIKE ? OR lower(action) LIKE ? OR lower(COALESCE(details, '')) LIKE ? OR lower(target_id) LIKE ?)",
          [pattern, pattern, pattern, pattern],
        );
      }
      return qb;
    };

    const totalRow = (await applyFilters(conn('audit_logs'))
      .count<{ c: number | string }>('* as c')
      .first());
    const total = Number(totalRow?.c || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const sortDir = filters.sortDir === 'asc' ? 'asc' : 'desc';

    const logs = await applyFilters(conn('audit_logs'))
      .select(
        'id',
        'actor_user_id as actorUserId',
        'actor_email as actorEmail',
        'actor_role as actorRole',
        'action',
        'target_type as targetType',
        'target_id as targetId',
        'details',
        'created_at as createdAt',
        'chain_scope as chainScope',
        'chain_seq as chainSeq',
        'prev_hash as prevHash',
        'entry_hash as entryHash',
        'signature_hmac as signatureHmac',
      )
      .orderBy('created_at', sortDir)
      .limit(limit)
      .offset(offset);

    return {
      logs,
      pagination: { total, page, limit, totalPages },
    };
  }
}
