import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class EngagementPublicRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'reservations', tenantColumn: 'restaurant_id' });
  }

  async findReviewByOrderId(orderId: string, trx?: Knex | Knex.Transaction) {
    const r = (await this.kx(trx)('customer_reviews')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'order_id as orderId',
        'order_number as orderNumber',
        'table_label as tableLabel',
        'customer_name as customerName',
        'rating',
        this.kx(trx).raw('COALESCE(service_rating, rating) as "serviceRating"'),
        this.kx(trx).raw('COALESCE(food_rating, rating) as "foodRating"'),
        this.kx(trx).raw('COALESCE(speed_rating, rating) as "speedRating"'),
        this.kx(trx).raw("COALESCE(waiter_name, '') as \"waiterName\""),
        this.kx(trx).raw("COALESCE(channel, 'QR_ORDER') as channel"),
        'comment',
        'reply',
        'created_at as createdAt',
      )
      .where('order_id', orderId)
      .first()) as Record<string, unknown> | undefined;
    if (!r) return null;
    const rating = Number(r.rating);
    return {
      id: String(r.id),
      restaurantId: String(r.restaurantId),
      orderId: r.orderId ? String(r.orderId) : null,
      orderNumber: String(r.orderNumber || ''),
      tableLabel: String(r.tableLabel || ''),
      customerName: String(r.customerName || 'Client'),
      rating,
      serviceRating: Number(r.serviceRating || rating),
      foodRating: Number(r.foodRating || rating),
      speedRating: Number(r.speedRating || rating),
      waiterName: String(r.waiterName || ''),
      channel: String(r.channel || 'QR_ORDER'),
      comment: String(r.comment || ''),
      reply: String(r.reply || ''),
      createdAt: String(r.createdAt),
    };
  }

  async findPublicRatingStats(restaurantId: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const row = (await conn('customer_reviews')
      .where('restaurant_id', restaurantId)
      .select(
        conn.raw('COUNT(*) as total'),
        conn.raw('ROUND(AVG(rating), 1) as "avgRating"'),
        conn.raw('ROUND(AVG(COALESCE(service_rating, rating)), 1) as "avgServiceRating"'),
        conn.raw('ROUND(AVG(COALESCE(food_rating, rating)), 1) as "avgFoodRating"'),
        conn.raw('ROUND(AVG(COALESCE(speed_rating, rating)), 1) as "avgSpeedRating"'),
        conn.raw('SUM(CASE WHEN rating = 5 THEN 1 ELSE 0 END) as star5'),
        conn.raw('SUM(CASE WHEN rating = 4 THEN 1 ELSE 0 END) as star4'),
        conn.raw('SUM(CASE WHEN rating = 3 THEN 1 ELSE 0 END) as star3'),
        conn.raw('SUM(CASE WHEN rating = 2 THEN 1 ELSE 0 END) as star2'),
        conn.raw('SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END) as star1'),
      )
      .first()) as unknown as {
      total: number | string;
      avgRating: number | string | null;
      avgServiceRating: number | string | null;
      avgFoodRating: number | string | null;
      avgSpeedRating: number | string | null;
      star5: number | string | null;
      star4: number | string | null;
      star3: number | string | null;
      star2: number | string | null;
      star1: number | string | null;
    };
    return {
      total: Number(row?.total || 0),
      avgRating: Number(row?.avgRating || 0),
      avgServiceRating: Number(row?.avgServiceRating || 0),
      avgFoodRating: Number(row?.avgFoodRating || 0),
      avgSpeedRating: Number(row?.avgSpeedRating || 0),
      breakdown: {
        5: Number(row?.star5 || 0),
        4: Number(row?.star4 || 0),
        3: Number(row?.star3 || 0),
        2: Number(row?.star2 || 0),
        1: Number(row?.star1 || 0),
      } as Record<number, number>,
    };
  }

  async findPublicRecentReviews(
    restaurantId: string,
    limit = 25,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const rows = (await conn('customer_reviews')
      .select(
        'id',
        'order_number as orderNumber',
        'table_label as tableLabel',
        'customer_name as customerName',
        'rating',
        conn.raw('COALESCE(service_rating, rating) as "serviceRating"'),
        conn.raw('COALESCE(food_rating, rating) as "foodRating"'),
        conn.raw('COALESCE(speed_rating, rating) as "speedRating"'),
        conn.raw("COALESCE(waiter_name, '') as \"waiterName\""),
        conn.raw("COALESCE(channel, 'QR_ORDER') as channel"),
        'comment',
        'reply',
        'created_at as createdAt',
      )
      .where('restaurant_id', restaurantId)
      .orderBy('created_at', 'desc')
      .limit(limit)) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const rating = Number(r.rating);
      return {
        id: String(r.id),
        orderNumber: String(r.orderNumber || ''),
        tableLabel: String(r.tableLabel || ''),
        customerName: String(r.customerName || 'Client'),
        rating,
        serviceRating: Number(r.serviceRating || rating),
        foodRating: Number(r.foodRating || rating),
        speedRating: Number(r.speedRating || rating),
        waiterName: String(r.waiterName || ''),
        channel: String(r.channel || 'QR_ORDER'),
        comment: String(r.comment || ''),
        reply: String(r.reply || ''),
        createdAt: String(r.createdAt),
      };
    });
  }

  async findServiceWaiterNames(
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<string[]> {
    const rows = (await this.kx(trx)('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select('u.full_name')
      .where({
        'rm.restaurant_id': restaurantId,
        'rm.status': 'ACTIVE',
        'u.status': 'ACTIVE',
      })
      .whereIn('rm.role', ['WAITER', 'CASHIER', 'MANAGER'])
      .orderBy('u.full_name', 'asc')
      .limit(20)) as Array<{ full_name: string }>;
    return rows.map((r) => String(r.full_name || '').trim()).filter(Boolean);
  }

  async insertCustomerReview(
    params: {
      restaurantId: string;
      orderId: string | null;
      orderNumber: string;
      tableLabel: string;
      customerName: string;
      rating: number;
      serviceRating: number;
      foodRating: number;
      speedRating: number;
      waiterName: string;
      channel: string;
      comment: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('rev');
    const now = new Date().toISOString();
    await this.kx(trx)('customer_reviews').insert({
      id,
      restaurant_id: params.restaurantId,
      order_id: params.orderId,
      order_number: params.orderNumber,
      table_label: params.tableLabel,
      customer_name: params.customerName,
      rating: params.rating,
      service_rating: params.serviceRating,
      food_rating: params.foodRating,
      speed_rating: params.speedRating,
      waiter_name: params.waiterName,
      channel: params.channel,
      comment: params.comment,
      reply: '',
      created_at: now,
    });
    return {
      id,
      restaurantId: params.restaurantId,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      tableLabel: params.tableLabel,
      customerName: params.customerName,
      rating: params.rating,
      serviceRating: params.serviceRating,
      foodRating: params.foodRating,
      speedRating: params.speedRating,
      waiterName: params.waiterName,
      channel: params.channel,
      comment: params.comment,
      reply: '',
      createdAt: now,
    };
  }

  async findReservationByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const row = (await this.kx(trx)('reservations')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'idempotency_fingerprint as idempotencyFingerprint',
        'customer_name as customerName',
        'customer_phone as customerPhone',
        'customer_email as customerEmail',
        'party_size as partySize',
        'reserved_at as reservedAt',
        'status',
        'notes',
        'deposit_required_xof as depositRequiredXof',
        'deposit_paid_xof as depositPaidXof',
        'deposit_status as depositStatus',
        'deposit_payment_method as depositPaymentMethod',
        'deposit_payment_ref as depositPaymentRef',
        'deposit_payment_token as depositPaymentToken',
        'deposit_checkout_url as depositCheckoutUrl',
        'accepted_conditions as acceptedConditions',
        'source',
        'created_at as createdAt',
      )
      .where({ restaurant_id: restaurantId, idempotency_key: idempotencyKey })
      .first()) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      ...row,
      id: String(row.id),
      depositStatus: row.depositStatus ? String(row.depositStatus) : 'NONE',
      depositPaymentToken: row.depositPaymentToken
        ? String(row.depositPaymentToken)
        : null,
      depositCheckoutUrl: row.depositCheckoutUrl
        ? String(row.depositCheckoutUrl)
        : null,
      idempotencyFingerprint:
        typeof row.idempotencyFingerprint === 'string'
          ? row.idempotencyFingerprint
          : null,
      acceptedConditions: Boolean(row.acceptedConditions),
    };
  }

  async findReservationByIdOrToken(
    params: { reservationId?: string; paymentToken?: string },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    if (params.reservationId) {
      const byId = (await conn('reservations')
        .select('*')
        .where('id', params.reservationId)
        .first()) as Record<string, unknown> | undefined;
      if (byId) return byId;
    }
    if (params.paymentToken) {
      return (await conn('reservations')
        .select('*')
        .where('deposit_payment_token', params.paymentToken)
        .first()) as Record<string, unknown> | undefined;
    }
    return undefined;
  }

  async insertPublicReservation(
    params: {
      restaurantId: string;
      restaurantName: string;
      customerName: string;
      customerPhone: string;
      customerEmail: string;
      partySize: number;
      reservedAt: string;
      notes: string;
      depositRequiredXof: number;
      depositPaidXof: number;
      depositPaymentMethod: string;
      depositPaymentRef: string;
      idempotencyKey: string | null;
      idempotencyFingerprint: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('res');
    await conn('reservations').insert({
      id,
      restaurant_id: params.restaurantId,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      customer_email: params.customerEmail,
      party_size: params.partySize,
      reserved_at: params.reservedAt,
      table_id: null,
      status: 'CONFIRMED',
      notes: params.notes,
      deposit_required_xof: params.depositRequiredXof,
      deposit_paid_xof: params.depositPaidXof,
      deposit_status: params.depositPaidXof > 0 ? 'PAID' : 'NONE',
      deposit_payment_method: params.depositPaymentMethod,
      deposit_payment_ref: params.depositPaymentRef,
      accepted_conditions: 1,
      source: 'PUBLIC_HOME',
      idempotency_key: params.idempotencyKey,
      idempotency_fingerprint: params.idempotencyFingerprint,
      created_at: params.now,
    });

    const notifId = generateId('ntf');
    const depositText =
      params.depositPaidXof > 0
        ? `Acompte réglé : ${params.depositPaidXof.toLocaleString('fr-FR')} FCFA (${params.depositPaymentMethod})`
        : 'Sans acompte';
    await conn('notifications').insert({
      id: notifId,
      restaurant_id: params.restaurantId,
      type: 'RESERVATION_NEW',
      title: `Nouvelle réservation en ligne · ${params.customerName}`,
      message: `${params.partySize} couverts le ${new Date(params.reservedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} — ${depositText}`,
      stock_id: null,
      email_dispatched: 0,
      email_recipients: '',
      email_status: 'SKIPPED',
      is_read: 0,
      created_at: params.now,
    });

    return {
      id,
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      customerEmail: params.customerEmail,
      partySize: params.partySize,
      reservedAt: params.reservedAt,
      tableId: null,
      tableLabel: null,
      status: 'CONFIRMED' as const,
      notes: params.notes,
      depositRequiredXof: params.depositRequiredXof,
      depositPaidXof: params.depositPaidXof,
      depositStatus: (params.depositPaidXof > 0 ? 'PAID' : 'NONE') as 'PAID' | 'NONE',
      depositPaymentMethod: params.depositPaymentMethod,
      depositPaymentRef: params.depositPaymentRef,
      acceptedConditions: true,
      source: 'PUBLIC_HOME',
      createdAt: params.now,
    };
  }

  async insertPendingDepositReservation(
    params: {
      reservationId: string;
      restaurantId: string;
      restaurantName: string;
      customerName: string;
      customerPhone: string;
      customerEmail: string;
      partySize: number;
      reservedAt: string;
      notes: string;
      depositRequiredXof: number;
      depositPaymentMethod: string;
      paymentToken: string;
      checkoutUrl: string | null;
      idempotencyKey: string | null;
      idempotencyFingerprint: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('reservations').insert({
      id: params.reservationId,
      restaurant_id: params.restaurantId,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      customer_email: params.customerEmail,
      party_size: params.partySize,
      reserved_at: params.reservedAt,
      table_id: null,
      status: 'PENDING',
      notes: params.notes,
      deposit_required_xof: params.depositRequiredXof,
      deposit_paid_xof: 0,
      deposit_status: 'PENDING',
      deposit_payment_method: params.depositPaymentMethod,
      deposit_payment_ref: '',
      deposit_payment_token: params.paymentToken,
      deposit_checkout_url: params.checkoutUrl || '',
      accepted_conditions: 1,
      source: 'PUBLIC_HOME',
      idempotency_key: params.idempotencyKey,
      idempotency_fingerprint: params.idempotencyFingerprint,
      created_at: params.now,
    });

    return {
      id: params.reservationId,
      restaurantId: params.restaurantId,
      restaurantName: params.restaurantName,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      customerEmail: params.customerEmail,
      partySize: params.partySize,
      reservedAt: params.reservedAt,
      tableId: null,
      tableLabel: null,
      status: 'PENDING' as const,
      notes: params.notes,
      depositRequiredXof: params.depositRequiredXof,
      depositPaidXof: 0,
      depositStatus: 'PENDING' as const,
      depositPaymentMethod: params.depositPaymentMethod,
      depositPaymentRef: '',
      acceptedConditions: true,
      source: 'PUBLIC_HOME',
      createdAt: params.now,
    };
  }

  async confirmPendingReservationDeposit(
    params: {
      reservationId: string;
      restaurantId: string;
      amountXof: number;
      paymentRef: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const updated = await conn('reservations')
      .where({ id: params.reservationId, restaurant_id: params.restaurantId })
      .whereIn('deposit_status', ['PENDING', 'NONE'])
      .whereIn('status', ['PENDING', 'CONFIRMED'])
      .update({
        status: 'CONFIRMED',
        deposit_status: 'PAID',
        deposit_paid_xof: params.amountXof,
        deposit_payment_ref: params.paymentRef,
        deposit_paid_at: params.now,
      });

    if (Number(updated) === 0) {
      return null;
    }

    const row = (await conn('reservations')
      .select('*')
      .where({ id: params.reservationId, restaurant_id: params.restaurantId })
      .first()) as Record<string, unknown> | undefined;
    if (!row) return null;

    const customerName = String(row.customer_name || '');
    const partySize = Number(row.party_size || 1);
    const reservedAt = String(row.reserved_at || params.now);
    const method = String(row.deposit_payment_method || 'WAVE');

    await conn('notifications').insert({
      id: generateId('ntf'),
      restaurant_id: params.restaurantId,
      type: 'RESERVATION_NEW',
      title: `Nouvelle réservation confirmée · ${customerName}`,
      message: `${partySize} couverts le ${new Date(reservedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} — Acompte réglé : ${params.amountXof.toLocaleString('fr-FR')} FCFA (${method})`,
      stock_id: null,
      email_dispatched: 0,
      email_recipients: '',
      email_status: 'SKIPPED',
      is_read: 0,
      created_at: params.now,
    });

    return row;
  }

  async markPendingReservationDepositTerminalStatus(
    reservationId: string,
    restaurantId: string,
    terminalStatus: 'CANCELLED' | 'FAILED',
    trx?: Knex | Knex.Transaction,
  ) {
    return this.kx(trx)('reservations')
      .where({
        id: reservationId,
        restaurant_id: restaurantId,
        deposit_status: 'PENDING',
      })
      .update({
        deposit_status: terminalStatus,
        status: 'CANCELLED',
      });
  }
}
