import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import type { Knex } from 'knex';
import { getKnex } from './db.ts';
import { appendChainedAuditLog } from './services/auditChainService.ts';
import {
  getActiveTransaction,
  runWithBypassRls,
  runWithSuperAdminContext,
  runWithTenantContext,
  withTransaction,
} from './knex.ts';
import { hasPermission, resolveEffectivePermissions } from './rbac.ts';
import { isRequestHttps } from './origin.ts';
import type { Permission, RestaurantStatus, Role, UserStatus } from '../types/index.ts';

const JWT_ISSUER = 'restomax-api';
const JWT_AUDIENCE = 'restomax-app';
const MIN_PROD_JWT_SECRET_LEN = 64;

let cachedDevJwtSecret: string | null = null;

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  const isProdRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const allowEphemeral = process.env.ALLOW_EPHEMERAL_JWT_SECRET === 'true';

  if (isProdRuntime && !allowEphemeral) {
    if (!configured || configured.length < MIN_PROD_JWT_SECRET_LEN) {
      throw new Error(
        `Configuration sécurité critique : JWT_SECRET est requis en production (minimum ${MIN_PROD_JWT_SECRET_LEN} caractères).`,
      );
    }
    return configured;
  }

  if (configured && configured.length > 0) {
    return configured;
  }

  if (!cachedDevJwtSecret) {
    if (!allowEphemeral && process.env.NODE_ENV !== 'test') {
      try {
        const secretPath = path.resolve(process.cwd(), 'data/.dev-jwt-secret');
        if (fs.existsSync(secretPath)) {
          const existing = fs.readFileSync(secretPath, 'utf8').trim();
          if (existing.length >= MIN_PROD_JWT_SECRET_LEN) {
            cachedDevJwtSecret = existing;
            return cachedDevJwtSecret;
          }
        }
        const generated = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(secretPath), { recursive: true });
        fs.writeFileSync(secretPath, generated, { mode: 0o600 });
        cachedDevJwtSecret = generated;
        return cachedDevJwtSecret;
      } catch {
        // Fallback to in-memory random secret if filesystem is read-only
      }
    }
    cachedDevJwtSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevJwtSecret;
}

export function assertJwtConfig(): void {
  getJwtSecret();
}

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  emailAddress: string | null;
  username: string | null;
  fullName: string;
  role: Role;
  userStatus: UserStatus;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantSlug: string | null;
  restaurantLogoUrl: string | null;
  restaurantStatus: RestaurantStatus | null;
  permissions: Permission[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signSessionToken(payload: {
  sessionId: string;
  userId: string;
  tokenVersion?: number;
}): string {
  return jwt.sign(
    {
      sessionId: payload.sessionId,
      userId: payload.userId,
      tv: Number(payload.tokenVersion ?? 1),
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: '7d',
    },
  );
}

export function createOrderTrackingToken(
  orderId: string,
  restaurantId: string,
): string {
  return jwt.sign(
    {
      purpose: 'order_tracking',
      orderId,
      restaurantId,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: 'restomax-order-tracking',
      expiresIn: '24h',
    },
  );
}

export function verifyOrderTrackingToken(
  token: string,
): { orderId: string; restaurantId: string } | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: 'restomax-order-tracking',
    }) as {
      purpose?: string;
      orderId?: string;
      restaurantId?: string;
    };
    if (
      decoded.purpose !== 'order_tracking' ||
      !decoded.orderId ||
      !decoded.restaurantId
    ) {
      return null;
    }
    return {
      orderId: decoded.orderId,
      restaurantId: decoded.restaurantId,
    };
  } catch {
    return null;
  }
}

export function createReservationTrackingToken(
  reservationId: string,
  restaurantId: string,
): string {
  return jwt.sign(
    {
      purpose: 'reservation_deposit',
      reservationId,
      restaurantId,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: 'restomax-reservation-deposit',
      expiresIn: '24h',
    },
  );
}

export function verifyReservationTrackingToken(
  token: string,
): { reservationId: string; restaurantId: string } | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: 'restomax-reservation-deposit',
    }) as {
      purpose?: string;
      reservationId?: string;
      restaurantId?: string;
    };
    if (
      decoded.purpose !== 'reservation_deposit' ||
      !decoded.reservationId ||
      !decoded.restaurantId
    ) {
      return null;
    }
    return {
      reservationId: decoded.reservationId,
      restaurantId: decoded.restaurantId,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  const cookieToken = req.cookies?.restomax_token;
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  return null;
}

export const AUTH_COOKIE_NAME = 'restomax_token';
export const CSRF_COOKIE_NAME = 'restomax_csrf';

export function ensureCsrfCookie(req: Request, res: Response): string {
  const existing =
    typeof req.cookies?.[CSRF_COOKIE_NAME] === 'string' &&
    req.cookies[CSRF_COOKIE_NAME].trim().length >= 32
      ? req.cookies[CSRF_COOKIE_NAME].trim()
      : null;
  const csrfToken = existing || crypto.randomBytes(32).toString('hex');
  const isHttps = isRequestHttps(req);
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    path: '/',
    maxAge: 7 * 86400 * 1000,
    sameSite: 'lax',
    ...(isHttps ? { secure: true } : {}),
  });
  return csrfToken;
}

export function setAuthCookie(req: Request, res: Response, token: string): void {
  const isHttps = isRequestHttps(req);
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    maxAge: 7 * 86400 * 1000,
    sameSite: 'lax',
    ...(isHttps ? { secure: true } : {}),
  });
  ensureCsrfCookie(req, res);
}

export function clearAuthCookies(req: Request, res: Response): void {
  const isHttps = isRequestHttps(req);
  const baseOptions = {
    path: '/',
    sameSite: 'lax' as const,
    ...(isHttps ? { secure: true } : {}),
  };
  res.clearCookie(AUTH_COOKIE_NAME, { ...baseOptions, httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...baseOptions, httpOnly: false });
}

export async function recordAudit(
  kx: Knex | Knex.Transaction,
  params: {
    actorUserId: string | null;
    actorEmail: string;
    actorRole: string;
    restaurantId: string | null;
    action: string;
    targetType: string;
    targetId: string;
    details?: string;
  },
): Promise<void> {
  // Audit writes must run on the same transaction/connection as the active
  // RLS scope. A root Knex instance does not carry PostgreSQL SET LOCAL values.
  const isTransaction =
    'isTransaction' in kx && Boolean((kx as Knex.Transaction).isTransaction);
  if (!isTransaction) {
    const activeTransaction = getActiveTransaction();
    if (activeTransaction) {
      await recordAudit(activeTransaction, params);
      return;
    }
    await withTransaction((trx) => recordAudit(trx, params), kx as Knex);
    return;
  }

  await appendChainedAuditLog(kx, params);
}

export async function resolveAuthContext(
  kx: Knex | Knex.Transaction,
  token: string,
): Promise<AuthContext | null> {
  let decoded: { sessionId?: unknown; userId?: unknown; tv?: unknown };
  try {
    decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as {
      sessionId?: unknown;
      userId?: unknown;
      tv?: unknown;
    };
  } catch {
    return null;
  }

  if (
    typeof decoded.sessionId !== 'string' ||
    !decoded.sessionId ||
    typeof decoded.userId !== 'string' ||
    !decoded.userId ||
    typeof decoded.tv !== 'number'
  ) {
    return null;
  }

  const session = (await kx('sessions as s')
    .join('users as u', 'u.id', 's.user_id')
    .select(
      's.id',
      's.user_id',
      's.restaurant_id',
      's.expires_at',
      's.revoked_at',
      'u.tenant_id',
      'u.email',
      'u.username',
      'u.full_name',
      'u.global_role',
      'u.status as user_status',
      'u.token_version',
    )
    .where('s.id', decoded.sessionId)
    .andWhere('s.user_id', decoded.userId)
    .first()) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string | null;
        expires_at: string;
        revoked_at: string | null;
        tenant_id: string | null;
        email: string | null;
        username: string | null;
        full_name: string;
        global_role: string;
        user_status: UserStatus;
        token_version: number;
      }
    | undefined;

  if (!session) return null;
  if (session.revoked_at) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) return null;
  if (session.user_status !== 'ACTIVE') return null;
  if (Number(decoded.tv) !== Number(session.token_version ?? 1)) return null;

  const actorDisplayEmail =
    session.email || session.username || session.user_id;

  if (session.global_role === 'SUPER_ADMIN') {
    return {
      sessionId: session.id,
      userId: session.user_id,
      email: actorDisplayEmail,
      emailAddress: session.email || null,
      username: session.username || null,
      fullName: session.full_name,
      role: 'SUPER_ADMIN',
      userStatus: session.user_status,
      restaurantId: null,
      restaurantName: null,
      restaurantSlug: null,
      restaurantLogoUrl: null,
      restaurantStatus: null,
      permissions: resolveEffectivePermissions('SUPER_ADMIN'),
    };
  }

  if (!session.restaurant_id) return null;

  const membership = (await kx('restaurant_members as rm')
    .join('restaurants as r', 'r.id', 'rm.restaurant_id')
    .select(
      'rm.role',
      'rm.custom_permissions_json',
      'rm.status as member_status',
      'r.name as restaurant_name',
      'r.slug as restaurant_slug',
      'r.logo_url as restaurant_logo_url',
      'r.status as restaurant_status',
      'r.deleted_at',
    )
    .where('rm.user_id', session.user_id)
    .andWhere('rm.restaurant_id', session.restaurant_id)
    .first()) as
    | {
        role: Role;
        custom_permissions_json: string;
        member_status: UserStatus;
        restaurant_name: string;
        restaurant_slug: string;
        restaurant_logo_url: string | null;
        restaurant_status: RestaurantStatus;
        deleted_at: string | null;
      }
    | undefined;

  if (!membership) return null;
  if (membership.member_status !== 'ACTIVE') return null;
  if (
    membership.deleted_at ||
    membership.restaurant_status === 'DELETED' ||
    membership.restaurant_status === 'SUSPENDED'
  ) {
    return null;
  }

  let customPerms: Permission[] = [];
  try {
    customPerms = JSON.parse(membership.custom_permissions_json || '[]');
  } catch {
    customPerms = [];
  }

  return {
    sessionId: session.id,
    userId: session.user_id,
    email: actorDisplayEmail,
    emailAddress: session.email || null,
    username: session.username || null,
    fullName: session.full_name,
    role: membership.role,
    userStatus: session.user_status,
    restaurantId: session.restaurant_id,
    restaurantName: membership.restaurant_name,
    restaurantSlug: membership.restaurant_slug,
    restaurantLogoUrl: membership.restaurant_logo_url || null,
    restaurantStatus: membership.restaurant_status,
    permissions: resolveEffectivePermissions(membership.role, customPerms),
  };
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const ctx = await runWithBypassRls(() =>
      withTransaction((trx) => resolveAuthContext(trx, token)),
    );
    if (!ctx) {
      res
        .status(401)
        .json({ error: 'Session expirée, révoquée ou compte suspendu.' });
      return;
    }
    req.auth = ctx;
    next();
  } catch (err) {
    next(err);
  }
}

export function bindTenantRlsScope(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const rid = req.auth?.restaurantId;
  if (!rid) {
    res
      .status(403)
      .json({ error: 'Contexte établissement requis pour l’isolation multi-tenant.' });
    return;
  }
  runWithTenantContext(rid, () => next());
}

export function bindSuperAdminRlsScope(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.auth || req.auth.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Accès réservé au Super-administrateur.' });
    return;
  }
  runWithSuperAdminContext(() => next());
}

/**
 * Public endpoints never inherit a blanket RLS bypass.
 * Resolve only the restaurant identifier needed by a QR/storefront/reservation
 * request, then execute the handler in that restaurant's normal tenant scope.
 * The temporary bypass is limited to this single identifier lookup.
 */
export async function bindPublicRlsScope(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const path = req.path;
  const qrMatch = path.match(/^\/qr-image\/([^/]+)$|^\/qr\/([^/]+)/);
  const storeMatch = path.match(/^\/store\/([^/]+)/) || path.match(/^\/reviews\/([^/]+)/);
  const reservationPath =
    (path === '/reservations' || path === '/reservations/checkout') &&
    req.method === 'POST';
  const reservationDepositMatch = path.match(
    /^\/reservations\/([^/]+)\/(confirm-deposit|status)$/,
  );

  try {
    let restaurantId: string | null = null;
    if (qrMatch) {
      const token = decodeURIComponent(qrMatch[1] || qrMatch[2]);
      const row = await runWithBypassRls(async () =>
        getKnex()('qr_codes').select('restaurant_id').where({ token }).first(),
      );
      restaurantId = row?.restaurant_id ? String(row.restaurant_id) : null;
    } else if (storeMatch) {
      const slug = decodeURIComponent(storeMatch[1]);
      const row = await runWithBypassRls(async () =>
        getKnex()('restaurants').select('id').where({ slug }).whereNull('deleted_at').first(),
      );
      restaurantId = row?.id ? String(row.id) : null;
    } else if (reservationPath) {
      const ref = String(req.body?.restaurantId || req.body?.slug || '').trim();
      if (ref) {
        const row = await runWithBypassRls(async () =>
          getKnex()('restaurants').select('id').where((qb) => qb.where('id', ref).orWhere('slug', ref)).whereNull('deleted_at').first(),
        );
        restaurantId = row?.id ? String(row.id) : null;
      }
    } else if (reservationDepositMatch) {
      const resId = decodeURIComponent(reservationDepositMatch[1]);
      if (resId) {
        const row = await runWithBypassRls(async () =>
          getKnex()('reservations').select('restaurant_id').where({ id: resId }).first(),
        );
        restaurantId = row?.restaurant_id ? String(row.restaurant_id) : null;
      }
    }

    if (restaurantId) {
      runWithTenantContext(restaurantId, () => next());
      return;
    }

    // Platform-wide public endpoints run with no tenant and no bypass.
    // Unknown tenant-scoped paths fail closed rather than gaining global access.
    const platformPaths = new Set([
      '/plans', '/settings', '/contact', '/demo-requests',
      '/reservations/restaurants', '/storefronts', '/maps/reverse-geocode',
      '/webhooks/payments',
    ]);
    if (platformPaths.has(path)) {
      next();
      return;
    }
    if (reservationPath) {
      res.status(404).json({ error: 'Restaurant introuvable.' });
      return;
    }
    res.status(404).json({ error: 'Ressource publique introuvable.' });
  } catch (error) {
    next(error);
  }
}

export function requireSuperAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.auth || req.auth.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Accès réservé au Super-administrateur.' });
    return;
  }
  next();
}

export function requireActiveRestaurant(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.auth || !req.auth.restaurantId) {
    res
      .status(403)
      .json({ error: 'Aucun établissement associé à cette session.' });
    return;
  }
  if (req.auth.restaurantStatus === 'SUSPENDED') {
    res.status(403).json({
      error:
        'Cet établissement est actuellement suspendu. Veuillez contacter le support Resto’MAX.',
    });
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (!hasPermission(req.auth.permissions, permission)) {
      res.status(403).json({
        error: `Permission insuffisante (${permission}).`,
      });
      return;
    }
    next();
  };
}

export function requireAnyPermission(permissions: Permission[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const allowed = permissions.some((permission) =>
      hasPermission(req.auth!.permissions, permission),
    );
    if (!allowed) {
      res.status(403).json({
        error: `Permission insuffisante (${permissions.join(' ou ')}).`,
      });
      return;
    }
    next();
  };
}
