import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';

export class BranchVenuesService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async createBranchVenue(auth: AuthContext, body: Record<string, unknown>) {
    if (auth.role !== 'OWNER') {
      throw new AppError(
        403,
        'Seul le propriétaire peut créer un nouvel établissement rattaché.',
      );
    }
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const city = typeof body?.city === 'string' && body.city.trim()
      ? body.city.trim()
      : 'Abidjan';
    const address = String(body?.address || '').trim();
    const phone = String(body?.phone || '').trim();
    if (name.length < 2) {
      throw new AppError(400, 'Nom du nouvel établissement requis.');
    }

    const slugBase = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const slug = `${slugBase || 'site'}-${Math.floor(1000 + Math.random() * 9000)}`;
    const newRid = generateId('rest');
    const now = new Date().toISOString();
    const trialEnds = new Date(Date.now() + 14 * 86_400_000).toISOString();

    await withTransaction(async (trx) => {
      const plan = (await trx('plans')
        .select('id')
        .where('active', 1)
        .orderBy('price_monthly_xof', 'asc')
        .first()) as { id: string } | undefined;

      await trx('tenants')
        .insert({
          id: newRid,
          name,
          slug,
          email: auth.email,
          status: 'ACTIVE',
          created_at: now,
        })
        .onConflict('id')
        .merge({ name, slug, email: auth.email, status: 'ACTIVE' });

      await trx('restaurants').insert({
        id: newRid,
        name,
        slug,
        email: auth.email,
        phone,
        address,
        city,
        country: "Côte d'Ivoire",
        currency: 'XOF',
        timezone: 'Africa/Abidjan',
        status: 'ACTIVE',
        created_at: now,
      });

      await trx('restaurant_members').insert({
        id: generateId('mem'),
        restaurant_id: newRid,
        user_id: auth.userId,
        role: 'OWNER',
        custom_permissions_json: '[]',
        status: 'ACTIVE',
        created_at: now,
      });

      if (plan) {
        await trx('subscriptions').insert({
          id: generateId('sub'),
          restaurant_id: newRid,
          plan_id: plan.id,
          billing_cycle: 'MONTHLY',
          status: 'ACTIVE',
          trial_ends_at: null,
          current_period_start: now,
          current_period_end: trialEnds,
          created_at: now,
        });
      }

      const catK = generateId('cat');
      const catB = generateId('cat');
      await trx('menu_categories').insert([
        {
          id: catK,
          restaurant_id: newRid,
          name: 'Plats Principaux',
          station: 'KITCHEN',
          sort_order: 1,
          active: 1,
        },
        {
          id: catB,
          restaurant_id: newRid,
          name: 'Boissons & Bar',
          station: 'BAR',
          sort_order: 2,
          active: 1,
        },
      ]);

      for (let i = 1; i <= 4; i++) {
        const tblId = generateId('tbl');
        await trx('dining_tables').insert({
          id: tblId,
          restaurant_id: newRid,
          zone: 'Salle principale',
          label: `Table 0${i}`,
          capacity: 4,
          status: 'AVAILABLE',
          pos_x: 60 + ((i - 1) % 2) * 180,
          pos_y: 60 + Math.floor((i - 1) / 2) * 160,
          shape: 'ROUND',
        });
        await trx('qr_codes').insert({
          id: generateId('qr'),
          restaurant_id: newRid,
          table_id: tblId,
          token: `${slug}-t${i}-v1`,
          version: 1,
          status: 'ACTIVE',
          created_at: now,
        });
      }

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: newRid,
        action: 'BRANCH_VENUE_CREATED',
        targetType: 'RESTAURANT',
        targetId: newRid,
        details: `Nouveau point de vente rattaché : ${name} (${city})`,
      });
    });

    return {
      restaurantId: newRid,
      name,
      slug,
      city,
      status: 'ACTIVE',
      role: 'OWNER',
    };
  }

  async getConsolidatedOverview(auth: AuthContext) {
    const kx = getKnex();
    const venues = (await kx('restaurant_members as rm')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'r.id as restaurantId',
        'r.name',
        'r.slug',
        'r.city',
        'r.status',
        'rm.role',
      )
      .where({
        'rm.user_id': auth.userId,
        'rm.status': 'ACTIVE',
      })
      .whereNull('r.deleted_at')
      .andWhereNot('r.status', 'DELETED')
      .whereIn('rm.role', ['OWNER', 'MANAGER'])
      .orderBy('rm.created_at', 'asc')) as Array<{
      restaurantId: string;
      name: string;
      slug: string;
      city: string;
      status: string;
      role: string;
    }>;

    const perVenue: Array<{
      restaurantId: string;
      name: string;
      slug: string;
      city: string;
      status: string;
      role: string;
      totalRevenueXof: number;
      ordersCount: number;
      totalTables: number;
      occupiedTables: number;
      lowStocksCount: number;
    }> = [];

    for (const v of venues) {
      const rev = (await kx('orders')
        .where('restaurant_id', v.restaurantId)
        .andWhereNot('status', 'CANCELLED')
        .select(
          kx.raw('COALESCE(SUM(total_xof), 0) as "totalRevenueXof"'),
          kx.raw('COUNT(*) as "ordersCount"'),
        )
        .first()) as unknown as
        | { totalRevenueXof: number | string; ordersCount: number | string }
        | undefined;

      const tables = (await kx('dining_tables')
        .where('restaurant_id', v.restaurantId)
        .select(
          kx.raw('COUNT(*) as "totalTables"'),
          kx.raw(
            "SUM(CASE WHEN status = 'OCCUPIED' THEN 1 ELSE 0 END) as \"occupiedTables\"",
          ),
        )
        .first()) as unknown as
        | { totalTables: number | string; occupiedTables: number | string | null }
        | undefined;

      const lowStocks = (await kx('stocks')
        .where('restaurant_id', v.restaurantId)
        .whereRaw('quantity <= min_threshold')
        .count<{ c: number | string }>('* as c')
        .first()) as { c: number | string } | undefined;

      perVenue.push({
        ...v,
        totalRevenueXof: Number(rev?.totalRevenueXof || 0),
        ordersCount: Number(rev?.ordersCount || 0),
        totalTables: Number(tables?.totalTables || 0),
        occupiedTables: Number(tables?.occupiedTables || 0),
        lowStocksCount: Number(lowStocks?.c || 0),
      });
    }

    return {
      totals: {
        venuesCount: perVenue.length,
        totalRevenueXof: perVenue.reduce((s, v) => s + v.totalRevenueXof, 0),
        totalOrdersCount: perVenue.reduce((s, v) => s + v.ordersCount, 0),
        totalLowStocksCount: perVenue.reduce((s, v) => s + v.lowStocksCount, 0),
      },
      venues: perVenue,
    };
  }
}
