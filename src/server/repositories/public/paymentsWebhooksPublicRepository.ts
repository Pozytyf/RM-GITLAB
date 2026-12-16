import type { Knex } from 'knex';
import { getDbClientType } from '../../knex.ts';
import { decryptSecret } from '../../secrets.ts';
import { BaseRepository } from '../BaseRepository.ts';
import type { OrderingPublicRepository } from './orderingPublicRepository.ts';

export class PaymentsWebhooksPublicRepository extends BaseRepository {
  constructor(private readonly orderingRepo: OrderingPublicRepository) {
    super({ tableName: 'payments', tenantColumn: 'restaurant_id' });
  }

  async findOrderForQrPayment(
    token: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const row = (await this.kx(trx)('orders as o')
      .join('qr_codes as q', function () {
        this.on('q.table_id', '=', 'o.table_id').andOn(
          'q.restaurant_id',
          '=',
          'o.restaurant_id',
        );
      })
      .join('restaurants as r', 'r.id', 'o.restaurant_id')
      .select(
        'o.id',
        'o.restaurant_id',
        'o.table_id',
        'o.order_number',
        'o.status',
        'o.total_xof',
        'o.paid_xof',
        'o.customer_phone',
        'r.name as restaurant_name',
        'r.payment_mode',
        'r.payment_provider',
        'r.payment_gateway_url',
        'r.payment_public_key',
        'r.payment_secret_key',
        'r.payment_webhook_secret',
        'r.status as restaurant_status',
        'r.deleted_at',
        'q.status as qr_status',
      )
      .where({ 'q.token': token, 'o.id': orderId })
      .first()) as
      | {
          id: string;
          restaurant_id: string;
          table_id: string;
          order_number: string;
          status: string;
          total_xof: number;
          paid_xof: number;
          customer_phone: string;
          restaurant_name: string;
          payment_mode: string;
          payment_provider: string;
          payment_gateway_url: string;
          payment_public_key: string;
          payment_secret_key: string;
          payment_webhook_secret: string;
          restaurant_status: string;
          deleted_at: string | null;
          qr_status: string;
        }
      | undefined;

    if (!row) return undefined;
    return {
      ...row,
      payment_secret_key: row.payment_secret_key
        ? decryptSecret(row.payment_secret_key)
        : row.payment_secret_key,
      payment_webhook_secret: row.payment_webhook_secret
        ? decryptSecret(row.payment_webhook_secret)
        : row.payment_webhook_secret,
    };
  }

  async findOrderForStorefrontPayment(
    slug: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const row = (await this.kx(trx)('orders as o')
      .join('restaurants as r', 'r.id', 'o.restaurant_id')
      .select(
        'o.id',
        'o.restaurant_id',
        'o.order_number',
        'o.status',
        'o.order_type',
        'o.total_xof',
        'o.paid_xof',
        'o.customer_phone',
        'r.name as restaurant_name',
        'r.payment_mode',
        'r.payment_provider',
        'r.payment_gateway_url',
        'r.payment_public_key',
        'r.payment_secret_key',
        'r.payment_webhook_secret',
        'r.status as restaurant_status',
        'r.deleted_at',
      )
      .where({ 'r.slug': slug, 'o.id': orderId })
      .whereIn('o.order_type', ['CLICK_COLLECT', 'DELIVERY'])
      .first()) as
      | {
          id: string;
          restaurant_id: string;
          order_number: string;
          status: string;
          order_type: string;
          total_xof: number;
          paid_xof: number;
          customer_phone: string;
          restaurant_name: string;
          payment_mode: string;
          payment_provider: string;
          payment_gateway_url: string;
          payment_public_key: string;
          payment_secret_key: string;
          payment_webhook_secret: string;
          restaurant_status: string;
          deleted_at: string | null;
        }
      | undefined;

    if (!row) return undefined;
    return {
      ...row,
      payment_secret_key: row.payment_secret_key
        ? decryptSecret(row.payment_secret_key)
        : row.payment_secret_key,
      payment_webhook_secret: row.payment_webhook_secret
        ? decryptSecret(row.payment_webhook_secret)
        : row.payment_webhook_secret,
    };
  }

  async findRestaurantPaymentConfigById(
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const row = (await this.kx(trx)('restaurants')
      .select(
        'id',
        'payment_mode',
        'payment_provider',
        'payment_gateway_url',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
      )
      .where('id', restaurantId)
      .first()) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      ...row,
      payment_secret_key: row.payment_secret_key
        ? decryptSecret(String(row.payment_secret_key))
        : row.payment_secret_key,
      payment_webhook_secret: row.payment_webhook_secret
        ? decryptSecret(String(row.payment_webhook_secret))
        : row.payment_webhook_secret,
    };
  }

  async findQrPaymentByIdempotencyKey(
    restaurantId: string,
    idempotencyKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('payments')
      .select(
        'id',
        'order_id as orderId',
        'amount_xof as amountXof',
        'method',
        'mode',
        'reference',
        'status',
        'checkout_url as checkoutUrl',
        'provider_token as providerToken',
        'created_at as createdAt',
      )
      .where({ restaurant_id: restaurantId, idempotency_key: idempotencyKey })
      .first()) as Record<string, unknown> | undefined;
  }

  async findPendingPaymentForOrder(
    restaurantId: string,
    orderId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const query = conn('payments')
      .select(
        'id',
        'order_id as orderId',
        'amount_xof as amountXof',
        'method',
        'mode',
        'reference',
        'status',
        'checkout_url as checkoutUrl',
        'provider_token as providerToken',
        'created_at as createdAt',
      )
      .where({
        restaurant_id: restaurantId,
        order_id: orderId,
        status: 'PENDING',
      })
      .where(function () {
        this.whereNull('provider').orWhereNot('provider', 'CASH_ON_SITE');
      })
      .orderBy('created_at', 'desc');
    if (trx && getDbClientType(conn) === 'pg') query.forUpdate();
    return (await query.first()) as Record<string, unknown> | undefined;
  }

  async insertPublicOrderPayment(
    params: {
      paymentId: string;
      restaurantId: string;
      orderId: string;
      amountXof: number;
      method: string;
      mode: string;
      reference: string;
      idempotencyKey: string | null;
      newPaidXof: number;
      fullyPaid: boolean;
      now: string;
      status?: 'PAID' | 'PENDING';
      provider?: string;
      providerToken?: string | null;
      checkoutUrl?: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const paymentStatus = params.status || 'PAID';
    await conn('payments').insert({
      id: params.paymentId,
      restaurant_id: params.restaurantId,
      order_id: params.orderId,
      amount_xof: params.amountXof,
      method: params.method,
      status: paymentStatus,
      mode: params.mode,
      currency: 'XOF',
      provider: params.provider || (paymentStatus === 'PENDING' ? 'UNIVERSAL_API' : 'SANDBOX'),
      provider_token: params.providerToken || null,
      checkout_url: params.checkoutUrl || null,
      reference: params.reference,
      idempotency_key: params.idempotencyKey,
      created_by_user_id: null,
      confirmed_at: paymentStatus === 'PAID' ? params.now : null,
      updated_at: params.now,
      created_at: params.now,
    });

    if (paymentStatus === 'PAID') {
      await conn('orders')
        .where({ id: params.orderId, restaurant_id: params.restaurantId })
        .update({
          paid_xof: params.newPaidXof,
          updated_at: params.now,
          ...(params.fullyPaid ? { status: 'PAID', service_status: 'CLOSED' } : {}),
        });
    }
  }

  async findPaymentByIdOrToken(
    params: { paymentId?: string; providerToken?: string },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('payments').select('*');
    if (params.paymentId) {
      qb.where('id', params.paymentId);
    } else if (params.providerToken) {
      qb.where('provider_token', params.providerToken);
    } else {
      return undefined;
    }
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb.first()) as Record<string, unknown> | undefined;
  }

  async confirmPendingOrderPayment(
    params: {
      paymentId: string;
      restaurantId: string;
      orderId: string;
      amountXof: number;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const order = await this.orderingRepo.findOrderForUpdate(params.orderId, params.restaurantId, trx);
    if (!order || order.status === 'CANCELLED') {
      return null;
    }
    const pendingPayment = await conn('payments')
      .select('id')
      .where({
        id: params.paymentId,
        restaurant_id: params.restaurantId,
        order_id: params.orderId,
        status: 'PENDING',
      })
      .first();
    if (!pendingPayment) {
      return null;
    }
    const remaining = Number(order.total_xof) - Number(order.paid_xof);
    if (
      !Number.isFinite(params.amountXof) ||
      params.amountXof <= 0 ||
      params.amountXof > remaining
    ) {
      return null;
    }
    const newPaid = Number(order.paid_xof) + params.amountXof;
    const fullyPaid = newPaid === Number(order.total_xof);

    await conn('payments')
      .where({ id: params.paymentId, restaurant_id: params.restaurantId, status: 'PENDING' })
      .update({
        status: 'PAID',
        confirmed_at: params.now,
        updated_at: params.now,
      });

    await conn('orders')
      .where({ id: params.orderId, restaurant_id: params.restaurantId })
      .update({
        paid_xof: newPaid,
        updated_at: params.now,
        ...(fullyPaid ? { status: 'PAID', service_status: 'CLOSED' } : {}),
      });

    if (fullyPaid && order.table_id) {
      const remainingActive = (await conn('orders')
        .where({ table_id: order.table_id, restaurant_id: params.restaurantId })
        .whereNotIn('status', ['PAID', 'CANCELLED'])
        .count<{ c: number | string }>('* as c')
        .first());
      if (Number(remainingActive?.c || 0) === 0) {
        await conn('dining_tables')
          .where({ id: order.table_id, restaurant_id: params.restaurantId })
          .update({ status: 'AVAILABLE' });
      }
    }

    return {
      order,
      newPaid,
      fullyPaid,
    };
  }

  async markPendingPaymentTerminalStatus(
    paymentId: string,
    restaurantId: string,
    status: 'CANCELLED' | 'FAILED',
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('payments')
      .where({ id: paymentId, restaurant_id: restaurantId, status: 'PENDING' })
      .update({ status, updated_at: new Date().toISOString() });
  }

  async findWebhookEventByKey(
    eventKey: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('payment_webhook_events')
      .where('event_key', eventKey)
      .first()) as Record<string, unknown> | undefined;
  }

  async recordWebhookEvent(
    params: {
      id: string;
      provider: string;
      eventKey: string;
      providerToken: string | null;
      targetType: 'SUBSCRIPTION_INVOICE' | 'ORDER_PAYMENT' | 'RESERVATION_DEPOSIT';
      targetId: string | null;
      restaurantId: string | null;
      status: 'PROCESSED' | 'IGNORED' | 'REJECTED';
      amountXof: number | null;
      currency: string | null;
      payloadHash: string;
      errorMessage?: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('payment_webhook_events')
      .insert({
        id: params.id,
        provider: params.provider,
        event_key: params.eventKey,
        provider_token: params.providerToken,
        target_type: params.targetType,
        target_id: params.targetId,
        restaurant_id: params.restaurantId,
        status: params.status,
        amount_xof: params.amountXof,
        currency: params.currency,
        payload_hash: params.payloadHash,
        error_message: params.errorMessage || '',
        received_at: params.now,
        processed_at: params.now,
      })
      .onConflict('event_key')
      .merge({
        status: params.status,
        amount_xof: params.amountXof,
        currency: params.currency,
        payload_hash: params.payloadHash,
        error_message: params.errorMessage || '',
        processed_at: params.now,
      });
  }
}
