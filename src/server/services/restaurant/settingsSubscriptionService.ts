import { generateId, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import { isDisallowedInternalHost, sendRawBytesOverTcp } from '../printerRelay.ts';
import {
  confirmUniversalPaymentSession,
  createUniversalSubscriptionCheckout,
  normalizePaymentProvider,
  resolvePaymentPlatformCredentials,
  validateGatewayApiUrl,
} from '../paymentGatewayService.ts';
import {
  buildEscPosKitchenPayload,
  buildEscPosReceiptPayload,
} from '../../../shared/escpos.ts';
import { parseDeliveryZones, parsePickupSlots } from '../pricingEngine.ts';
import type { StockOutPolicy } from '../../../shared/stockUnits.ts';
import type { PrinterSettings } from '../../../types/index.ts';
import { assertTenantId, parseDateFilter } from './shared.ts';
import { verifyAuditChain } from '../auditChainService.ts';

const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  paperWidth: '80mm',
  connectionType: 'BROWSER',
  printerHost: '',
  printerPort: 9100,
  autoPrintReceipt: false,
  autoPrintKitchenTicket: false,
};

function parsePrinterSettings(raw: unknown): PrinterSettings {
  try {
    const parsed = JSON.parse(String(raw || '{}')) as Partial<PrinterSettings>;
    return {
      paperWidth: parsed.paperWidth === '58mm' ? '58mm' : '80mm',
      connectionType:
        parsed.connectionType === 'NETWORK_ESCPOS' ||
        parsed.connectionType === 'WEB_SERIAL'
          ? parsed.connectionType
          : 'BROWSER',
      printerHost: String(parsed.printerHost || '').trim(),
      printerPort: Number.isFinite(Number(parsed.printerPort))
        ? Math.max(1, Math.min(65535, Math.round(Number(parsed.printerPort))))
        : 9100,
      autoPrintReceipt: Boolean(parsed.autoPrintReceipt),
      autoPrintKitchenTicket: Boolean(parsed.autoPrintKitchenTicket),
    };
  } catch {
    return { ...DEFAULT_PRINTER_SETTINGS };
  }
}

export function sanitizeRestaurantLogoUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new AppError(400, 'Format de logo invalide.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 600_000) {
    throw new AppError(400, 'Logo trop volumineux (max 450 Ko).');
  }
  if (/^\/[a-zA-Z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^https:\/\/[^\s<>"]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  throw new AppError(
    400,
    'Format de logo invalide (PNG, JPG, WebP, GIF ou lien HTTPS uniquement).',
  );
}

export async function getSettings(rid: string) {
  const { resto, sub } = await restaurantRepository.findRestaurantSettings(rid);
  return {
    restaurant: {
      id: resto.id,
      name: resto.name,
      slug: resto.slug,
      logoUrl: resto.logoUrl ? String(resto.logoUrl) : null,
      email: resto.email,
      phone: resto.phone,
      address: resto.address,
      city: resto.city,
      country: resto.country,
      currency: resto.currency,
      timezone: resto.timezone,
      taxRatePercent: resto.taxRatePercent,
      serviceFeePercent: resto.serviceFeePercent,
      openingHours: resto.openingHours,
      paymentMode: resto.paymentMode,
      paymentProvider: normalizePaymentProvider(String(resto.paymentProvider || '')),
      paymentGatewayUrl: String(resto.paymentGatewayUrl || ''),
      paymentPublicKey: String(resto.payment_public_key || ''),
      paymentGatewayConfigured: Boolean(
        resto.payment_secret_key &&
          (resto.payment_webhook_secret || resto.payment_public_key),
      ),
      whatsappEnabled: Boolean(resto.whatsappEnabled),
      whatsappPhoneNumberId: String(resto.whatsappPhoneNumberId || ''),
      whatsappConfigured: Boolean(
        resto.whatsappPhoneNumberId && resto.whatsappAccessToken,
      ),
      printerSettings: parsePrinterSettings(resto.printerSettingsJson),
      storefrontEnabled: Boolean(resto.storefrontEnabled ?? 1),
      deliveryEnabled: Boolean(resto.deliveryEnabled ?? 1),
      latitude:
        resto.latitude === null || resto.latitude === undefined
          ? null
          : Number(resto.latitude),
      longitude:
        resto.longitude === null || resto.longitude === undefined
          ? null
          : Number(resto.longitude),
      deliveryBaseFeeXof: Math.max(0, Number(resto.deliveryBaseFeeXof ?? 1000)),
      deliveryPerKmXof: Math.max(0, Number(resto.deliveryPerKmXof ?? 300)),
      deliveryMaxKm: Math.max(0, Number(resto.deliveryMaxKm ?? 25)),
      deliveryZones: parseDeliveryZones(resto.deliveryZonesJson),
      pickupSlots: parsePickupSlots(resto.pickupSlotsJson),
      loyaltyEnabled: Boolean(resto.loyaltyEnabled ?? 1),
      loyaltyPointsPer1000Xof: Number(resto.loyaltyPointsPer1000Xof || 10),
      loyaltyXofPerPoint: Number(resto.loyaltyXofPerPoint || 25),
      reservationEnabled: Boolean(resto.reservationEnabled ?? 1),
      reservationDepositXof: Math.max(0, Number(resto.reservationDepositXof ?? 5000)),
      reservationConditions: String(resto.reservationConditions || ''),
      stockOutPolicy:
        resto.stockOutPolicy === 'BLOCK_ON_INSUFFICIENT'
          ? 'BLOCK_ON_INSUFFICIENT'
          : 'ALLOW_NEGATIVE',
      status: resto.status,
      createdAt: resto.createdAt,
    },
    subscription: sub || null,
  };
}

export async function getSubscriptionPortal(rid: string) {
  assertTenantId(rid);
  const portal = await restaurantRepository.findSubscriptionPortal(rid);
  const paymentCreds = await resolvePaymentPlatformCredentials();
  return {
    ...portal,
    paymentGatewayStatus: {
      configured: paymentCreds.configured,
      mode: paymentCreds.mode,
      provider: paymentCreds.provider,
    },
  };
}

export async function checkoutSubscription(
  auth: AuthContext,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  const { planId, billingCycle, paymentMethod, autoRenew, isRenewal } = body || {};
  if (typeof planId !== 'string' || !planId.trim()) {
    throw new AppError(400, 'Plan d’abonnement requis.');
  }
  const plan = await restaurantRepository.findPlanById(planId.trim());
  if (!plan) {
    throw new AppError(404, 'Plan tarifaire introuvable.');
  }
  const cycle: 'MONTHLY' | 'YEARLY' =
    billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const validMethods = ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'];
  if (!validMethods.includes(String(paymentMethod))) {
    throw new AppError(400, 'Moyen de paiement SaaS invalide.');
  }
  const amountXof =
    cycle === 'YEARLY'
      ? Number(plan.price_yearly_xof)
      : Number(plan.price_monthly_xof);

  const now = new Date();
  const days = cycle === 'YEARLY' ? 365 : 30;
  const existingSub = await restaurantRepository.findCurrentSubscriptionRow(rid);
  const renewalFlag = Boolean(isRenewal);
  const baseStartMs =
    renewalFlag && existingSub?.current_period_end
      ? Math.max(now.getTime(), new Date(existingSub.current_period_end).getTime())
      : now.getTime();
  const periodStart = now.toISOString();
  const periodEnd = new Date(baseStartMs + days * 86_400_000).toISOString();

  const { resto } = await restaurantRepository.findRestaurantSettings(rid);
  const invoiceId = generateId('inv');
  const year = now.getFullYear();
  const seq = Math.floor(1000 + Math.random() * 9000);
  const invoiceNumber = `INV-${year}-${seq}`;

  let gatewayInit;
  try {
    gatewayInit = await createUniversalSubscriptionCheckout({
      invoiceId,
      invoiceNumber,
      restaurantId: rid,
      restaurantName: String(resto?.name || 'Restaurant'),
      planId: plan.id,
      planName: plan.name,
      billingCycle: cycle,
      amountXof,
      paymentMethod: String(paymentMethod),
      baseUrl: baseUrl || process.env.APP_URL || 'http://localhost:3000',
      isRenewal: renewalFlag,
    });
  } catch (err) {
    throw new AppError(
      502,
      err instanceof Error
        ? err.message
        : 'Erreur de communication avec la passerelle de paiement.',
    );
  }

  if (!gatewayInit.simulated && gatewayInit.checkoutUrl) {
    await withTransaction(async (trx) => {
      await restaurantRepository.createPendingSubscriptionInvoice(
        {
          invoiceId,
          invoiceNumber,
          rid,
          subscriptionId: existingSub?.id || null,
          planId: plan.id,
          billingCycle: cycle,
          amountXof,
          paymentMethod: String(paymentMethod),
          mode: gatewayInit.mode,
          paymentToken: gatewayInit.paymentToken || '',
          checkoutUrl: gatewayInit.checkoutUrl || '',
          isRenewal: renewalFlag,
          now: now.toISOString(),
        },
        trx,
      );
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'SAAS_PAYMENT_INITIATED',
        targetType: 'INVOICE',
        targetId: invoiceId,
        details: `${plan.name} (${cycle}) · ${amountXof} FCFA · ${invoiceNumber}`,
      });
    });

    return {
      status: 'PENDING_PAYMENT',
      providerMode: gatewayInit.providerMode,
      provider: gatewayInit.provider,
      invoiceId,
      invoiceNumber,
      paymentToken: gatewayInit.paymentToken,
      checkoutUrl: gatewayInit.checkoutUrl,
      planName: plan.name,
      billingCycle: cycle,
      amountXof,
    };
  }

  const result = await withTransaction(async (trx) => {
    const activated = await restaurantRepository.activateRestaurantSubscriptionCheckout(
      {
        rid,
        planId: plan.id,
        billingCycle: cycle,
        amountXof,
        paymentMethod: String(paymentMethod),
        mode: gatewayInit.mode,
        paymentToken: gatewayInit.paymentToken,
        autoRenew: typeof autoRenew === 'boolean' ? autoRenew : undefined,
        isRenewal: renewalFlag,
        periodStart,
        periodEnd,
        now: now.toISOString(),
      },
      trx,
    );
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: renewalFlag ? 'SAAS_SUBSCRIPTION_RENEWED' : 'SAAS_SUBSCRIPTION_PAID',
      targetType: 'SUBSCRIPTION',
      targetId: activated.subscriptionId,
      details: `${plan.name} (${cycle}) · ${amountXof} FCFA · ${activated.invoiceNumber} · ${gatewayInit.providerMode}`,
    });
    return activated;
  });

  return {
    status: 'PAID',
    providerMode: gatewayInit.providerMode,
    provider: gatewayInit.provider,
    ...result,
    paymentToken: gatewayInit.paymentToken,
    checkoutUrl: null,
    planName: plan.name,
    billingCycle: cycle,
    amountXof,
    currentPeriodEnd: periodEnd,
  };
}

export async function verifySubscriptionPayment(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId.trim() : '';
  const token =
    typeof body?.paymentToken === 'string'
      ? body.paymentToken.trim()
      : typeof body?.token === 'string'
        ? body.token.trim()
        : '';
  if (!invoiceId && !token) {
    throw new AppError(400, 'Identifiant de facture ou jeton de paiement requis.');
  }

  const invoice = await restaurantRepository.findSubscriptionInvoiceByIdOrToken({
    rid,
    invoiceId: invoiceId || undefined,
    paymentToken: token || undefined,
  });
  if (!invoice) {
    throw new AppError(404, 'Facture de paiement introuvable.');
  }
  if (String(invoice.status) === 'PAID') {
    return {
      status: 'PAID',
      alreadyPaid: true,
      invoiceId: String(invoice.id),
      invoiceNumber: String(invoice.invoice_number),
    };
  }

  const gatewayToken = String(invoice.payment_token || token);
  const confirm = await confirmUniversalPaymentSession(gatewayToken);
  if (!confirm.completed) {
    if (confirm.status === 'cancelled' || confirm.status === 'failed') {
      const nextTerm: 'CANCELLED' | 'FAILED' =
        confirm.status === 'cancelled' ? 'CANCELLED' : 'FAILED';
      await restaurantRepository.markPendingSubscriptionInvoiceTerminalStatus(
        String(invoice.id),
        nextTerm,
      );
      return {
        status: nextTerm,
        alreadyPaid: false,
        invoiceId: String(invoice.id),
        invoiceNumber: String(invoice.invoice_number),
        message: confirm.providerMessage || 'Paiement annulé ou refusé.',
      };
    }
    return {
      status: 'PENDING_PAYMENT',
      alreadyPaid: false,
      invoiceId: String(invoice.id),
      invoiceNumber: String(invoice.invoice_number),
      message: confirm.providerMessage || 'Paiement encore en attente de confirmation.',
    };
  }

  if (confirm.currency && confirm.currency !== 'XOF') {
    throw new AppError(400, 'Devise de paiement incohérente (attendu XOF).');
  }
  if (
    confirm.amountXof !== undefined &&
    confirm.amountXof < Number(invoice.amount_xof)
  ) {
    throw new AppError(400, 'Montant confirmé inférieur au montant de la facture.');
  }

  const now = new Date();
  const txOutcome = await withTransaction(async (trx) => {
    const lockedInvoice = await restaurantRepository.findSubscriptionInvoiceByIdOrToken(
      { rid, invoiceId: String(invoice.id) },
      trx,
    );
    if (!lockedInvoice) {
      throw new AppError(404, 'Facture de paiement introuvable.');
    }
    if (String(lockedInvoice.status) === 'PAID') {
      return {
        alreadyPaid: true,
        subscriptionId: String(lockedInvoice.subscription_id || ''),
        periodEnd: null as string | null,
      };
    }

    const cycle: 'MONTHLY' | 'YEARLY' =
      lockedInvoice.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const days = cycle === 'YEARLY' ? 365 : 30;
    const existingSub = await restaurantRepository.findCurrentSubscriptionRow(rid, trx);
    const isRenewal = Boolean(lockedInvoice.is_renewal);
    const baseStartMs =
      isRenewal && existingSub?.current_period_end
        ? Math.max(now.getTime(), new Date(existingSub.current_period_end).getTime())
        : now.getTime();
    const periodEnd = new Date(baseStartMs + days * 86_400_000).toISOString();
    const planId = String(
      lockedInvoice.plan_id || existingSub?.plan_id || 'plan_essentiel',
    );

    const completedSubId = await restaurantRepository.completePendingSubscriptionInvoice(
      {
        invoiceId: String(lockedInvoice.id),
        rid,
        planId,
        billingCycle: cycle,
        paymentMethod: String(lockedInvoice.payment_method || 'WAVE'),
        paymentToken: gatewayToken,
        periodStart: now.toISOString(),
        periodEnd,
        now: now.toISOString(),
      },
      trx,
    );
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SAAS_PAYMENT_CONFIRMED',
      targetType: 'INVOICE',
      targetId: String(lockedInvoice.id),
      details: `Facture ${String(lockedInvoice.invoice_number)} confirmée par la passerelle`,
    });
    return {
      alreadyPaid: false,
      subscriptionId: completedSubId,
      periodEnd,
    };
  });

  if (txOutcome.alreadyPaid) {
    return {
      status: 'PAID',
      alreadyPaid: true,
      invoiceId: String(invoice.id),
      invoiceNumber: String(invoice.invoice_number),
    };
  }

  return {
    status: 'PAID',
    alreadyPaid: false,
    subscriptionId: txOutcome.subscriptionId,
    invoiceId: String(invoice.id),
    invoiceNumber: String(invoice.invoice_number),
    currentPeriodEnd: txOutcome.periodEnd,
  };
}

export async function updateSubscriptionAutoRenew(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  if (typeof body?.autoRenew !== 'boolean') {
    throw new AppError(400, 'Valeur autoRenew booléenne requise.');
  }
  const preferredPaymentMethod =
    typeof body?.preferredPaymentMethod === 'string' &&
    ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'].includes(
      body.preferredPaymentMethod,
    )
      ? body.preferredPaymentMethod
      : undefined;

  await withTransaction(async (trx) => {
    const subId = await restaurantRepository.updateSubscriptionAutoRenew(
      rid,
      body.autoRenew as boolean,
      preferredPaymentMethod,
      trx,
    );
    if (!subId) {
      throw new AppError(404, 'Aucun abonnement actif à mettre à jour.');
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SAAS_AUTORENEW_UPDATED',
      targetType: 'SUBSCRIPTION',
      targetId: subId,
      details: `Renouvellement auto: ${body.autoRenew ? 'ACTIF' : 'INACTIF'}${preferredPaymentMethod ? ` (${preferredPaymentMethod})` : ''}`,
    });
  });

  return { ok: true, autoRenew: body.autoRenew };
}

export async function renewSubscriptionNow(
  auth: AuthContext,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  const current = await restaurantRepository.findCurrentSubscriptionRow(rid);
  if (!current) {
    throw new AppError(404, 'Aucun abonnement à renouveler.');
  }
  const method =
    typeof body?.paymentMethod === 'string' &&
    ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'].includes(body.paymentMethod)
      ? body.paymentMethod
      : current.preferred_payment_method || 'WAVE';

  return checkoutSubscription(
    auth,
    {
      planId: current.plan_id,
      billingCycle: current.billing_cycle,
      paymentMethod: method,
      autoRenew: Boolean(current.auto_renew),
      isRenewal: true,
    },
    baseUrl,
  );
}

export async function updateSettings(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  const {
    name,
    logoUrl,
    phone,
    address,
    city,
    openingHours,
    taxRatePercent,
    paymentMode,
    paymentProvider,
    paymentGatewayUrl,
    paymentPublicKey,
    paymentSecretKey,
    paymentWebhookSecret,
    printerSettings,
    whatsappEnabled,
    whatsappPhoneNumberId,
    whatsappAccessToken,
    storefrontEnabled,
    deliveryEnabled,
    latitude,
    longitude,
    deliveryBaseFeeXof,
    deliveryPerKmXof,
    deliveryMaxKm,
    deliveryZones,
    pickupSlots,
    loyaltyEnabled,
    loyaltyPointsPer1000Xof,
    loyaltyXofPerPoint,
    reservationEnabled,
    reservationDepositXof,
    reservationConditions,
    stockOutPolicy,
  } = body || {};

  let resolvedStockOutPolicy: StockOutPolicy | undefined;
  if (stockOutPolicy !== undefined) {
    if (
      stockOutPolicy !== 'ALLOW_NEGATIVE' &&
      stockOutPolicy !== 'BLOCK_ON_INSUFFICIENT'
    ) {
      throw new AppError(
        400,
        'Politique de rupture invalide (ALLOW_NEGATIVE ou BLOCK_ON_INSUFFICIENT).',
      );
    }
    resolvedStockOutPolicy = stockOutPolicy;
  }

  let validatedGatewayUrl: string | undefined;
  if (typeof paymentGatewayUrl === 'string') {
    const trimmedUrl = paymentGatewayUrl.trim();
    if (!trimmedUrl) {
      validatedGatewayUrl = '';
    } else {
      const urlCheck = await validateGatewayApiUrl(trimmedUrl);
      if (!urlCheck.ok) {
        throw new AppError(
          400,
          'reason' in urlCheck ? urlCheck.reason : 'URL de passerelle de paiement invalide.',
        );
      }
      validatedGatewayUrl = trimmedUrl;
    }
  }

  let printerSettingsJson: string | undefined;
  if (printerSettings && typeof printerSettings === 'object') {
    const parsedPrinter = parsePrinterSettings(JSON.stringify(printerSettings));
    if (parsedPrinter.printerHost && isDisallowedInternalHost(parsedPrinter.printerHost)) {
      throw new AppError(
        400,
        'Adresse d’imprimante refusée pour des raisons de sécurité.',
      );
    }
    printerSettingsJson = JSON.stringify(parsedPrinter);
  }

  let sanitizedLogoUrl: string | null | undefined;
  if (logoUrl !== undefined) {
    sanitizedLogoUrl = sanitizeRestaurantLogoUrl(logoUrl);
  }

  await withTransaction(async (trx) => {
    await restaurantRepository.updateRestaurantSettings(
      rid,
      {
        name: name ? String(name).trim() : null,
        logoUrl: sanitizedLogoUrl,
        phone: phone !== undefined ? String(phone).trim() : null,
        address: address !== undefined ? String(address).trim() : null,
        city: city ? String(city).trim() : null,
        openingHours: openingHours ? String(openingHours).trim() : null,
        taxRatePercent: Number.isFinite(Number(taxRatePercent))
          ? Number(taxRatePercent)
          : null,
        paymentMode:
          paymentMode === 'LIVE' || paymentMode === 'TEST' ? paymentMode : null,
        paymentProvider:
          typeof paymentProvider === 'string' && paymentProvider.trim()
            ? normalizePaymentProvider(paymentProvider)
            : undefined,
        paymentGatewayUrl: validatedGatewayUrl,
        paymentPublicKey:
          typeof paymentPublicKey === 'string' ? paymentPublicKey.trim() : undefined,
        paymentSecretKey:
          typeof paymentSecretKey === 'string' && paymentSecretKey.trim()
            ? paymentSecretKey.trim()
            : undefined,
        paymentWebhookSecret:
          typeof paymentWebhookSecret === 'string' && paymentWebhookSecret.trim()
            ? paymentWebhookSecret.trim()
            : undefined,
        printerSettingsJson,
        whatsappEnabled:
          typeof whatsappEnabled === 'boolean' ? whatsappEnabled : undefined,
        whatsappPhoneNumberId:
          whatsappPhoneNumberId !== undefined
            ? String(whatsappPhoneNumberId).replace(/[^\d]/g, '')
            : undefined,
        whatsappAccessToken:
          typeof whatsappAccessToken === 'string' && whatsappAccessToken.trim()
            ? whatsappAccessToken.trim()
            : undefined,
        storefrontEnabled:
          typeof storefrontEnabled === 'boolean' ? storefrontEnabled : undefined,
        deliveryEnabled:
          typeof deliveryEnabled === 'boolean' ? deliveryEnabled : undefined,
        latitude:
          latitude === null
            ? null
            : latitude !== undefined &&
                Number.isFinite(Number(latitude)) &&
                Number(latitude) >= -90 &&
                Number(latitude) <= 90
              ? Number(Number(latitude).toFixed(6))
              : undefined,
        longitude:
          longitude === null
            ? null
            : longitude !== undefined &&
                Number.isFinite(Number(longitude)) &&
                Number(longitude) >= -180 &&
                Number(longitude) <= 180
              ? Number(Number(longitude).toFixed(6))
              : undefined,
        deliveryBaseFeeXof:
          deliveryBaseFeeXof !== undefined && Number.isFinite(Number(deliveryBaseFeeXof))
            ? Math.max(0, Math.min(100000, Math.round(Number(deliveryBaseFeeXof))))
            : undefined,
        deliveryPerKmXof:
          deliveryPerKmXof !== undefined && Number.isFinite(Number(deliveryPerKmXof))
            ? Math.max(0, Math.min(50000, Math.round(Number(deliveryPerKmXof))))
            : undefined,
        deliveryMaxKm:
          deliveryMaxKm !== undefined && Number.isFinite(Number(deliveryMaxKm))
            ? Math.max(1, Math.min(200, Number(Number(deliveryMaxKm).toFixed(1))))
            : undefined,
        deliveryZonesJson: Array.isArray(deliveryZones)
          ? JSON.stringify(parseDeliveryZones(deliveryZones))
          : undefined,
        pickupSlotsJson: Array.isArray(pickupSlots)
          ? JSON.stringify(parsePickupSlots(pickupSlots))
          : undefined,
        loyaltyEnabled: typeof loyaltyEnabled === 'boolean' ? loyaltyEnabled : undefined,
        loyaltyPointsPer1000Xof:
          loyaltyPointsPer1000Xof !== undefined &&
          Number.isFinite(Number(loyaltyPointsPer1000Xof))
            ? Math.max(0, Math.min(200, Math.round(Number(loyaltyPointsPer1000Xof))))
            : undefined,
        loyaltyXofPerPoint:
          loyaltyXofPerPoint !== undefined && Number.isFinite(Number(loyaltyXofPerPoint))
            ? Math.max(1, Math.min(1000, Math.round(Number(loyaltyXofPerPoint))))
            : undefined,
        reservationEnabled:
          typeof reservationEnabled === 'boolean' ? reservationEnabled : undefined,
        reservationDepositXof:
          reservationDepositXof !== undefined &&
          Number.isFinite(Number(reservationDepositXof))
            ? Math.max(0, Math.min(1000000, Math.round(Number(reservationDepositXof))))
            : undefined,
        reservationConditions:
          typeof reservationConditions === 'string'
            ? reservationConditions.trim().slice(0, 1500)
            : undefined,
        stockOutPolicy: resolvedStockOutPolicy,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SETTINGS_UPDATED',
      targetType: 'RESTAURANT',
      targetId: rid,
    });
  });
}

export async function printEscposTicket(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const { resto } = await restaurantRepository.findRestaurantSettings(rid);
  const printer = parsePrinterSettings(resto.printerSettingsJson);
  const kind = body?.kind === 'KITCHEN' ? 'KITCHEN' : 'RECEIPT';

  const formatted =
    kind === 'KITCHEN'
      ? buildEscPosKitchenPayload({
          paperWidth: printer.paperWidth,
          restaurantName: String(resto.name || 'Resto’MAX'),
          stationLabel: String(body?.stationLabel || 'CUISINE'),
          orderNumber: String(body?.orderNumber || 'TEST-001'),
          tableLabel: body?.tableLabel ? String(body.tableLabel) : null,
          customerName: body?.customerName ? String(body.customerName) : undefined,
          notes: body?.notes ? String(body.notes) : undefined,
          createdAt: new Date().toISOString(),
          items: Array.isArray(body?.items)
            ? (body.items as Array<{
                name: string;
                quantity: number;
                optionsSummary?: string;
                notes?: string;
              }>)
            : [{ name: 'Test connexion imprimante thermique', quantity: 1 }],
        })
      : buildEscPosReceiptPayload({
          paperWidth: printer.paperWidth,
          restaurantName: String(resto.name || 'Resto’MAX'),
          restaurantCity: String(resto.city || ''),
          restaurantPhone: String(resto.phone || ''),
          orderNumber: String(body?.orderNumber || 'TEST-001'),
          tableLabel: body?.tableLabel ? String(body.tableLabel) : null,
          customerName: body?.customerName ? String(body.customerName) : undefined,
          createdAt: new Date().toISOString(),
          paymentMethod: body?.paymentMethod ? String(body.paymentMethod) : undefined,
          paymentReference: body?.paymentReference
            ? String(body.paymentReference)
            : undefined,
          paidAmountXof:
            typeof body?.paidAmountXof === 'number' ? body.paidAmountXof : undefined,
          totalXof: Number(body?.totalXof || 0),
          items: Array.isArray(body?.items)
            ? (body.items as Array<{
                name: string;
                quantity: number;
                lineTotalXof: number;
                optionsSummary?: string;
              }>)
            : [
                {
                  name: 'Test impression thermique ESC/POS',
                  quantity: 1,
                  lineTotalXof: 0,
                },
              ],
        });

  const canOverridePrinterHost = auth.permissions.includes('settings:write');
  const requestedHost =
    canOverridePrinterHost &&
    typeof body?.printerHost === 'string' &&
    body.printerHost.trim()
      ? body.printerHost.trim()
      : printer.printerHost;
  if (requestedHost && isDisallowedInternalHost(requestedHost)) {
    throw new AppError(
      400,
      'Adresse d’imprimante refusée pour des raisons de sécurité.',
    );
  }
  const overrideHost = requestedHost;
  const overridePort = canOverridePrinterHost
    ? Math.max(
        1,
        Math.min(65535, Math.round(Number(body?.printerPort || printer.printerPort || 9100))),
      )
    : printer.printerPort;
  const mode =
    (canOverridePrinterHost && body?.sendNetwork === true) ||
    printer.connectionType === 'NETWORK_ESCPOS'
      ? 'NETWORK_ESCPOS'
      : printer.connectionType;

  let networkResult: { ok: boolean; bytesSent: number; error?: string } | null = null;
  if (mode === 'NETWORK_ESCPOS' && overrideHost) {
    networkResult = await sendRawBytesOverTcp(overrideHost, overridePort, formatted.bytes);
  }

  return {
    ok: networkResult ? networkResult.ok : true,
    mode,
    paperWidth: printer.paperWidth,
    previewText: formatted.previewText,
    base64Bytes: Buffer.from(formatted.bytes).toString('base64'),
    networkResult,
  };
}

export async function getTickets(rid: string) {
  return restaurantRepository.findTicketsForRestaurant(rid);
}

export async function createTicket(auth: AuthContext, body: Record<string, unknown>) {
  const { subject, category, priority, message } = body || {};
  if (typeof subject !== 'string' || typeof message !== 'string') {
    throw new AppError(400, 'Sujet et message requis.');
  }
  return restaurantRepository.createSupportTicket({
    rid: auth.restaurantId!,
    email: auth.email,
    fullName: auth.fullName,
    role: auth.role,
    subject: subject.trim(),
    category: String(category || 'Général'),
    priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(priority))
      ? String(priority)
      : 'MEDIUM',
    message: message.trim(),
  });
}

export async function getAuditLogs(
  rid: string,
  query?: {
    page?: unknown;
    limit?: unknown;
    action?: unknown;
    targetType?: unknown;
    search?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    sortDir?: unknown;
  },
) {
  return restaurantRepository.findAuditLogsPaginated(rid, {
    page: query?.page !== undefined ? Number(query.page) : undefined,
    limit: query?.limit !== undefined ? Number(query.limit) : undefined,
    action: typeof query?.action === 'string' ? query.action : undefined,
    targetType: typeof query?.targetType === 'string' ? query.targetType : undefined,
    search: typeof query?.search === 'string' ? query.search : undefined,
    startDate: parseDateFilter(query?.startDate),
    endDate: parseDateFilter(query?.endDate),
    sortDir: query?.sortDir === 'asc' ? 'asc' : 'desc',
  });
}

export async function verifyAuditLogsChain(rid: string) {
  assertTenantId(rid);
  return verifyAuditChain({ restaurantId: rid, scope: 'TENANT' });
}
