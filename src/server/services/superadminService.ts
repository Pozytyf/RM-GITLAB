import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { generateId, getKnex } from '../db.ts';
import { withTransaction } from '../knex.ts';
import { type AuthContext, recordAudit } from '../auth.ts';
import {
  broadcastRestaurantEvent,
  broadcastSuperAdminEvent,
  getWebSocketStats,
} from '../ws.ts';
import { authRepository } from '../repositories/authRepository.ts';
import {
  SuperadminRepository,
  superadminRepository,
} from '../repositories/superadminRepository.ts';
import { runPlatformDiagnostic } from './diagnosticsService.ts';
import { runIntegrityTestSuite } from './integrityTestService.ts';
import { BaseService } from './BaseService.ts';
import { AppError } from './errors.ts';
import {
  isEnvSmtpConfigured,
  isSmtpAvailable,
  sendAuthTransactionalEmail,
  sendSmtpTestEmail,
  type SmtpRuntimeConfig,
} from './mailer.ts';
import {
  generateSecureTokenCode,
  hashAuthToken,
} from './authService.ts';
import { isDisallowedInternalHost } from './printerRelay.ts';
import { enqueueFailedEmail } from './emailQueueService.ts';
import { verifyAuditChain } from './auditChainService.ts';
import {
  flushObservabilityMetrics,
  getDistributedObservabilitySnapshot,
} from './observabilityService.ts';
import { listRecentCronRuns, runScheduledJobs } from './cronService.ts';
import {
  normalizePaymentProvider,
  validateGatewayApiUrl,
} from './paymentGatewayService.ts';
import { isLocalDevelopmentRuntime } from '../runtime.ts';

const PLATFORM_SETTINGS_ALLOWED_KEYS = new Set([
  'contact_email',
  'contact_phone',
  'commercial_region',
  'default_trial_days',
  'platform_currency',
  'smtp_host',
  'smtp_port',
  'smtp_secure',
  'smtp_user',
  'smtp_pass',
  'smtp_from',
  'payment_mode',
  'payment_gateway_provider',
  'payment_gateway_api_url',
  'payment_public_key',
  'payment_secret_key',
  'payment_webhook_secret',
  'maintenance_mode',
  'platform_announcement',
]);

async function resolvePlatformSmtpConfig(): Promise<SmtpRuntimeConfig | undefined> {
  const rows = await superadminRepository.findPlatformSettings();
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  if (!map.smtp_host?.trim()) return undefined;
  const port = Number(map.smtp_port || 587);
  return {
    host: map.smtp_host.trim(),
    port: Number.isFinite(port) && port >= 1 && port <= 65535 ? port : 587,
    secure: map.smtp_secure === 'true' || port === 465,
    user: (map.smtp_user || '').trim(),
    pass: map.smtp_pass || '',
    from: (map.smtp_from || '').trim(),
  };
}

export class SuperadminService extends BaseService<SuperadminRepository> {
  constructor(repo = superadminRepository) {
    super(repo);
  }

  async getDashboard() {
    const {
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
    } = await superadminRepository.getPlatformDashboardData();

    const activeCount = Number(counts.active || 0);
    const totalCount = Number(counts.total || 0);
    const conversionRatePct =
      totalCount > 0 ? Math.round((activeCount / totalCount) * 100) : 0;

    return {
      kpis: {
        totalRestaurants: totalCount,
        activeRestaurants: activeCount,
        trialRestaurants: Number(counts.trial || 0),
        suspendedRestaurants: Number(counts.suspended || 0),
        activeSubscriptions: Number(activeSubs.c || 0),
        mrrXof: Number(mrrRow.mrr_xof || 0),
        trialExpiringSoonCount: Number(trialExpiringRow.c || 0),
        conversionRatePct,
        platformRevenueXof: Number(platformRev.paid_xof || 0),
        pendingPaymentsXof: Number(platformRev.pending_xof || 0),
        openTicketsCount: Number(openTickets.c || 0),
        activeUsersCount: Number(usersCount.c || 0),
        leadsCount: Number(leadsCount.c || 0),
      },
      recentRestaurants,
      recentAudit,
      monthlyPlatformSeries,
    };
  }

  async listRestaurants() {
    return superadminRepository.findAllRestaurants();
  }

  async getRestaurantDetail(rid: string) {
    const detail = await superadminRepository.findRestaurantDetail(rid);
    if (!detail) {
      throw new AppError(404, 'Établissement introuvable.');
    }
    return detail;
  }

  async updateRestaurant(
    auth: AuthContext,
    rid: string,
    body: Record<string, unknown>,
  ) {
    const detail = await superadminRepository.findRestaurantDetail(rid);
    if (!detail) {
      throw new AppError(404, 'Établissement introuvable.');
    }

    const name =
      typeof body?.name === 'string' && body.name.trim()
        ? body.name.trim()
        : undefined;
    const city =
      typeof body?.city === 'string' && body.city.trim()
        ? body.city.trim()
        : undefined;
    const phone =
      typeof body?.phone === 'string' ? body.phone.trim() : undefined;
    const email =
      typeof body?.email === 'string' && body.email.includes('@')
        ? body.email.trim().toLowerCase()
        : undefined;
    const address =
      typeof body?.address === 'string' ? body.address.trim() : undefined;
    const country =
      typeof body?.country === 'string' && body.country.trim()
        ? body.country.trim()
        : undefined;

    await superadminRepository.updateRestaurantProfile(rid, {
      name,
      city,
      phone,
      email,
      address,
      country,
    });

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: rid,
      action: 'RESTAURANT_UPDATED_BY_ADMIN',
      targetType: 'RESTAURANT',
      targetId: rid,
      details: name || city || 'Mise à jour établissement',
    });

    broadcastSuperAdminEvent('restaurant:updated', { restaurantId: rid });
  }

  async createRestaurant(
    auth: AuthContext,
    body: Record<string, unknown>,
    baseUrl?: string,
  ) {
    const { name, city, ownerName, ownerEmail, phone, planCode } = body || {};
    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof ownerName !== 'string' ||
      ownerName.trim().length < 2 ||
      typeof ownerEmail !== 'string' ||
      !ownerEmail.includes('@')
    ) {
      throw new AppError(400, 'Nom, propriétaire et email valide requis.');
    }

    const cleanEmail = ownerEmail.trim().toLowerCase();
    const existing = await superadminRepository.findUserByEmail(cleanEmail);
    if (existing) {
      throw new AppError(409, 'Email propriétaire déjà utilisé.');
    }

    const plan = await superadminRepository.findPlanByCodeOrDefault(
      String(planCode || 'PROFESSIONNEL').toUpperCase(),
    );
    const now = new Date().toISOString();
    const rid = generateId('rest');
    const uid = generateId('usr');
    const slugBase = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const slug = `${slugBase || 'restaurant'}-${Math.floor(100 + Math.random() * 900)}`;
    const internalPlaceholderSecret = crypto.randomBytes(18).toString('base64url');
    const resetCode = generateSecureTokenCode();
    const ownerInviteCode = generateSecureTokenCode();

    try {
      await withTransaction(async (trx) => {
        await superadminRepository.createRestaurantAdmin(
          {
            rid,
            uid,
            name: name.trim(),
            slug,
            cleanEmail,
            phone: String(phone || '').trim(),
            city: String(city || 'Abidjan').trim() || 'Abidjan',
            ownerName: ownerName.trim(),
            passwordHash: bcrypt.hashSync(internalPlaceholderSecret, 10),
            planId: plan.id,
            now,
            periodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          },
          trx,
        );

        await authRepository.createAuthToken(
          {
            userId: uid,
            email: cleanEmail,
            tokenHash: hashAuthToken(resetCode),
            tokenType: 'PASSWORD_RESET',
            expiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
          },
          trx,
        );

        await authRepository.createAuthToken(
          {
            userId: uid,
            email: cleanEmail,
            tokenHash: hashAuthToken(ownerInviteCode),
            tokenType: 'OWNER_INVITE',
            expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
          },
          trx,
        );

        await recordAudit(trx, {
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: 'SUPER_ADMIN',
          restaurantId: rid,
          action: 'RESTAURANT_CREATED_BY_ADMIN',
          targetType: 'RESTAURANT',
          targetId: rid,
          details: `${name.trim()} (${plan.code})`,
        });
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur création restaurant.');
    }

    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const ownerActivationPath = `/activer-proprietaire?token=${encodeURIComponent(ownerInviteCode)}`;
    const smtpConfig = await resolvePlatformSmtpConfig();
    const emailPayload = {
      to: cleanEmail,
      fullName: ownerName.trim(),
      type: 'OWNER_INVITE' as const,
      actionUrl: `${cleanBase}${ownerActivationPath}`,
      tokenCode: ownerInviteCode,
      restaurantName: name.trim(),
      smtpConfig,
    };
    const emailResult = await sendAuthTransactionalEmail(emailPayload);
    if (emailResult.status === 'FAILED') {
      await enqueueFailedEmail({
        restaurantId: rid,
        jobType: 'AUTH_TRANSACTIONAL',
        recipientEmail: cleanEmail,
        subject: '[Resto’MAX] Activez votre accès propriétaire',
        payload: emailPayload,
        errorMessage: emailResult.errorMessage,
      });
    }

    broadcastSuperAdminEvent('restaurant:created', { restaurantId: rid });

    return {
      id: rid,
      planCode: plan.code,
      emailStatus: emailResult.status,
      ownerActivationPath,
      ...(isLocalDevelopmentRuntime() &&
      !isEnvSmtpConfigured() &&
      !isSmtpAvailable(smtpConfig)
        ? {
            previewResetToken: resetCode,
            previewOwnerActivationToken: ownerInviteCode,
          }
        : {}),
    };
  }

  async resendOwnerActivation(
    auth: AuthContext,
    rid: string,
    baseUrl?: string,
  ) {
    const detail = await superadminRepository.findRestaurantDetail(rid);
    if (!detail) {
      throw new AppError(404, 'Établissement introuvable.');
    }
    if (detail.restaurant.status === 'DELETED') {
      throw new AppError(403, 'Établissement supprimé.');
    }
    const ownerUserId = detail.restaurant.ownerUserId;
    const ownerEmail = detail.restaurant.ownerEmail || detail.restaurant.email;
    const ownerName = detail.restaurant.ownerName || 'Propriétaire';
    if (!ownerUserId || !ownerEmail) {
      throw new AppError(
        400,
        'Aucun compte propriétaire avec e-mail n’est rattaché à cet établissement.',
      );
    }

    const rawInviteCode = generateSecureTokenCode();
    await withTransaction(async (trx) => {
      await authRepository.invalidateUnusedAuthTokens(
        ownerUserId,
        'OWNER_INVITE',
        trx,
      );
      await authRepository.createAuthToken(
        {
          userId: ownerUserId,
          email: ownerEmail,
          tokenHash: hashAuthToken(rawInviteCode),
          tokenType: 'OWNER_INVITE',
          expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
        },
        trx,
      );
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: 'SUPER_ADMIN',
        restaurantId: rid,
        action: 'OWNER_ACTIVATION_LINK_SENT',
        targetType: 'USER',
        targetId: ownerUserId,
        details: ownerEmail,
      });
    });

    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const ownerActivationPath = `/activer-proprietaire?token=${encodeURIComponent(rawInviteCode)}`;
    const smtpConfig = await resolvePlatformSmtpConfig();
    const emailPayload = {
      to: ownerEmail,
      fullName: ownerName,
      type: 'OWNER_INVITE' as const,
      actionUrl: `${cleanBase}${ownerActivationPath}`,
      tokenCode: rawInviteCode,
      restaurantName: detail.restaurant.name,
      smtpConfig,
    };
    const emailResult = await sendAuthTransactionalEmail(emailPayload);
    if (emailResult.status === 'FAILED') {
      await enqueueFailedEmail({
        restaurantId: rid,
        jobType: 'AUTH_TRANSACTIONAL',
        recipientEmail: ownerEmail,
        subject: '[Resto’MAX] Activez votre accès propriétaire',
        payload: emailPayload,
        errorMessage: emailResult.errorMessage,
      });
    }

    return {
      ok: true,
      emailStatus: emailResult.status,
      ownerEmail,
      ownerActivationPath,
      ...(isLocalDevelopmentRuntime() &&
      !isEnvSmtpConfigured() &&
      !isSmtpAvailable(smtpConfig)
        ? { previewOwnerActivationToken: rawInviteCode }
        : {}),
    };
  }

  async updateRestaurantStatus(
    auth: AuthContext,
    rid: string,
    body: Record<string, unknown>,
  ) {
    const { status, reason } = body || {};
    if (
      !['ACTIVE', 'TRIAL', 'SUSPENDED', 'DELETED'].includes(String(status))
    ) {
      throw new AppError(400, 'Statut invalide.');
    }
    const detail = await superadminRepository.findRestaurantDetail(rid);
    if (!detail) {
      throw new AppError(404, 'Établissement introuvable.');
    }

    await superadminRepository.updateRestaurantStatus(rid, String(status));

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: rid,
      action: `RESTAURANT_${status}`,
      targetType: 'RESTAURANT',
      targetId: rid,
      details: String(reason || ''),
    });

    broadcastSuperAdminEvent('restaurant:updated', {
      restaurantId: rid,
      status,
    });
  }

  async listPlans() {
    const plans = await superadminRepository.findAllPlans();
    return plans.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      tagline: p.tagline,
      priceMonthlyXof: Number(p.price_monthly_xof),
      priceYearlyXof: Number(p.price_yearly_xof),
      trialDays: Number(p.trial_days),
      maxTables: Number(p.max_tables),
      maxStaff: Number(p.max_staff),
      maxMenuItems: Number(p.max_menu_items),
      isDemoPricing: Boolean(p.is_demo_pricing),
      isFeatured: Boolean(p.is_featured),
      features: JSON.parse(String(p.features_json || '[]')),
      active: Boolean(p.active),
    }));
  }

  async createPlan(auth: AuthContext, body: Record<string, unknown>) {
    const code = String(body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_');
    const name = String(body?.name || '').trim();
    const tagline = String(body?.tagline || '').trim();
    const priceMonthlyXof = Math.max(0, Math.round(Number(body?.priceMonthlyXof ?? 0)));
    const priceYearlyXof = Math.max(0, Math.round(Number(body?.priceYearlyXof ?? 0)));
    const trialDays = Math.max(0, Math.round(Number(body?.trialDays ?? 14)));
    const maxTables = Math.max(1, Math.round(Number(body?.maxTables ?? 15)));
    const maxStaff = Math.max(1, Math.round(Number(body?.maxStaff ?? 5)));
    const maxMenuItems = Math.max(1, Math.round(Number(body?.maxMenuItems ?? 60)));
    const features = Array.isArray(body?.features)
      ? body.features.map((f) => String(f).trim()).filter(Boolean)
      : [];
    const isFeatured = body?.isFeatured ? 1 : 0;
    const active = body?.active === false ? 0 : 1;

    if (!code || code.length < 2 || !name) {
      throw new AppError(400, 'Code et nom du plan requis.');
    }

    const id = generateId('plan');
    try {
      await superadminRepository.createPlan({
        id,
        code,
        name,
        tagline,
        priceMonthlyXof,
        priceYearlyXof,
        trialDays,
        maxTables,
        maxStaff,
        maxMenuItems,
        isFeatured,
        featuresJson: JSON.stringify(features),
        active,
        now: new Date().toISOString(),
      });
    } catch {
      throw new AppError(409, 'Un plan avec ce code existe déjà.');
    }

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'PLAN_CREATED',
      targetType: 'PLAN',
      targetId: id,
      details: `${code} (${name})`,
    });

    return { id };
  }

  async updatePlan(
    auth: AuthContext,
    planId: string,
    body: Record<string, unknown>,
  ) {
    const existing = await superadminRepository.findPlanById(planId);
    if (!existing) {
      throw new AppError(404, 'Plan introuvable.');
    }

    const {
      name,
      tagline,
      priceMonthlyXof,
      priceYearlyXof,
      trialDays,
      maxTables,
      maxStaff,
      maxMenuItems,
      features,
      isFeatured,
      active,
    } = body || {};

    const featuresJson = Array.isArray(features)
      ? JSON.stringify(features.map((f) => String(f).trim()).filter(Boolean))
      : null;

    await superadminRepository.updatePlan(planId, {
      name: typeof name === 'string' && name.trim() ? name.trim() : null,
      tagline: typeof tagline === 'string' ? tagline.trim() : null,
      priceMonthlyXof: Number.isFinite(Number(priceMonthlyXof))
        ? Math.max(0, Math.round(Number(priceMonthlyXof)))
        : null,
      priceYearlyXof: Number.isFinite(Number(priceYearlyXof))
        ? Math.max(0, Math.round(Number(priceYearlyXof)))
        : null,
      trialDays: Number.isFinite(Number(trialDays))
        ? Math.max(0, Math.round(Number(trialDays)))
        : null,
      maxTables: Number.isFinite(Number(maxTables))
        ? Math.max(1, Math.round(Number(maxTables)))
        : null,
      maxStaff: Number.isFinite(Number(maxStaff))
        ? Math.max(1, Math.round(Number(maxStaff)))
        : null,
      maxMenuItems: Number.isFinite(Number(maxMenuItems))
        ? Math.max(1, Math.round(Number(maxMenuItems)))
        : null,
      featuresJson,
      isFeatured: typeof isFeatured === 'boolean' ? (isFeatured ? 1 : 0) : null,
      active: typeof active === 'boolean' ? (active ? 1 : 0) : null,
    });

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'PLAN_UPDATED',
      targetType: 'PLAN',
      targetId: planId,
      details: 'Mise à jour tarif/limites',
    });
  }

  async listSubscriptions() {
    const subs = await superadminRepository.findAllSubscriptions();
    return subs.map((s) => ({
      ...s,
      autoRenew: Boolean(s.autoRenew),
      effectiveAmountXof:
        s.billingCycle === 'YEARLY'
          ? Number(s.priceYearlyXof || 0)
          : Number(s.priceMonthlyXof || 0),
    }));
  }

  async updateSubscription(
    auth: AuthContext,
    subId: string,
    body: Record<string, unknown>,
  ) {
    const existingSub = await superadminRepository.findSubscriptionById(subId);
    if (!existingSub) {
      throw new AppError(404, 'Abonnement introuvable.');
    }

    const planId =
      typeof body?.planId === 'string' && body.planId.trim()
        ? body.planId.trim()
        : undefined;
    if (planId && !(await superadminRepository.findPlanById(planId))) {
      throw new AppError(400, 'Plan sélectionné introuvable.');
    }

    const billingCycle = body?.billingCycle
      ? String(body.billingCycle).toUpperCase()
      : undefined;
    if (billingCycle && !['MONTHLY', 'YEARLY'].includes(billingCycle)) {
      throw new AppError(400, 'Cycle de facturation invalide.');
    }

    const status = body?.status ? String(body.status).toUpperCase() : undefined;
    if (
      status &&
      !['ACTIVE', 'TRIAL', 'PAST_DUE', 'CANCELLED', 'SUSPENDED'].includes(status)
    ) {
      throw new AppError(400, 'Statut d’abonnement invalide.');
    }

    const explicitPeriodEnd =
      typeof body?.currentPeriodEnd === 'string' &&
      !Number.isNaN(Date.parse(body.currentPeriodEnd))
        ? new Date(body.currentPeriodEnd).toISOString()
        : undefined;
    const extendDays =
      typeof body?.extendDays === 'number' && Number.isFinite(body.extendDays)
        ? Math.round(body.extendDays)
        : undefined;
    const autoRenew =
      typeof body?.autoRenew === 'boolean' ? (body.autoRenew ? 1 : 0) : undefined;

    const updatedInfo = await withTransaction(async (trx) => {
      await superadminRepository.lockRestaurantForBilling(existingSub.restaurant_id, trx);
      const lockedSub = await superadminRepository.findSubscriptionByIdForUpdate(subId, trx);
      if (!lockedSub) {
        throw new AppError(404, 'Abonnement introuvable.');
      }

      let currentPeriodEnd = explicitPeriodEnd;
      if (extendDays !== undefined) {
        const baseMs = Math.max(
          Date.now(),
          new Date(lockedSub.current_period_end).getTime() || Date.now(),
        );
        currentPeriodEnd = new Date(baseMs + extendDays * 86_400_000).toISOString();
      }

      await superadminRepository.updateSubscription(
        subId,
        {
          planId,
          billingCycle,
          status,
          currentPeriodEnd,
          autoRenew,
        },
        trx,
      );

      if (status === 'ACTIVE' || status === 'TRIAL') {
        const detail = await superadminRepository.findRestaurantDetail(
          lockedSub.restaurant_id,
          trx,
        );
        if (detail && detail.restaurant.status !== 'DELETED') {
          await superadminRepository.updateRestaurantStatus(
            lockedSub.restaurant_id,
            status,
            trx,
          );
        }
      }

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: 'SUPER_ADMIN',
        restaurantId: lockedSub.restaurant_id,
        action: 'SUBSCRIPTION_UPDATED_BY_ADMIN',
        targetType: 'SUBSCRIPTION',
        targetId: subId,
        details: `${status || lockedSub.status} · ${billingCycle || lockedSub.billing_cycle}`,
      });

      return {
        restaurantId: lockedSub.restaurant_id,
        effectiveStatus: status || lockedSub.status,
      };
    });

    broadcastRestaurantEvent(updatedInfo.restaurantId, 'subscription:updated', {
      subscriptionId: subId,
      status: updatedInfo.effectiveStatus,
    });
  }

  async listInvoices() {
    return superadminRepository.findPlatformInvoices();
  }

  async markInvoicePaid(auth: AuthContext, invoiceId: string) {
    const existing = await superadminRepository.findInvoiceById(invoiceId);
    if (!existing) {
      throw new AppError(404, 'Facture introuvable.');
    }
    if (existing.status === 'PAID') {
      return { alreadyPaid: true };
    }

    let result: Awaited<ReturnType<typeof superadminRepository.markInvoicePaidAndActivate>>;
    try {
      result = await withTransaction(async (trx) => {
        const activated = await superadminRepository.markInvoicePaidAndActivate(
          invoiceId,
          trx,
        );
        await recordAudit(trx, {
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: 'SUPER_ADMIN',
          restaurantId: existing.restaurant_id,
          action: 'PLATFORM_INVOICE_PAID',
          targetType: 'INVOICE',
          targetId: invoiceId,
          details: `Facture ${existing.invoice_number} validée et abonnement activé`,
        });
        return activated;
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur lors de la validation de facture.');
    }

    if (result) {
      broadcastRestaurantEvent(result.restaurantId, 'subscription:updated', {
        subscriptionId: result.subscriptionId,
        invoiceId,
        status: 'ACTIVE',
      });
      broadcastSuperAdminEvent('billing:updated', { invoiceId, status: 'PAID' });
    }
    return { alreadyPaid: false };
  }

  async createManualInvoice(auth: AuthContext, body: Record<string, unknown>) {
    const restaurantId = String(body?.restaurantId || '').trim();
    const detail = await superadminRepository.findRestaurantDetail(restaurantId);
    if (!detail) {
      throw new AppError(404, 'Restaurant introuvable.');
    }

    const planId =
      typeof body?.planId === 'string' && body.planId.trim()
        ? body.planId.trim()
        : String(detail.restaurant.planId || 'plan_essentiel');
    const billingCycle: 'MONTHLY' | 'YEARLY' =
      String(body?.billingCycle || 'MONTHLY').toUpperCase() === 'YEARLY'
        ? 'YEARLY'
        : 'MONTHLY';
    const paymentMethod = String(body?.paymentMethod || 'CASH').trim().toUpperCase();
    const status: 'PENDING' | 'PAID' =
      String(body?.status || 'PENDING').toUpperCase() === 'PAID'
        ? 'PAID'
        : 'PENDING';

    const plan = await superadminRepository.findPlanById(planId);
    const computedAmount = plan
      ? billingCycle === 'YEARLY'
        ? Number(plan.price_yearly_xof)
        : Number(plan.price_monthly_xof)
      : 0;
    const amountXof = Number.isFinite(Number(body?.amountXof)) && Number(body?.amountXof) > 0
      ? Math.round(Number(body?.amountXof))
      : computedAmount;

    if (!Number.isFinite(amountXof) || amountXof <= 0) {
      throw new AppError(400, 'Montant de facture invalide.');
    }

    const id = generateId('pinv');
    const invoiceNumber = `INV-SA-${Date.now().toString().slice(-6)}`;
    const now = new Date().toISOString();

    try {
      await withTransaction(async (trx) => {
        await superadminRepository.createManualInvoice(
          {
            id,
            invoiceNumber,
            restaurantId,
            subscriptionId: (detail.restaurant.subscriptionId as string | null) || null,
            planId,
            billingCycle,
            amountXof,
            paymentMethod,
            status,
            now,
          },
          trx,
        );

        if (status === 'PAID') {
          await superadminRepository.markInvoicePaidAndActivate(id, trx);
        }

        await recordAudit(trx, {
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: 'SUPER_ADMIN',
          restaurantId,
          action: 'PLATFORM_INVOICE_CREATED',
          targetType: 'INVOICE',
          targetId: id,
          details: `${invoiceNumber} (${amountXof} FCFA · ${status})`,
        });
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur création facture manuelle.');
    }

    return { id, invoiceNumber };
  }

  async updateInvoiceStatus(
    auth: AuthContext,
    invoiceId: string,
    body: Record<string, unknown>,
  ) {
    const status = String(body?.status || '').toUpperCase();
    if (!['PENDING', 'FAILED', 'CANCELLED'].includes(status)) {
      throw new AppError(400, 'Statut facture invalide.');
    }
    const existing = await superadminRepository.findInvoiceById(invoiceId);
    if (!existing) {
      throw new AppError(404, 'Facture introuvable.');
    }
    if (existing.status === 'PAID') {
      throw new AppError(409, 'Une facture déjà payée ne peut pas être annulée.');
    }
    await superadminRepository.updateInvoiceStatus(invoiceId, status);
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: existing.restaurant_id,
      action: `PLATFORM_INVOICE_${status}`,
      targetType: 'INVOICE',
      targetId: invoiceId,
      details: existing.invoice_number,
    });
  }

  async listUsers() {
    const users = await superadminRepository.findAllUsers();
    return users.map((u) => {
      const row = u as Record<string, unknown>;
      return {
        ...row,
        emailVerified: Boolean(row.emailVerified),
        activeSessionsCount: Number(row.activeSessionsCount || 0),
      };
    });
  }

  async updateUserStatus(
    auth: AuthContext,
    targetUserId: string,
    status: unknown,
  ) {
    if (!['ACTIVE', 'SUSPENDED', 'REVOKED'].includes(String(status))) {
      throw new AppError(400, 'Statut invalide.');
    }
    if (targetUserId === auth.userId) {
      throw new AppError(
        400,
        'Impossible de modifier votre propre compte actif.',
      );
    }
    const target = await superadminRepository.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, 'Utilisateur introuvable.');
    }

    await superadminRepository.updateUserStatus(targetUserId, String(status));
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: `USER_${status}`,
      targetType: 'USER',
      targetId: targetUserId,
    });
  }

  async revokeUserSessions(auth: AuthContext, targetUserId: string) {
    if (targetUserId === auth.userId) {
      throw new AppError(
        400,
        'Utilisez la déconnexion classique pour votre session courante.',
      );
    }
    const target = await superadminRepository.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, 'Utilisateur introuvable.');
    }

    await authRepository.revokeAllUserSessions(targetUserId);
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'USER_SESSIONS_REVOKED_BY_ADMIN',
      targetType: 'USER',
      targetId: targetUserId,
      details: target.email || target.username || targetUserId,
    });
  }

  async verifyUserEmail(auth: AuthContext, targetUserId: string) {
    const target = await superadminRepository.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, 'Utilisateur introuvable.');
    }
    await authRepository.markUserEmailVerified(targetUserId);
    await authRepository.invalidateUnusedAuthTokens(targetUserId, 'EMAIL_VERIFY');
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'USER_EMAIL_VERIFIED_BY_ADMIN',
      targetType: 'USER',
      targetId: targetUserId,
      details: target.email || target.username || targetUserId,
    });
  }

  async triggerUserPasswordReset(
    auth: AuthContext,
    targetUserId: string,
    baseUrl?: string,
  ) {
    const target = await superadminRepository.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, 'Utilisateur introuvable.');
    }
    if (!target.email) {
      throw new AppError(
        400,
        'Ce collaborateur utilise un identifiant simple sans adresse e-mail. Modifiez son mot de passe depuis la fiche équipe du restaurant.',
      );
    }
    const rawToken = generateSecureTokenCode();
    await authRepository.invalidateUnusedAuthTokens(targetUserId, 'PASSWORD_RESET');
    await authRepository.createAuthToken({
      userId: targetUserId,
      email: target.email,
      tokenHash: hashAuthToken(rawToken),
      tokenType: 'PASSWORD_RESET',
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    });

    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const smtpConfig = await resolvePlatformSmtpConfig();
    const emailPayload = {
      to: target.email,
      fullName: target.full_name,
      type: 'PASSWORD_RESET' as const,
      actionUrl: `${cleanBase}/reinitialiser-mot-de-passe?token=${encodeURIComponent(rawToken)}`,
      tokenCode: rawToken,
      smtpConfig,
    };
    const emailResult = await sendAuthTransactionalEmail(emailPayload);
    if (emailResult.status === 'FAILED') {
      await enqueueFailedEmail({
        jobType: 'AUTH_TRANSACTIONAL',
        recipientEmail: target.email,
        subject: '[Resto’MAX] Réinitialisation de votre mot de passe',
        payload: emailPayload,
        errorMessage: emailResult.errorMessage,
      });
    }

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'ADMIN_PASSWORD_RESET_SENT',
      targetType: 'USER',
      targetId: targetUserId,
      details: target.email,
    });

    return {
      ok: true,
      emailStatus: emailResult.status,
      ...(isLocalDevelopmentRuntime() &&
      !isEnvSmtpConfigured() &&
      !isSmtpAvailable(smtpConfig)
        ? { previewResetToken: rawToken }
        : {}),
    };
  }

  async createSuperAdmin(auth: AuthContext, body: Record<string, unknown>) {
    const fullName = String(body?.fullName || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();
    const phone = String(body?.phone || '').trim();
    const password = String(body?.password || '');

    if (fullName.length < 2 || !email.includes('@') || password.length < 8) {
      throw new AppError(
        400,
        'Nom complet, e-mail valide et mot de passe (min. 8 caractères) requis.',
      );
    }
    if (password.trim() === 'RestoMax2026!') {
      throw new AppError(
        400,
        'Veuillez choisir un mot de passe différent du mot de passe de démonstration.',
      );
    }

    if (await superadminRepository.findUserByEmail(email)) {
      throw new AppError(409, 'Un compte avec cet e-mail existe déjà.');
    }

    const id = generateId('usr');
    await superadminRepository.createSuperAdminUser({
      id,
      email,
      passwordHash: bcrypt.hashSync(password, 10),
      fullName,
      phone,
      now: new Date().toISOString(),
    });

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'SUPERADMIN_CREATED',
      targetType: 'USER',
      targetId: id,
      details: email,
    });

    return { id };
  }

  async listTicketsAndLeads(pagination?: { page?: number; pageSize?: number }) {
    return superadminRepository.findAllTicketsAndLeads({
      page: Number(pagination?.page || 1),
      pageSize: Number(pagination?.pageSize || 50),
    });
  }

  async createTicket(auth: AuthContext, body: Record<string, unknown>) {
    const subject = String(body?.subject || '').trim();
    const messageBody = String(body?.body || '').trim();
    const category = String(body?.category || 'Support & Opérations').trim();
    const priority = String(body?.priority || 'MEDIUM').toUpperCase();
    const restaurantId =
      typeof body?.restaurantId === 'string' && body.restaurantId.trim()
        ? body.restaurantId.trim()
        : null;

    if (subject.length < 3 || messageBody.length < 3) {
      throw new AppError(400, 'Sujet et message requis.');
    }
    if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
      throw new AppError(400, 'Priorité invalide.');
    }

    const ticketId = generateId('tkt');
    await superadminRepository.createSupportTicket({
      ticketId,
      msgId: generateId('tmsg'),
      restaurantId,
      createdByEmail: auth.email,
      author: auth.fullName,
      subject,
      category,
      priority,
      body: messageBody,
      now: new Date().toISOString(),
    });

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId,
      action: 'SUPPORT_TICKET_CREATED',
      targetType: 'TICKET',
      targetId: ticketId,
      details: subject,
    });

    return { id: ticketId };
  }

  async updateLead(
    auth: AuthContext,
    leadId: string,
    body: Record<string, unknown>,
  ) {
    const lead = await superadminRepository.findLeadById(leadId);
    if (!lead) {
      throw new AppError(404, 'Prospect introuvable.');
    }
    const status = body?.status ? String(body.status).toUpperCase() : undefined;
    if (
      status &&
      !['NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED'].includes(status)
    ) {
      throw new AppError(400, 'Statut prospect invalide.');
    }
    const adminNotes =
      typeof body?.adminNotes === 'string'
        ? body.adminNotes.slice(0, 1000)
        : undefined;

    await superadminRepository.updateLead(leadId, { status, adminNotes });
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'LEAD_UPDATED',
      targetType: 'LEAD',
      targetId: leadId,
      details: status || 'notes',
    });
  }

  async convertLeadToRestaurant(
    auth: AuthContext,
    leadId: string,
    body: Record<string, unknown>,
    baseUrl?: string,
  ) {
    const lead = await superadminRepository.findLeadById(leadId);
    if (!lead) {
      throw new AppError(404, 'Prospect introuvable.');
    }
    if (lead.converted_restaurant_id) {
      return {
        restaurantId: lead.converted_restaurant_id,
        alreadyConverted: true,
      };
    }

    const restaurantName =
      String(body?.name || lead.restaurant_name || '').trim() ||
      `Restaurant ${lead.full_name}`;
    const rawPlanCode = String(body?.planCode || 'PROFESSIONNEL').toUpperCase();
    const planCode = rawPlanCode === 'PRO' ? 'PROFESSIONNEL' : rawPlanCode;

    const created = await this.createRestaurant(
      auth,
      {
        name: restaurantName,
        city: String(body?.city || lead.city || 'Abidjan'),
        ownerName: lead.full_name,
        ownerEmail: lead.email,
        phone: lead.phone,
        planCode,
      },
      baseUrl,
    );

    await superadminRepository.updateLead(leadId, {
      status: 'CONVERTED',
      convertedRestaurantId: created.id,
    });

    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: created.id,
      action: 'LEAD_CONVERTED',
      targetType: 'LEAD',
      targetId: leadId,
      details: `Converti en restaurant ${restaurantName} (${created.planCode})`,
    });

    return {
      restaurantId: created.id,
      alreadyConverted: false,
      planCode: created.planCode,
      emailStatus: created.emailStatus,
      ownerActivationPath: created.ownerActivationPath,
      ...(created.previewResetToken
        ? { previewResetToken: created.previewResetToken }
        : {}),
      ...(created.previewOwnerActivationToken
        ? { previewOwnerActivationToken: created.previewOwnerActivationToken }
        : {}),
    };
  }

  async replyToTicket(
    auth: AuthContext,
    ticketId: string,
    body: Record<string, unknown>,
  ) {
    const { body: messageBody, status } = body || {};
    await withTransaction(async (trx) => {
      await superadminRepository.addTicketReply(
        ticketId,
        auth.fullName,
        typeof messageBody === 'string' ? messageBody : undefined,
        status ? String(status) : undefined,
        trx,
      );
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: 'SUPER_ADMIN',
        restaurantId: null,
        action: 'SUPPORT_TICKET_REPLIED',
        targetType: 'TICKET',
        targetId: ticketId,
        details: status ? `Statut: ${String(status)}` : 'Réponse support ajoutée',
      });
    });
  }

  async listAuditLogs(filters?: {
    q?: string;
    action?: string;
    targetType?: string;
    restaurantId?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) {
    return superadminRepository.findAuditLogs(filters);
  }

  async getPlatformSettings(): Promise<Record<string, string>> {
    const rows = await superadminRepository.findPlatformSettings();
    const secretKeys = new Set([
      'smtp_pass',
      'payment_secret_key',
      'payment_webhook_secret',
    ]);
    const settings: Record<string, string> = {};
    for (const r of rows) {
      if (secretKeys.has(r.key)) {
        settings[`${r.key}_configured`] = r.value.trim() ? 'true' : 'false';
      } else {
        settings[r.key] = r.value;
      }
    }
    settings.env_smtp_configured = isEnvSmtpConfigured() ? 'true' : 'false';
    return settings;
  }

  async updatePlatformSettings(
    auth: AuthContext,
    updates: Record<string, unknown>,
  ) {
    const secretKeys = new Set([
      'smtp_pass',
      'payment_secret_key',
      'payment_webhook_secret',
    ]);

    const entries: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(updates || {})) {
      if (!PLATFORM_SETTINGS_ALLOWED_KEYS.has(k) || typeof v !== 'string') {
        continue;
      }
      const trimmed = v.trim();
      if (secretKeys.has(k) && !trimmed) continue;

      if (k === 'smtp_host' && trimmed && isDisallowedInternalHost(trimmed)) {
        throw new AppError(
          400,
          'Hôte SMTP non autorisé (adresses locales ou métadonnées bloquées).',
        );
      }
      if (k === 'smtp_port' && trimmed) {
        const port = Number(trimmed);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new AppError(400, 'Port SMTP invalide (1–65535).');
        }
      }
      if (k === 'payment_mode' && !['TEST', 'LIVE'].includes(trimmed.toUpperCase())) {
        throw new AppError(400, 'Mode passerelle de paiement invalide (TEST ou LIVE).');
      }
      if (
        k === 'payment_gateway_provider' &&
        trimmed &&
        !['UNIVERSAL_API', 'STRIPE', 'CINETPAY', 'FEDAPAY', 'CUSTOM_HOSTED'].includes(
          trimmed.toUpperCase(),
        )
      ) {
        throw new AppError(400, 'Fournisseur de passerelle de paiement invalide.');
      }
      if (k === 'payment_gateway_api_url' && trimmed) {
        const check = await validateGatewayApiUrl(trimmed);
        if (!check.ok) {
          throw new AppError(
            400,
            'reason' in check ? check.reason : 'URL de passerelle de paiement invalide.',
          );
        }
      }
      if (k === 'maintenance_mode' && !['true', 'false'].includes(trimmed.toLowerCase())) {
        throw new AppError(400, 'Valeur mode maintenance invalide.');
      }
      if (k === 'default_trial_days' && trimmed) {
        const d = Number(trimmed);
        if (!Number.isInteger(d) || d < 1 || d > 365) {
          throw new AppError(400, 'Durée d’essai invalide (1–365 jours).');
        }
      }

      entries.push([
        k,
        k === 'payment_mode'
          ? trimmed.toUpperCase()
          : k === 'payment_gateway_provider'
            ? normalizePaymentProvider(trimmed)
            : k === 'maintenance_mode' || k === 'smtp_secure'
              ? trimmed.toLowerCase()
              : trimmed,
      ]);
    }

    await superadminRepository.upsertPlatformSettings(entries);
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'PLATFORM_SETTINGS_UPDATED',
      targetType: 'SETTINGS',
      targetId: 'global',
    });
  }

  async testPlatformSmtp(auth: AuthContext, body: Record<string, unknown>) {
    const rawRecipient =
      typeof body?.recipient === 'string' && body.recipient.includes('@')
        ? body.recipient.trim().toLowerCase()
        : auth.email;

    const smtpConfig = await resolvePlatformSmtpConfig();

    return sendSmtpTestEmail({
      restaurantName: "Plateforme Resto'MAX",
      recipients: [rawRecipient],
      smtpConfig,
    });
  }

  async verifyAuditChain(options?: {
    scope?: 'ALL' | 'TENANT' | 'PLATFORM';
    restaurantId?: string;
  }) {
    return verifyAuditChain({
      scope: options?.scope,
      restaurantId: options?.restaurantId,
    });
  }

  async getObservabilitySnapshot() {
    const snapshot = await getDistributedObservabilitySnapshot();
    return {
      ...snapshot,
      websocket: getWebSocketStats(),
    };
  }

  async flushObservabilityMetrics(auth: AuthContext) {
    const result = await flushObservabilityMetrics();
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'OBSERVABILITY_FLUSHED',
      targetType: 'OBSERVABILITY',
      targetId: 'global',
      details: `sentry=${result.sentry.sent} otlp=${result.otlp.sent}`,
    });
    return result;
  }

  async listCronRuns(limit = 30) {
    return listRecentCronRuns(limit);
  }

  async runCronNow(auth: AuthContext, forceRetryDue = false) {
    const result = await runScheduledJobs('MANUAL', { forceRetryDue });
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: 'SUPER_ADMIN',
      restaurantId: null,
      action: 'CRON_MANUAL_RUN',
      targetType: 'CRON',
      targetId: result.runId,
      details: `durationMs=${result.durationMs}`,
    });
    return result;
  }

  async runDiagnostic(options?: { probeNetwork?: boolean }) {
    return runPlatformDiagnostic(options);
  }

  async runIntegrityTests(auth: AuthContext, options?: { restaurantId?: string }) {
    return runIntegrityTestSuite(auth, {
      scope: 'PLATFORM',
      restaurantId: options?.restaurantId,
    });
  }
}

export const superadminService = new SuperadminService();
