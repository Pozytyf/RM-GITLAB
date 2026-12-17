import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import { decryptSecret, encryptSecret } from '../secrets.ts';
import { AppError } from '../services/errors.ts';
import { getDbClientType } from '../knex.ts';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';

export class SuperadminRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'tenants', tenantColumn: 'id' });
  }

  async getPlatformDashboardData(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const nowIso = new Date().toISOString();
    const inSevenDaysIso = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const rawCounts = (await conn('restaurants')
      .whereNull('deleted_at')
      .select(
        conn.raw('COUNT(*) as total'),
        conn.raw("SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) as active"),
        conn.raw("SUM(CASE WHEN status = 'TRIAL' THEN 1 ELSE 0 END) as trial"),
        conn.raw("SUM(CASE WHEN status = 'SUSPENDED' THEN 1 ELSE 0 END) as suspended"),
      )
      .first()) as unknown as {
      total: number | string;
      active: number | string | null;
      trial: number | string | null;
      suspended: number | string | null;
    };
    const counts = {
      total: Number(rawCounts?.total || 0),
      active: Number(rawCounts?.active || 0),
      trial: Number(rawCounts?.trial || 0),
      suspended: Number(rawCounts?.suspended || 0),
    };

    const rawActiveSubs = (await conn('subscriptions')
      .whereIn('status', ['ACTIVE', 'TRIAL'])
      .count<{ c: number | string }>('* as c')
      .first());
    const activeSubs = { c: Number(rawActiveSubs?.c || 0) };

    const rawMrr = (await conn('subscriptions as s')
      .join('plans as p', 'p.id', 's.plan_id')
      .join('restaurants as r', 'r.id', 's.restaurant_id')
      .where('s.status', 'ACTIVE')
      .whereNull('r.deleted_at')
      .select(
        conn.raw(
          `COALESCE(SUM(
            CASE
              WHEN s.billing_cycle = 'YEARLY' THEN ROUND(p.price_yearly_xof / 12.0)
              ELSE p.price_monthly_xof
            END
          ), 0) as mrr_xof`,
        ),
      )
      .first()) as unknown as { mrr_xof: number | string };
    const mrrRow = { mrr_xof: Number(rawMrr?.mrr_xof || 0) };

    const rawTrialExpiring = (await conn('subscriptions as s')
      .join('restaurants as r', 'r.id', 's.restaurant_id')
      .where('s.status', 'TRIAL')
      .whereNull('r.deleted_at')
      .whereRaw('COALESCE(s.trial_ends_at, s.current_period_end) >= ?', [nowIso])
      .whereRaw('COALESCE(s.trial_ends_at, s.current_period_end) <= ?', [inSevenDaysIso])
      .count<{ c: number | string }>('* as c')
      .first());
    const trialExpiringRow = { c: Number(rawTrialExpiring?.c || 0) };

    const rawPlatformRev = (await conn('platform_invoices')
      .select(
        conn.raw("COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_xof ELSE 0 END), 0) as paid_xof"),
        conn.raw("COALESCE(SUM(CASE WHEN status = 'PENDING' THEN amount_xof ELSE 0 END), 0) as pending_xof"),
      )
      .first()) as unknown as { paid_xof: number | string; pending_xof: number | string };
    const platformRev = {
      paid_xof: Number(rawPlatformRev?.paid_xof || 0),
      pending_xof: Number(rawPlatformRev?.pending_xof || 0),
    };

    const rawOpenTickets = (await conn('support_tickets')
      .whereIn('status', ['OPEN', 'IN_PROGRESS'])
      .count<{ c: number | string }>('* as c')
      .first());
    const openTickets = { c: Number(rawOpenTickets?.c || 0) };

    const rawUsersCount = (await conn('users')
      .where('status', 'ACTIVE')
      .count<{ c: number | string }>('* as c')
      .first());
    const usersCount = { c: Number(rawUsersCount?.c || 0) };

    const rawLeadsCount = (await conn('contact_leads')
      .count<{ c: number | string }>('* as c')
      .first());
    const leadsCount = { c: Number(rawLeadsCount?.c || 0) };

    const recentRestaurants = await conn('restaurants as r')
      .leftJoin('subscriptions as s', 's.restaurant_id', 'r.id')
      .leftJoin('plans as p', 'p.id', 's.plan_id')
      .select(
        'r.id',
        'r.name',
        'r.city',
        'r.status',
        'r.created_at as createdAt',
        'p.name as planName',
        's.status as subscriptionStatus',
      )
      .whereNull('r.deleted_at')
      .orderBy('r.created_at', 'desc')
      .limit(6);

    const recentAudit = await conn('audit_logs')
      .select(
        'id',
        'actor_email as actorEmail',
        'actor_role as actorRole',
        'action',
        'target_type as targetType',
        'details',
        'created_at as createdAt',
      )
      .orderBy('created_at', 'desc')
      .limit(8);

    const monthlyRaw = (await conn('platform_invoices')
      .select(
        conn.raw('substr(created_at, 1, 7) as month'),
        conn.raw('COALESCE(SUM(amount_xof), 0) as revenue_xof'),
        conn.raw('COALESCE(SUM(amount_xof), 0) as "revenueXof"'),
        conn.raw('COUNT(*) as invoices'),
      )
      .where('status', 'PAID')
      .groupByRaw('substr(created_at, 1, 7)')
      .orderBy('month', 'asc')) as unknown as Array<{
      month: string;
      revenue_xof: number | string;
      revenueXof: number | string;
      invoices: number | string;
    }>;

    const monthlyPlatformSeries = monthlyRaw.map((m) => ({
      month: m.month,
      revenue_xof: Number(m.revenue_xof || 0),
      revenueXof: Number(m.revenueXof || 0),
      invoices: Number(m.invoices || 0),
    }));

    return {
      counts,
      activeSubs,
      mrrRow,
      trialExpiringRow,
      platformRev,
      openTickets,
      usersCount,
      leadsCount,
      recentRestaurants,
      recentAudit,
      monthlyPlatformSeries,
    };
  }

  async findAllRestaurants(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const rows = (await conn('restaurants as r')
      .leftJoin('subscriptions as s', 's.restaurant_id', 'r.id')
      .leftJoin('plans as p', 'p.id', 's.plan_id')
      .select(
        'r.id',
        'r.name',
        'r.slug',
        'r.email',
        'r.phone',
        'r.address',
        'r.city',
        'r.country',
        'r.status',
        'r.payment_mode as paymentMode',
        'r.payment_provider as paymentProvider',
        'r.created_at as createdAt',
        'r.deleted_at as deletedAt',
        'p.id as planId',
        'p.code as planCode',
        'p.name as planName',
        's.id as subscriptionId',
        's.status as subscriptionStatus',
        's.current_period_end as currentPeriodEnd',
        's.trial_ends_at as trialEndsAt',
        conn.raw(
          `(SELECT u.full_name FROM restaurant_members rm JOIN users u ON u.id = rm.user_id WHERE rm.restaurant_id = r.id AND rm.role = 'OWNER' LIMIT 1) as "ownerName"`,
        ),
        conn.raw(
          `(SELECT u.email FROM restaurant_members rm JOIN users u ON u.id = rm.user_id WHERE rm.restaurant_id = r.id AND rm.role = 'OWNER' LIMIT 1) as "ownerEmail"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) as "ordersCount"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM dining_tables dt WHERE dt.restaurant_id = r.id) as "tablesCount"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM restaurant_members rm WHERE rm.restaurant_id = r.id AND rm.status = 'ACTIVE') as "staffCount"`,
        ),
        conn.raw(
          `(SELECT COALESCE(SUM(o.total_xof), 0) FROM orders o WHERE o.restaurant_id = r.id AND o.status = 'PAID' AND o.created_at >= ?) as "monthlyVolumeXof"`,
          [thirtyDaysAgo],
        ),
      )
      .orderBy('r.created_at', 'desc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      ...r,
      ordersCount: Number(r.ordersCount || 0),
      tablesCount: Number(r.tablesCount || 0),
      staffCount: Number(r.staffCount || 0),
      monthlyVolumeXof: Number(r.monthlyVolumeXof || 0),
    }));
  }

  async findRestaurantDetail(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const restaurant = (await conn('restaurants as r')
      .leftJoin('subscriptions as s', 's.restaurant_id', 'r.id')
      .leftJoin('plans as p', 'p.id', 's.plan_id')
      .select(
        'r.id',
        'r.name',
        'r.slug',
        'r.email',
        'r.phone',
        'r.address',
        'r.city',
        'r.country',
        'r.status',
        'r.currency',
        'r.timezone',
        'r.tax_rate_percent as taxRatePercent',
        'r.service_fee_percent as serviceFeePercent',
        'r.opening_hours as openingHours',
        'r.payment_mode as paymentMode',
        'r.payment_provider as paymentProvider',
        'r.created_at as createdAt',
        'r.deleted_at as deletedAt',
        'p.id as planId',
        'p.code as planCode',
        'p.name as planName',
        's.id as subscriptionId',
        's.status as subscriptionStatus',
        's.billing_cycle as billingCycle',
        's.current_period_start as currentPeriodStart',
        's.current_period_end as currentPeriodEnd',
        's.trial_ends_at as trialEndsAt',
        's.auto_renew as autoRenew',
        conn.raw(
          `(SELECT u.id FROM restaurant_members rm JOIN users u ON u.id = rm.user_id WHERE rm.restaurant_id = r.id AND rm.role = 'OWNER' LIMIT 1) as "ownerUserId"`,
        ),
        conn.raw(
          `(SELECT u.full_name FROM restaurant_members rm JOIN users u ON u.id = rm.user_id WHERE rm.restaurant_id = r.id AND rm.role = 'OWNER' LIMIT 1) as "ownerName"`,
        ),
        conn.raw(
          `(SELECT u.email FROM restaurant_members rm JOIN users u ON u.id = rm.user_id WHERE rm.restaurant_id = r.id AND rm.role = 'OWNER' LIMIT 1) as "ownerEmail"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) as "ordersCount"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM dining_tables dt WHERE dt.restaurant_id = r.id) as "tablesCount"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM restaurant_members rm WHERE rm.restaurant_id = r.id AND rm.status = 'ACTIVE') as "staffCount"`,
        ),
        conn.raw(
          `(SELECT COUNT(*) FROM menu_items mi WHERE mi.restaurant_id = r.id AND mi.deleted_at IS NULL) as "menuItemsCount"`,
        ),
      )
      .where('r.id', rid)
      .first()) as
      | {
          id: string;
          name: string;
          slug: string;
          email: string;
          phone: string;
          address: string;
          city: string;
          country: string;
          status: string;
          currency: string;
          timezone: string;
          taxRatePercent: number;
          serviceFeePercent: number;
          openingHours: string;
          paymentMode: string;
          paymentProvider: string;
          createdAt: string;
          deletedAt: string | null;
          planId: string | null;
          planCode: string | null;
          planName: string | null;
          subscriptionId: string | null;
          subscriptionStatus: string | null;
          billingCycle: string | null;
          currentPeriodStart: string | null;
          currentPeriodEnd: string | null;
          trialEndsAt: string | null;
          autoRenew: number | null;
          ownerUserId: string | null;
          ownerName: string | null;
          ownerEmail: string | null;
          ordersCount: string | number;
          tablesCount: string | number;
          staffCount: string | number;
          menuItemsCount: string | number;
        }
      | undefined;

    if (!restaurant) return null;

    const invoices = await conn('platform_invoices')
      .select(
        'id',
        'invoice_number as invoiceNumber',
        'amount_xof as amountXof',
        'status',
        'payment_method as paymentMethod',
        'mode',
        'paid_at as paidAt',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(10);

    return {
      restaurant: {
        ...restaurant,
        ordersCount: Number(restaurant.ordersCount || 0),
        tablesCount: Number(restaurant.tablesCount || 0),
        staffCount: Number(restaurant.staffCount || 0),
        menuItemsCount: Number(restaurant.menuItemsCount || 0),
      },
      invoices,
    };
  }

  async updateRestaurantProfile(
    rid: string,
    patch: {
      name?: string;
      city?: string;
      phone?: string;
      email?: string;
      address?: string;
      country?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const updateData: Record<string, unknown> = {};
    if (patch.name !== undefined) updateData.name = patch.name;
    if (patch.city !== undefined) updateData.city = patch.city;
    if (patch.phone !== undefined) updateData.phone = patch.phone;
    if (patch.email !== undefined) updateData.email = patch.email;
    if (patch.address !== undefined) updateData.address = patch.address;
    if (patch.country !== undefined) updateData.country = patch.country;
    if (Object.keys(updateData).length > 0) {
      await conn('restaurants').where('id', rid).update(updateData);
      if (patch.name !== undefined) {
        await conn('tenants').where('id', rid).update({ name: patch.name });
      }
    }
  }

  async findUserByEmail(email: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id')
      .whereRaw('lower(email) = lower(?)', [email])
      .first()) as { id: string } | undefined;
  }

  async findUserById(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id', 'email', 'username', 'full_name', 'global_role', 'status', 'email_verified')
      .where('id', userId)
      .first()) as
      | {
          id: string;
          email: string | null;
          username: string | null;
          full_name: string;
          global_role: string;
          status: string;
          email_verified: number;
        }
      | undefined;
  }

  async findPlanById(planId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('plans')
      .select('id', 'code', 'name', 'price_monthly_xof', 'price_yearly_xof', 'trial_days')
      .where('id', planId)
      .first()) as
      | {
          id: string;
          code: string;
          name: string;
          price_monthly_xof: number;
          price_yearly_xof: number;
          trial_days: number;
        }
      | undefined;
  }

  async findPlanByCodeOrDefault(planCode: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const raw = String(planCode || '').trim().toUpperCase();
    const normalized = raw === 'PRO' ? 'PROFESSIONNEL' : raw;
    const match = (await conn('plans')
      .select('id', 'code', 'name', 'trial_days')
      .where('code', normalized)
      .first()) as { id: string; code: string; name: string; trial_days: number } | undefined;
    if (match) return match;
    return (await conn('plans')
      .select('id', 'code', 'name', 'trial_days')
      .orderBy('price_monthly_xof', 'asc')
      .first()) as { id: string; code: string; name: string; trial_days: number };
  }

  async createRestaurantAdmin(
    params: {
      rid: string;
      uid: string;
      name: string;
      slug: string;
      cleanEmail: string;
      phone: string;
      city: string;
      ownerName: string;
      passwordHash: string;
      planId: string;
      now: string;
      periodEnd: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('restaurants').insert({
      id: params.rid,
      name: params.name,
      slug: params.slug,
      email: params.cleanEmail,
      phone: params.phone,
      city: params.city,
      status: 'ACTIVE',
      created_at: params.now,
    });

    await conn('tenants')
      .insert({
        id: params.rid,
        name: params.name,
        slug: params.slug,
        email: params.cleanEmail,
        status: 'ACTIVE',
        created_at: params.now,
      })
      .onConflict('id')
      .merge({
        name: params.name,
        slug: params.slug,
        email: params.cleanEmail,
        status: 'ACTIVE',
      });

    await conn('users').insert({
      id: params.uid,
      tenant_id: params.rid,
      email: params.cleanEmail,
      password_hash: params.passwordHash,
      full_name: params.ownerName,
      phone: params.phone,
      role: 'OWNER',
      global_role: 'USER',
      permissions_json: '[]',
      status: 'ACTIVE',
      email_verified: 1,
      email_verified_at: params.now,
      created_at: params.now,
    });

    await conn('restaurant_members').insert({
      id: generateId('mem'),
      restaurant_id: params.rid,
      user_id: params.uid,
      role: 'OWNER',
      custom_permissions_json: '[]',
      status: 'ACTIVE',
      created_at: params.now,
    });

    await conn('subscriptions').insert({
      id: generateId('sub'),
      restaurant_id: params.rid,
      plan_id: params.planId,
      billing_cycle: 'MONTHLY',
      status: 'ACTIVE',
      current_period_start: params.now,
      current_period_end: params.periodEnd,
      created_at: params.now,
    });
  }

  async updateRestaurantStatus(
    rid: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    if (status === 'DELETED') {
      await conn('restaurants')
        .where('id', rid)
        .update({ status: 'DELETED', deleted_at: now });
      await conn('tenants')
        .where('id', rid)
        .update({ status: 'DELETED', deleted_at: now });
    } else {
      await conn('restaurants')
        .where('id', rid)
        .update({ status, deleted_at: null });
      await conn('tenants')
        .where('id', rid)
        .update({ status, deleted_at: null });
    }

    if (status === 'SUSPENDED' || status === 'DELETED') {
      await conn('sessions')
        .where('restaurant_id', rid)
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    }
  }

  async findAllPlans(trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('plans')
      .select('*')
      .orderBy('price_monthly_xof', 'asc')) as Array<Record<string, unknown>>;
  }

  async createPlan(
    params: {
      id: string;
      code: string;
      name: string;
      tagline: string;
      priceMonthlyXof: number;
      priceYearlyXof: number;
      trialDays: number;
      maxTables: number;
      maxStaff: number;
      maxMenuItems: number;
      isFeatured: number;
      featuresJson: string;
      active: number;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('plans').insert({
      id: params.id,
      code: params.code,
      name: params.name,
      tagline: params.tagline,
      price_monthly_xof: params.priceMonthlyXof,
      price_yearly_xof: params.priceYearlyXof,
      trial_days: params.trialDays,
      max_tables: params.maxTables,
      max_staff: params.maxStaff,
      max_menu_items: params.maxMenuItems,
      is_demo_pricing: 0,
      is_featured: params.isFeatured,
      features_json: params.featuresJson,
      active: params.active,
      created_at: params.now,
    });
  }

  async updatePlan(
    planId: string,
    params: {
      name: string | null;
      tagline: string | null;
      priceMonthlyXof: number | null;
      priceYearlyXof: number | null;
      trialDays: number | null;
      maxTables: number | null;
      maxStaff: number | null;
      maxMenuItems: number | null;
      featuresJson: string | null;
      isFeatured: number | null;
      active: number | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (params.name !== null) patch.name = params.name;
    if (params.tagline !== null) patch.tagline = params.tagline;
    if (params.priceMonthlyXof !== null) patch.price_monthly_xof = params.priceMonthlyXof;
    if (params.priceYearlyXof !== null) patch.price_yearly_xof = params.priceYearlyXof;
    if (params.trialDays !== null) patch.trial_days = params.trialDays;
    if (params.maxTables !== null) patch.max_tables = params.maxTables;
    if (params.maxStaff !== null) patch.max_staff = params.maxStaff;
    if (params.maxMenuItems !== null) patch.max_menu_items = params.maxMenuItems;
    if (params.featuresJson !== null) patch.features_json = params.featuresJson;
    if (params.isFeatured !== null) patch.is_featured = params.isFeatured;
    if (params.active !== null) patch.active = params.active;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('plans').where('id', planId).update(patch);
    }
  }

  async findAllSubscriptions(trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('subscriptions as s')
      .join('restaurants as r', 'r.id', 's.restaurant_id')
      .join('plans as p', 'p.id', 's.plan_id')
      .select(
        's.id',
        's.restaurant_id as restaurantId',
        'r.name as restaurantName',
        'r.status as restaurantStatus',
        's.plan_id as planId',
        'p.name as planName',
        'p.code as planCode',
        'p.price_monthly_xof as priceMonthlyXof',
        'p.price_yearly_xof as priceYearlyXof',
        's.billing_cycle as billingCycle',
        's.status',
        's.auto_renew as autoRenew',
        's.preferred_payment_method as preferredPaymentMethod',
        's.trial_ends_at as trialEndsAt',
        's.current_period_start as currentPeriodStart',
        's.current_period_end as currentPeriodEnd',
      )
      .whereNull('r.deleted_at')
      .orderBy('s.created_at', 'desc')) as Array<Record<string, unknown>>;
  }

  async findSubscriptionById(subId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('subscriptions')
      .select(
        'id',
        'restaurant_id',
        'plan_id',
        'billing_cycle',
        'status',
        'trial_ends_at',
        'current_period_start',
        'current_period_end',
        'auto_renew',
      )
      .where('id', subId)
      .first()) as
      | {
          id: string;
          restaurant_id: string;
          plan_id: string;
          billing_cycle: string;
          status: string;
          trial_ends_at: string | null;
          current_period_start: string;
          current_period_end: string;
          auto_renew: number;
        }
      | undefined;
  }

  async lockRestaurantForBilling(rid: string, trx: Knex.Transaction) {
    const conn = this.kx(trx);
    const query = conn('restaurants').select('id').where('id', rid);
    if (getDbClientType(conn) === 'pg') query.forUpdate();
    return await query.first() as { id: string } | undefined;
  }

  async findSubscriptionByIdForUpdate(subId: string, trx: Knex.Transaction) {
    const conn = this.kx(trx);
    const query = conn('subscriptions')
      .select(
        'id', 'restaurant_id', 'plan_id', 'billing_cycle', 'status',
        'trial_ends_at', 'current_period_start', 'current_period_end', 'auto_renew',
      )
      .where('id', subId);
    if (getDbClientType(conn) === 'pg') query.forUpdate();
    return await query.first() as {
      id: string;
      restaurant_id: string;
      plan_id: string;
      billing_cycle: string;
      status: string;
      trial_ends_at: string | null;
      current_period_start: string;
      current_period_end: string;
      auto_renew: number;
    } | undefined;
  }

  async updateSubscription(
    subId: string,
    patch: {
      planId?: string;
      billingCycle?: string;
      status?: string;
      currentPeriodEnd?: string;
      trialEndsAt?: string | null;
      autoRenew?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const updateData: Record<string, unknown> = {};
    if (patch.planId !== undefined) updateData.plan_id = patch.planId;
    if (patch.billingCycle !== undefined) updateData.billing_cycle = patch.billingCycle;
    if (patch.status !== undefined) updateData.status = patch.status;
    if (patch.currentPeriodEnd !== undefined) updateData.current_period_end = patch.currentPeriodEnd;
    if (patch.trialEndsAt !== undefined) updateData.trial_ends_at = patch.trialEndsAt;
    if (patch.autoRenew !== undefined) updateData.auto_renew = patch.autoRenew;
    if (Object.keys(updateData).length > 0) {
      await this.kx(trx)('subscriptions').where('id', subId).update(updateData);
    }
  }

  async findPlatformInvoices(trx?: Knex | Knex.Transaction) {
    return await this.kx(trx)('platform_invoices as i')
      .join('restaurants as r', 'r.id', 'i.restaurant_id')
      .leftJoin('plans as p', 'p.id', 'i.plan_id')
      .select(
        'i.id',
        'i.invoice_number as invoiceNumber',
        'i.restaurant_id as restaurantId',
        'r.name as restaurantName',
        'i.subscription_id as subscriptionId',
        'i.plan_id as planId',
        'p.name as planName',
        'i.billing_cycle as billingCycle',
        'i.is_renewal as isRenewal',
        'i.amount_xof as amountXof',
        'i.status',
        'i.payment_method as paymentMethod',
        'i.mode',
        'i.paid_at as paidAt',
        'i.created_at as createdAt',
      )
      .orderBy('i.created_at', 'desc');
  }

  async findInvoiceById(invoiceId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('platform_invoices')
      .select(
        'id',
        'invoice_number',
        'restaurant_id',
        'subscription_id',
        'amount_xof',
        'status',
        'payment_method',
        'mode',
        'plan_id',
        'billing_cycle',
        'is_renewal',
        'paid_at',
      )
      .where('id', invoiceId)
      .first()) as
      | {
          id: string;
          invoice_number: string;
          restaurant_id: string;
          subscription_id: string | null;
          amount_xof: number;
          status: string;
          payment_method: string;
          mode: string;
          plan_id: string | null;
          billing_cycle: string | null;
          is_renewal: number | null;
          paid_at: string | null;
        }
      | undefined;
  }

  async markInvoicePaidAndActivate(
    invoiceId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    // Discover the immutable tenant owner first, then serialize all billing
    // activation for that restaurant before locking the invoice/subscription.
    // This prevents two distinct paid invoices racing to create duplicate
    // subscriptions for a restaurant that does not yet have one.
    const invoiceIdentity = (await conn('platform_invoices')
      .select('restaurant_id')
      .where('id', invoiceId)
      .first()) as { restaurant_id: string } | undefined;
    if (!invoiceIdentity) {
      throw new AppError(404, 'Facture introuvable.');
    }
    const rid = String(invoiceIdentity.restaurant_id);
    const lockedRestaurant = await this.lockRestaurantForBilling(rid, trx as Knex.Transaction);
    if (!lockedRestaurant) {
      throw new AppError(404, 'Restaurant de facturation introuvable.');
    }

    const invoiceQuery = conn('platform_invoices')
      .select('*')
      .where({ id: invoiceId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') invoiceQuery.forUpdate();
    const invoice = (await invoiceQuery.first()) as Record<string, unknown> | undefined;
    if (!invoice) {
      throw new AppError(404, 'Facture introuvable.');
    }
    if (String(invoice.status) === 'PAID') {
      return { alreadyPaid: true as const };
    }
    if (String(invoice.status) !== 'PENDING') {
      throw new AppError(409, 'Seule une facture en attente peut être validée comme payée.');
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const updated = await conn('platform_invoices')
      .where({ id: invoiceId, status: 'PENDING' })
      .update({ status: 'PAID', paid_at: nowIso });
    if (Number(updated) !== 1) {
      throw new AppError(409, 'La facture a été modifiée par une autre opération.');
    }

    const existingSubQuery = conn('subscriptions')
      .select('id', 'plan_id', 'billing_cycle', 'current_period_end')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc');
    if (trx && getDbClientType(conn) === 'pg') existingSubQuery.forUpdate();
    const existingSub = (await existingSubQuery.first()) as
      | {
          id: string;
          plan_id: string;
          billing_cycle: string;
          current_period_end: string;
        }
      | undefined;

    const cycle =
      invoice.billing_cycle === 'YEARLY' || existingSub?.billing_cycle === 'YEARLY'
        ? 'YEARLY'
        : 'MONTHLY';
    const days = cycle === 'YEARLY' ? 365 : 30;
    const baseMs =
      Boolean(invoice.is_renewal) && existingSub?.current_period_end
        ? Math.max(now.getTime(), new Date(existingSub.current_period_end).getTime())
        : now.getTime();
    const periodEnd = new Date(baseMs + days * 86_400_000).toISOString();
    const planId = String(invoice.plan_id || existingSub?.plan_id || 'plan_essentiel');

    let subscriptionId = existingSub?.id || null;
    if (existingSub) {
      await conn('subscriptions')
        .where('id', existingSub.id)
        .update({
          plan_id: planId,
          billing_cycle: cycle,
          status: 'ACTIVE',
          past_due_since: null,
          expired_at: null,
          current_period_start: nowIso,
          current_period_end: periodEnd,
          trial_ends_at: null,
        });
    } else {
      subscriptionId = generateId('sub');
      await conn('subscriptions').insert({
        id: subscriptionId,
        restaurant_id: rid,
        plan_id: planId,
        billing_cycle: cycle,
        status: 'ACTIVE',
        trial_ends_at: null,
        current_period_start: nowIso,
        current_period_end: periodEnd,
        created_at: nowIso,
      });
    }

    await conn('restaurants')
      .where('id', rid)
      .andWhereNot('status', 'DELETED')
      .update({ status: 'ACTIVE', deleted_at: null });
    await conn('tenants')
      .where('id', rid)
      .andWhereNot('status', 'DELETED')
      .update({ status: 'ACTIVE', deleted_at: null });

    return {
      alreadyPaid: false as const,
      restaurantId: rid,
      subscriptionId,
      invoiceNumber: String(invoice.invoice_number),
      periodEnd,
    };
  }

  async createManualInvoice(
    params: {
      id: string;
      invoiceNumber: string;
      restaurantId: string;
      subscriptionId: string | null;
      planId: string | null;
      billingCycle: 'MONTHLY' | 'YEARLY';
      amountXof: number;
      paymentMethod: string;
      status: 'PENDING' | 'PAID';
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('platform_invoices').insert({
      id: params.id,
      invoice_number: params.invoiceNumber,
      restaurant_id: params.restaurantId,
      subscription_id: params.subscriptionId,
      amount_xof: params.amountXof,
      // Insert as pending; the service performs the paid transition and
      // subscription activation atomically when the admin selected PAID.
      status: 'PENDING',
      payment_method: params.paymentMethod,
      mode: 'TEST',
      plan_id: params.planId,
      billing_cycle: params.billingCycle,
      is_renewal: 0,
      paid_at: null,
      created_at: params.now,
    });
  }

  async updateInvoiceStatus(
    invoiceId: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const updated = await this.kx(trx)('platform_invoices')
      .where({ id: invoiceId, status: 'PENDING' })
      .update({ status });
    return Number(updated);
  }

  async findAllUsers(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const nowIso = new Date().toISOString();
    const rows = (await conn('users as u')
      .leftJoin('restaurant_members as rm', 'rm.user_id', 'u.id')
      .leftJoin('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'u.id',
        'u.email',
        'u.username',
        'u.full_name as fullName',
        'u.phone',
        'u.global_role as globalRole',
        'u.status',
        'u.email_verified as emailVerified',
        'u.last_login_at as lastLoginAt',
        'u.created_at as createdAt',
        conn.raw('MIN(r.name) as "restaurantName"'),
        conn.raw('MIN(rm.role) as "restaurantRole"'),
        conn.raw(
          '(SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) as "activeSessionsCount"',
          [nowIso],
        ),
      )
      .groupBy(
        'u.id',
        'u.email',
        'u.username',
        'u.full_name',
        'u.phone',
        'u.global_role',
        'u.status',
        'u.email_verified',
        'u.last_login_at',
        'u.created_at',
      )
      .orderBy('u.created_at', 'desc')) as Array<Record<string, unknown>>;

    return rows.map((u) => ({
      ...u,
      activeSessionsCount: Number(u.activeSessionsCount || 0),
    }));
  }

  async createSuperAdminUser(
    params: {
      id: string;
      email: string;
      passwordHash: string;
      fullName: string;
      phone: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('users').insert({
      id: params.id,
      tenant_id: null,
      email: params.email,
      password_hash: params.passwordHash,
      full_name: params.fullName,
      phone: params.phone,
      role: 'SUPER_ADMIN',
      global_role: 'SUPER_ADMIN',
      permissions_json: '["superadmin:all"]',
      status: 'ACTIVE',
      email_verified: 1,
      email_verified_at: params.now,
      created_at: params.now,
    });
  }

  async updateUserStatus(
    userId: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    if (status !== 'ACTIVE') {
      await conn('users')
        .where('id', userId)
        .update({
          status,
          token_version: conn.raw('token_version + 1'),
          updated_at: now,
        });
      await conn('sessions')
        .where('user_id', userId)
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    } else {
      await conn('users').where('id', userId).update({ status, updated_at: now });
    }
  }

  async findAllTicketsAndLeads(
    pagination: { page: number; pageSize: number } = { page: 1, pageSize: 50 },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const page = Math.max(1, Math.floor(Number(pagination.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(pagination.pageSize) || 50)));
    const totalTicketsRaw = (await conn('support_tickets')
      .count({ count: '*' })
      .first()) as { count: string | number };
    const totalTickets = Number(totalTicketsRaw?.count || 0);
    const tickets = (await conn('support_tickets as t')
      .leftJoin('restaurants as r', 'r.id', 't.restaurant_id')
      .select(
        't.id',
        't.restaurant_id as restaurantId',
        'r.name as restaurantName',
        't.created_by_email as createdByEmail',
        't.subject',
        't.category',
        't.priority',
        't.status',
        't.created_at as createdAt',
      )
      .orderBy('t.created_at', 'desc')
      .orderBy('t.id', 'desc')
      .limit(pageSize)
      .offset((page - 1) * pageSize)) as Array<Record<string, unknown>>;

    const ticketIds = tickets.map((t) => String(t.id));
    const allMsgs =
      ticketIds.length > 0
        ? ((await conn('ticket_messages')
            .select('id', 'ticket_id', 'author', 'role', 'body', 'created_at as createdAt')
            .whereIn('ticket_id', ticketIds)
            .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>)
        : [];

    const msgsByTicket = new Map<string, Array<Record<string, unknown>>>();
    for (const m of allMsgs) {
      const tid = String(m.ticket_id);
      const list = msgsByTicket.get(tid) || [];
      list.push({
        id: m.id,
        author: m.author,
        role: m.role,
        body: m.body,
        createdAt: m.createdAt,
      });
      msgsByTicket.set(tid, list);
    }

    const leads = await conn('contact_leads')
      .select(
        'id',
        'lead_type as leadType',
        'full_name as fullName',
        'email',
        'phone',
        'restaurant_name as restaurantName',
        'city',
        'message',
        conn.raw("COALESCE(status, 'NEW') as status"),
        conn.raw("COALESCE(admin_notes, '') as \"adminNotes\""),
        'converted_restaurant_id as convertedRestaurantId',
        'created_at as createdAt',
      )
      .orderBy('created_at', 'desc')
      .limit(200);

    return {
      tickets: tickets.map((t) => ({
        ...t,
        messages: msgsByTicket.get(String(t.id)) || [],
      })),
      ticketsPage: page,
      ticketsPageSize: pageSize,
      ticketsHasMore: page * pageSize < totalTickets,
      ticketsTotal: totalTickets,
      leads,
    };
  }

  async createSupportTicket(
    params: {
      ticketId: string;
      msgId: string;
      restaurantId: string | null;
      createdByEmail: string;
      author: string;
      subject: string;
      category: string;
      priority: string;
      body: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('support_tickets').insert({
      id: params.ticketId,
      restaurant_id: params.restaurantId,
      created_by_email: params.createdByEmail,
      subject: params.subject,
      category: params.category,
      priority: params.priority,
      status: 'OPEN',
      created_at: params.now,
    });
    await conn('ticket_messages').insert({
      id: params.msgId,
      ticket_id: params.ticketId,
      author: params.author,
      role: 'SUPER_ADMIN',
      body: params.body,
      created_at: params.now,
    });
  }

  async findLeadById(leadId: string, trx?: Knex | Knex.Transaction) {
    const query = this.kx(trx)('contact_leads')
      .select('*')
      .where('id', leadId);
    if (trx && getDbClientType(this.kx(trx)) === 'pg') {
      query.forUpdate();
    }
    return (await query.first()) as
      | {
          id: string;
          lead_type: string;
          full_name: string;
          email: string;
          phone: string;
          restaurant_name: string;
          city: string;
          message: string;
          status: string;
          admin_notes: string;
          converted_restaurant_id: string | null;
        }
      | undefined;
  }

  async updateLead(
    leadId: string,
    patch: {
      status?: string;
      adminNotes?: string;
      convertedRestaurantId?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const updateData: Record<string, unknown> = {};
    if (patch.status !== undefined) updateData.status = patch.status;
    if (patch.adminNotes !== undefined) updateData.admin_notes = patch.adminNotes;
    if (patch.convertedRestaurantId !== undefined) {
      updateData.converted_restaurant_id = patch.convertedRestaurantId;
    }
    if (Object.keys(updateData).length > 0) {
      await this.kx(trx)('contact_leads').where('id', leadId).update(updateData);
    }
  }

  async addTicketReply(
    ticketId: string,
    author: string,
    body?: string,
    status?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    if (body && body.trim().length > 0) {
      await conn('ticket_messages').insert({
        id: generateId('tmsg'),
        ticket_id: ticketId,
        author,
        role: 'SUPER_ADMIN',
        body: body.trim(),
        created_at: now,
      });
    }
    if (status && ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(status)) {
      await conn('support_tickets').where('id', ticketId).update({ status });
    }
  }

  async findAuditLogs(
    filters?: {
      q?: string;
      action?: string;
      targetType?: string;
      restaurantId?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const applyFilters = (qb: Knex.QueryBuilder) => {
      if (filters?.q?.trim()) {
        const pattern = `%${filters.q.trim().toLowerCase()}%`;
        qb.whereRaw(
          "(lower(actor_email) LIKE ? OR lower(action) LIKE ? OR lower(COALESCE(details, '')) LIKE ? OR lower(target_id) LIKE ?)",
          [pattern, pattern, pattern, pattern],
        );
      }
      if (filters?.action?.trim()) {
        qb.whereRaw('upper(action) LIKE ?', [
          `%${filters.action.trim().toUpperCase()}%`,
        ]);
      }
      if (filters?.targetType?.trim()) {
        qb.whereRaw('upper(target_type) = ?', [
          filters.targetType.trim().toUpperCase(),
        ]);
      }
      if (filters?.restaurantId?.trim()) {
        qb.where('restaurant_id', filters.restaurantId.trim());
      }
      if (filters?.from?.trim()) {
        qb.where('created_at', '>=', filters.from.trim());
      }
      if (filters?.to?.trim()) {
        qb.where('created_at', '<=', `${filters.to.trim()}T23:59:59.999Z`);
      }
      return qb;
    };

    const limit = Math.min(Math.max(Number(filters?.limit || 200), 1), 1000);
    const offset = Math.max(Number(filters?.offset || 0), 0);

    const totalRow = (await applyFilters(conn('audit_logs'))
      .count<{ c: number | string }>('* as c')
      .first());

    const logs = await applyFilters(conn('audit_logs'))
      .select(
        'id',
        'actor_user_id as actorUserId',
        'actor_email as actorEmail',
        'actor_role as actorRole',
        'restaurant_id as restaurantId',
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
      .orderBy('created_at', 'desc')
      .limit(limit)
      .offset(offset);

    return { logs, total: Number(totalRow?.c || 0) };
  }

  async findPlatformSettings(trx?: Knex | Knex.Transaction) {
    const rows = (await this.kx(trx)('platform_settings').select('key', 'value')) as Array<{
      key: string;
      value: string;
    }>;
    const secretKeys = new Set([
      'smtp_pass',
      'payment_secret_key',
      'payment_webhook_secret',
    ]);
    return rows.map((row) => ({
      ...row,
      value: secretKeys.has(row.key) ? decryptSecret(row.value) : row.value,
    }));
  }

  async upsertPlatformSettings(
    entries: Array<[string, string]>,
    trx?: Knex | Knex.Transaction,
  ) {
    if (entries.length === 0) return;
    const now = new Date().toISOString();
    const conn = this.kx(trx);
    for (const [k, v] of entries) {
      const secretKeys = new Set([
        'smtp_pass',
        'payment_secret_key',
        'payment_webhook_secret',
      ]);
      const storedValue = secretKeys.has(k) ? encryptSecret(v) : v;
      await conn('platform_settings')
        .insert({ key: k, value: storedValue, updated_at: now })
        .onConflict('key')
        .merge({ value: storedValue, updated_at: now });
    }
  }
}

export const superadminRepository = createScopedRepositoryProxy(new SuperadminRepository());
