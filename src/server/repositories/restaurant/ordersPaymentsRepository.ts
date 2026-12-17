import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import type { PrepStation } from '../../services/prepWorkflow.ts';
import { BaseRepository } from '../BaseRepository.ts';
import type { TablesQrSpacesRepository } from './tablesQrSpacesRepository.ts';

export class OrdersPaymentsRepository extends BaseRepository {
  constructor(private readonly tablesQr: TablesQrSpacesRepository) {
    super({ tableName: 'orders', tenantColumn: 'restaurant_id' });
  }

  async findOrdersWithItems(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const orders = (await conn('orders as o')
      .leftJoin('dining_tables as t', 't.id', 'o.table_id')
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
      .where('o.restaurant_id', rid)
      .orderBy('o.created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;

    if (orders.length === 0) return [];

    const orderIds = orders.map((o) => String(o.id));
    const lines = (await conn('order_items')
      .select(
        'id',
        'order_id as orderId',
        'menu_item_id as menuItemId',
        'portion_id as portionId',
        'portion_label as portionLabel',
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

    return orders.map((o) => ({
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
    }));
  }

  async findOrderByIdempotencyKey(
    rid: string,
    key: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return await this.kx(trx)('orders')
      .select('id', 'order_number', 'total_xof')
      .where({ restaurant_id: rid, idempotency_key: key })
      .first();
  }

  async findRestaurantTaxAndMode(rid: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurants')
      .select('tax_rate_percent', 'payment_mode')
      .where('id', rid)
      .first()) as { tax_rate_percent: number; payment_mode: string };
  }

  async countOrders(rid: string, trx?: Knex | Knex.Transaction): Promise<number> {
    const row = (await this.kx(trx)('orders')
      .where('restaurant_id', rid)
      .count<{ c: number | string }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async allocateNextSequence(
    rid: string,
    kind: 'order' | 'b2b' | 'z' | 'purchaseOrder' | 'fne' | 'acc',
    trx: Knex | Knex.Transaction,
  ): Promise<number> {
    const now = new Date().toISOString();
    const col =
      kind === 'order'
        ? 'order_seq'
        : kind === 'b2b'
          ? 'b2b_seq'
          : kind === 'purchaseOrder'
            ? 'po_seq'
            : kind === 'fne'
              ? 'fne_seq'
              : kind === 'acc'
                ? 'acc_seq'
                : 'z_seq';

    const existingCounter = (await trx('restaurant_counters')
      .select(col)
      .where('restaurant_id', rid)
      .first()) as Record<string, number | string> | undefined;

    if (!existingCounter) {
      let seedOrder = 1000;
      const ordCountRow = (await trx('orders')
        .where('restaurant_id', rid)
        .count<{ c: number | string }>('* as c')
        .first());
      seedOrder = 1000 + Number(ordCountRow?.c || 0);
      const recentCmds = (await trx('orders')
        .select('order_number')
        .where('restaurant_id', rid)
        .whereRaw("order_number LIKE 'CMD-%'")
        .orderBy('created_at', 'desc')
        .limit(20)) as Array<{ order_number: string }>;
      for (const row of recentCmds) {
        const m = /^CMD-(\d+)$/.exec(String(row.order_number || '').trim());
        if (m) {
          const parsed = Number(m[1]);
          if (Number.isFinite(parsed) && parsed > seedOrder) {
            seedOrder = parsed;
          }
        }
      }

      const b2bCountRow = (await trx('b2b_invoices')
        .where('restaurant_id', rid)
        .count<{ c: number | string }>('* as c')
        .first());
      const zCountRow = (await trx('cash_register_sessions')
        .where({ restaurant_id: rid, status: 'CLOSED' })
        .count<{ c: number | string }>('* as c')
        .first());

      let seedPo = 1000;
      const poCountRow = (await trx('purchase_orders')
        .where('restaurant_id', rid)
        .count<{ c: number | string }>('* as c')
        .first());
      seedPo = 1000 + Number(poCountRow?.c || 0);
      const recentPos = (await trx('purchase_orders')
        .select('po_number')
        .where('restaurant_id', rid)
        .whereRaw("po_number LIKE 'PO-%'")
        .orderBy('created_at', 'desc')
        .limit(20)) as Array<{ po_number: string }>;
      for (const row of recentPos) {
        const m = /^PO-(\d+)$/.exec(String(row.po_number || '').trim());
        if (m) {
          const parsed = Number(m[1]);
          if (Number.isFinite(parsed) && parsed > seedPo) {
            seedPo = parsed;
          }
        }
      }

      await trx('restaurant_counters')
        .insert({
          restaurant_id: rid,
          order_seq: seedOrder,
          b2b_seq: Number(b2bCountRow?.c || 0),
          z_seq: Number(zCountRow?.c || 0),
          po_seq: seedPo,
          fne_seq: 0,
          acc_seq: 0,
          updated_at: now,
        })
        .onConflict('restaurant_id')
        .ignore();
    }

    if (getDbClientType(trx) === 'pg') {
      const updated = (await trx('restaurant_counters')
        .where('restaurant_id', rid)
        .update({
          [col]: trx.raw(`"${col}" + 1`),
          updated_at: now,
        })
        .returning(col)) as Array<Record<string, number | string>>;
      if (updated[0] && updated[0][col] !== undefined) {
        return Number(updated[0][col]);
      }
    }

    await trx('restaurant_counters')
      .where('restaurant_id', rid)
      .update({
        [col]: trx.raw(`${col} + 1`),
        updated_at: now,
      });
    const row = (await trx('restaurant_counters')
      .select(col)
      .where('restaurant_id', rid)
      .first()) as Record<string, number | string> | undefined;
    return Number(
      row?.[col] || (kind === 'order' || kind === 'purchaseOrder' ? 1001 : 1),
    );
  }

  async findMenuItemWithStation(
    menuItemId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    return (await conn('menu_items as m')
      .join('menu_categories as c', 'c.id', 'm.category_id')
      .select(
        'm.id',
        'm.category_id',
        'm.name',
        'm.price_xof',
        'm.cost_price_xof',
        'm.available',
        'm.options_json',
        conn.raw("COALESCE(m.option_groups_json, '[]') as option_groups_json"),
        conn.raw("COALESCE(m.portions_json, '[]') as portions_json"),
        'c.station',
      )
      .where({ 'm.id': menuItemId, 'm.restaurant_id': rid })
      .whereNull('m.deleted_at')
      .first()) as Record<string, unknown> | undefined;
  }

  async insertPosOrder(
    params: {
      orderId: string;
      rid: string;
      orderNumber: string;
      orderType: string;
      tableId: string | null;
      customerName: string;
      customerPhone?: string;
      deliveryAddress?: string;
      deliveryZone?: string;
      deliveryFeeXof?: number;
      scheduledSlot?: string;
      promoCode?: string;
      loyaltyPointsUsed?: number;
      subtotalXof: number;
      discountXof: number;
      taxXof: number;
      totalXof: number;
      notes: string;
      idempotencyKey: string | null;
      userId: string;
      now: string;
      lines: Array<{
        id: string;
        menuItemId: string;
        portionId?: string | null;
        portionLabel?: string | null;
        name: string;
        station: string;
        unitPriceXof: number;
        costPriceXof?: number;
        optionsSummary: string;
        optionsDeltaXof: number;
        quantity: number;
        lineTotalXof: number;
        notes: string;
      }>;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('orders').insert({
      id: params.orderId,
      restaurant_id: params.rid,
      order_number: params.orderNumber,
      order_type: params.orderType,
      table_id: params.tableId,
      customer_name: params.customerName,
      customer_phone: params.customerPhone || '',
      delivery_address: params.deliveryAddress || '',
      delivery_zone: params.deliveryZone || '',
      delivery_fee_xof: params.deliveryFeeXof || 0,
      scheduled_slot: params.scheduledSlot || '',
      promo_code: params.promoCode || '',
      loyalty_points_used: params.loyaltyPointsUsed || 0,
      status: 'PENDING',
      subtotal_xof: params.subtotalXof,
      discount_xof: params.discountXof,
      tax_xof: params.taxXof,
      total_xof: params.totalXof,
      paid_xof: 0,
      notes: params.notes,
      idempotency_key: params.idempotencyKey,
      created_by_user_id: params.userId,
      created_at: params.now,
      updated_at: params.now,
    });

    if (params.lines.length > 0) {
      await conn('order_items').insert(
        params.lines.map((l) => ({
          id: l.id,
          order_id: params.orderId,
          menu_item_id: l.menuItemId,
          portion_id: l.portionId ?? null,
          portion_label: l.portionLabel ?? null,
          name: l.name,
          station: l.station,
          unit_price_xof: l.unitPriceXof,
          cost_price_xof:
            l.costPriceXof !== undefined ? Math.max(0, Math.round(l.costPriceXof)) : null,
          options_summary: l.optionsSummary,
          options_delta_xof: l.optionsDeltaXof,
          quantity: l.quantity,
          line_total_xof: l.lineTotalXof,
          notes: l.notes,
          prep_status: 'PENDING',
        })),
      );
    }

    if (params.tableId) {
      await conn('dining_tables')
        .where({ id: params.tableId, restaurant_id: params.rid })
        .update({ status: 'OCCUPIED' });
    }
  }

  async findOrderForUpdate(
    orderId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('orders')
      .select(
        'id',
        'order_number',
        'table_id',
        'total_xof',
        'paid_xof',
        'status',
        'promo_code',
        'loyalty_points_used',
      )
      .where({ id: orderId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb.first()) as
      | {
          id: string;
          order_number: string;
          table_id: string | null;
          total_xof: number;
          paid_xof: number;
          status: string;
          promo_code: string | null;
          loyalty_points_used: number | null;
        }
      | undefined;
  }

  async findOrderItemsForPrep(
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<Array<{ id: string; station: PrepStation; prep_status: string }>> {
    const conn = this.kx(trx);
    const qb = conn('order_items')
      .select('id', 'station', 'prep_status')
      .where('order_id', orderId)
      .orderBy('id', 'asc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const rows = (await qb) as Array<{ id: string; station: string; prep_status: string }>;
    return rows.map((r) => ({
      id: r.id,
      station: r.station === 'BAR' ? 'BAR' : 'KITCHEN',
      prep_status: String(r.prep_status || 'PENDING'),
    }));
  }

  async updateOrderItemsPrepStatusByIds(
    orderId: string,
    itemIds: string[],
    prepStatus: string,
    trx?: Knex | Knex.Transaction,
  ) {
    if (itemIds.length === 0) return;
    await this.kx(trx)('order_items')
      .where('order_id', orderId)
      .whereIn('id', itemIds)
      .update({ prep_status: prepStatus });
  }

  async updateOrderStatusOnly(
    orderId: string,
    rid: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('orders')
      .where({ id: orderId, restaurant_id: rid })
      .update({ status, updated_at: new Date().toISOString() });
  }

  async updateOrderAndPrepStatus(
    orderId: string,
    rid: string,
    status: string,
    tableId: string | null,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    await conn('orders')
      .where({ id: orderId, restaurant_id: rid })
      .update({
        status,
        ...(status === 'CANCELLED' ? { service_status: 'CLOSED' } : {}),
        updated_at: now,
      });

    if (status === 'IN_PREPARATION') {
      await conn('order_items')
        .where({ order_id: orderId, prep_status: 'PENDING' })
        .update({ prep_status: 'PREPARING' });
    } else if (status === 'READY') {
      await conn('order_items')
        .where('order_id', orderId)
        .update({ prep_status: 'READY' });
    } else if (status === 'SERVED') {
      await conn('order_items')
        .where('order_id', orderId)
        .update({ prep_status: 'SERVED' });
    } else if (status === 'CANCELLED') {
      await conn('payments')
        .where({
          order_id: orderId,
          restaurant_id: rid,
          status: 'PENDING',
          provider: 'CASH_ON_SITE',
        })
        .update({ status: 'CANCELLED', updated_at: now });
      if (tableId) {
        await this.tablesQr.releaseTableIfIdle(tableId, rid, trx);
      }
    }
  }

  async findPayments(
    rid: string,
    startDate?: string,
    endDate?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('payments as p')
      .join('orders as o', 'o.id', 'p.order_id')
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
      .where('p.restaurant_id', rid);
    if (startDate) {
      qb.whereRaw('substr(p.created_at, 1, 10) >= ?', [startDate]);
    }
    if (endDate) {
      qb.whereRaw('substr(p.created_at, 1, 10) <= ?', [endDate]);
    }
    return await qb.orderBy('p.created_at', 'desc').limit(100);
  }

  async hasPendingOrderPayments(
    orderId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<boolean> {
    const row = await this.kx(trx)('payments')
      .select('id')
      .where({ restaurant_id: rid, order_id: orderId, status: 'PENDING' })
      .andWhere((qb) => {
        qb.whereNull('provider').orWhereNot('provider', 'CASH_ON_SITE');
      })
      .first();
    return Boolean(row);
  }

  async findPaymentByIdempotencyKey(
    rid: string,
    key: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return await this.kx(trx)('payments')
      .select('id', 'reference', 'amount_xof', 'method', 'status', 'order_id', 'mode')
      .where({ restaurant_id: rid, idempotency_key: key })
      .first();
  }

  async findPaymentsByIdempotencyKeyGroup(
    rid: string,
    key: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const escapedPrefix = `${key.replace(/[\\%_]/g, '\\$&')}#%`;
    return (await this.kx(trx)('payments')
      .select(
        'id',
        'reference',
        'amount_xof',
        'method',
        'status',
        'order_id',
        'mode',
        'idempotency_key',
      )
      .where('restaurant_id', rid)
      .andWhere((qb) => {
        qb.where('idempotency_key', key).orWhereRaw(
          "idempotency_key LIKE ? ESCAPE '\\'",
          [escapedPrefix],
        );
      })
      .orderBy('created_at', 'asc')
      .orderBy('idempotency_key', 'asc')) as Array<{
      id: string;
      reference: string;
      amount_xof: number;
      method: string;
      status: string;
      order_id: string;
      mode: string;
      idempotency_key: string;
    }>;
  }

  async insertPaymentAndSettleOrder(
    params: {
      paymentId: string;
      rid: string;
      orderId: string;
      amountXof: number;
      method: string;
      mode: string;
      reference: string;
      idempotencyKey: string | null;
      userId: string;
      newPaid: number;
      fullyPaid: boolean;
      tableId: string | null;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('payments').insert({
      id: params.paymentId,
      restaurant_id: params.rid,
      order_id: params.orderId,
      amount_xof: params.amountXof,
      method: params.method,
      status: 'PAID',
      mode: params.mode,
      currency: 'XOF',
      provider: 'POS',
      reference: params.reference,
      idempotency_key: params.idempotencyKey,
      created_by_user_id: params.userId,
      confirmed_at: params.now,
      updated_at: params.now,
      created_at: params.now,
    });

    await conn('orders')
      .where({ id: params.orderId, restaurant_id: params.rid })
      .update({
        paid_xof: params.newPaid,
        updated_at: params.now,
        ...(params.fullyPaid ? { status: 'PAID', service_status: 'CLOSED' } : {}),
      });

    if (params.fullyPaid) {
      await conn('payments')
        .where({
          order_id: params.orderId,
          restaurant_id: params.rid,
          status: 'PENDING',
          provider: 'CASH_ON_SITE',
        })
        .update({ status: 'CANCELLED', updated_at: params.now });
      if (params.tableId) {
        await this.tablesQr.releaseTableIfIdle(params.tableId, params.rid, trx);
      }
    }
  }

  async findPaymentRefundByIdempotencyKey(
    rid: string,
    paymentId: string,
    idempotencyKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('payment_refunds')
      .select(
        'id',
        'payment_id as paymentId',
        'order_id as orderId',
        'request_fingerprint as requestFingerprint',
        'amount_xof as amountXof',
        'refunded_amount_xof as refundedAmountXof',
        'remaining_refundable_xof as remainingRefundableXof',
        'payment_status as paymentStatus',
        'order_status as orderStatus',
        'reason',
        'created_at as createdAt',
      )
      .where({
        restaurant_id: rid,
        payment_id: paymentId,
        idempotency_key: idempotencyKey,
      })
      .first()) as
      | {
          id: string;
          paymentId: string;
          orderId: string;
          requestFingerprint: string;
          amountXof: number;
          refundedAmountXof: number;
          remainingRefundableXof: number;
          paymentStatus: string;
          orderStatus: string;
          reason: string;
          createdAt: string;
        }
      | undefined;
  }

  async findPaymentForRefund(
    paymentId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('payments')
      .select(
        'id',
        'order_id',
        'method',
        'amount_xof',
        conn.raw('COALESCE(refunded_amount_xof, 0) as refunded_amount_xof'),
        'status',
        this.kx(trx).raw("COALESCE(provider, 'POS') as provider"),
      )
      .where({ id: paymentId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb.first()) as
      | {
          id: string;
          order_id: string;
          method: string;
          amount_xof: number;
          refunded_amount_xof: number;
          status: string;
          provider: string;
        }
      | undefined;
  }

  async markPaymentRefunded(
    params: {
      paymentId: string;
      rid: string;
      orderId: string;
      nextStatus: 'REFUNDED' | 'PARTIALLY_REFUNDED';
      nextRefundedAmountXof: number;
      refundAmountXof: number;
      remainingRefundableXof: number;
      nextOrderStatus: string;
      reason: string;
      reopenOrderToServed: boolean;
      idempotencyKey: string;
      requestFingerprint: string;
      userId: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const refundId = generateId('prf');
    await conn('payments')
      .where({ id: params.paymentId, restaurant_id: params.rid })
      .update({
        status: params.nextStatus,
        refunded_amount_xof: params.nextRefundedAmountXof,
        refund_reason: params.reason,
        updated_at: now,
      });

    await conn('orders')
      .where({ id: params.orderId, restaurant_id: params.rid })
      .update({
        paid_xof: conn.raw(
          'CASE WHEN paid_xof - ? < 0 THEN 0 ELSE paid_xof - ? END',
          [params.refundAmountXof, params.refundAmountXof],
        ),
        ...(params.reopenOrderToServed
          ? { status: 'SERVED', service_status: 'OPEN' }
          : {}),
        updated_at: now,
      });

    await conn('payment_refunds').insert({
      id: refundId,
      restaurant_id: params.rid,
      payment_id: params.paymentId,
      order_id: params.orderId,
      idempotency_key: params.idempotencyKey,
      request_fingerprint: params.requestFingerprint,
      amount_xof: params.refundAmountXof,
      refunded_amount_xof: params.nextRefundedAmountXof,
      remaining_refundable_xof: params.remainingRefundableXof,
      payment_status: params.nextStatus,
      order_status: params.nextOrderStatus,
      reason: params.reason,
      created_by_user_id: params.userId,
      created_at: now,
    });
    return refundId;
  }

  async findOrderForReceipt(
    orderId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const order = (await conn('orders as o')
      .leftJoin('dining_tables as t', 't.id', 'o.table_id')
      .select(
        'o.id',
        'o.order_number as orderNumber',
        'o.order_type as orderType',
        'o.customer_name as customerName',
        'o.status',
        'o.subtotal_xof as subtotalXof',
        'o.discount_xof as discountXof',
        'o.tax_xof as taxXof',
        'o.total_xof as totalXof',
        'o.paid_xof as paidXof',
        'o.created_at as createdAt',
        't.label as tableLabel',
      )
      .where({ 'o.id': orderId, 'o.restaurant_id': rid })
      .first()) as
      | {
          id: string;
          orderNumber: string;
          orderType: string;
          customerName: string;
          status: string;
          subtotalXof: number;
          discountXof: number;
          taxXof: number;
          totalXof: number;
          paidXof: number;
          createdAt: string;
          tableLabel: string | null;
        }
      | undefined;
    if (!order) return undefined;

    const items = (await conn('order_items')
      .select(
        'name',
        'quantity',
        'unit_price_xof as unitPriceXof',
        'line_total_xof as lineTotalXof',
        'options_summary as optionsSummary',
      )
      .where('order_id', orderId)) as Array<{
      name: string;
      quantity: number;
      unitPriceXof: number;
      lineTotalXof: number;
      optionsSummary: string;
    }>;
    return { order, items };
  }
}
