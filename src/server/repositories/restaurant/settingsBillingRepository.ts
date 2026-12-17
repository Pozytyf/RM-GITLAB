import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { decryptSecret, encryptSecret } from '../../secrets.ts';
import type { StockOutPolicy } from '../../../shared/stockUnits.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class SettingsBillingRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'restaurants', tenantColumn: 'restaurant_id' });
  }

  async findRestaurantSettings(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const resto = (await conn('restaurants')
      .select(
        'id',
        'name',
        'slug',
        'logo_url as logoUrl',
        'email',
        'phone',
        'address',
        'city',
        'country',
        'currency',
        'timezone',
        'tax_rate_percent as taxRatePercent',
        'service_fee_percent as serviceFeePercent',
        'opening_hours as openingHours',
        'payment_mode as paymentMode',
        'payment_provider as paymentProvider',
        'payment_gateway_url as paymentGatewayUrl',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
        'whatsapp_enabled as whatsappEnabled',
        'whatsapp_phone_number_id as whatsappPhoneNumberId',
        'whatsapp_access_token as whatsappAccessToken',
        'printer_settings_json as printerSettingsJson',
        conn.raw('COALESCE(storefront_enabled, 1) as "storefrontEnabled"'),
        conn.raw('COALESCE(delivery_enabled, 1) as "deliveryEnabled"'),
        'latitude',
        'longitude',
        conn.raw('COALESCE(delivery_base_fee_xof, 1000) as "deliveryBaseFeeXof"'),
        conn.raw('COALESCE(delivery_per_km_xof, 300) as "deliveryPerKmXof"'),
        conn.raw('COALESCE(delivery_max_km, 25) as "deliveryMaxKm"'),
        conn.raw("COALESCE(delivery_zones_json, '[]') as \"deliveryZonesJson\""),
        conn.raw("COALESCE(pickup_slots_json, '[]') as \"pickupSlotsJson\""),
        conn.raw('COALESCE(loyalty_enabled, 1) as "loyaltyEnabled"'),
        conn.raw('COALESCE(loyalty_points_per_1000_xof, 10) as "loyaltyPointsPer1000Xof"'),
        conn.raw('COALESCE(loyalty_xof_per_point, 25) as "loyaltyXofPerPoint"'),
        conn.raw('COALESCE(reservation_enabled, 1) as "reservationEnabled"'),
        conn.raw('COALESCE(reservation_deposit_xof, 5000) as "reservationDepositXof"'),
        conn.raw("COALESCE(reservation_conditions, '') as \"reservationConditions\""),
        conn.raw("COALESCE(stock_out_policy, 'ALLOW_NEGATIVE') as \"stockOutPolicy\""),
        'status',
        'created_at as createdAt',
      )
      .where('id', rid)
      .first()) as Record<string, unknown>;

    const sub = await conn('subscriptions as s')
      .join('plans as p', 'p.id', 's.plan_id')
      .select(
        's.id',
        's.plan_id as planId',
        's.status',
        's.billing_cycle as billingCycle',
        's.trial_ends_at as trialEndsAt',
        's.current_period_start as currentPeriodStart',
        's.current_period_end as currentPeriodEnd',
        'p.code as planCode',
        'p.name as planName',
        'p.price_monthly_xof as priceMonthlyXof',
        'p.price_yearly_xof as priceYearlyXof',
      )
      .where('s.restaurant_id', rid)
      .orderBy('s.created_at', 'desc')
      .first();

    if (resto) {
      if (typeof resto.payment_secret_key === 'string' && resto.payment_secret_key) {
        resto.payment_secret_key = decryptSecret(resto.payment_secret_key);
      }
      if (typeof resto.payment_webhook_secret === 'string' && resto.payment_webhook_secret) {
        resto.payment_webhook_secret = decryptSecret(resto.payment_webhook_secret);
      }
      if (typeof resto.whatsappAccessToken === 'string' && resto.whatsappAccessToken) {
        resto.whatsappAccessToken = decryptSecret(resto.whatsappAccessToken);
      }
    }

    return { resto, sub };
  }

  async findSubscriptionPortal(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const currentSubscription = (await conn('subscriptions as s')
      .join('plans as p', 'p.id', 's.plan_id')
      .select(
        's.id',
        's.plan_id as planId',
        's.billing_cycle as billingCycle',
        's.status',
        's.trial_ends_at as trialEndsAt',
        's.current_period_start as currentPeriodStart',
        's.current_period_end as currentPeriodEnd',
        conn.raw('COALESCE(s.auto_renew, 1) as "autoRenew"'),
        conn.raw("COALESCE(s.preferred_payment_method, 'WAVE') as \"preferredPaymentMethod\""),
        'p.name as planName',
        'p.code as planCode',
        'p.price_monthly_xof as priceMonthlyXof',
        'p.price_yearly_xof as priceYearlyXof',
        'p.max_tables as maxTables',
        'p.max_staff as maxStaff',
        'p.max_menu_items as maxMenuItems',
      )
      .where('s.restaurant_id', rid)
      .orderBy('s.created_at', 'desc')
      .first()) as Record<string, unknown> | undefined;

    const tablesRow = (await conn('dining_tables')
      .where('restaurant_id', rid)
      .count<{ c: number | string }>('* as c')
      .first());
    const staffRow = (await conn('restaurant_members')
      .where({ restaurant_id: rid, status: 'ACTIVE' })
      .count<{ c: number | string }>('* as c')
      .first());
    const menuRow = (await conn('menu_items')
      .where('restaurant_id', rid)
      .whereNull('deleted_at')
      .count<{ c: number | string }>('* as c')
      .first());

    const plansRows = (await conn('plans')
      .select(
        'id',
        'code',
        'name',
        'tagline',
        'price_monthly_xof as priceMonthlyXof',
        'price_yearly_xof as priceYearlyXof',
        'trial_days as trialDays',
        'max_tables as maxTables',
        'max_staff as maxStaff',
        'max_menu_items as maxMenuItems',
        'is_featured as isFeatured',
        'features_json',
      )
      .where('active', 1)
      .orderBy('price_monthly_xof', 'asc')) as Array<Record<string, unknown>>;

    const invoices = (await conn('platform_invoices')
      .select(
        'id',
        'invoice_number as invoiceNumber',
        'restaurant_id as restaurantId',
        'subscription_id as subscriptionId',
        'amount_xof as amountXof',
        'status',
        'payment_method as paymentMethod',
        'mode',
        conn.raw("COALESCE(payment_token, '') as \"paymentToken\""),
        conn.raw("COALESCE(checkout_url, '') as \"checkoutUrl\""),
        'plan_id as planId',
        conn.raw("COALESCE(billing_cycle, 'MONTHLY') as \"billingCycle\""),
        conn.raw('COALESCE(is_renewal, 0) as "isRenewal"'),
        'paid_at as paidAt',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(30)) as Array<Record<string, unknown>>;

    return {
      currentSubscription: currentSubscription
        ? {
            ...currentSubscription,
            autoRenew: Boolean(currentSubscription.autoRenew),
          }
        : null,
      usage: {
        tablesCount: Number(tablesRow?.c || 0),
        staffCount: Number(staffRow?.c || 0),
        menuItemsCount: Number(menuRow?.c || 0),
      },
      plans: plansRows.map((p) => ({
        ...p,
        isFeatured: Boolean(p.isFeatured),
        features: JSON.parse(String(p.features_json || '[]')),
      })),
      invoices: invoices.map((inv) => ({
        ...inv,
        isRenewal: Boolean(inv.isRenewal),
      })),
    };
  }

  async findPlanById(planId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('plans')
      .select('id', 'code', 'name', 'price_monthly_xof', 'price_yearly_xof', 'active')
      .where({ id: planId, active: 1 })
      .first()) as
      | {
          id: string;
          code: string;
          name: string;
          price_monthly_xof: number;
          price_yearly_xof: number;
          active: number;
        }
      | undefined;
  }

  async findCurrentSubscriptionRow(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return (await conn('subscriptions')
      .select(
        'id',
        'plan_id',
        'billing_cycle',
        'status',
        'current_period_start',
        'current_period_end',
        conn.raw('COALESCE(auto_renew, 1) as auto_renew'),
        conn.raw("COALESCE(preferred_payment_method, 'WAVE') as preferred_payment_method"),
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .first()) as
      | {
          id: string;
          plan_id: string;
          billing_cycle: 'MONTHLY' | 'YEARLY';
          status: string;
          current_period_start: string;
          current_period_end: string;
          auto_renew: number;
          preferred_payment_method: string;
        }
      | undefined;
  }

  async updateSubscriptionAutoRenew(
    rid: string,
    autoRenew: boolean,
    preferredPaymentMethod?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const current = await this.findCurrentSubscriptionRow(rid, trx);
    if (!current) return null;
    const patch: Record<string, unknown> = { auto_renew: autoRenew ? 1 : 0 };
    if (preferredPaymentMethod) {
      patch.preferred_payment_method = preferredPaymentMethod;
    }
    await conn('subscriptions')
      .where({ id: current.id, restaurant_id: rid })
      .update(patch);
    return current.id;
  }

  async createPendingSubscriptionInvoice(
    params: {
      invoiceId: string;
      invoiceNumber: string;
      rid: string;
      subscriptionId: string | null;
      planId: string;
      billingCycle: 'MONTHLY' | 'YEARLY';
      amountXof: number;
      paymentMethod: string;
      mode: string;
      paymentToken: string;
      checkoutUrl: string;
      isRenewal: boolean;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('platform_invoices').insert({
      id: params.invoiceId,
      invoice_number: params.invoiceNumber,
      restaurant_id: params.rid,
      subscription_id: params.subscriptionId,
      amount_xof: params.amountXof,
      status: 'PENDING',
      payment_method: params.paymentMethod,
      mode: params.mode,
      payment_token: params.paymentToken,
      checkout_url: params.checkoutUrl,
      plan_id: params.planId,
      billing_cycle: params.billingCycle,
      is_renewal: params.isRenewal ? 1 : 0,
      paid_at: null,
      created_at: params.now,
    });
  }

  async findSubscriptionInvoiceByIdOrToken(
    params: {
      rid?: string;
      invoiceId?: string;
      paymentToken?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const applyLock = <T extends Knex.QueryBuilder>(qb: T): T => {
      if (trx && getDbClientType(conn) === 'pg') {
        qb.forUpdate();
      }
      return qb;
    };
    if (params.invoiceId && params.rid) {
      return (await applyLock(
        conn('platform_invoices').where({ id: params.invoiceId, restaurant_id: params.rid }),
      ).first()) as Record<string, unknown> | undefined;
    }
    if (params.invoiceId) {
      return (await applyLock(
        conn('platform_invoices').where({ id: params.invoiceId }),
      ).first()) as Record<string, unknown> | undefined;
    }
    if (params.paymentToken && params.rid) {
      return (await applyLock(
        conn('platform_invoices').where({
          payment_token: params.paymentToken,
          restaurant_id: params.rid,
        }),
      ).first()) as Record<string, unknown> | undefined;
    }
    if (params.paymentToken) {
      return (await applyLock(
        conn('platform_invoices').where({ payment_token: params.paymentToken }),
      ).first()) as Record<string, unknown> | undefined;
    }
    return undefined;
  }

  async markPendingSubscriptionInvoiceTerminalStatus(
    invoiceId: string,
    status: 'CANCELLED' | 'FAILED',
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('platform_invoices')
      .where({ id: invoiceId, status: 'PENDING' })
      .update({ status });
  }

  async completePendingSubscriptionInvoice(
    params: {
      invoiceId: string;
      rid: string;
      planId: string;
      billingCycle: 'MONTHLY' | 'YEARLY';
      paymentMethod: string;
      paymentToken: string;
      autoRenew?: boolean;
      periodStart: string;
      periodEnd: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const existingSub = await this.findCurrentSubscriptionRow(params.rid, trx);
    let subscriptionId: string;
    if (existingSub) {
      subscriptionId = existingSub.id;
      const nextAutoRenew =
        typeof params.autoRenew === 'boolean'
          ? params.autoRenew
            ? 1
            : 0
          : existingSub.auto_renew;
      await conn('subscriptions')
        .where({ id: subscriptionId, restaurant_id: params.rid })
        .update({
          plan_id: params.planId,
          billing_cycle: params.billingCycle,
          status: 'ACTIVE',
          past_due_since: null,
          expired_at: null,
          current_period_start: params.periodStart,
          current_period_end: params.periodEnd,
          preferred_payment_method: params.paymentMethod,
          last_payment_token: params.paymentToken,
          auto_renew: nextAutoRenew,
        });
    } else {
      subscriptionId = generateId('sub');
      await conn('subscriptions').insert({
        id: subscriptionId,
        restaurant_id: params.rid,
        plan_id: params.planId,
        billing_cycle: params.billingCycle,
        status: 'ACTIVE',
        trial_ends_at: null,
        current_period_start: params.periodStart,
        current_period_end: params.periodEnd,
        auto_renew: params.autoRenew === false ? 0 : 1,
        preferred_payment_method: params.paymentMethod,
        last_payment_token: params.paymentToken,
        created_at: params.now,
      });
    }

    await conn('restaurants').where('id', params.rid).update({ status: 'ACTIVE' });
    await conn('tenants').where('id', params.rid).update({ status: 'ACTIVE' });
    await conn('platform_invoices')
      .where({ id: params.invoiceId, restaurant_id: params.rid })
      .update({
        status: 'PAID',
        subscription_id: subscriptionId,
        paid_at: params.now,
      });

    return subscriptionId;
  }

  async activateRestaurantSubscriptionCheckout(
    params: {
      rid: string;
      planId: string;
      billingCycle: 'MONTHLY' | 'YEARLY';
      amountXof: number;
      paymentMethod: string;
      mode: string;
      paymentToken?: string;
      autoRenew?: boolean;
      isRenewal?: boolean;
      periodStart: string;
      periodEnd: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const existingSub = (await conn('subscriptions')
      .select('id', 'auto_renew')
      .where('restaurant_id', params.rid)
      .orderBy('created_at', 'desc')
      .first()) as { id: string; auto_renew?: number } | undefined;

    let subscriptionId: string;
    if (existingSub) {
      subscriptionId = existingSub.id;
      const nextAutoRenew =
        typeof params.autoRenew === 'boolean'
          ? params.autoRenew
            ? 1
            : 0
          : existingSub.auto_renew ?? 1;
      await conn('subscriptions')
        .where({ id: subscriptionId, restaurant_id: params.rid })
        .update({
          plan_id: params.planId,
          billing_cycle: params.billingCycle,
          status: 'ACTIVE',
          past_due_since: null,
          expired_at: null,
          current_period_start: params.periodStart,
          current_period_end: params.periodEnd,
          auto_renew: nextAutoRenew,
          preferred_payment_method: params.paymentMethod,
          last_payment_token: params.paymentToken || '',
        });
    } else {
      subscriptionId = generateId('sub');
      await conn('subscriptions').insert({
        id: subscriptionId,
        restaurant_id: params.rid,
        plan_id: params.planId,
        billing_cycle: params.billingCycle,
        status: 'ACTIVE',
        trial_ends_at: null,
        current_period_start: params.periodStart,
        current_period_end: params.periodEnd,
        auto_renew: params.autoRenew === false ? 0 : 1,
        preferred_payment_method: params.paymentMethod,
        last_payment_token: params.paymentToken || '',
        created_at: params.now,
      });
    }

    await conn('restaurants').where('id', params.rid).update({ status: 'ACTIVE' });
    await conn('tenants').where('id', params.rid).update({ status: 'ACTIVE' });

    const invoiceId = generateId('inv');
    const year = new Date().getFullYear();
    const seq = Math.floor(1000 + Math.random() * 9000);
    const invoiceNumber = `INV-${year}-${seq}`;

    await conn('platform_invoices').insert({
      id: invoiceId,
      invoice_number: invoiceNumber,
      restaurant_id: params.rid,
      subscription_id: subscriptionId,
      amount_xof: params.amountXof,
      status: 'PAID',
      payment_method: params.paymentMethod,
      mode: params.mode,
      payment_token: params.paymentToken || '',
      checkout_url: '',
      plan_id: params.planId,
      billing_cycle: params.billingCycle,
      is_renewal: params.isRenewal ? 1 : 0,
      paid_at: params.now,
      created_at: params.now,
    });

    return { subscriptionId, invoiceId, invoiceNumber };
  }

  async findWhatsappLogs(
    rid: string,
    limit = 30,
    trx?: Knex | Knex.Transaction,
  ) {
    return await this.kx(trx)('whatsapp_logs')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'recipient_phone as recipientPhone',
        'message_type as messageType',
        'body',
        'status',
        'external_message_id as externalMessageId',
        'error_message as errorMessage',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(limit);
  }

  async updateRestaurantSettings(
    rid: string,
    params: {
      name: string | null;
      logoUrl?: string | null;
      phone: string | null;
      address: string | null;
      city: string | null;
      openingHours: string | null;
      taxRatePercent: number | null;
      paymentMode: string | null;
      paymentProvider?: string;
      paymentGatewayUrl?: string;
      paymentPublicKey?: string;
      paymentSecretKey?: string;
      paymentWebhookSecret?: string;
      printerSettingsJson?: string;
      whatsappEnabled?: boolean;
      whatsappPhoneNumberId?: string;
      whatsappAccessToken?: string;
      storefrontEnabled?: boolean;
      deliveryEnabled?: boolean;
      latitude?: number | null;
      longitude?: number | null;
      deliveryBaseFeeXof?: number;
      deliveryPerKmXof?: number;
      deliveryMaxKm?: number;
      deliveryZonesJson?: string;
      pickupSlotsJson?: string;
      loyaltyEnabled?: boolean;
      loyaltyPointsPer1000Xof?: number;
      loyaltyXofPerPoint?: number;
      reservationEnabled?: boolean;
      reservationDepositXof?: number;
      reservationConditions?: string;
      stockOutPolicy?: StockOutPolicy;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const patch: Record<string, unknown> = {};
    if (params.name !== null) patch.name = params.name;
    if (params.logoUrl !== undefined) patch.logo_url = params.logoUrl;
    if (params.phone !== null) patch.phone = params.phone;
    if (params.address !== null) patch.address = params.address;
    if (params.city !== null) patch.city = params.city;
    if (params.openingHours !== null) patch.opening_hours = params.openingHours;
    if (params.taxRatePercent !== null) patch.tax_rate_percent = params.taxRatePercent;
    if (params.paymentMode !== null) patch.payment_mode = params.paymentMode;
    if (params.paymentProvider && params.paymentProvider.trim()) {
      patch.payment_provider = params.paymentProvider.trim().toUpperCase();
    }
    if (params.paymentGatewayUrl !== undefined) {
      patch.payment_gateway_url = params.paymentGatewayUrl.trim();
    }
    if (params.printerSettingsJson !== undefined && params.printerSettingsJson !== null) {
      patch.printer_settings_json = params.printerSettingsJson;
    }

    if (params.paymentPublicKey !== undefined) {
      patch.payment_public_key = params.paymentPublicKey.trim();
    }
    if (params.paymentSecretKey && params.paymentSecretKey.trim()) {
      patch.payment_secret_key = encryptSecret(params.paymentSecretKey.trim());
    }
    if (params.paymentWebhookSecret && params.paymentWebhookSecret.trim()) {
      patch.payment_webhook_secret = encryptSecret(params.paymentWebhookSecret.trim());
    }

    if (typeof params.whatsappEnabled === 'boolean') {
      patch.whatsapp_enabled = params.whatsappEnabled ? 1 : 0;
    }
    if (params.whatsappPhoneNumberId !== undefined) {
      patch.whatsapp_phone_number_id = params.whatsappPhoneNumberId;
    }
    if (params.whatsappAccessToken && params.whatsappAccessToken.trim().length > 0) {
      patch.whatsapp_access_token = encryptSecret(params.whatsappAccessToken.trim());
    }
    if (typeof params.storefrontEnabled === 'boolean') {
      patch.storefront_enabled = params.storefrontEnabled ? 1 : 0;
    }
    if (typeof params.deliveryEnabled === 'boolean') {
      patch.delivery_enabled = params.deliveryEnabled ? 1 : 0;
    }
    if (params.latitude !== undefined) {
      patch.latitude = params.latitude;
    }
    if (params.longitude !== undefined) {
      patch.longitude = params.longitude;
    }
    if (params.deliveryBaseFeeXof !== undefined) {
      patch.delivery_base_fee_xof = params.deliveryBaseFeeXof;
    }
    if (params.deliveryPerKmXof !== undefined) {
      patch.delivery_per_km_xof = params.deliveryPerKmXof;
    }
    if (params.deliveryMaxKm !== undefined) {
      patch.delivery_max_km = params.deliveryMaxKm;
    }
    if (params.deliveryZonesJson !== undefined) {
      patch.delivery_zones_json = params.deliveryZonesJson;
    }
    if (params.pickupSlotsJson !== undefined) {
      patch.pickup_slots_json = params.pickupSlotsJson;
    }
    if (typeof params.loyaltyEnabled === 'boolean') {
      patch.loyalty_enabled = params.loyaltyEnabled ? 1 : 0;
    }
    if (params.loyaltyPointsPer1000Xof !== undefined) {
      patch.loyalty_points_per_1000_xof = params.loyaltyPointsPer1000Xof;
    }
    if (params.loyaltyXofPerPoint !== undefined) {
      patch.loyalty_xof_per_point = params.loyaltyXofPerPoint;
    }
    if (typeof params.reservationEnabled === 'boolean') {
      patch.reservation_enabled = params.reservationEnabled ? 1 : 0;
    }
    if (params.reservationDepositXof !== undefined) {
      patch.reservation_deposit_xof = params.reservationDepositXof;
    }
    if (params.reservationConditions !== undefined) {
      patch.reservation_conditions = params.reservationConditions;
    }
    if (params.stockOutPolicy !== undefined) {
      patch.stock_out_policy = params.stockOutPolicy;
    }

    if (Object.keys(patch).length > 0) {
      await conn('restaurants').where('id', rid).update(patch);
      if (params.name !== null) {
        await conn('tenants').where('id', rid).update({ name: params.name });
      }
    }
  }

  async findTicketsForRestaurant(rid: string, trx?: Knex | Knex.Transaction) {
    return await this.kx(trx)('support_tickets')
      .select(
        'id',
        'subject',
        'category',
        'priority',
        'status',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc');
  }

  async createSupportTicket(
    params: {
      rid: string;
      email: string;
      fullName: string;
      role: string;
      subject: string;
      category: string;
      priority: string;
      message: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('tkt');
    const now = new Date().toISOString();
    await conn('support_tickets').insert({
      id,
      restaurant_id: params.rid,
      created_by_email: params.email,
      subject: params.subject,
      category: params.category,
      priority: params.priority,
      status: 'OPEN',
      created_at: now,
    });
    await conn('ticket_messages').insert({
      id: generateId('tmsg'),
      ticket_id: id,
      author: params.fullName,
      role: params.role,
      body: params.message,
      created_at: now,
    });
    return id;
  }
}
