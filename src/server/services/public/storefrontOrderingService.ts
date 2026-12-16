import { generateId, getKnex } from '../../db.ts';
import { withTransaction } from '../../knex.ts';
import {
  createOrderTrackingToken,
  recordAudit,
  verifyOrderTrackingToken,
} from '../../auth.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { consumeRateLimit } from '../../rateLimit.ts';
import { broadcastOrderTrackerEvent, broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import {
  applyOrderPromoAndLoyaltyDiscounts,
  awardLoyaltyPointsOnPaidOrder,
  insertDeferredLoyaltyTransaction,
  normalizePhoneKey,
  parseDeliveryZones,
  parsePickupSlots,
  resolveLoyaltyForPhone,
} from '../pricingEngine.ts';
import {
  createUniversalOrderCheckout,
  isPaymentSimulationAllowed,
  resolvePaymentPlatformCredentials,
} from '../paymentGatewayService.ts';
import { computeDeliveryRouteQuote } from '../googleMapsRouting.ts';
import { dispatchCriticalStockAlert } from '../restaurant/stocksService.ts';
import {
  assertRestaurantOpen,
  buildPublicOrderLines,
  computeRequestFingerprint,
  mapPublicCatalog,
} from './shared.ts';

export async function getStorefrontContext(slug: string) {
  const resto = await publicRepository.findStorefrontBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Vitrine restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (!resto.storefront_enabled) {
    throw new AppError(
      403,
      'La commande en ligne (Click & Collect / Livraison) est désactivée pour cet établissement.',
    );
  }

  const restaurantId = String(resto.id);
  const catalog = await mapPublicCatalog(restaurantId);
  const ratingSummary = await publicRepository.findPublicRatingStats(restaurantId);
  const waiters = await publicRepository.findServiceWaiterNames(restaurantId);
  const recentReviews = await publicRepository.findPublicRecentReviews(restaurantId, 15);

  return {
    restaurant: {
      id: restaurantId,
      name: String(resto.name),
      slug: String(resto.slug),
      logoUrl: resto.logo_url ? String(resto.logo_url) : null,
      city: String(resto.city || ''),
      address: String(resto.address || ''),
      phone: String(resto.phone || ''),
      currency: String(resto.currency || 'XOF'),
      taxRatePercent: Number(resto.tax_rate_percent || 18),
      openingHours: String(resto.opening_hours || ''),
      storefrontEnabled: Boolean(resto.storefront_enabled),
      deliveryEnabled: Boolean(resto.delivery_enabled),
      latitude:
        resto.latitude === null || resto.latitude === undefined
          ? null
          : Number(resto.latitude),
      longitude:
        resto.longitude === null || resto.longitude === undefined
          ? null
          : Number(resto.longitude),
      deliveryBaseFeeXof: Math.max(0, Number(resto.delivery_base_fee_xof ?? 1000)),
      deliveryPerKmXof: Math.max(0, Number(resto.delivery_per_km_xof ?? 300)),
      deliveryMaxKm: Math.max(0, Number(resto.delivery_max_km ?? 25)),
      deliveryZones: parseDeliveryZones(resto.delivery_zones_json),
      pickupSlots: parsePickupSlots(resto.pickup_slots_json),
      loyaltyEnabled: Boolean(resto.loyalty_enabled ?? 1),
      loyaltyPointsPer1000Xof: Number(resto.loyalty_points_per_1000_xof || 10),
      loyaltyXofPerPoint: Number(resto.loyalty_xof_per_point || 25),
    },
    ratingSummary,
    waiters,
    recentReviews,
    categories: catalog.categories,
    items: catalog.items,
    combos: catalog.combos,
  };
}

export async function lookupPublicLoyaltyBySlug(
  slug: string,
  phone: string,
  clientIp = 'unknown',
) {
  const rateKey = `pub_store_loyalty:${slug}:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    8,
    60_000,
    'Trop de vérifications fidélité en peu de temps. Veuillez patienter un instant.',
  );

  const resto = await publicRepository.findStorefrontBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  const info = await resolveLoyaltyForPhone(getKnex(), String(resto.id), phone);
  if (!info) {
    throw new AppError(400, 'Numéro de téléphone invalide.');
  }
  return info;
}

export async function submitStorefrontOrder(
  slug: string,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const {
    orderType,
    customerName,
    customerPhone,
    customerEmail,
    deliveryAddress,
    deliveryZoneId,
    deliveryZone,
    deliveryLat,
    deliveryLng,
    deliveryPlaceId,
    pricingMode,
    scheduledSlot,
    notes,
    items,
    combos,
    promoCode,
    loyaltyPointsToUse,
    payNow,
    paymentMethod,
    paymentPhone,
    idempotencyKey,
  } = body || {};

  const rawItems = Array.isArray(items) ? items : [];
  const rawCombos = Array.isArray(combos) ? combos : [];
  if (rawItems.length === 0 && rawCombos.length === 0) {
    throw new AppError(400, 'Votre panier est vide.');
  }

  const resto = await publicRepository.findStorefrontBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Vitrine restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (!resto.storefront_enabled) {
    throw new AppError(
      403,
      'La commande en ligne est désactivée pour cet établissement.',
    );
  }

  const restaurantId = String(resto.id);
  const resolvedType: 'CLICK_COLLECT' | 'DELIVERY' =
    orderType === 'DELIVERY' ? 'DELIVERY' : 'CLICK_COLLECT';

  if (resolvedType === 'DELIVERY' && !resto.delivery_enabled) {
    throw new AppError(
      400,
      'La livraison n’est pas activée sur cet établissement.',
    );
  }

  const cleanName = String(customerName || '').trim();
  const cleanPhone = normalizePhoneKey(String(customerPhone || '')).slice(0, 30);
  if (cleanName.length < 2 || cleanPhone.length < 6) {
    throw new AppError(
      400,
      'Veuillez renseigner votre nom et un numéro de téléphone valide.',
    );
  }

  const cleanEmail = String(customerEmail || '').trim().toLowerCase().slice(0, 150);
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new AppError(400, 'Veuillez renseigner une adresse e-mail valide.');
  }

  const parsedLat =
    deliveryLat === null || deliveryLat === undefined || deliveryLat === ''
      ? null
      : Number(deliveryLat);
  const parsedLng =
    deliveryLng === null || deliveryLng === undefined || deliveryLng === ''
      ? null
      : Number(deliveryLng);
  const hasCoords =
    parsedLat !== null &&
    parsedLng !== null &&
    Number.isFinite(parsedLat) &&
    Number.isFinite(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;
  let resolvedLat = hasCoords && parsedLat !== null ? Number(parsedLat.toFixed(6)) : null;
  let resolvedLng = hasCoords && parsedLng !== null ? Number(parsedLng.toFixed(6)) : null;
  const cleanPlaceId = String(deliveryPlaceId || '').trim().slice(0, 200);

  let resolvedZoneName = '';
  let deliveryFeeXof = 0;
  let zoneMinOrder = 0;
  let resolvedDistanceKm: number | null = null;
  let resolvedDurationMin: number | null = null;
  const cleanAddress = String(deliveryAddress || '').trim().slice(0, 300);

  if (resolvedType === 'DELIVERY') {
    if (cleanAddress.length < 5) {
      throw new AppError(
        400,
        'Veuillez indiquer votre adresse précise de livraison (ou la sélectionner via Google Maps).',
      );
    }
    const zones = parseDeliveryZones(resto.delivery_zones_json);
    const matched =
      zones.find(
        (z) =>
          (deliveryZoneId && z.id === String(deliveryZoneId)) ||
          (deliveryZone &&
            z.name.toLowerCase() === String(deliveryZone).trim().toLowerCase()),
      ) || null;

    if (deliveryZoneId && !matched && zones.length > 0) {
      throw new AppError(400, 'Veuillez sélectionner une zone de livraison valide.');
    }

    if (matched) {
      zoneMinOrder = matched.minOrderXof;
    }

    const useDistanceQuote =
      hasCoords || cleanPlaceId.length > 0 || pricingMode === 'DISTANCE' || !matched;

    if (useDistanceQuote) {
      const quote = await computeDeliveryRouteQuote(
        {
          id: restaurantId,
          name: String(resto.name),
          address: String(resto.address || ''),
          city: String(resto.city || ''),
          latitude:
            resto.latitude === null || resto.latitude === undefined
              ? null
              : Number(resto.latitude),
          longitude:
            resto.longitude === null || resto.longitude === undefined
              ? null
              : Number(resto.longitude),
          deliveryBaseFeeXof: Math.max(0, Number(resto.delivery_base_fee_xof ?? 1000)),
          deliveryPerKmXof: Math.max(0, Number(resto.delivery_per_km_xof ?? 300)),
          deliveryMaxKm: Math.max(0, Number(resto.delivery_max_km ?? 25)),
        },
        {
          address: cleanAddress,
          lat: resolvedLat,
          lng: resolvedLng,
          placeId: cleanPlaceId,
          fallbackZoneFeeXof: matched ? matched.feeXof : null,
        },
      );

      if (quote.outOfRange && quote.distanceKm !== null) {
        throw new AppError(
          400,
          `Votre adresse se situe à ${quote.distanceKm.toFixed(1)} km, au-delà du rayon maximal de livraison (${quote.maxKm} km).`,
        );
      }

      deliveryFeeXof = quote.deliveryFeeXof;
      resolvedDistanceKm = quote.distanceKm;
      resolvedDurationMin = quote.durationMinutes;
      if (resolvedLat === null && quote.resolvedLat !== null && quote.resolvedLng !== null) {
        resolvedLat = quote.resolvedLat;
        resolvedLng = quote.resolvedLng;
      }

      if (quote.distanceKm !== null) {
        resolvedZoneName = matched
          ? `${matched.name} (${quote.distanceKm.toFixed(1)} km)`
          : `Livraison Google Maps (${quote.distanceKm.toFixed(1)} km)`;
      } else {
        resolvedZoneName = matched
          ? matched.name
          : String(deliveryZone || 'Livraison Google Maps').trim();
      }
    } else if (matched) {
      resolvedZoneName = matched.name;
      deliveryFeeXof = matched.feeXof;
    } else {
      throw new AppError(400, 'Veuillez sélectionner une zone de livraison valide.');
    }
  }

  const cleanSlot = String(scheduledSlot || '').trim().slice(0, 80);
  if (resolvedType === 'CLICK_COLLECT' && !cleanSlot) {
    throw new AppError(400, 'Veuillez choisir un créneau de retrait.');
  }

  const shouldPayNow = Boolean(payNow);
  const payMethod = String(paymentMethod || '').toUpperCase();
  const validPayMethods = ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'];
  if (shouldPayNow && !validPayMethods.includes(payMethod)) {
    throw new AppError(400, 'Moyen de paiement en ligne invalide.');
  }
  const payPhoneClean = normalizePhoneKey(
    String(paymentPhone || cleanPhone),
  ).slice(0, 20);
  if (shouldPayNow && payMethod !== 'CARD' && payPhoneClean.length < 6) {
    throw new AppError(
      400,
      'Numéro Mobile Money requis pour le paiement en ligne.',
    );
  }

  const cleanIdempotencyKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 100)
      : null;

  const idempotencyFingerprint = computeRequestFingerprint({
    slug,
    resolvedType,
    rawItems,
    rawCombos,
    cleanName,
    cleanPhone,
    cleanEmail,
    cleanAddress,
    deliveryZoneId: String(deliveryZoneId || ''),
    resolvedLat,
    resolvedLng,
    cleanPlaceId,
    cleanSlot,
    promoCode: promoCode ? String(promoCode).trim().toUpperCase() : '',
    loyaltyPointsToUse: Number(loyaltyPointsToUse || 0),
    shouldPayNow,
    payMethod,
  });

  const restoMode: 'TEST' | 'LIVE' =
    resto.payment_mode === 'LIVE' ? 'LIVE' : 'TEST';
  const requiresExternalGateway =
    shouldPayNow && (restoMode === 'LIVE' || !isPaymentSimulationAllowed());

  if (requiresExternalGateway) {
    const platformCreds = await resolvePaymentPlatformCredentials();
    const hasGatewayCreds = Boolean(
      (String(resto.payment_secret_key || '').trim() ||
        platformCreds.secretKey) &&
        (String(resto.payment_webhook_secret || '').trim() ||
          String(resto.payment_public_key || '').trim() ||
          platformCreds.webhookSecret ||
          platformCreds.publicKey),
    );
    if (!hasGatewayCreds) {
      throw new AppError(
        502,
        'Passerelle de paiement non configurée : paiement en ligne impossible sans confirmation réelle.',
      );
    }
  }

  const handleExistingStorefrontOrder = async (existing: Record<string, unknown>) => {
    if (
      existing.idempotency_fingerprint &&
      existing.idempotency_fingerprint !== idempotencyFingerprint
    ) {
      throw new AppError(
        409,
        'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
      );
    }

    const existingOrderId = String(existing.id);
    const existingOrderNumber = String(existing.order_number);
    const existingTotalXof = Number(existing.total_xof);
    const trackingToken = createOrderTrackingToken(existingOrderId, restaurantId);
    const baseOrder = {
      id: existingOrderId,
      orderNumber: existingOrderNumber,
      totalXof: existingTotalXof,
      status: existing.status,
      orderType: existing.order_type,
      trackingToken,
    };

    if (
      shouldPayNow &&
      existingTotalXof > 0 &&
      requiresExternalGateway &&
      Number(existing.paid_xof || 0) === 0
    ) {
      const payKey = cleanIdempotencyKey ? `${cleanIdempotencyKey}#pay` : null;
      const existingPay = payKey
        ? await publicRepository.findQrPaymentByIdempotencyKey(restaurantId, payKey)
        : await publicRepository.findPendingPaymentForOrder(
            restaurantId,
            existingOrderId,
          );
      if (existingPay) {
        return {
          deduplicated: true,
          requiresConfirmation: String(existingPay.status) === 'PENDING',
          checkoutUrl: existingPay.checkoutUrl ?? null,
          order: baseOrder,
          payment: existingPay,
        };
      }

      const pendingPaymentId = generateId('pay');
      const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
        /\/+$/,
        '',
      );
      const trackUrl = `${cleanBase}/c/${encodeURIComponent(slug)}/suivi/${encodeURIComponent(existingOrderId)}`;
      let checkoutInit;
      try {
        checkoutInit = await createUniversalOrderCheckout({
          paymentId: pendingPaymentId,
          orderId: existingOrderId,
          orderNumber: existingOrderNumber,
          restaurantId,
          restaurantName: String(resto.name),
          amountXof: existingTotalXof,
          paymentMethod: payMethod,
          channel: 'STOREFRONT',
          baseUrl: cleanBase,
          returnUrl: `${trackUrl}?payment_status=return`,
          cancelUrl: `${trackUrl}?payment_status=cancel`,
          preferredMode: restoMode,
          restaurantCredentials: {
            provider: String(resto.payment_provider || ''),
            gatewayUrl: String(resto.payment_gateway_url || ''),
            publicKey: String(resto.payment_public_key || ''),
            secretKey: String(resto.payment_secret_key || ''),
            webhookSecret: String(resto.payment_webhook_secret || ''),
          },
        });
      } catch (err) {
        throw new AppError(
          502,
          err instanceof Error ? err.message : 'Erreur d’initialisation du paiement en ligne.',
        );
      }

      const retryNow = new Date().toISOString();
      const pendingRef = `WEB-${checkoutInit.mode}-${payMethod.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;
      await withTransaction(async (trx) => {
        await publicRepository.insertPublicOrderPayment(
          {
            paymentId: pendingPaymentId,
            restaurantId,
            orderId: existingOrderId,
            amountXof: existingTotalXof,
            method: payMethod,
            mode: checkoutInit.mode,
            reference: pendingRef,
            idempotencyKey: payKey,
            newPaidXof: 0,
            fullyPaid: false,
            status: 'PENDING',
            provider: checkoutInit.provider,
            providerToken: checkoutInit.paymentToken,
            checkoutUrl: checkoutInit.checkoutUrl,
            now: retryNow,
          },
          trx,
        );
      });

      return {
        deduplicated: true,
        requiresConfirmation: true,
        checkoutUrl: checkoutInit.checkoutUrl,
        order: baseOrder,
        payment: {
          id: pendingPaymentId,
          orderId: existingOrderId,
          amountXof: existingTotalXof,
          method: payMethod,
          mode: checkoutInit.mode,
          reference: pendingRef,
          status: 'PENDING',
          checkoutUrl: checkoutInit.checkoutUrl,
          createdAt: retryNow,
        },
      };
    }

    return {
      deduplicated: true,
      order: baseOrder,
    };
  };

  if (cleanIdempotencyKey) {
    const existing = await publicRepository.findOrderByIdempotencyKey(
      restaurantId,
      cleanIdempotencyKey,
    );
    if (existing) {
      return handleExistingStorefrontOrder(existing);
    }
  }

  const now = new Date().toISOString();
  const orderId = generateId('ord');
  let orderNumber = '';

  interface StorefrontTxResult {
    deduplicatedOrder?: Record<string, unknown>;
    deductionResult: {
      deductedCount: number;
      lowStocksTriggered: Array<{
        id: string;
        name: string;
        quantity: number;
        minThreshold: number;
        unit: string;
        supplierName: string;
      }>;
    };
    createdTotalXof: number;
    createdDiscountXof: number;
    createdStatus: string;
    createdPayment: {
      id: string;
      amountXof: number;
      method: string;
      mode: string;
      reference: string;
      status: string;
      checkoutUrl?: string | null;
    } | null;
    pointsEarned: number;
    createdLines: Array<{
      id: string;
      menuItemId: string;
      name: string;
      station: string;
      unitPriceXof: number;
      optionsSummary: string;
      optionsDeltaXof: number;
      quantity: number;
      lineTotalXof: number;
      notes: string;
    }>;
  }

  let txResult: StorefrontTxResult;
  try {
    txResult = await withTransaction(async (trx): Promise<StorefrontTxResult> => {
      if (cleanIdempotencyKey) {
        const existingInTx = await publicRepository.findOrderByIdempotencyKey(
          restaurantId,
          cleanIdempotencyKey,
          trx,
        );
        if (existingInTx) {
          if (
            existingInTx.idempotency_fingerprint &&
            existingInTx.idempotency_fingerprint !== idempotencyFingerprint
          ) {
            throw new AppError(
              409,
              'Cette clé d’idempotence a déjà été utilisée pour une autre commande.',
            );
          }
          return {
            deduplicatedOrder: existingInTx,
            deductionResult: { deductedCount: 0, lowStocksTriggered: [] },
            createdTotalXof: Number(existingInTx.total_xof),
            createdDiscountXof: 0,
            createdStatus: String(existingInTx.status),
            createdPayment: null,
            pointsEarned: 0,
            createdLines: [],
          };
        }
      }

      const seq = await restaurantRepository.allocateNextSequence(
        restaurantId,
        'order',
        trx,
      );
      orderNumber = `CMD-${seq}`;

      const { grossXof, preparedLines, recipeDeductItems } =
        await buildPublicOrderLines({
          restaurantId,
          rawItems,
          rawCombos,
          kx: trx,
        });

      if (resolvedType === 'DELIVERY' && zoneMinOrder > 0 && grossXof < zoneMinOrder) {
        throw new AppError(
          400,
          `Minimum de commande pour ${resolvedZoneName} : ${zoneMinOrder} FCFA.`,
        );
      }

      const promoLoyalty = await applyOrderPromoAndLoyaltyDiscounts({
        kx: trx,
        restaurantId,
        grossXof,
        promoCode: promoCode ? String(promoCode) : undefined,
        customerPhone: cleanPhone,
        loyaltyPointsToUse: Number(loyaltyPointsToUse || 0),
        orderId,
        orderNumber,
        nowIso: now,
        deferLoyaltyTransaction: true,
      });

      const discountXof = promoLoyalty.discountXof;
      const netFoodXof = Math.max(0, grossXof - discountXof);
      const totalXof = netFoodXof + deliveryFeeXof;
      const taxRate = Number(resto.tax_rate_percent || 18);
      const ht = Math.round(totalXof / (1 + taxRate / 100));
      const taxXof = totalXof - ht;

      await publicRepository.insertPublicOrderTransaction(
        {
          orderId,
          restaurantId,
          orderNumber,
          orderType: resolvedType,
          tableId: null,
          customerName: cleanName.slice(0, 80),
          customerPhone: cleanPhone,
          customerEmail: cleanEmail,
          deliveryAddress: cleanAddress,
          deliveryZone: resolvedZoneName,
          deliveryFeeXof,
          deliveryLat: resolvedType === 'DELIVERY' ? resolvedLat : null,
          deliveryLng: resolvedType === 'DELIVERY' ? resolvedLng : null,
          deliveryPlaceId: resolvedType === 'DELIVERY' ? cleanPlaceId : '',
          deliveryDistanceKm:
            resolvedType === 'DELIVERY' ? resolvedDistanceKm : null,
          deliveryDurationMin:
            resolvedType === 'DELIVERY' ? resolvedDurationMin : null,
          scheduledSlot: cleanSlot,
          promoCode: promoLoyalty.appliedPromoCode,
          loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
          subtotalHtXof: ht,
          discountXof,
          taxXof,
          totalXof,
          notes: String(notes || '').slice(0, 300),
          idempotencyKey: cleanIdempotencyKey,
          idempotencyFingerprint,
          now,
          lines: preparedLines,
        },
        trx,
      );

      await insertDeferredLoyaltyTransaction({
        kx: trx,
        restaurantId,
        loyaltyCustomerId: promoLoyalty.loyaltyCustomerId,
        loyaltyPointsUsed: promoLoyalty.loyaltyPointsUsed,
        orderId,
        orderNumber,
        nowIso: now,
      });

      const deductionResult = await restaurantRepository.deductStocksForOrderItems(
        {
          rid: restaurantId,
          orderId,
          orderNumber,
          items: recipeDeductItems,
          userId: null,
          now,
        },
        trx,
      );

      const sellableDeducted = await restaurantRepository.deductSellableMenuStocks(
        {
          rid: restaurantId,
          orderId,
          orderNumber,
          items: recipeDeductItems,
          userId: null,
          now,
        },
        trx,
      );
      deductionResult.deductedCount += sellableDeducted.deductedCount;
      deductionResult.lowStocksTriggered.push(...sellableDeducted.lowStocksTriggered);

      let createdStatus = 'PENDING';
      let createdPayment: StorefrontTxResult['createdPayment'] = null;
      let pointsEarned = 0;

      if (shouldPayNow && totalXof > 0 && !requiresExternalGateway) {
        const paymentId = generateId('pay');
        const reference = `WEB-${restoMode}-${payMethod.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;
        await publicRepository.insertPublicOrderPayment(
          {
            paymentId,
            restaurantId,
            orderId,
            amountXof: totalXof,
            method: payMethod,
            mode: restoMode,
            reference,
            idempotencyKey: idempotencyKey ? `${String(idempotencyKey)}#pay` : null,
            newPaidXof: totalXof,
            fullyPaid: true,
            status: 'PAID',
            provider: 'SANDBOX',
            now,
          },
          trx,
        );
        createdStatus = 'PAID';
        pointsEarned = await awardLoyaltyPointsOnPaidOrder(trx, restaurantId, orderId);
        createdPayment = {
          id: paymentId,
          amountXof: totalXof,
          method: payMethod,
          mode: restoMode,
          reference,
          status: 'PAID',
          checkoutUrl: null,
        };
      }

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: cleanPhone,
        actorRole: 'GUEST_WEB',
        restaurantId,
        action:
          resolvedType === 'DELIVERY'
            ? 'STOREFRONT_DELIVERY_ORDER_CREATED'
            : 'STOREFRONT_PICKUP_ORDER_CREATED',
        targetType: 'ORDER',
        targetId: orderId,
        details: `${orderNumber} · ${totalXof} FCFA${createdStatus === 'PAID' ? ' (Payé en ligne sandbox)' : shouldPayNow ? ' (Paiement en attente)' : ''}`,
      });

      return {
        deductionResult,
        createdTotalXof: totalXof,
        createdDiscountXof: discountXof,
        createdStatus,
        createdPayment,
        pointsEarned,
        createdLines: preparedLines,
      };
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(500, 'Erreur lors de la validation de votre commande.');
  }

  if (txResult.deduplicatedOrder) {
    return handleExistingStorefrontOrder(txResult.deduplicatedOrder);
  }

  let finalPayment = txResult.createdPayment;
  let checkoutUrl: string | null = null;
  if (requiresExternalGateway && txResult.createdTotalXof > 0) {
    const pendingPaymentId = generateId('pay');
    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    const trackUrl = `${cleanBase}/c/${encodeURIComponent(slug)}/suivi/${encodeURIComponent(orderId)}`;
    let checkoutInit;
    try {
      checkoutInit = await createUniversalOrderCheckout({
        paymentId: pendingPaymentId,
        orderId,
        orderNumber,
        restaurantId,
        restaurantName: String(resto.name),
        amountXof: txResult.createdTotalXof,
        paymentMethod: payMethod,
        channel: 'STOREFRONT',
        baseUrl: cleanBase,
        returnUrl: `${trackUrl}?payment_status=return`,
        cancelUrl: `${trackUrl}?payment_status=cancel`,
        preferredMode: restoMode,
        restaurantCredentials: {
          provider: String(resto.payment_provider || ''),
          gatewayUrl: String(resto.payment_gateway_url || ''),
          publicKey: String(resto.payment_public_key || ''),
          secretKey: String(resto.payment_secret_key || ''),
          webhookSecret: String(resto.payment_webhook_secret || ''),
        },
      });
    } catch (err) {
      throw new AppError(
        502,
        err instanceof Error ? err.message : 'Erreur d’initialisation du paiement en ligne.',
      );
    }

    const pendingRef = `WEB-${checkoutInit.mode}-${payMethod.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;
    await withTransaction(async (trx) => {
      await publicRepository.insertPublicOrderPayment(
        {
          paymentId: pendingPaymentId,
          restaurantId,
          orderId,
          amountXof: txResult.createdTotalXof,
          method: payMethod,
          mode: checkoutInit.mode,
          reference: pendingRef,
          idempotencyKey: idempotencyKey ? `${String(idempotencyKey)}#pay` : null,
          newPaidXof: 0,
          fullyPaid: false,
          status: 'PENDING',
          provider: checkoutInit.provider,
          providerToken: checkoutInit.paymentToken,
          checkoutUrl: checkoutInit.checkoutUrl,
          now,
        },
        trx,
      );
    });
    checkoutUrl = checkoutInit.checkoutUrl;
    finalPayment = {
      id: pendingPaymentId,
      amountXof: txResult.createdTotalXof,
      method: payMethod,
      mode: checkoutInit.mode,
      reference: pendingRef,
      status: 'PENDING',
      checkoutUrl,
    };
  }

  const {
    deductionResult,
    createdTotalXof,
    createdDiscountXof,
    createdStatus,
    pointsEarned,
    createdLines,
  } = txResult;

  if (deductionResult.deductedCount > 0) {
    broadcastRestaurantEvent(restaurantId, 'stock:updated', {
      orderId,
      orderNumber,
      deductedCount: deductionResult.deductedCount,
    });
    for (const low of deductionResult.lowStocksTriggered) {
      await dispatchCriticalStockAlert({
        restaurantId,
        stockId: low.id,
        stockName: low.name,
        quantity: low.quantity,
        minThreshold: low.minThreshold,
        unit: low.unit,
        supplierName: low.supplierName,
      });
    }
  }

  broadcastRestaurantEvent(restaurantId, 'order:created', {
    orderId,
    orderNumber,
    orderType: resolvedType,
    totalXof: createdTotalXof,
  });
  if (finalPayment && finalPayment.status === 'PAID') {
    broadcastRestaurantEvent(restaurantId, 'payment:created', {
      orderId,
      paymentId: finalPayment.id,
      amountXof: createdTotalXof,
      fullyPaid: true,
      channel: 'STOREFRONT_ONLINE',
    });
  }

  return {
    deduplicated: false,
    requiresConfirmation: finalPayment?.status === 'PENDING',
    checkoutUrl,
    order: {
      id: orderId,
      orderNumber,
      orderType: resolvedType,
      customerName: cleanName.slice(0, 80),
      customerPhone: cleanPhone,
      customerEmail: cleanEmail,
      deliveryAddress: cleanAddress,
      deliveryZone: resolvedZoneName,
      deliveryFeeXof,
      deliveryLat: resolvedType === 'DELIVERY' ? resolvedLat : null,
      deliveryLng: resolvedType === 'DELIVERY' ? resolvedLng : null,
      deliveryPlaceId: resolvedType === 'DELIVERY' ? cleanPlaceId : '',
      deliveryDistanceKm:
        resolvedType === 'DELIVERY' ? resolvedDistanceKm : null,
      deliveryDurationMin:
        resolvedType === 'DELIVERY' ? resolvedDurationMin : null,
      scheduledSlot: cleanSlot,
      discountXof: createdDiscountXof,
      totalXof: createdTotalXof,
      paidXof: finalPayment?.status === 'PAID' ? createdTotalXof : 0,
      status: createdStatus,
      pointsEarned,
      createdAt: now,
      trackingToken: createOrderTrackingToken(orderId, restaurantId),
      items: createdLines,
    },
    payment: finalPayment,
  };
}

export async function trackStorefrontOrder(
  slug: string,
  orderId: string,
  trackingToken = '',
) {
  const result = await publicRepository.findTrackedStorefrontOrder(slug, orderId);
  if (!result) {
    throw new AppError(404, 'Commande introuvable.');
  }
  const verified = trackingToken ? verifyOrderTrackingToken(trackingToken) : null;
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(result.order.restaurant_id)
  ) {
    throw new AppError(404, 'Commande introuvable.');
  }
  const { order, items, review } = result;
  const statusStr = String(order.status);
  return {
    id: order.id,
    orderNumber: order.order_number,
    orderType: order.order_type,
    status: statusStr,
    discountXof: Number(order.discount_xof || 0),
    deliveryFeeXof: Number(order.delivery_fee_xof || 0),
    deliveryZone: String(order.delivery_zone || ''),
    deliveryAddress: String(order.delivery_address || ''),
    deliveryLat:
      order.delivery_lat === null || order.delivery_lat === undefined
        ? null
        : Number(order.delivery_lat),
    deliveryLng:
      order.delivery_lng === null || order.delivery_lng === undefined
        ? null
        : Number(order.delivery_lng),
    deliveryPlaceId: String(order.delivery_place_id || ''),
    deliveryDistanceKm:
      order.delivery_distance_km === null || order.delivery_distance_km === undefined
        ? null
        : Number(order.delivery_distance_km),
    deliveryDurationMin:
      order.delivery_duration_min === null || order.delivery_duration_min === undefined
        ? null
        : Number(order.delivery_duration_min),
    scheduledSlot: String(order.scheduled_slot || ''),
    totalXof: Number(order.total_xof),
    paidXof: Number(order.paid_xof),
    customerName: String(order.customer_name || ''),
    customerPhone: String(order.customer_phone || ''),
    customerEmail: String(order.customer_email || ''),
    promoCode: String(order.promo_code || ''),
    loyaltyPointsUsed: Number(order.loyalty_points_used || 0),
    loyaltyPointsEarned: Number(order.loyalty_points_earned || 0),
    loyaltyEnabled: Boolean(order.loyalty_enabled ?? 1),
    notes: String(order.notes || ''),
    restaurantName: order.restaurant_name,
    restaurantSlug: order.restaurant_slug,
    restaurantLogoUrl: order.restaurant_logo_url
      ? String(order.restaurant_logo_url)
      : null,
    restaurantAddress: order.restaurant_address,
    restaurantPhone: order.restaurant_phone,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    canReview: !review && (statusStr === 'PAID' || statusStr === 'SERVED'),
    review,
    trackingToken: createOrderTrackingToken(
      String(order.id),
      String(order.restaurant_id),
    ),
    items,
  };
}

export async function payStorefrontOrder(
  slug: string,
  orderId: string,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const method = String(body?.method || '').toUpperCase();
  const validMethods = ['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'];
  if (!validMethods.includes(method)) {
    throw new AppError(400, 'Moyen de paiement mobile ou carte invalide.');
  }

  const order = await publicRepository.findOrderForStorefrontPayment(slug, orderId);
  if (!order) {
    throw new AppError(404, 'Commande en ligne introuvable.');
  }
  const verified = verifyOrderTrackingToken(String(body?.token || ''));
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(order.restaurant_id)
  ) {
    throw new AppError(404, 'Commande en ligne introuvable.');
  }
  if (
    order.deleted_at ||
    order.restaurant_status === 'SUSPENDED' ||
    order.restaurant_status === 'DELETED'
  ) {
    throw new AppError(403, 'Restaurant indisponible.');
  }
  if (order.status === 'CANCELLED') {
    throw new AppError(400, 'Cette commande a été annulée.');
  }

  const initialRemaining = Number(order.total_xof) - Number(order.paid_xof);
  if (initialRemaining <= 0) {
    throw new AppError(409, 'Cette commande est déjà intégralement réglée.');
  }

  const idempotencyKey = body?.idempotencyKey
    ? String(body.idempotencyKey).trim().slice(0, 100)
    : null;
  if (idempotencyKey) {
    const existing = await publicRepository.findQrPaymentByIdempotencyKey(
      order.restaurant_id,
      idempotencyKey,
    );
    if (existing) {
      if (
        String(existing.method) !== method ||
        Number(existing.amountXof) !== initialRemaining
      ) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée pour un autre règlement.',
        );
      }
      return {
        payment: existing,
        checkoutUrl: existing.checkoutUrl ?? null,
        deduplicated: true,
        requiresConfirmation: String(existing.status) === 'PENDING',
      };
    }
  }

  const existingPending = await publicRepository.findPendingPaymentForOrder(
    order.restaurant_id,
    order.id,
  );
  if (existingPending) {
    if (String(existingPending.method) !== method) {
      throw new AppError(
        409,
        'Un paiement en ligne est déjà en attente de confirmation pour cette commande.',
      );
    }
    return {
      payment: existingPending,
      checkoutUrl: existingPending.checkoutUrl ?? null,
      deduplicated: true,
      requiresConfirmation: true,
    };
  }

  const phoneClean = normalizePhoneKey(
    String(body?.phoneNumber || order.customer_phone || ''),
  ).slice(0, 20);
  if (method !== 'CARD' && phoneClean.length < 6) {
    throw new AppError(
      400,
      'Veuillez saisir votre numéro Mobile Money pour valider le paiement.',
    );
  }

  const now = new Date().toISOString();
  const paymentId = generateId('pay');
  const mode: 'LIVE' | 'TEST' = order.payment_mode === 'LIVE' ? 'LIVE' : 'TEST';
  const requiresExternalGateway = mode === 'LIVE' || !isPaymentSimulationAllowed();

  let gatewayToken: string | null = null;
  let gatewayCheckoutUrl: string | null = null;
  let gatewayMode: 'LIVE' | 'TEST' = mode;
  let gatewayProvider = 'UNIVERSAL_API';

  if (requiresExternalGateway) {
    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    const trackUrl = `${cleanBase}/c/${encodeURIComponent(slug)}/suivi/${encodeURIComponent(order.id)}`;
    try {
      const checkoutInit = await createUniversalOrderCheckout({
        paymentId,
        orderId: order.id,
        orderNumber: order.order_number,
        restaurantId: order.restaurant_id,
        restaurantName: order.restaurant_name,
        amountXof: initialRemaining,
        paymentMethod: method,
        channel: 'STOREFRONT',
        baseUrl: cleanBase,
        returnUrl: `${trackUrl}?payment_status=return`,
        cancelUrl: `${trackUrl}?payment_status=cancel`,
        preferredMode: mode,
        restaurantCredentials: {
          provider: order.payment_provider,
          gatewayUrl: order.payment_gateway_url,
          publicKey: order.payment_public_key,
          secretKey: order.payment_secret_key,
          webhookSecret: order.payment_webhook_secret,
        },
      });
      gatewayToken = checkoutInit.paymentToken;
      gatewayCheckoutUrl = checkoutInit.checkoutUrl;
      gatewayMode = checkoutInit.mode;
      gatewayProvider = checkoutInit.provider;
    } catch (err) {
      throw new AppError(
        502,
        err instanceof Error
          ? err.message
          : 'Erreur lors de la création du paiement en ligne.',
      );
    }
  }

  const reference = `WEB-${gatewayMode}-${method.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;

  let txOutcome: {
    deduplicated: boolean;
    existingPayment?: Record<string, unknown>;
    amountPaid: number;
    pointsEarned: number;
    status: 'PAID' | 'PENDING';
    fullyPaid: boolean;
  };

  try {
    txOutcome = await withTransaction(async (trx) => {
      const lockedOrder = await publicRepository.findOrderForUpdate(
        order.id,
        order.restaurant_id,
        trx,
      );
      if (!lockedOrder) {
        throw new AppError(404, 'Commande en ligne introuvable.');
      }
      if (idempotencyKey) {
        const existingInTx = await publicRepository.findQrPaymentByIdempotencyKey(
          order.restaurant_id,
          idempotencyKey,
          trx,
        );
        if (existingInTx) {
          return {
            deduplicated: true,
            existingPayment: existingInTx,
            amountPaid: Number(existingInTx.amountXof || 0),
            pointsEarned: 0,
            status: String(existingInTx.status) === 'PENDING' ? 'PENDING' : 'PAID',
            fullyPaid: false,
          };
        }
      }
      if (lockedOrder.status === 'CANCELLED') {
        throw new AppError(400, 'Cette commande a été annulée.');
      }
      const remaining = Number(lockedOrder.total_xof) - Number(lockedOrder.paid_xof);
      if (remaining <= 0) {
        throw new AppError(409, 'Cette commande est déjà intégralement réglée.');
      }

      const chargeAmount = Math.min(initialRemaining, remaining);
      const newPaid = Number(lockedOrder.paid_xof) + chargeAmount;
      const paymentStatus: 'PAID' | 'PENDING' = requiresExternalGateway
        ? 'PENDING'
        : 'PAID';
      const fullyPaid =
        !requiresExternalGateway && newPaid >= Number(lockedOrder.total_xof);

      await publicRepository.insertPublicOrderPayment(
        {
          paymentId,
          restaurantId: order.restaurant_id,
          orderId: lockedOrder.id,
          amountXof: chargeAmount,
          method,
          mode: gatewayMode,
          reference,
          idempotencyKey,
          newPaidXof: newPaid,
          fullyPaid,
          status: paymentStatus,
          provider: requiresExternalGateway ? gatewayProvider : 'SANDBOX',
          providerToken: gatewayToken,
          checkoutUrl: gatewayCheckoutUrl,
          now,
        },
        trx,
      );

      let pointsEarned = 0;
      if (fullyPaid) {
        pointsEarned = await awardLoyaltyPointsOnPaidOrder(
          trx,
          order.restaurant_id,
          lockedOrder.id,
        );
      }

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: phoneClean || 'client-web@store',
        actorRole: 'GUEST_WEB',
        restaurantId: order.restaurant_id,
        action:
          paymentStatus === 'PENDING'
            ? 'STOREFRONT_PAYMENT_INITIATED'
            : 'STOREFRONT_PAYMENT_RECORDED',
        targetType: 'ORDER',
        targetId: lockedOrder.id,
        details: `${chargeAmount} FCFA via ${method} (${gatewayMode})${paymentStatus === 'PENDING' ? ' · En attente IPN' : ''}`,
      });

      return {
        deduplicated: false,
        amountPaid: chargeAmount,
        pointsEarned,
        status: paymentStatus,
        fullyPaid,
      };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(500, 'Erreur lors du paiement en ligne.');
  }

  if (txOutcome.deduplicated) {
    return { payment: txOutcome.existingPayment, deduplicated: true };
  }

  if (txOutcome.status === 'PAID') {
    broadcastRestaurantEvent(order.restaurant_id, 'payment:created', {
      orderId: order.id,
      paymentId,
      amountXof: txOutcome.amountPaid,
      fullyPaid: txOutcome.fullyPaid,
      channel: 'STOREFRONT_ONLINE',
    });
    broadcastOrderTrackerEvent(order.id, 'order:updated', {
      orderId: order.id,
      status: txOutcome.fullyPaid ? 'PAID' : order.status,
    });
  }

  return {
    deduplicated: false,
    requiresConfirmation: txOutcome.status === 'PENDING',
    checkoutUrl: gatewayCheckoutUrl,
    paymentToken: gatewayToken,
    pointsEarned: txOutcome.pointsEarned,
    payment: {
      id: paymentId,
      orderId: order.id,
      amountXof: txOutcome.amountPaid,
      method,
      mode: gatewayMode,
      reference,
      status: txOutcome.status,
      checkoutUrl: gatewayCheckoutUrl,
      fullyPaid: txOutcome.fullyPaid,
      createdAt: now,
    },
  };
}
