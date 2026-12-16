import bcrypt from 'bcryptjs';
import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { clearRateLimit, consumeRateLimit } from '../../rateLimit.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';

export class StaffSchedulesService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async listShiftsAndClocks(rid: string) {
    this.ensureTenantId(rid);
    const shifts = await operationsRepository.findStaffShifts(rid);
    const clocks = await operationsRepository.findStaffTimeClocks(rid);
    const activeClocks = clocks.filter((c) => !c.clockOutAt);

    const hoursByUser = new Map<
      string,
      { userId: string; staffName: string; role: string; totalMinutes: number; sessionsCount: number }
    >();
    for (const c of clocks) {
      const entry = hoursByUser.get(c.userId) || {
        userId: c.userId,
        staffName: c.staffName,
        role: c.role,
        totalMinutes: 0,
        sessionsCount: 0,
      };
      entry.totalMinutes += Number(c.durationMinutes || 0);
      entry.sessionsCount += 1;
      hoursByUser.set(c.userId, entry);
    }

    return {
      shifts,
      clocks,
      activeClocks,
      hoursSummary: Array.from(hoursByUser.values()).map((h) => ({
        ...h,
        totalHours: Math.round((h.totalMinutes / 60) * 10) / 10,
      })),
    };
  }

  async createShift(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const shiftDate =
      typeof body?.shiftDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.shiftDate)
        ? body.shiftDate
        : '';
    const startTime =
      typeof body?.startTime === 'string' && /^\d{2}:\d{2}$/.test(body.startTime)
        ? body.startTime
        : '';
    const endTime =
      typeof body?.endTime === 'string' && /^\d{2}:\d{2}$/.test(body.endTime)
        ? body.endTime
        : '';
    if (!userId || !shiftDate || !startTime || !endTime) {
      throw new AppError(400, 'Employé, date et horaires (début/fin) requis.');
    }

    const kx = getKnex();
    const member = (await kx('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select('u.full_name', 'rm.role')
      .where({
        'rm.restaurant_id': rid,
        'rm.user_id': userId,
        'rm.status': 'ACTIVE',
      })
      .first()) as { full_name: string; role: string } | undefined;
    if (!member) {
      throw new AppError(404, 'Employé introuvable dans cet établissement.');
    }

    const id = generateId('shf');
    const now = new Date().toISOString();
    await kx('staff_shifts').insert({
      id,
      restaurant_id: rid,
      user_id: userId,
      staff_name: member.full_name,
      role: member.role,
      shift_date: shiftDate,
      start_time: startTime,
      end_time: endTime,
      notes: String(body?.notes || '').slice(0, 200),
      created_at: now,
    });

    const shifts = await operationsRepository.findStaffShifts(rid);
    return shifts.find((s) => s.id === id);
  }

  async deleteShift(auth: AuthContext, shiftId: string) {
    const rid = auth.restaurantId!;
    const changes = Number(
      await getKnex()('staff_shifts')
        .where({ id: shiftId, restaurant_id: rid })
        .del(),
    );
    if (!changes) throw new AppError(404, 'Créneau introuvable.');
  }

  async clockWithPin(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : '';
    if (!userId || !/^\d{4,6}$/.test(pin)) {
      throw new AppError(400, 'Employé et code PIN (4 à 6 chiffres) requis.');
    }

    const rateKey = `clock-pin:${rid}:${userId}`;
    await consumeRateLimit(
      rateKey,
      10,
      15 * 60_000,
      'Trop de codes PIN erronés. Patientez 15 minutes.',
    );

    const member = (await getKnex()('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'u.id as user_id',
        'u.full_name',
        'u.pin_hash',
        'u.status as user_status',
        'rm.role',
        'rm.status as member_status',
      )
      .where({ 'rm.restaurant_id': rid, 'rm.user_id': userId })
      .first()) as
      | {
          user_id: string;
          full_name: string;
          pin_hash: string | null;
          user_status: string;
          role: string;
          member_status: string;
        }
      | undefined;

    if (!member || !member.pin_hash || !bcrypt.compareSync(pin, member.pin_hash)) {
      throw new AppError(401, 'Code PIN invalide pour cet employé.');
    }
    await clearRateLimit(rateKey);

    if (member.user_status !== 'ACTIVE' || member.member_status !== 'ACTIVE') {
      throw new AppError(403, 'Compte employé suspendu.');
    }

    const requested = String(body?.action || 'AUTO').toUpperCase();
    const notesInput = String(body?.notes || '').slice(0, 200);
    const now = new Date();
    const nowIso = now.toISOString();

    return withTransaction(async (trx) => {
      const lockedMember = await trx('restaurant_members')
        .select('id', 'status')
        .where({ restaurant_id: rid, user_id: userId })
        .forUpdate()
        .first() as { id: string; status: string } | undefined;
      if (!lockedMember || lockedMember.status !== 'ACTIVE') {
        throw new AppError(403, 'Compte employé suspendu.');
      }

      const openClock = (await trx('staff_time_clocks')
        .select('id', 'clock_in_at')
        .where({ restaurant_id: rid, user_id: userId })
        .whereNull('clock_out_at')
        .orderBy('clock_in_at', 'desc')
        .first()) as { id: string; clock_in_at: string } | undefined;

      if (requested === 'IN' && openClock) {
        throw new AppError(409, `${member.full_name} a déjà pointé son entrée.`);
      }
      if (requested === 'OUT' && !openClock) {
        throw new AppError(409, `${member.full_name} n’a pas de pointage d’entrée actif.`);
      }

      if (openClock) {
        const durationMinutes = Math.max(
          1,
          Math.round((now.getTime() - new Date(openClock.clock_in_at).getTime()) / 60_000),
        );
        await trx('staff_time_clocks')
          .where({ id: openClock.id, restaurant_id: rid })
          .update({
            clock_out_at: nowIso,
            duration_minutes: durationMinutes,
            ...(notesInput ? { notes: notesInput } : {}),
          });
        await recordAudit(trx, {
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: auth.role,
          restaurantId: rid,
          action: 'STAFF_CLOCK_OUT',
          targetType: 'TIME_CLOCK',
          targetId: openClock.id,
          details: `${member.full_name} · ${durationMinutes} min`,
        });
        const clocks = await operationsRepository.findStaffTimeClocks(rid, trx);
        return {
          action: 'CLOCK_OUT' as const,
          staffName: member.full_name,
          durationMinutes,
          clock: clocks.find((c) => c.id === openClock.id),
        };
      }

      const id = generateId('clk');
      await trx('staff_time_clocks').insert({
        id,
        restaurant_id: rid,
        user_id: userId,
        staff_name: member.full_name,
        role: member.role,
        clock_in_at: nowIso,
        duration_minutes: 0,
        notes: notesInput,
      });
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'STAFF_CLOCK_IN',
        targetType: 'TIME_CLOCK',
        targetId: id,
        details: `${member.full_name} · Entrée pointée`,
      });
      const clocks = await operationsRepository.findStaffTimeClocks(rid, trx);
      return {
        action: 'CLOCK_IN' as const,
        staffName: member.full_name,
        durationMinutes: 0,
        clock: clocks.find((c) => c.id === id),
      };
    });
  }
}
