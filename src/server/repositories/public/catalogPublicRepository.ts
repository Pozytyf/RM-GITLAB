import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { decryptSecret } from '../../secrets.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class CatalogPublicRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'qr_codes', tenantColumn: 'restaurant_id' });
  }

  async findActivePlans(trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('plans')
      .select(
        'id',
        'code',
        'name',
        'tagline',
        'price_monthly_xof',
        'price_yearly_xof',
        'trial_days',
        'max_tables',
        'max_staff',
        'max_menu_items',
        'is_demo_pricing',
        'is_featured',
        'features_json',
        'active',
      )
      .where('active', 1)
      .orderBy('price_monthly_xof', 'asc')) as Array<Record<string, unknown>>;
  }

  async findAllPlatformSettings(trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('platform_settings').select('key', 'value')) as Array<{
      key: string;
      value: string;
    }>;
  }

  async createLead(
    params: {
      leadType: 'CONTACT' | 'DEMO_REQUEST';
      fullName: string;
      email: string;
      phone: string;
      restaurantName: string;
      city: string;
      message: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const id = generateId(params.leadType === 'CONTACT' ? 'lead' : 'demo');
    await this.kx(trx)('contact_leads').insert({
      id,
      lead_type: params.leadType,
      full_name: params.fullName,
      email: params.email,
      phone: params.phone,
      restaurant_name: params.restaurantName,
      city: params.city,
      message: params.message,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async findQrContextByToken(token: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('qr_codes as q')
      .leftJoin('dining_tables as t', 't.id', 'q.table_id')
      .join('restaurants as r', 'r.id', 'q.restaurant_id')
      .select(
        'q.id as qr_id',
        'q.token',
        'q.version',
        'q.status as qr_status',
        't.id as table_id',
        't.label as table_label',
        't.zone as table_zone',
        'r.id as restaurant_id',
        'r.name as restaurant_name',
        'r.slug as restaurant_slug',
        'r.logo_url as restaurant_logo_url',
        'r.city',
        'r.currency',
        'r.tax_rate_percent',
        'r.opening_hours',
        'r.loyalty_enabled',
        'r.loyalty_points_per_1000_xof',
        'r.loyalty_xof_per_point',
        'r.status as restaurant_status',
        'r.deleted_at',
      )
      .where('q.token', token)
      .first()) as Record<string, unknown> | undefined;
  }

  async findStorefrontBySlug(slug: string, trx?: Knex | Knex.Transaction) {
    const row = (await this.kx(trx)('restaurants')
      .select(
        'id',
        'name',
        'slug',
        'logo_url',
        'city',
        'address',
        'phone',
        'currency',
        'tax_rate_percent',
        'opening_hours',
        'payment_mode',
        'payment_provider',
        'payment_gateway_url',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
        'storefront_enabled',
        'delivery_enabled',
        'latitude',
        'longitude',
        'delivery_base_fee_xof',
        'delivery_per_km_xof',
        'delivery_max_km',
        'delivery_zones_json',
        'pickup_slots_json',
        'loyalty_enabled',
        'loyalty_points_per_1000_xof',
        'loyalty_xof_per_point',
        'status',
        'deleted_at',
      )
      .where('slug', slug)
      .first()) as Record<string, unknown> | undefined;
    if (row) {
      if (typeof row.payment_secret_key === 'string' && row.payment_secret_key) {
        row.payment_secret_key = decryptSecret(row.payment_secret_key);
      }
      if (typeof row.payment_webhook_secret === 'string' && row.payment_webhook_secret) {
        row.payment_webhook_secret = decryptSecret(row.payment_webhook_secret);
      }
    }
    return row;
  }

  async findActiveRestaurantBySlug(slug: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurants')
      .select(
        'id',
        'name',
        'slug',
        'logo_url',
        'city',
        'address',
        'phone',
        'currency',
        'opening_hours',
        'status',
        'deleted_at',
      )
      .where('slug', slug)
      .first()) as Record<string, unknown> | undefined;
  }

  async findActiveCategories(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('menu_categories')
      .select('id', 'name', 'station', 'sort_order')
      .where({ restaurant_id: restaurantId, active: 1 })
      .orderBy('sort_order', 'asc')) as Array<Record<string, unknown>>;
  }

  async findAvailableMenuItems(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('menu_items as m')
      .join('menu_categories as c', 'c.id', 'm.category_id')
      .select(
        'm.id',
        'm.category_id',
        'm.name',
        'm.description',
        'm.price_xof',
        'm.image_url',
        'm.options_json',
        'm.option_groups_json',
        'm.portions_json',
        'c.station',
      )
      .where({
        'm.restaurant_id': restaurantId,
        'm.available': 1,
        'c.active': 1,
      })
      .whereNull('m.deleted_at')
      .orderBy('c.sort_order', 'asc')
      .orderBy('m.sort_order', 'asc')
      .orderBy('m.name', 'asc')) as Array<Record<string, unknown>>;
  }

  async findPublicReservationRestaurants(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const rows = (await conn('restaurants as r')
      .select(
        'r.id',
        'r.name',
        'r.slug',
        'r.logo_url as logoUrl',
        'r.city',
        'r.address',
        'r.phone',
        'r.opening_hours as openingHours',
        'r.currency',
        conn.raw('COALESCE(r.reservation_deposit_xof, 5000) as "reservationDepositXof"'),
        conn.raw("COALESCE(r.reservation_conditions, '') as \"reservationConditions\""),
        conn.raw('(SELECT COUNT(*) FROM dining_tables dt WHERE dt.restaurant_id = r.id) as "tablesCount"'),
        conn.raw('COALESCE((SELECT ROUND(AVG(cr.rating), 1) FROM customer_reviews cr WHERE cr.restaurant_id = r.id), 0) as "avgRating"'),
        conn.raw('(SELECT COUNT(*) FROM customer_reviews cr WHERE cr.restaurant_id = r.id) as "reviewsCount"'),
      )
      .whereNull('r.deleted_at')
      .whereIn('r.status', ['ACTIVE', 'TRIAL'])
      .whereRaw('COALESCE(r.reservation_enabled, 1) = 1')
      .orderByRaw("CASE WHEN r.status = 'ACTIVE' THEN 0 ELSE 1 END ASC")
      .orderBy('r.name', 'asc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      logoUrl: r.logoUrl ? String(r.logoUrl) : null,
      city: String(r.city || ''),
      address: String(r.address || ''),
      phone: String(r.phone || ''),
      openingHours: String(r.openingHours || ''),
      currency: String(r.currency || 'XOF'),
      reservationDepositXof: Math.max(0, Number(r.reservationDepositXof ?? 5000)),
      reservationConditions: String(r.reservationConditions || ''),
      tablesCount: Number(r.tablesCount || 0),
      avgRating: Number(r.avgRating || 0),
      reviewsCount: Number(r.reviewsCount || 0),
    }));
  }

  async findPublicStorefronts(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return (await conn('restaurants as r')
      .select(
        'r.id',
        'r.name',
        'r.slug',
        'r.logo_url',
        'r.city',
        'r.address',
        'r.phone',
        'r.opening_hours',
        'r.currency',
        conn.raw('COALESCE(r.storefront_enabled, 1) as storefront_enabled'),
        conn.raw('COALESCE(r.delivery_enabled, 0) as delivery_enabled'),
        'r.latitude',
        'r.longitude',
        conn.raw('COALESCE(r.delivery_base_fee_xof, 1000) as delivery_base_fee_xof'),
        conn.raw('COALESCE(r.delivery_per_km_xof, 300) as delivery_per_km_xof'),
        conn.raw('COALESCE(r.delivery_max_km, 25) as delivery_max_km'),
        'r.delivery_zones_json',
        'r.pickup_slots_json',
        conn.raw(
          '(SELECT COUNT(*) FROM menu_items mi INNER JOIN menu_categories mc ON mc.id = mi.category_id WHERE mi.restaurant_id = r.id AND mi.available = 1 AND mi.deleted_at IS NULL AND mc.active = 1) as items_count',
        ),
        conn.raw(
          'COALESCE((SELECT ROUND(AVG(cr.rating), 1) FROM customer_reviews cr WHERE cr.restaurant_id = r.id), 0) as avg_rating',
        ),
        conn.raw(
          '(SELECT COUNT(*) FROM customer_reviews cr WHERE cr.restaurant_id = r.id) as reviews_count',
        ),
      )
      .whereNull('r.deleted_at')
      .whereIn('r.status', ['ACTIVE', 'TRIAL'])
      .whereRaw('COALESCE(r.storefront_enabled, 1) = 1')
      .orderByRaw("CASE WHEN r.status = 'ACTIVE' THEN 0 ELSE 1 END ASC")
      .orderBy('r.name', 'asc')) as Array<Record<string, unknown>>;
  }

  async findPublicRestaurantForReservation(
    idOrSlug: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const row = (await conn('restaurants')
      .select(
        'id',
        'name',
        'slug',
        'logo_url',
        'city',
        'address',
        'phone',
        'opening_hours',
        'currency',
        'payment_mode',
        'payment_provider',
        'payment_gateway_url',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
        'status',
        'deleted_at',
        conn.raw('COALESCE(reservation_enabled, 1) as reservation_enabled'),
        conn.raw('COALESCE(reservation_deposit_xof, 5000) as reservation_deposit_xof'),
        conn.raw("COALESCE(reservation_conditions, '') as reservation_conditions"),
      )
      .where('id', idOrSlug)
      .orWhere('slug', idOrSlug)
      .first()) as Record<string, unknown> | undefined;
    if (row) {
      if (typeof row.payment_secret_key === 'string' && row.payment_secret_key) {
        row.payment_secret_key = decryptSecret(row.payment_secret_key);
      }
      if (typeof row.payment_webhook_secret === 'string' && row.payment_webhook_secret) {
        row.payment_webhook_secret = decryptSecret(row.payment_webhook_secret);
      }
    }
    return row;
  }
}
