import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { AppError } from '../../services/errors.ts';
import type { Permission, Role } from '../../../types/index.ts';
import { BaseRepository } from '../BaseRepository.ts';
import type { TablesQrSpacesRepository } from './tablesQrSpacesRepository.ts';

export class StaffCrmReservationsRepository extends BaseRepository {
  constructor(private readonly tablesQr: TablesQrSpacesRepository) {
    super({ tableName: 'restaurant_members', tenantColumn: 'restaurant_id' });
  }

  async findStaffMembers(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const rows = (await conn('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'rm.id',
        'rm.user_id as userId',
        'u.full_name as fullName',
        'u.email',
        'u.username',
        'u.phone',
        'rm.role',
        'rm.status',
        conn.raw("COALESCE(rm.employment_type, 'MONTHLY') as \"employmentType\""),
        conn.raw('COALESCE(rm.base_salary_xof, 0) as "baseSalaryXof"'),
        conn.raw('COALESCE(rm.hourly_rate_xof, 0) as "hourlyRateXof"'),
        conn.raw('COALESCE(rm.default_bonus_xof, 0) as "defaultBonusXof"'),
        'u.activation_pending as activationPending',
        'u.invited_at as invitedAt',
        'u.activated_at as activatedAt',
        'rm.custom_permissions_json',
        'rm.created_at as createdAt',
        conn.raw(
          "CASE WHEN u.pin_hash IS NOT NULL AND u.pin_hash != '' THEN 1 ELSE 0 END as \"hasPin\"",
        ),
      )
      .where('rm.restaurant_id', rid)
      .orderBy('rm.created_at', 'asc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      ...(r as {
        id: string;
        userId: string;
        fullName: string;
        email: string | null;
        username: string | null;
        phone: string | null;
        role: string;
        status: string;
        employmentType: string;
        baseSalaryXof: number;
        hourlyRateXof: number;
        defaultBonusXof: number;
        activationPending: number | boolean | null;
        invitedAt: string | null;
        activatedAt: string | null;
        custom_permissions_json: string | null;
        createdAt: string;
        hasPin: number;
      }),
      baseSalaryXof: Number(r.baseSalaryXof || 0),
      hourlyRateXof: Number(r.hourlyRateXof || 0),
      defaultBonusXof: Number(r.defaultBonusXof || 0),
      hasPin: Boolean(r.hasPin),
      activationPending: Boolean(r.activationPending),
    }));
  }

  async findPinDirectory(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const rows = (await conn('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'rm.user_id as userId',
        'u.full_name as fullName',
        'rm.role',
        conn.raw(
          "CASE WHEN u.pin_hash IS NOT NULL AND u.pin_hash != '' THEN 1 ELSE 0 END as \"hasPin\"",
        ),
      )
      .where({
        'rm.restaurant_id': rid,
        'rm.status': 'ACTIVE',
        'u.status': 'ACTIVE',
      })
      .whereIn('rm.role', ['WAITER', 'CASHIER'])
      .whereNotNull('u.pin_hash')
      .andWhere('u.pin_hash', '!=', '')
      .orderBy('u.full_name', 'asc')) as Array<{
      userId: string;
      fullName: string;
      role: string;
      hasPin: number;
    }>;

    return rows.map((r) => ({
      userId: r.userId,
      fullName: r.fullName,
      role: r.role as Role,
      hasPin: Boolean(r.hasPin),
    }));
  }

  async findPosPinOperators(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const rows = (await conn('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .select(
        'rm.user_id as userId',
        'u.full_name as fullName',
        'rm.role',
        conn.raw(
          "CASE WHEN u.pin_hash IS NOT NULL AND u.pin_hash != '' THEN 1 ELSE 0 END as \"hasPin\"",
        ),
      )
      .where({
        'rm.restaurant_id': rid,
        'rm.status': 'ACTIVE',
        'u.status': 'ACTIVE',
      })
      .whereIn('rm.role', ['WAITER', 'CASHIER'])
      .whereNotNull('u.pin_hash')
      .andWhere('u.pin_hash', '!=', '')
      .orderByRaw(
        `CASE rm.role
          WHEN 'CASHIER' THEN 1
          WHEN 'WAITER' THEN 2
          ELSE 3
        END ASC`,
      )
      .orderBy('u.full_name', 'asc')) as Array<{
      userId: string;
      fullName: string;
      role: string;
      hasPin: number;
    }>;

    return rows.map((r) => ({
      userId: r.userId,
      fullName: r.fullName,
      role: r.role as Role,
      hasPin: Boolean(r.hasPin),
    }));
  }

  async findUserByEmail(email: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id')
      .whereRaw('lower(email) = lower(?)', [email])
      .first()) as { id: string } | undefined;
  }

  async findUserByUsername(username: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id')
      .whereRaw('lower(username) = lower(?)', [username])
      .first()) as { id: string } | undefined;
  }

  async createStaffUserAndMember(
    params: {
      rid: string;
      email: string | null;
      username: string | null;
      passwordHash: string;
      fullName: string;
      phone: string | null;
      role: Role;
      customPermissions: Permission[];
      pinHash?: string | null;
      activationPending?: boolean;
      employmentType?: 'MONTHLY' | 'SALARIED' | 'HOURLY' | 'HYBRID';
      baseSalaryXof?: number;
      hourlyRateXof?: number;
      defaultBonusXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const userId = generateId('usr');
    const memberId = generateId('mem');
    const pending = Boolean(params.activationPending);

    await conn('users').insert({
      id: userId,
      tenant_id: params.rid,
      email: params.email,
      username: params.username,
      password_hash: params.passwordHash,
      full_name: params.fullName,
      phone: params.phone,
      role: params.role,
      global_role: 'USER',
      permissions_json: JSON.stringify(params.customPermissions),
      status: pending ? 'SUSPENDED' : 'ACTIVE',
      activation_pending: pending ? 1 : 0,
      invited_at: pending ? now : null,
      activated_at: pending ? null : now,
      email_verified: pending ? 0 : 1,
      pin_hash: params.pinHash ?? null,
      created_at: now,
    });

    await conn('restaurant_members').insert({
      id: memberId,
      restaurant_id: params.rid,
      user_id: userId,
      role: params.role,
      custom_permissions_json: JSON.stringify(params.customPermissions),
      status: pending ? 'SUSPENDED' : 'ACTIVE',
      employment_type: params.employmentType || 'MONTHLY',
      base_salary_xof: Math.max(0, Math.round(Number(params.baseSalaryXof || 0))),
      hourly_rate_xof: Math.max(0, Math.round(Number(params.hourlyRateXof || 0))),
      default_bonus_xof: Math.max(0, Math.round(Number(params.defaultBonusXof || 0))),
      created_at: now,
    });

    return { memberId, userId };
  }

  async findMemberById(
    memberId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const row = (await conn('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'rm.id',
        'rm.user_id',
        'rm.role',
        'rm.status as memberStatus',
        'u.email as currentEmail',
        'u.username as currentUsername',
        'u.full_name as fullName',
        'u.activation_pending as activationPending',
        'r.name as restaurantName',
        conn.raw(
          "CASE WHEN u.pin_hash IS NOT NULL AND u.pin_hash != '' THEN 1 ELSE 0 END as \"hasPin\"",
        ),
      )
      .where({ 'rm.id': memberId, 'rm.restaurant_id': rid })
      .first()) as
      | {
          id: string;
          user_id: string;
          role: Role;
          memberStatus: string;
          currentEmail: string | null;
          currentUsername: string | null;
          fullName: string;
          activationPending: number | boolean | null;
          restaurantName: string;
          hasPin: number | boolean;
        }
      | undefined;
    if (!row) return undefined;
    return {
      ...row,
      hasPin: Boolean(row.hasPin),
    };
  }

  async updateStaffMember(
    memberId: string,
    rid: string,
    userId: string,
    updates: {
      status?: string;
      role?: string;
      customPermissions?: Permission[];
      fullName?: string;
      email?: string | null;
      username?: string | null;
      phone?: string | null;
      passwordHash?: string;
      pinHash?: string | null;
      employmentType?: 'MONTHLY' | 'SALARIED' | 'HOURLY' | 'HYBRID';
      baseSalaryXof?: number;
      hourlyRateXof?: number;
      defaultBonusXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();

    const memberPatch: Record<string, unknown> = {};
    const userPatch: Record<string, unknown> = {};

    if (updates.employmentType) {
      memberPatch.employment_type = updates.employmentType;
    }
    if (updates.baseSalaryXof !== undefined) {
      memberPatch.base_salary_xof = Math.max(0, Math.round(updates.baseSalaryXof));
    }
    if (updates.hourlyRateXof !== undefined) {
      memberPatch.hourly_rate_xof = Math.max(0, Math.round(updates.hourlyRateXof));
    }
    if (updates.defaultBonusXof !== undefined) {
      memberPatch.default_bonus_xof = Math.max(0, Math.round(updates.defaultBonusXof));
    }

    if (updates.status) {
      await conn('restaurant_members')
        .where({ id: memberId, restaurant_id: rid })
        .update({ status: updates.status });

      if (updates.status !== 'ACTIVE') {
        await conn('sessions')
          .where({ user_id: userId, restaurant_id: rid })
          .whereNull('revoked_at')
          .update({ revoked_at: now });
        const remainingActiveRow = (await conn('restaurant_members')
          .where({ user_id: userId, status: 'ACTIVE' })
          .count<{ c: number | string }>('* as c')
          .first());
        if (Number(remainingActiveRow?.c || 0) === 0) {
          userPatch.status = updates.status;
          userPatch.token_version = conn.raw('token_version + 1');
        }
      } else {
        userPatch.status = 'ACTIVE';
      }
    }

    if (updates.role) {
      memberPatch.role = updates.role;
      userPatch.role = updates.role;
    }
    if (updates.customPermissions) {
      const json = JSON.stringify(updates.customPermissions);
      memberPatch.custom_permissions_json = json;
      userPatch.permissions_json = json;
    }
    if (updates.role || updates.customPermissions) {
      await conn('sessions')
        .where({ user_id: userId, restaurant_id: rid })
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    }
    if (Object.keys(memberPatch).length > 0) {
      await conn('restaurant_members')
        .where({ id: memberId, restaurant_id: rid })
        .update(memberPatch);
    }

    if (updates.fullName !== undefined) userPatch.full_name = updates.fullName;
    if (updates.email !== undefined) {
      userPatch.email = updates.email;
      if (updates.email) {
        userPatch.email_verified = 1;
      }
    }
    if (updates.username !== undefined) userPatch.username = updates.username;
    if (updates.phone !== undefined) userPatch.phone = updates.phone;
    if (updates.pinHash !== undefined) userPatch.pin_hash = updates.pinHash;

    if (updates.passwordHash !== undefined) {
      userPatch.password_hash = updates.passwordHash;
      userPatch.activation_pending = 0;
      userPatch.activated_at = now;
      userPatch.token_version = conn.raw('token_version + 1');
      await conn('sessions')
        .where('user_id', userId)
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    }

    if (Object.keys(userPatch).length > 0) {
      userPatch.updated_at = now;
      await conn('users').where('id', userId).update(userPatch);
    }
  }

  async deleteStaffMember(
    memberId: string,
    rid: string,
    userId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('sessions')
      .where({ user_id: userId, restaurant_id: rid })
      .whereNull('revoked_at')
      .update({ revoked_at: new Date().toISOString() });
    await conn('orders')
      .where({ created_by_user_id: userId, restaurant_id: rid })
      .update({ created_by_user_id: null });
    await conn('payments')
      .where({ created_by_user_id: userId, restaurant_id: rid })
      .update({ created_by_user_id: null });
    await conn('stock_movements')
      .where({ created_by_user_id: userId, restaurant_id: rid })
      .update({ created_by_user_id: null });
    await conn('purchase_orders')
      .where({ created_by_user_id: userId, restaurant_id: rid })
      .update({ created_by_user_id: null });
    await conn('restaurant_members')
      .where({ id: memberId, restaurant_id: rid })
      .del();

    const otherRow = (await conn('restaurant_members')
      .where('user_id', userId)
      .count<{ c: number | string }>('* as c')
      .first());
    const otherMemberships = Number(otherRow?.c || 0);
    const u = (await conn('users')
      .select('global_role')
      .where('id', userId)
      .first()) as { global_role: string } | undefined;

    if (otherMemberships === 0 && u && u.global_role !== 'SUPER_ADMIN') {
      await conn('users').where('id', userId).del();
    }
  }

  async findCustomers(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return await conn('customers')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'full_name as fullName',
        'phone',
        'email',
        'loyalty_points as loyaltyPoints',
        'total_spent_xof as totalSpentXof',
        'visits_count as visitsCount',
        conn.raw('COALESCE(credit_limit_xof, 0) as "creditLimitXof"'),
        conn.raw('COALESCE(credit_balance_xof, 0) as "creditBalanceXof"'),
        'preferences',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('total_spent_xof', 'desc');
  }

  async findCustomerById(
    customerId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('customers')
      .select('id')
      .where({ id: customerId, restaurant_id: rid })
      .first()) as { id: string } | undefined;
  }

  async createCustomer(
    params: {
      rid: string;
      fullName: string;
      phone: string;
      email: string;
      preferences: string;
      creditLimitXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('cust');
    let creditLimit = params.creditLimitXof;
    if (creditLimit === undefined) {
      const restRow = (await conn('restaurants')
        .select('default_customer_credit_limit_xof')
        .where('id', params.rid)
        .first()) as { default_customer_credit_limit_xof?: number } | undefined;
      creditLimit = Number(restRow?.default_customer_credit_limit_xof || 0);
    }
    await conn('customers').insert({
      id,
      restaurant_id: params.rid,
      full_name: params.fullName,
      phone: params.phone,
      email: params.email,
      loyalty_points: 0,
      total_spent_xof: 0,
      visits_count: 0,
      credit_limit_xof: Math.max(0, Math.round(Number(creditLimit || 0))),
      credit_balance_xof: 0,
      preferences: params.preferences,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async updateCustomer(
    customerId: string,
    rid: string,
    updates: {
      fullName?: string;
      phone?: string;
      email?: string;
      preferences?: string;
      creditLimitXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.fullName !== undefined) patch.full_name = updates.fullName;
    if (updates.phone !== undefined) patch.phone = updates.phone;
    if (updates.email !== undefined) patch.email = updates.email;
    if (updates.preferences !== undefined) patch.preferences = updates.preferences;
    if (updates.creditLimitXof !== undefined) {
      patch.credit_limit_xof = Math.max(0, Math.round(updates.creditLimitXof));
    }
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('customers')
        .where({ id: customerId, restaurant_id: rid })
        .update(patch);
    }
  }

  async deleteCustomer(
    customerId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('customers')
      .where({ id: customerId, restaurant_id: rid })
      .del();
  }

  async findReservations(
    rid: string,
    filters?: { date?: string; status?: string },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('reservations as r')
      .leftJoin('dining_tables as t', 't.id', 'r.table_id')
      .select(
        'r.id',
        'r.restaurant_id as restaurantId',
        'r.customer_name as customerName',
        'r.customer_phone as customerPhone',
        conn.raw("COALESCE(r.customer_email, '') as \"customerEmail\""),
        'r.party_size as partySize',
        conn.raw('COALESCE(r.duration_minutes, 120) as "durationMinutes"'),
        'r.reserved_at as reservedAt',
        'r.table_id as tableId',
        't.label as tableLabel',
        't.capacity as tableCapacity',
        'r.status',
        'r.notes',
        conn.raw('COALESCE(r.deposit_required_xof, 0) as "depositRequiredXof"'),
        conn.raw('COALESCE(r.deposit_paid_xof, 0) as "depositPaidXof"'),
        conn.raw("COALESCE(r.deposit_payment_method, '') as \"depositPaymentMethod\""),
        conn.raw("COALESCE(r.deposit_payment_ref, '') as \"depositPaymentRef\""),
        conn.raw('COALESCE(r.accepted_conditions, 0) as "acceptedConditions"'),
        conn.raw("COALESCE(r.source, 'INTERNAL') as source"),
        conn.raw("COALESCE(r.whatsapp_last_status, '') as \"whatsappLastStatus\""),
        'r.whatsapp_confirmed_at as whatsappConfirmedAt',
        'r.whatsapp_last_message_id as whatsappLastMessageId',
        'r.created_at as createdAt',
      )
      .where('r.restaurant_id', rid);

    if (filters?.date) {
      qb.whereRaw('substr(r.reserved_at, 1, 10) = ?', [filters.date]);
    }
    if (filters?.status && filters.status !== 'ALL') {
      qb.andWhere('r.status', filters.status);
    }

    const rows = (await qb.orderBy('r.reserved_at', 'asc')) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      ...row,
      durationMinutes: Number(row.durationMinutes || 120),
      tableCapacity: row.tableCapacity ? Number(row.tableCapacity) : null,
      acceptedConditions: Boolean(row.acceptedConditions),
      whatsappLastStatus: String(row.whatsappLastStatus || ''),
      whatsappConfirmedAt: row.whatsappConfirmedAt ? String(row.whatsappConfirmedAt) : null,
      whatsappLastMessageId: row.whatsappLastMessageId
        ? String(row.whatsappLastMessageId)
        : null,
    }));
  }

  async assertTableReservationSlotAvailable(
    params: {
      rid: string;
      tableId: string;
      partySize: number;
      reservedAt: string;
      durationMinutes: number;
      excludeReservationId?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const table = await this.tablesQr.findTableById(params.tableId, params.rid, trx);
    if (!table) {
      throw new AppError(404, 'Table sélectionnée introuvable pour cet établissement.');
    }
    if (params.partySize > Number(table.capacity || 0)) {
      throw new AppError(
        409,
        `Capacité insuffisante sur la table ${table.label} (${table.capacity} places max pour ${params.partySize} convives).`,
      );
    }

    const reqStartMs = Date.parse(params.reservedAt);
    const reqEndMs = reqStartMs + Math.max(15, params.durationMinutes) * 60_000;

    const qb = conn('reservations')
      .select('id', 'reserved_at', 'duration_minutes')
      .where({ restaurant_id: params.rid, table_id: params.tableId })
      .whereIn('status', ['PENDING', 'CONFIRMED', 'SEATED']);
    if (params.excludeReservationId) {
      qb.andWhereNot('id', params.excludeReservationId);
    }
    const existing = (await qb) as Array<{
      id: string;
      reserved_at: string;
      duration_minutes: number | null;
    }>;

    for (const row of existing) {
      const exStart = Date.parse(row.reserved_at);
      if (!Number.isFinite(exStart)) continue;
      const exEnd = exStart + Math.max(15, Number(row.duration_minutes || 120)) * 60_000;
      if (reqStartMs < exEnd && exStart < reqEndMs) {
        throw new AppError(
          409,
          `Créneau déjà réservé sur la table ${table.label}.`,
        );
      }
    }
  }

  async createReservation(
    params: {
      rid: string;
      customerName: string;
      customerPhone: string;
      customerEmail?: string;
      partySize: number;
      durationMinutes?: number;
      reservedAt: string;
      tableId: string | null;
      notes: string;
      depositPaidXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('res');
    const paid = Math.max(0, Math.round(Number(params.depositPaidXof || 0)));
    await this.kx(trx)('reservations').insert({
      id,
      restaurant_id: params.rid,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      customer_email: params.customerEmail || '',
      party_size: params.partySize,
      duration_minutes: Math.max(15, Number(params.durationMinutes || 120)),
      reserved_at: params.reservedAt,
      table_id: params.tableId,
      status: 'CONFIRMED',
      notes: params.notes,
      deposit_paid_xof: paid,
      deposit_required_xof: paid,
      source: 'INTERNAL',
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async findReservationById(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const row = (await conn('reservations as r')
      .leftJoin('dining_tables as t', 't.id', 'r.table_id')
      .select(
        'r.id',
        'r.restaurant_id as restaurantId',
        'r.customer_name as customerName',
        'r.customer_phone as customerPhone',
        conn.raw("COALESCE(r.customer_email, '') as \"customerEmail\""),
        'r.party_size as partySize',
        conn.raw('COALESCE(r.duration_minutes, 120) as "durationMinutes"'),
        'r.reserved_at as reservedAt',
        'r.table_id as tableId',
        't.label as tableLabel',
        'r.status',
        'r.notes',
        conn.raw('COALESCE(r.deposit_required_xof, 0) as "depositRequiredXof"'),
        conn.raw('COALESCE(r.deposit_paid_xof, 0) as "depositPaidXof"'),
        conn.raw("COALESCE(r.deposit_payment_method, '') as \"depositPaymentMethod\""),
        conn.raw("COALESCE(r.deposit_payment_ref, '') as \"depositPaymentRef\""),
        conn.raw("COALESCE(r.whatsapp_last_status, '') as \"whatsappLastStatus\""),
        'r.whatsapp_confirmed_at as whatsappConfirmedAt',
        'r.whatsapp_last_message_id as whatsappLastMessageId',
      )
      .where({ 'r.id': id, 'r.restaurant_id': rid })
      .first()) as
      | {
          id: string;
          restaurantId: string;
          customerName: string;
          customerPhone: string;
          customerEmail: string;
          partySize: number;
          durationMinutes: number;
          reservedAt: string;
          tableId: string | null;
          tableLabel: string | null;
          status: string;
          notes: string;
          depositRequiredXof: number;
          depositPaidXof: number;
          depositPaymentMethod: string;
          depositPaymentRef: string;
          whatsappLastStatus: string;
          whatsappConfirmedAt: string | null;
          whatsappLastMessageId: string | null;
        }
      | undefined;
    if (!row) return undefined;
    return {
      ...row,
      durationMinutes: Number(row.durationMinutes || 120),
    };
  }

  async updateReservationStatus(
    id: string,
    rid: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('reservations')
      .where({ id, restaurant_id: rid })
      .update({ status });
  }

  async updateReservation(
    id: string,
    rid: string,
    updates: {
      customerName?: string;
      customerPhone?: string;
      customerEmail?: string;
      partySize?: number;
      durationMinutes?: number;
      reservedAt?: string;
      tableId?: string | null;
      status?: string;
      notes?: string;
      depositPaidXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.customerName !== undefined) patch.customer_name = updates.customerName;
    if (updates.customerPhone !== undefined) patch.customer_phone = updates.customerPhone;
    if (updates.customerEmail !== undefined) patch.customer_email = updates.customerEmail;
    if (updates.partySize !== undefined) patch.party_size = updates.partySize;
    if (updates.durationMinutes !== undefined) {
      patch.duration_minutes = updates.durationMinutes;
    }
    if (updates.reservedAt !== undefined) patch.reserved_at = updates.reservedAt;
    if (updates.tableId !== undefined) patch.table_id = updates.tableId;
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.notes !== undefined) patch.notes = updates.notes;
    if (updates.depositPaidXof !== undefined) patch.deposit_paid_xof = updates.depositPaidXof;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('reservations')
        .where({ id, restaurant_id: rid })
        .update(patch);
    }
  }

  async updateReservationWhatsappDispatch(
    id: string,
    rid: string,
    updates: {
      whatsappLastStatus: string;
      whatsappConfirmedAt?: string | null;
      whatsappLastMessageId?: string | null;
      promoteToConfirmed?: boolean;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {
      whatsapp_last_status: updates.whatsappLastStatus,
    };
    if (updates.whatsappConfirmedAt !== undefined) {
      patch.whatsapp_confirmed_at = updates.whatsappConfirmedAt;
    }
    if (updates.whatsappLastMessageId !== undefined) {
      patch.whatsapp_last_message_id = updates.whatsappLastMessageId;
    }
    if (updates.promoteToConfirmed) {
      await this.kx(trx)('reservations')
        .where({ id, restaurant_id: rid, status: 'PENDING' })
        .update({ ...patch, status: 'CONFIRMED' });
      await this.kx(trx)('reservations')
        .where({ id, restaurant_id: rid })
        .whereNot('status', 'PENDING')
        .update(patch);
      return;
    }
    await this.kx(trx)('reservations')
      .where({ id, restaurant_id: rid })
      .update(patch);
  }
}
