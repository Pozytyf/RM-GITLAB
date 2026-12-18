import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import { decryptSecret } from '../secrets.ts';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';

export type AuthTokenType =
  | 'PASSWORD_RESET'
  | 'EMAIL_VERIFY'
  | 'STAFF_INVITE'
  | 'OWNER_INVITE'
  | 'SUPERADMIN_BOOTSTRAP';

export class AuthRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'users', tenantColumn: 'tenant_id' });
  }

  async findUserByEmail(email: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select(
        'id',
        'email',
        'username',
        'password_hash',
        'full_name',
        'phone',
        'global_role',
        'status',
        'activation_pending',
        'email_verified',
        'pin_hash',
        'token_version',
      )
      .whereRaw('lower(email) = lower(?)', [email])
      .first()) as
      | {
          id: string;
          email: string | null;
          username: string | null;
          password_hash: string;
          full_name: string;
          phone: string | null;
          global_role: string;
          status: string;
          activation_pending?: number | boolean | null;
          email_verified: number;
          pin_hash: string | null;
          token_version: number;
        }
      | undefined;
  }

  async findUserByIdentifier(identifier: string, trx?: Knex | Knex.Transaction) {
    const clean = identifier.trim();
    return (await this.kx(trx)('users')
      .select(
        'id',
        'email',
        'username',
        'password_hash',
        'full_name',
        'phone',
        'global_role',
        'status',
        'activation_pending',
        'email_verified',
        'pin_hash',
        'token_version',
      )
      .where((qb) => {
        if (clean.includes('@')) {
          qb.whereRaw('lower(email) = lower(?)', [clean]);
        } else {
          qb.whereRaw('lower(username) = lower(?)', [clean]).orWhereRaw(
            'lower(email) = lower(?)',
            [clean],
          );
        }
      })
      .first()) as
      | {
          id: string;
          email: string | null;
          username: string | null;
          password_hash: string;
          full_name: string;
          phone: string | null;
          global_role: string;
          status: string;
          activation_pending?: number | boolean | null;
          email_verified: number;
          pin_hash: string | null;
          token_version: number;
        }
      | undefined;
  }

  async findUserSecurityStatus(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id', 'email', 'username', 'full_name', 'phone', 'email_verified', 'pin_hash')
      .where('id', userId)
      .first()) as
      | {
          id: string;
          email: string | null;
          username: string | null;
          full_name: string;
          phone: string | null;
          email_verified: number;
          pin_hash: string | null;
        }
      | undefined;
  }

  async findPrimaryMembershipForUser(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurant_members as rm')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'rm.restaurant_id',
        'rm.role',
        'rm.custom_permissions_json',
        'rm.status as member_status',
        'r.name as restaurant_name',
        'r.slug as restaurant_slug',
        'r.logo_url as restaurant_logo_url',
        'r.status as restaurant_status',
        'r.deleted_at',
      )
      .where('rm.user_id', userId)
      .andWhere('rm.status', 'ACTIVE')
      .whereNull('r.deleted_at')
      .andWhereNot('r.status', 'DELETED')
      .orderBy('rm.created_at', 'asc')
      .first()) as Record<string, unknown> | undefined;
  }

  async findUserVenues(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurant_members as rm')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'r.id as restaurantId',
        'r.name',
        'r.slug',
        'r.city',
        'r.logo_url as logoUrl',
        'r.status',
        'rm.role',
      )
      .where('rm.user_id', userId)
      .andWhere('rm.status', 'ACTIVE')
      .whereNull('r.deleted_at')
      .andWhereNot('r.status', 'DELETED')
      .orderBy('rm.created_at', 'asc')) as Array<{
      restaurantId: string;
      name: string;
      slug: string;
      city: string;
      logoUrl: string | null;
      status: string;
      role: string;
    }>;
  }

  async switchSessionRestaurant(
    sessionId: string,
    userId: string,
    restaurantId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('sessions')
      .where({ id: sessionId, user_id: userId })
      .whereNull('revoked_at')
      .update({ restaurant_id: restaurantId });
  }

  async findMemberForPinLogin(
    restaurantId: string,
    userId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'u.id as user_id',
        'u.email',
        'u.username',
        'u.full_name',
        'u.phone',
        'u.status as user_status',
        'u.activation_pending',
        'u.email_verified',
        'u.pin_hash',
        'u.token_version',
        'rm.restaurant_id',
        'rm.role',
        'rm.custom_permissions_json',
        'rm.status as member_status',
        'r.name as restaurant_name',
        'r.slug as restaurant_slug',
        'r.logo_url as restaurant_logo_url',
        'r.status as restaurant_status',
        'r.deleted_at',
      )
      .where({ 'rm.restaurant_id': restaurantId, 'rm.user_id': userId })
      .first()) as
      | {
          user_id: string;
          email: string | null;
          username: string | null;
          full_name: string;
          phone: string | null;
          user_status: string;
          activation_pending?: number | boolean | null;
          email_verified: number;
          pin_hash: string | null;
          token_version: number;
          restaurant_id: string;
          role: string;
          custom_permissions_json: string;
          member_status: string;
          restaurant_name: string;
          restaurant_slug: string;
          restaurant_logo_url: string | null;
          restaurant_status: string;
          deleted_at: string | null;
        }
      | undefined;
  }

  async createSession(
    params: {
      sessionId: string;
      userId: string;
      restaurantId: string | null;
      expiresAt: string;
      userAgent: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('sessions').insert({
      id: params.sessionId,
      user_id: params.userId,
      restaurant_id: params.restaurantId,
      expires_at: params.expiresAt,
      user_agent: params.userAgent,
      created_at: params.now,
    });
  }

  async updateLastLogin(
    userId: string,
    now: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('users').where('id', userId).update({ last_login_at: now });
  }

  async revokeSession(sessionId: string, trx?: Knex | Knex.Transaction) {
    await this.kx(trx)('sessions')
      .where('id', sessionId)
      .update({ revoked_at: new Date().toISOString() });
  }

  async revokeAllUserSessions(
    userId: string,
    trx?: Knex | Knex.Transaction,
    options?: { excludeSessionId?: string; incrementTokenVersion?: boolean },
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const qb = conn('sessions').where('user_id', userId).whereNull('revoked_at');
    if (options?.excludeSessionId) {
      qb.whereNot('id', options.excludeSessionId);
    }
    await qb.update({ revoked_at: now });
    if (options?.incrementTokenVersion !== false) {
      await conn('users')
        .where('id', userId)
        .update({
          token_version: conn.raw('token_version + 1'),
          updated_at: now,
        });
    }
  }

  async findPlanForRegistration(planCode: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const preferred = (await conn('plans')
      .select('id', 'trial_days')
      .where({ code: planCode, active: 1 })
      .first()) as { id: string; trial_days: number } | undefined;
    if (preferred) return preferred;
    return (await conn('plans')
      .select('id', 'trial_days')
      .where('active', 1)
      .first()) as { id: string; trial_days: number };
  }

  async createRestaurantWithOwnerAndStarterData(
    params: {
      restaurantId: string;
      restaurantName: string;
      slug: string;
      email: string;
      phone: string;
      city: string;
      userId: string;
      ownerName: string;
      passwordHash: string;
      memberId: string;
      subId: string;
      planId: string;
      trialEndsAt: string;
      sessionId: string;
      sessionExpiresAt: string;
      userAgent: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);

    await conn('restaurants').insert({
      id: params.restaurantId,
      name: params.restaurantName,
      slug: params.slug,
      email: params.email,
      phone: params.phone,
      city: params.city,
      country: "Côte d'Ivoire",
      currency: 'XOF',
      timezone: 'Africa/Abidjan',
      status: 'TRIAL',
      created_at: params.now,
    });

    await conn('tenants')
      .insert({
        id: params.restaurantId,
        name: params.restaurantName,
        slug: params.slug,
        email: params.email,
        status: 'TRIAL',
        created_at: params.now,
      })
      .onConflict('id')
      .merge({
        name: params.restaurantName,
        slug: params.slug,
        email: params.email,
        status: 'TRIAL',
      });

    await conn('users').insert({
      id: params.userId,
      tenant_id: params.restaurantId,
      email: params.email,
      password_hash: params.passwordHash,
      full_name: params.ownerName,
      phone: params.phone,
      role: 'OWNER',
      global_role: 'USER',
      permissions_json: '[]',
      status: 'ACTIVE',
      email_verified: 0,
      created_at: params.now,
    });

    await conn('restaurant_members').insert({
      id: params.memberId,
      restaurant_id: params.restaurantId,
      user_id: params.userId,
      role: 'OWNER',
      custom_permissions_json: '[]',
      status: 'ACTIVE',
      created_at: params.now,
    });

    await conn('subscriptions').insert({
      id: params.subId,
      restaurant_id: params.restaurantId,
      plan_id: params.planId,
      billing_cycle: 'MONTHLY',
      status: 'TRIAL',
      trial_ends_at: params.trialEndsAt,
      current_period_start: params.now,
      current_period_end: params.trialEndsAt,
      created_at: params.now,
    });

    const catK = generateId('cat');
    const catB = generateId('cat');
    await conn('menu_categories').insert([
      {
        id: catK,
        restaurant_id: params.restaurantId,
        name: 'Plats Principaux',
        station: 'KITCHEN',
        sort_order: 1,
        active: 1,
      },
      {
        id: catB,
        restaurant_id: params.restaurantId,
        name: 'Boissons & Bar',
        station: 'BAR',
        sort_order: 2,
        active: 1,
      },
    ]);

    const tablesPayload = [];
    const qrPayload = [];
    for (let i = 1; i <= 4; i++) {
      const tblId = generateId('tbl');
      const posX = 60 + ((i - 1) % 2) * 180;
      const posY = 60 + Math.floor((i - 1) / 2) * 160;
      tablesPayload.push({
        id: tblId,
        restaurant_id: params.restaurantId,
        zone: 'Salle principale',
        label: `Table 0${i}`,
        capacity: 4,
        status: 'AVAILABLE',
        pos_x: posX,
        pos_y: posY,
        shape: 'ROUND',
      });
      qrPayload.push({
        id: generateId('qr'),
        restaurant_id: params.restaurantId,
        table_id: tblId,
        token: `${params.slug}-t${i}-v1`,
        version: 1,
        status: 'ACTIVE',
        created_at: params.now,
      });
    }
    await conn('dining_tables').insert(tablesPayload);
    await conn('qr_codes').insert(qrPayload);

    await conn('sessions').insert({
      id: params.sessionId,
      user_id: params.userId,
      restaurant_id: params.restaurantId,
      expires_at: params.sessionExpiresAt,
      user_agent: params.userAgent,
      created_at: params.now,
    });
  }

  async findUserPasswordHash(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('password_hash')
      .where('id', userId)
      .first()) as { password_hash: string } | undefined;
  }

  async updateUserPasswordHash(
    userId: string,
    passwordHash: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    await conn('users')
      .where('id', userId)
      .update({
        password_hash: passwordHash,
        token_version: conn.raw('token_version + 1'),
        updated_at: now,
      });
    const row = (await conn('users')
      .select('token_version')
      .where('id', userId)
      .first()) as { token_version: number } | undefined;
    return Number(row?.token_version ?? 1);
  }

  async updateUserPinHash(
    userId: string,
    pinHash: string | null,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('users')
      .where('id', userId)
      .update({
        pin_hash: pinHash,
        updated_at: new Date().toISOString(),
      });
  }

  async markUserEmailVerified(userId: string, trx?: Knex | Knex.Transaction) {
    const now = new Date().toISOString();
    await this.kx(trx)('users')
      .where('id', userId)
      .update({
        email_verified: 1,
        email_verified_at: now,
        updated_at: now,
      });
  }

  async createAuthToken(
    params: {
      userId: string;
      email: string;
      tokenHash: string;
      tokenType: AuthTokenType;
      expiresAt: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('atok');
    await this.kx(trx)('auth_tokens').insert({
      id,
      user_id: params.userId,
      email: params.email,
      token_hash: params.tokenHash,
      token_type: params.tokenType,
      expires_at: params.expiresAt,
      used_at: null,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async findValidAuthToken(
    tokenHash: string,
    tokenType: AuthTokenType,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('auth_tokens')
      .select('id', 'user_id', 'email', 'expires_at', 'used_at')
      .where({ token_hash: tokenHash, token_type: tokenType })
      .first()) as
      | {
          id: string;
          user_id: string;
          email: string;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;
  }

  async markAuthTokenUsed(id: string, trx?: Knex | Knex.Transaction) {
    await this.kx(trx)('auth_tokens')
      .where('id', id)
      .update({ used_at: new Date().toISOString() });
  }

  async invalidateUnusedAuthTokens(
    userId: string,
    tokenType: AuthTokenType,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('auth_tokens')
      .where({ user_id: userId, token_type: tokenType })
      .whereNull('used_at')
      .update({ used_at: new Date().toISOString() });
  }

  async findStaffInviteContext(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .select(
        'u.id as userId',
        'u.email',
        'u.username',
        'u.full_name as fullName',
        'u.activation_pending as activationPending',
        'rm.role',
        'rm.restaurant_id as restaurantId',
        'r.name as restaurantName',
        'r.slug as restaurantSlug',
        'r.logo_url as restaurantLogoUrl',
        'r.status as restaurantStatus',
      )
      .where('u.id', userId)
      .orderBy('rm.created_at', 'asc')
      .first()) as
      | {
          userId: string;
          email: string | null;
          username: string | null;
          fullName: string;
          activationPending: number | boolean | null;
          role: string;
          restaurantId: string;
          restaurantName: string;
          restaurantSlug: string;
          restaurantLogoUrl: string | null;
          restaurantStatus: string;
        }
      | undefined;
  }

  async activateStaffInviteAccount(
    params: {
      userId: string;
      passwordHash: string;
      pinHash?: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const userPatch: Record<string, unknown> = {
      password_hash: params.passwordHash,
      status: 'ACTIVE',
      activation_pending: 0,
      email_verified: 1,
      email_verified_at: now,
      activated_at: now,
      token_version: conn.raw('token_version + 1'),
      updated_at: now,
    };
    if (params.pinHash !== undefined) {
      userPatch.pin_hash = params.pinHash;
    }

    await conn('users').where('id', params.userId).update(userPatch);
    await conn('restaurant_members')
      .where('user_id', params.userId)
      .update({ status: 'ACTIVE' });

    const row = (await conn('users')
      .select('token_version')
      .where('id', params.userId)
      .first()) as { token_version: number } | undefined;
    return Number(row?.token_version ?? 1);
  }

  async findOwnerInviteContext(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .join('restaurants as r', 'r.id', 'rm.restaurant_id')
      .leftJoin('subscriptions as s', 's.restaurant_id', 'r.id')
      .leftJoin('plans as p', 'p.id', 's.plan_id')
      .select(
        'u.id as userId',
        'u.email',
        'u.username',
        'u.full_name as fullName',
        'u.phone',
        'u.activation_pending as activationPending',
        'u.email_verified as emailVerified',
        'u.activated_at as activatedAt',
        'rm.role',
        'rm.restaurant_id as restaurantId',
        'r.name as restaurantName',
        'r.slug as restaurantSlug',
        'r.city',
        'r.logo_url as restaurantLogoUrl',
        'r.status as restaurantStatus',
        'p.name as planName',
        's.trial_ends_at as trialEndsAt',
      )
      .where('u.id', userId)
      .andWhere('rm.role', 'OWNER')
      .orderBy('rm.created_at', 'asc')
      .first()) as
      | {
          userId: string;
          email: string | null;
          username: string | null;
          fullName: string;
          phone: string | null;
          activationPending: number | boolean | null;
          emailVerified: number | boolean | null;
          activatedAt: string | null;
          role: string;
          restaurantId: string;
          restaurantName: string;
          restaurantSlug: string;
          city: string;
          restaurantLogoUrl: string | null;
          restaurantStatus: string;
          planName: string | null;
          trialEndsAt: string | null;
        }
      | undefined;
  }

  async activateOwnerAccount(
    params: {
      userId: string;
      restaurantId: string;
      passwordHash: string;
      pinHash?: string | null;
      fullName?: string;
      phone?: string;
      restaurantName?: string;
      city?: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const userPatch: Record<string, unknown> = {
      password_hash: params.passwordHash,
      status: 'ACTIVE',
      activation_pending: 0,
      email_verified: 1,
      email_verified_at: now,
      activated_at: now,
      token_version: conn.raw('token_version + 1'),
      updated_at: now,
    };
    if (params.pinHash !== undefined) {
      userPatch.pin_hash = params.pinHash;
    }
    if (params.fullName) {
      userPatch.full_name = params.fullName;
    }
    if (params.phone !== undefined) {
      userPatch.phone = params.phone;
    }

    await conn('users').where('id', params.userId).update(userPatch);
    await conn('restaurant_members')
      .where({ user_id: params.userId, restaurant_id: params.restaurantId })
      .update({ status: 'ACTIVE' });

    const restPatch: Record<string, unknown> = {};
    const tenantPatch: Record<string, unknown> = {};
    if (params.restaurantName) {
      restPatch.name = params.restaurantName;
      tenantPatch.name = params.restaurantName;
    }
    if (params.city) {
      restPatch.city = params.city;
    }
    if (params.phone !== undefined) {
      restPatch.phone = params.phone;
    }
    if (Object.keys(restPatch).length > 0) {
      await conn('restaurants').where('id', params.restaurantId).update(restPatch);
    }
    if (Object.keys(tenantPatch).length > 0) {
      await conn('tenants').where('id', params.restaurantId).update(tenantPatch);
    }

    const row = (await conn('users')
      .select('token_version')
      .where('id', params.userId)
      .first()) as { token_version: number } | undefined;
    return Number(row?.token_version ?? 1);
  }

  async getSuperAdminBootstrapState(trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const rows = (await conn('users')
      .select('id', 'email', 'full_name', 'status', 'activation_pending', 'activated_at')
      .where('global_role', 'SUPER_ADMIN')) as Array<{
      id: string;
      email: string | null;
      full_name: string;
      status: string;
      activation_pending?: number | boolean | null;
      activated_at?: string | null;
    }>;

    const lockSetting = (await conn('platform_settings')
      .select('value')
      .where('key', 'first_superadmin_activated_at')
      .first()) as { value: string } | undefined;

    const totalSuperAdmins = rows.length;
    const activeSuperAdmins = rows.filter(
      (r) => r.status === 'ACTIVE' && !r.activation_pending,
    ).length;
    const pendingSuperAdmin = rows.find((r) => Boolean(r.activation_pending)) || null;
    const onlyDemoSeeded =
      rows.length === 1 &&
      rows[0].id === 'usr_superadmin' &&
      !rows[0].activated_at &&
      !lockSetting?.value;

    const nonDemoSuperAdmins = rows.filter((r) => r.id !== 'usr_superadmin').length;

    return {
      totalSuperAdmins,
      activeSuperAdmins,
      nonDemoSuperAdmins,
      onlyDemoSeeded,
      hasLockedFlag: Boolean(lockSetting?.value),
      lockedAt: lockSetting?.value || null,
      pendingSuperAdmin: pendingSuperAdmin
        ? {
            id: pendingSuperAdmin.id,
            fullName: pendingSuperAdmin.full_name,
            email: pendingSuperAdmin.email,
          }
        : null,
    };
  }

  async createFirstSuperAdminAndLock(
    params: {
      id: string;
      email: string;
      passwordHash: string;
      fullName: string;
      phone: string;
      now: string;
      disableDemoSuperAdmin?: boolean;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('users').insert({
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
      activation_pending: 0,
      email_verified: 1,
      email_verified_at: params.now,
      activated_at: params.now,
      created_at: params.now,
      updated_at: params.now,
    });

    if (params.disableDemoSuperAdmin) {
      await conn('users')
        .where({ id: 'usr_superadmin', global_role: 'SUPER_ADMIN' })
        .update({
          status: 'SUSPENDED',
          token_version: conn.raw('token_version + 1'),
          updated_at: params.now,
        });
      await conn('sessions')
        .where('user_id', 'usr_superadmin')
        .whereNull('revoked_at')
        .update({ revoked_at: params.now });
    }

    await conn('platform_settings')
      .insert([
        {
          key: 'first_superadmin_activated_at',
          value: params.now,
          updated_at: params.now,
        },
        {
          key: 'first_superadmin_user_id',
          value: params.id,
          updated_at: params.now,
        },
      ])
      .onConflict('key')
      .merge({
        value: conn.raw('excluded.value'),
        updated_at: params.now,
      });
  }

  async findSuperAdminInviteContext(userId: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('users')
      .select('id', 'email', 'full_name', 'phone', 'global_role', 'status', 'activation_pending')
      .where({ id: userId, global_role: 'SUPER_ADMIN' })
      .first()) as
      | {
          id: string;
          email: string | null;
          full_name: string;
          phone: string | null;
          global_role: string;
          status: string;
          activation_pending?: number | boolean | null;
        }
      | undefined;
  }

  async activateSuperAdminTokenAccount(
    params: {
      userId: string;
      passwordHash: string;
      fullName?: string;
      phone?: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      password_hash: params.passwordHash,
      status: 'ACTIVE',
      activation_pending: 0,
      email_verified: 1,
      email_verified_at: now,
      activated_at: now,
      token_version: conn.raw('token_version + 1'),
      updated_at: now,
    };
    if (params.fullName) patch.full_name = params.fullName;
    if (params.phone !== undefined) patch.phone = params.phone;

    await conn('users').where('id', params.userId).update(patch);

    await conn('platform_settings')
      .insert([
        {
          key: 'first_superadmin_activated_at',
          value: now,
          updated_at: now,
        },
        {
          key: 'first_superadmin_user_id',
          value: params.userId,
          updated_at: now,
        },
      ])
      .onConflict('key')
      .ignore();

    const row = (await conn('users')
      .select('token_version')
      .where('id', params.userId)
      .first()) as { token_version: number } | undefined;
    return Number(row?.token_version ?? 1);
  }

  async resolveTransactionalSmtpConfig(
    userId?: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<
    | {
        host?: string;
        port?: number;
        secure?: boolean;
        user?: string;
        pass?: string;
        from?: string;
      }
    | undefined
  > {
    if (process.env.SMTP_HOST?.trim()) {
      return undefined;
    }

    const conn = this.kx(trx);
    const platRows = (await conn('platform_settings')
      .select('key', 'value')
      .where('key', 'like', 'smtp_%')) as Array<{ key: string; value: string }>;
    const platMap: Record<string, string> = {};
    for (const r of platRows) platMap[r.key] = r.value;

    if (platMap.smtp_host?.trim()) {
      const port = Number(platMap.smtp_port || 587);
      return {
        host: platMap.smtp_host.trim(),
        port,
        secure: platMap.smtp_secure === 'true' || port === 465,
        user: (platMap.smtp_user || '').trim(),
        pass: decryptSecret(platMap.smtp_pass || ''),
        from: (platMap.smtp_from || '').trim(),
      };
    }

    if (userId) {
      const restSmtp = (await conn('restaurant_members as rm')
        .join('stock_alert_settings as sas', 'sas.restaurant_id', 'rm.restaurant_id')
        .select(
          'sas.smtp_host',
          'sas.smtp_port',
          'sas.smtp_secure',
          'sas.smtp_user',
          'sas.smtp_pass',
          'sas.smtp_from',
        )
        .where('rm.user_id', userId)
        .andWhereNot('sas.smtp_host', '')
        .orderBy('rm.created_at', 'asc')
        .first()) as
        | {
            smtp_host: string;
            smtp_port: number;
            smtp_secure: number;
            smtp_user: string;
            smtp_pass: string;
            smtp_from: string;
          }
        | undefined;

      if (restSmtp && restSmtp.smtp_host.trim()) {
        return {
          host: restSmtp.smtp_host.trim(),
          port: Number(restSmtp.smtp_port || 587),
          secure: Boolean(restSmtp.smtp_secure),
          user: restSmtp.smtp_user.trim(),
          pass: decryptSecret(restSmtp.smtp_pass || ''),
          from: restSmtp.smtp_from.trim(),
        };
      }
    }

    return undefined;
  }
}

export const authRepository = createScopedRepositoryProxy(new AuthRepository());
