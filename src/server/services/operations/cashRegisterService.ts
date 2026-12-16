import { getDbClientType, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';

export class CashRegisterService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async getRegisterState(rid: string, query?: { month?: unknown; day?: unknown }) {
    this.ensureTenantId(rid);
    const open = await operationsRepository.findOpenRegister(rid);
    const liveTotals = open
      ? await operationsRepository.computeRegisterLiveTotals(
          rid,
          open.openedAt,
          open.openingFloatXof,
        )
      : null;
    const history = await operationsRepository.findClosedRegisters(rid);
    const { dailySummary, globalSummary } =
      await operationsRepository.computeDailyAndGlobalRevenue(rid);
    const calendar = await this.getRevenueCalendar(rid, {
      month: query?.month,
      day: query?.day ?? dailySummary.date,
    });
    return {
      activeSession: open,
      liveTotals,
      history,
      currentSession: open
        ? {
            ...open,
            ...liveTotals,
          }
        : null,
      zReports: history,
      dailySummary,
      globalSummary,
      calendar,
    };
  }

  async getRevenueCalendar(rid: string, query?: { month?: unknown; day?: unknown }) {
    this.ensureTenantId(rid);
    const defaultMonth = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Abidjan',
    })
      .format(new Date())
      .slice(0, 7);

    let month = defaultMonth;
    if (query?.month !== undefined && query?.month !== null && String(query.month).trim() !== '') {
      const m = String(query.month).trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) {
        throw new AppError(400, 'Format de mois invalide (attendu YYYY-MM).');
      }
      month = m;
    }

    let selectedDay: string | null = null;
    if (query?.day !== undefined && query?.day !== null && String(query.day).trim() !== '') {
      const d = String(query.day).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        throw new AppError(400, 'Format de date invalide (attendu YYYY-MM-DD).');
      }
      selectedDay = d;
    }

    return operationsRepository.findRevenueCalendarMonth(rid, month, selectedDay);
  }

  async openRegister(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const openingFloatXof = Math.max(
      0,
      Math.round(Number(body?.openingFloatXof || 0)),
    );
    const notes = String(body?.notes || '').slice(0, 300);

    let session;
    try {
      session = await withTransaction(async (trx) => {
        if (getDbClientType(trx) === 'pg') {
          await trx('restaurants').select('id').where('id', rid).forUpdate().first();
        }
        const existing = await operationsRepository.findOpenRegister(rid, trx);
        if (existing) {
          throw new AppError(
            409,
            `Une caisse est déjà ouverte par ${existing.openedByName}. Clôturez-la avant d’ouvrir une nouvelle session.`,
          );
        }

        const created = await operationsRepository.openRegisterSession(
          {
            rid,
            userId: auth.userId,
            userName: auth.fullName,
            openingFloatXof,
            notes,
          },
          trx,
        );

        await recordAudit(trx, {
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: auth.role,
          restaurantId: rid,
          action: 'CASH_REGISTER_OPENED',
          targetType: 'CASH_REGISTER',
          targetId: created.id,
          details: `Fond de caisse initial : ${openingFloatXof} FCFA`,
        });
        return created;
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      const msg = err instanceof Error ? err.message : '';
      if (/23505|UNIQUE constraint|idx_cash_register_one_open_per_tenant/i.test(msg)) {
        throw new AppError(
          409,
          'Une session de caisse est déjà ouverte pour cet établissement.',
        );
      }
      throw err;
    }

    broadcastRestaurantEvent(rid, 'register:updated', { status: 'OPEN', id: session.id });
    return session;
  }

  async closeRegister(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const countedCashXof = Math.max(
      0,
      Math.round(Number(body?.countedCashXof || 0)),
    );
    const countedMobileXof = Math.max(
      0,
      Math.round(Number(body?.countedMobileXof || 0)),
    );
    const countedCardXof = Math.max(
      0,
      Math.round(Number(body?.countedCardXof || 0)),
    );

    const { report, zNumber } = await withTransaction(async (trx) => {
      const open = await operationsRepository.findOpenRegister(rid, trx);
      if (!open) {
        throw new AppError(404, 'Aucune session de caisse ouverte à clôturer.');
      }

      const live = await operationsRepository.computeRegisterLiveTotals(
        rid,
        open.openedAt,
        open.openingFloatXof,
        trx,
      );
      const totalExpected =
        live.expectedCashXof + live.expectedMobileXof + live.expectedCardXof;
      const totalCounted = countedCashXof + countedMobileXof + countedCardXof;
      const varianceXof = totalCounted - totalExpected;

      const zSeq = await restaurantRepository.allocateNextSequence(rid, 'z', trx);
      const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const nextZNumber = `Z-${ymd}-${String(zSeq).padStart(3, '0')}`;

      const closed = await operationsRepository.closeRegisterSession(
        {
          id: open.id,
          rid,
          zNumber: nextZNumber,
          userId: auth.userId,
          userName: auth.fullName,
          expectedCashXof: live.expectedCashXof,
          expectedMobileXof: live.expectedMobileXof,
          expectedCardXof: live.expectedCardXof,
          countedCashXof,
          countedMobileXof,
          countedCardXof,
          varianceXof,
          totalSalesXof: live.totalSalesXof,
          refundsXof: live.refundsXof,
          ordersCount: live.ordersCount,
          notes: String(body?.notes || open.notes || '').slice(0, 500),
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'CASH_REGISTER_CLOSED',
        targetType: 'CASH_REGISTER',
        targetId: closed.id,
        details: `${nextZNumber} · Ventes ${live.totalSalesXof} FCFA · Écart ${varianceXof} FCFA`,
      });

      return { report: closed, zNumber: nextZNumber };
    });

    broadcastRestaurantEvent(rid, 'register:updated', {
      status: 'CLOSED',
      zNumber,
      id: report.id,
    });
    return report;
  }
}
