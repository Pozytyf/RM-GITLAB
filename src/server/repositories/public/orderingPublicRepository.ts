import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { BaseRepository } from '../BaseRepository.ts';
import type { EngagementPublicRepository } from './engagementPublicRepository.ts';

export class OrderingPublicRepository extends BaseRepository {
  constructor(private readonly engagementRepo: EngagementPublicRepository) {
    super({ tableName: 'orders', tenantColumn: 'restaurant_id' });
  }

  async createQrTableSession(
    params: {
      restaurantId: string;
      tableId: string | null;
      qrToken: string;
      expiresAt: string;
      orderId?: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const sessionId = generateId('qrs');
    await this.kx(trx)('qr_table_sessions').insert({
      id: sessionId,
      restaurant_id: params.restaurantId,
      table_id: params.tableId,
      qr_token: params.qrToken,
      order_id: params.orderId || null,
      expires_at: params.expiresAt,
      created_at: new Date().toISOString(),
    });
    return sessionId;
  }

  async findQrTableSession(sessionId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('qr_table_sessions')
      .select('id', 'restaurant_id', 'table_id', 'qr_token', 'order_id', 'expires_at')
      .where('id', sessionId)
      .first()) as Record<string, unknown> | undefined;
  }

  async findQrTableSessionForUpdate(sessionId: string, trx: Knex.Transaction) {
    const conn = this.kx(trx);
    const query = conn('qr_table_sessions')
      .select('id', 'restaurant_id', 'table_id', 'qr_token', 'order_id', 'expires_at')
      .where('id', sessionId);
    if (getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as Record<string, unknown> | undefined;
  }

  async findQrOrderForSession(
    orderId: string,
    restaurantId: string,
    trx: Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const query = conn('orders')
      .select('id', 'order_number', 'total_xof', 'subtotal_xof', 'discount_xof', 'paid_xof', 'status', 'service_status')
      .where({ id: orderId, restaurant_id: restaurantId, order_type: 'QR_TABLE' });
    if (getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as {
      id: string; order_number: string; total_xof: number; subtotal_xof: number;
      discount_xof: number; paid_xof: number; status: string; service_status: string;
    } | undefined;
  }

  async updateQrTableSessionOrder(
    sessionId: string,
    restaurantId: string,
    tableId: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('qr_table_sessions')
      .where({ id: sessionId, restaurant_id: restaurantId, table_id: tableId })
      .update({ order_id: orderId });
  }

  async findOpenQrOrderForTable(
    restaurantId: string,
    tableId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const query = conn('orders')
      .select('id', 'order_number', 'total_xof', 'subtotal_xof', 'discount_xof', 'paid_xof', 'status', 'service_status')
      .where({
        restaurant_id: restaurantId,
        table_id: tableId,
        order_type: 'QR_TABLE',
        service_status: 'OPEN',
      })
      .whereNotIn('status', ['PAID', 'CANCELLED'])
      .orderBy('created_at', 'desc')
      .limit(1);
    if (trx && getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as {
      id: string; order_number: string; total_xof: number; subtotal_xof: number;
      discount_xof: number; paid_xof: number; status: string; service_status: string;
    } | undefined;
  }

  async findSessionOwningQrOrder(
    orderId: string,
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const query = conn('qr_table_sessions')
      .select('id', 'restaurant_id', 'table_id', 'qr_token', 'order_id', 'expires_at')
      .where({ order_id: orderId, restaurant_id: restaurantId })
      .orderBy('created_at', 'desc')
      .limit(1);
    if (trx && getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as Record<string, unknown> | undefined;
  }

  async appendQrOrderLinesAndUpdateInvoice(params: {
    orderId: string;
    restaurantId: string;
    lines: Array<{
      id: string; menuItemId: string; portionId?: string | null; portionLabel?: string | null;
      name: string; station: string;
      unitPriceXof: number; costPriceXof?: number; optionsSummary: string; optionsDeltaXof: number;
      quantity: number; lineTotalXof: number; notes: string;
    }>;
    subtotalHtXof: number;
    taxXof: number;
    totalXof: number;
    now: string;
  }, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    if (params.lines.length) {
      await conn('order_items').insert(params.lines.map((line) => ({
        id: line.id, order_id: params.orderId, menu_item_id: line.menuItemId,
        portion_id: line.portionId ?? null,
        portion_label: line.portionLabel ?? null,
        name: line.name, station: line.station, unit_price_xof: line.unitPriceXof,
        cost_price_xof:
          line.costPriceXof !== undefined ? Math.max(0, Math.round(line.costPriceXof)) : null,
        options_summary: line.optionsSummary, options_delta_xof: line.optionsDeltaXof,
        quantity: line.quantity, line_total_xof: line.lineTotalXof,
        notes: line.notes, prep_status: 'PENDING',
      })));
    }
    await conn('orders')
      .where({ id: params.orderId, restaurant_id: params.restaurantId })
      .where({ service_status: 'OPEN' })
      .update({
        subtotal_xof: params.subtotalHtXof,
        tax_xof: params.taxXof,
        total_xof: params.totalXof,
        status: 'PENDING',
        updated_at: params.now,
      });
    await conn('payments')
      .where({
        restaurant_id: params.restaurantId,
        order_id: params.orderId,
        provider: 'CASH_ON_SITE',
        status: 'PENDING',
      })
      .update({ status: 'CANCELLED', updated_at: params.now });
  }

  async findQrOrderAdditionByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('qr_order_additions')
      .select('id', 'order_id', 'total_xof', 'idempotency_fingerprint')
      .where({ restaurant_id: restaurantId, idempotency_key: idempotencyKey })
      .first()) as { id: string; order_id: string; total_xof: number; idempotency_fingerprint: string | null } | undefined;
  }

  async insertQrOrderAddition(params: {
    id: string;
    restaurantId: string;
    sessionId: string;
    orderId: string;
    idempotencyKey: string;
    idempotencyFingerprint: string;
    totalXof: number;
    createdAt: string;
  }, trx: Knex.Transaction) {
    await this.kx(trx)('qr_order_additions').insert({
      id: params.id,
      restaurant_id: params.restaurantId,
      session_id: params.sessionId,
      order_id: params.orderId,
      idempotency_key: params.idempotencyKey,
      idempotency_fingerprint: params.idempotencyFingerprint,
      total_xof: params.totalXof,
      created_at: params.createdAt,
    });
  }

  async findOrderByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('orders')
      .select('id', 'order_number', 'total_xof', 'status', 'order_type', 'idempotency_fingerprint')
      .where({ restaurant_id: restaurantId, idempotency_key: idempotencyKey })
      .first()) as Record<string, unknown> | undefined;
  }

  async countOrdersForRestaurant(
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = (await this.kx(trx)('orders')
      .where('restaurant_id', restaurantId)
      .count<{ c: string | number }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async findMenuItemWithStation(
    menuItemId: string,
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('menu_items as m')
      .join('menu_categories as c', 'c.id', 'm.category_id')
      .select(
        'm.id',
        'm.category_id',
        'm.name',
        'm.price_xof',
        'm.cost_price_xof',
        'm.available',
        'm.options_json',
        'm.option_groups_json',
        'm.portions_json',
        'c.station',
        'c.active as category_active',
      )
      .where({ 'm.id': menuItemId, 'm.restaurant_id': restaurantId })
      .whereNull('m.deleted_at')
      .first()) as Record<string, unknown> | undefined;
  }

  async insertPublicOrderTransaction(
    params: {
      orderId: string;
      restaurantId: string;
      orderNumber: string;
      orderType: 'QR_TABLE' | 'CLICK_COLLECT' | 'DELIVERY';
      tableId: string | null;
      customerName: string;
      customerPhone: string;
      customerEmail?: string;
      deliveryAddress: string;
      deliveryZone: string;
      deliveryFeeXof: number;
      deliveryLat?: number | null;
      deliveryLng?: number | null;
      deliveryPlaceId?: string;
      deliveryDistanceKm?: number | null;
      deliveryDurationMin?: number | null;
      scheduledSlot: string;
      promoCode: string;
      loyaltyPointsUsed: number;
      subtotalHtXof: number;
      discountXof: number;
      taxXof: number;
      totalXof: number;
      notes: string;
      idempotencyKey: string | null;
      idempotencyFingerprint?: string | null;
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
    const hasLat =
      typeof params.deliveryLat === 'number' && Number.isFinite(params.deliveryLat);
    const hasLng =
      typeof params.deliveryLng === 'number' && Number.isFinite(params.deliveryLng);
    await conn('orders').insert({
      id: params.orderId,
      restaurant_id: params.restaurantId,
      order_number: params.orderNumber,
      order_type: params.orderType,
      table_id: params.tableId,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      customer_email: params.customerEmail ? params.customerEmail : null,
      delivery_address: params.deliveryAddress,
      delivery_zone: params.deliveryZone,
      delivery_fee_xof: params.deliveryFeeXof,
      delivery_lat: hasLat && hasLng ? params.deliveryLat : null,
      delivery_lng: hasLat && hasLng ? params.deliveryLng : null,
      delivery_place_id: params.deliveryPlaceId ? params.deliveryPlaceId : null,
      delivery_distance_km:
        typeof params.deliveryDistanceKm === 'number' &&
        Number.isFinite(params.deliveryDistanceKm)
          ? params.deliveryDistanceKm
          : null,
      delivery_duration_min:
        typeof params.deliveryDurationMin === 'number' &&
        Number.isFinite(params.deliveryDurationMin)
          ? Math.round(params.deliveryDurationMin)
          : null,
      scheduled_slot: params.scheduledSlot,
      promo_code: params.promoCode,
      loyalty_points_used: params.loyaltyPointsUsed,
      status: 'PENDING',
      subtotal_xof: params.subtotalHtXof,
      discount_xof: params.discountXof,
      tax_xof: params.taxXof,
      total_xof: params.totalXof,
      paid_xof: 0,
      notes: params.notes,
      idempotency_key: params.idempotencyKey,
      idempotency_fingerprint: params.idempotencyFingerprint || null,
      created_by_user_id: null,
      created_at: params.now,
      updated_at: params.now,
    });

    if (params.lines.length > 0) {
      await conn('order_items').insert(
        params.lines.map((pl) => ({
          id: pl.id,
          order_id: params.orderId,
          menu_item_id: pl.menuItemId,
          portion_id: pl.portionId ?? null,
          portion_label: pl.portionLabel ?? null,
          name: pl.name,
          station: pl.station,
          unit_price_xof: pl.unitPriceXof,
          cost_price_xof:
            pl.costPriceXof !== undefined ? Math.max(0, Math.round(pl.costPriceXof)) : null,
          options_summary: pl.optionsSummary,
          options_delta_xof: pl.optionsDeltaXof,
          quantity: pl.quantity,
          line_total_xof: pl.lineTotalXof,
          notes: pl.notes,
          prep_status: 'PENDING',
        })),
      );
    }

    if (params.tableId) {
      await conn('dining_tables')
        .where({ id: params.tableId, restaurant_id: params.restaurantId })
        .update({ status: 'OCCUPIED' });
    }
  }

  async findTrackedQrOrder(
    token: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const order = (await conn('orders as o')
      .join('qr_codes as q', function () {
        this.on('q.table_id', '=', 'o.table_id').andOn(
          'q.restaurant_id',
          '=',
          'o.restaurant_id',
        );
      })
      .join('dining_tables as t', 't.id', 'o.table_id')
      .join('restaurants as r', 'r.id', 'o.restaurant_id')
      .select(
        'o.id',
        'o.restaurant_id',
        'o.order_number',
        'o.order_type',
        'o.status',
        'o.discount_xof',
        'o.total_xof',
        'o.paid_xof',
        'o.notes',
        'o.customer_name',
        'o.customer_phone',
        'o.promo_code',
        'o.loyalty_points_used',
        'o.loyalty_points_earned',
        'o.created_at',
        'o.updated_at',
        't.label as table_label',
        'r.name as restaurant_name',
        'r.logo_url as restaurant_logo_url',
        'r.loyalty_enabled',
      )
      .where({ 'q.token': token, 'o.id': orderId })
      .first()) as Record<string, unknown> | undefined;

    if (!order) return null;

    const items = await conn('order_items')
      .select(
        'id',
        'name',
        'station',
        'quantity',
        'options_summary',
        'line_total_xof',
        'notes',
        'prep_status',
      )
      .where('order_id', orderId);

    const review = await this.engagementRepo.findReviewByOrderId(orderId, trx);
    return { order, items, review };
  }

  async findTrackedStorefrontOrder(
    slug: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const order = (await conn('orders as o')
      .join('restaurants as r', 'r.id', 'o.restaurant_id')
      .select(
        'o.id',
        'o.restaurant_id',
        'o.order_number',
        'o.order_type',
        'o.status',
        'o.discount_xof',
        'o.total_xof',
        'o.paid_xof',
        'o.notes',
        'o.customer_name',
        'o.customer_phone',
        'o.customer_email',
        'o.delivery_address',
        'o.delivery_zone',
        'o.delivery_fee_xof',
        'o.delivery_lat',
        'o.delivery_lng',
        'o.delivery_place_id',
        'o.delivery_distance_km',
        'o.delivery_duration_min',
        'o.scheduled_slot',
        'o.promo_code',
        'o.loyalty_points_used',
        'o.loyalty_points_earned',
        'o.created_at',
        'o.updated_at',
        'r.name as restaurant_name',
        'r.slug as restaurant_slug',
        'r.logo_url as restaurant_logo_url',
        'r.phone as restaurant_phone',
        'r.address as restaurant_address',
        'r.city as restaurant_city',
        'r.loyalty_enabled',
      )
      .where({ 'r.slug': slug, 'o.id': orderId })
      .whereIn('o.order_type', ['CLICK_COLLECT', 'DELIVERY'])
      .first()) as Record<string, unknown> | undefined;

    if (!order) return null;

    const items = await conn('order_items')
      .select(
        'id',
        'name',
        'station',
        'quantity',
        'options_summary',
        'line_total_xof',
        'notes',
        'prep_status',
      )
      .where('order_id', orderId);

    const review = await this.engagementRepo.findReviewByOrderId(orderId, trx);
    return { order, items, review };
  }

  async updateOrderCustomerPhone(
    orderId: string,
    restaurantId: string,
    phone: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('orders')
      .where({ id: orderId, restaurant_id: restaurantId })
      .update({ customer_phone: phone });
  }

  async findQrCodeForUpdate(
    token: string,
    restaurantId: string,
    trx: Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const query = conn('qr_codes')
      .select('id', 'status')
      .where({ token, restaurant_id: restaurantId });
    if (getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as { id: string; status: string } | undefined;
  }

  async findOrderForUpdate(
    orderId: string,
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('orders')
      .select('id', 'restaurant_id', 'order_number', 'table_id', 'total_xof', 'paid_xof', 'status', 'customer_phone')
      .where({ id: orderId, restaurant_id: restaurantId });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb.first()) as
      | {
          id: string;
          restaurant_id: string;
          order_number: string;
          table_id: string | null;
          total_xof: number;
          paid_xof: number;
          status: string;
          customer_phone: string;
        }
      | undefined;
  }

  async createTableCall(
    params: {
      restaurantId: string;
      tableId: string;
      tableLabel: string;
      callType: 'WAITER' | 'BILL';
      note: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('call');
    const now = new Date().toISOString();
    await conn('table_calls').insert({
      id,
      restaurant_id: params.restaurantId,
      table_id: params.tableId,
      table_label: params.tableLabel,
      call_type: params.callType,
      note: params.note,
      status: 'PENDING',
      created_at: now,
    });

    await conn('notifications').insert({
      id: generateId('ntf'),
      restaurant_id: params.restaurantId,
      type: params.callType === 'BILL' ? 'TABLE_BILL_REQUEST' : 'TABLE_WAITER_CALL',
      title:
        params.callType === 'BILL'
          ? `Demande d’addition · ${params.tableLabel}`
          : `Appel serveur · ${params.tableLabel}`,
      message:
        params.note || `La table ${params.tableLabel} demande votre présence.`,
      stock_id: null,
      email_dispatched: 0,
      email_recipients: '',
      email_status: 'SKIPPED',
      is_read: 0,
      created_at: now,
    });

    return {
      id,
      restaurantId: params.restaurantId,
      tableId: params.tableId,
      tableLabel: params.tableLabel,
      callType: params.callType,
      note: params.note,
      status: 'PENDING' as const,
      createdAt: now,
    };
  }
}
