import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';

export class TableCallsLoyaltyReviewsService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async listTableCalls(rid: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findTableCalls(rid);
  }

  async acknowledgeTableCall(auth: AuthContext, callId: string) {
    const rid = auth.restaurantId!;
    const changes = await operationsRepository.acknowledgeTableCall(
      callId,
      rid,
      auth.fullName,
    );
    if (!changes) throw new AppError(404, 'Appel de table introuvable.');
    broadcastRestaurantEvent(rid, 'table:call_ack', {
      id: callId,
      acknowledgedByName: auth.fullName,
    });
  }

  async getCustomerLoyaltyHistory(rid: string, customerId: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findLoyaltyTransactions(rid, customerId);
  }

  async adjustCustomerLoyalty(
    auth: AuthContext,
    customerId: string,
    body: Record<string, unknown>,
  ) {
    const rid = auth.restaurantId!;
    const delta = Math.round(Number(body?.pointsDelta || 0));
    const reason = String(body?.reason || 'Ajustement manuel caisse').trim();
    if (!Number.isFinite(delta) || delta === 0) {
      throw new AppError(400, 'Nombre de points non nul requis.');
    }

    const nextPoints = await withTransaction(async (trx) => {
      const cust = (await trx('customers')
        .select('id', 'loyalty_points', 'full_name')
        .where({ id: customerId, restaurant_id: rid })
        .first()) as
        | { id: string; loyalty_points: number; full_name: string }
        | undefined;
      if (!cust) throw new AppError(404, 'Client introuvable.');

      const computedNext = Math.max(0, Number(cust.loyalty_points || 0) + delta);
      const now = new Date().toISOString();

      await trx('customers')
        .where({ id: customerId, restaurant_id: rid })
        .update({ loyalty_points: computedNext });

      await trx('loyalty_transactions').insert({
        id: generateId('ltx'),
        restaurant_id: rid,
        customer_id: customerId,
        order_id: null,
        points_delta: delta,
        reason,
        created_at: now,
      });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'LOYALTY_ADJUSTED',
        targetType: 'CUSTOMER',
        targetId: customerId,
        details: `${cust.full_name} : ${delta > 0 ? `+${delta}` : delta} pts (${reason})`,
      });

      return computedNext;
    });

    return { customerId, loyaltyPoints: nextPoints };
  }

  async listReviews(rid: string) {
    this.ensureTenantId(rid);
    const reviews = await operationsRepository.findCustomerReviews(rid);
    const total = reviews.length;
    const round1 = (val: number) => Math.round(val * 10) / 10;
    const avgRating =
      total > 0
        ? round1(reviews.reduce((s, r) => s + r.rating, 0) / total)
        : 0;
    const avgServiceRating =
      total > 0
        ? round1(reviews.reduce((s, r) => s + r.serviceRating, 0) / total)
        : 0;
    const avgFoodRating =
      total > 0
        ? round1(reviews.reduce((s, r) => s + r.foodRating, 0) / total)
        : 0;
    const avgSpeedRating =
      total > 0
        ? round1(reviews.reduce((s, r) => s + r.speedRating, 0) / total)
        : 0;

    const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const waiterMap = new Map<
      string,
      { waiterName: string; count: number; sumService: number; sumRating: number }
    >();
    for (const r of reviews) {
      if (breakdown[r.rating] !== undefined) breakdown[r.rating] += 1;
      const wName = r.waiterName.trim();
      if (wName) {
        const key = wName.toLowerCase();
        const cur = waiterMap.get(key) || {
          waiterName: wName,
          count: 0,
          sumService: 0,
          sumRating: 0,
        };
        cur.count += 1;
        cur.sumService += r.serviceRating;
        cur.sumRating += r.rating;
        waiterMap.set(key, cur);
      }
    }
    const waiterStats = Array.from(waiterMap.values())
      .map((w) => ({
        waiterName: w.waiterName,
        count: w.count,
        avgServiceRating: round1(w.sumService / w.count),
        avgRating: round1(w.sumRating / w.count),
      }))
      .sort((a, b) => b.avgServiceRating - a.avgServiceRating || b.count - a.count);

    const restoRow = (await getKnex()('restaurants')
      .select('slug')
      .where('id', rid)
      .first()) as { slug?: string } | undefined;
    const waiters = await publicRepository.findServiceWaiterNames(rid);

    return {
      restaurantSlug: String(restoRow?.slug || ''),
      waiters,
      reviews,
      summary: {
        total,
        avgRating,
        avgServiceRating,
        avgFoodRating,
        avgSpeedRating,
        breakdown,
        waiterStats,
      },
    };
  }

  async replyReview(auth: AuthContext, reviewId: string, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const reply = String(body?.reply || '').trim();
    if (reply.length < 2) {
      throw new AppError(400, 'Veuillez saisir une réponse client.');
    }
    await withTransaction(async (trx) => {
      const changes = await operationsRepository.replyToReview(
        reviewId,
        rid,
        reply,
        trx,
      );
      if (!changes) throw new AppError(404, 'Avis client introuvable.');
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'CUSTOMER_REVIEW_REPLIED',
        targetType: 'REVIEW',
        targetId: reviewId,
      });
    });
    broadcastRestaurantEvent(rid, 'review:updated', { reviewId });
  }
}
