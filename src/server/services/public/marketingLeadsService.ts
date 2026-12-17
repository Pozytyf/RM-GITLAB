import { withTransaction } from '../../knex.ts';
import {
  createReservationTrackingToken,
  recordAudit,
  verifyReservationTrackingToken,
} from '../../auth.ts';
import { generateId } from '../../db.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import { consumeRateLimit } from '../../rateLimit.ts';
import {
  normalizePhoneKey,
  parseDeliveryZones,
  parsePickupSlots,
} from '../pricingEngine.ts';
import {
  computeDeliveryRouteQuote,
  getGoogleMapsApiKey,
} from '../googleMapsRouting.ts';
import {
  confirmUniversalPaymentSession,
  createUniversalReservationCheckout,
  isPaymentSimulationAllowed,
  resolvePaymentPlatformCredentials,
} from '../paymentGatewayService.ts';
import { assertRestaurantOpen, computeRequestFingerprint } from './shared.ts';

export async function getActivePlans() {
  const rows = await publicRepository.findActivePlans();
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    tagline: r.tagline,
    priceMonthlyXof: Number(r.price_monthly_xof),
    priceYearlyXof: Number(r.price_yearly_xof),
    trialDays: Number(r.trial_days),
    maxTables: Number(r.max_tables),
    maxStaff: Number(r.max_staff),
    maxMenuItems: Number(r.max_menu_items),
    isDemoPricing: Boolean(r.is_demo_pricing),
    isFeatured: Boolean(r.is_featured),
    features: JSON.parse(String(r.features_json || '[]')),
    active: Boolean(r.active),
  }));
}

export async function getPlatformSettings(): Promise<Record<string, string>> {
  const allowedPublicKeys = new Set([
    'contact_email',
    'contact_phone',
    'commercial_region',
    'default_trial_days',
    'platform_currency',
    'maintenance_mode',
    'platform_announcement',
  ]);
  const rows = await publicRepository.findAllPlatformSettings();
  const settings: Record<string, string> = {};
  for (const row of rows) {
    if (allowedPublicKeys.has(row.key)) {
      settings[row.key] = row.value;
    }
  }
  return settings;
}

export async function submitContactLead(
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const { fullName, email, phone, restaurantName, city, message, website } =
    body || {};
  if (website) {
    return { ok: true, honeypot: true };
  }

  const rateKey = `pub_contact:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    5,
    60_000,
    'Trop de messages envoyés en peu de temps. Veuillez patienter un instant.',
  );

  if (
    typeof fullName !== 'string' ||
    fullName.trim().length < 2 ||
    typeof email !== 'string' ||
    !email.includes('@') ||
    typeof message !== 'string' ||
    message.trim().length < 5
  ) {
    throw new AppError(
      400,
      'Veuillez renseigner votre nom, un email valide et un message.',
    );
  }

  const id = await publicRepository.createLead({
    leadType: 'CONTACT',
    fullName: fullName.trim(),
    email: email.trim().toLowerCase(),
    phone: String(phone || '').trim(),
    restaurantName: String(restaurantName || '').trim(),
    city: String(city || '').trim(),
    message: message.trim(),
  });

  return {
    ok: true,
    id,
    message:
      'Votre message a bien été enregistré. Notre équipe vous répondra rapidement.',
  };
}

export async function submitDemoRequest(
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const { fullName, email, phone, restaurantName, city, message, website } =
    body || {};
  if (website) {
    return { ok: true, honeypot: true };
  }

  const rateKey = `pub_demo:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    3,
    60_000,
    'Trop de demandes de démonstration envoyées en peu de temps. Veuillez patienter un instant.',
  );

  if (
    typeof fullName !== 'string' ||
    fullName.trim().length < 2 ||
    typeof email !== 'string' ||
    !email.includes('@') ||
    typeof restaurantName !== 'string' ||
    restaurantName.trim().length < 2
  ) {
    throw new AppError(
      400,
      'Veuillez renseigner votre nom, email et le nom du restaurant.',
    );
  }

  const id = await publicRepository.createLead({
    leadType: 'DEMO_REQUEST',
    fullName: fullName.trim(),
    email: email.trim().toLowerCase(),
    phone: String(phone || '').trim(),
    restaurantName: restaurantName.trim(),
    city: String(city || 'Abidjan').trim(),
    message: String(message || 'Demande de démonstration guidée').trim(),
  });

  return {
    ok: true,
    id,
    message: 'Demande de démonstration enregistrée avec succès.',
  };
}

export async function listReservationRestaurants() {
  return publicRepository.findPublicReservationRestaurants();
}

export async function listPublicStorefronts() {
  const rows = await publicRepository.findPublicStorefronts();
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    logoUrl: r.logo_url ? String(r.logo_url) : null,
    city: String(r.city || ''),
    address: String(r.address || ''),
    phone: String(r.phone || ''),
    openingHours: String(r.opening_hours || ''),
    currency: String(r.currency || 'XOF'),
    storefrontEnabled: Boolean(r.storefront_enabled ?? 1),
    deliveryEnabled: Boolean(r.delivery_enabled ?? 0),
    latitude:
      r.latitude === null || r.latitude === undefined ? null : Number(r.latitude),
    longitude:
      r.longitude === null || r.longitude === undefined ? null : Number(r.longitude),
    deliveryBaseFeeXof: Math.max(0, Number(r.delivery_base_fee_xof ?? 1000)),
    deliveryPerKmXof: Math.max(0, Number(r.delivery_per_km_xof ?? 300)),
    deliveryMaxKm: Math.max(0, Number(r.delivery_max_km ?? 25)),
    deliveryZones: parseDeliveryZones(r.delivery_zones_json),
    pickupSlots: parsePickupSlots(r.pickup_slots_json),
    itemsCount: Number(r.items_count || 0),
    avgRating: Number(r.avg_rating || 0),
    reviewsCount: Number(r.reviews_count || 0),
  }));
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
  clientIp = 'unknown',
) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new AppError(400, 'Coordonnées GPS invalides.');
  }

  const rateKey = `pub_geo:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    60,
    60_000,
    'Trop de requêtes de géolocalisation en peu de temps. Veuillez patienter un instant.',
  );

  const roundedLat = Number(lat.toFixed(6));
  const roundedLng = Number(lng.toFixed(6));
  const fallbackAddress = `Position GPS (${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)})`;

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    return {
      address: fallbackAddress,
      placeId: '',
      lat: roundedLat,
      lng: roundedLng,
      quotaExceeded: false,
      fallbackUsed: true,
    };
  }

  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
      `${roundedLat},${roundedLng}`,
    )}&language=fr&key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });

    const payload = (await response.json().catch(() => null)) as
      | {
          status?: string;
          results?: Array<{ formatted_address?: string; place_id?: string }>;
        }
      | null;

    if (response.status === 429 || payload?.status === 'OVER_QUERY_LIMIT') {
      throw new AppError(
        429,
        'Quota Google Maps dépassé (OVER_QUERY_LIMIT). Vous pouvez saisir ou ajuster votre adresse manuellement.',
      );
    }

    if (
      response.ok &&
      payload?.status === 'OK' &&
      Array.isArray(payload.results) &&
      payload.results.length > 0
    ) {
      const best = payload.results[0];
      return {
        address: String(best?.formatted_address || fallbackAddress).slice(0, 300),
        placeId: String(best?.place_id || '').slice(0, 200),
        lat: roundedLat,
        lng: roundedLng,
        quotaExceeded: false,
        fallbackUsed: false,
      };
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
  }

  return {
    address: fallbackAddress,
    placeId: '',
    lat: roundedLat,
    lng: roundedLng,
    quotaExceeded: false,
    fallbackUsed: true,
  };
}

export async function quoteStorefrontDelivery(
  slug: string,
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const rateKey = `pub_quote:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    60,
    60_000,
    'Trop de calculs de livraison en peu de temps. Veuillez patienter un instant.',
  );

  const resto = await publicRepository.findStorefrontBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Vitrine restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (!resto.storefront_enabled || !resto.delivery_enabled) {
    throw new AppError(
      403,
      'La livraison n’est pas activée sur cet établissement.',
    );
  }

  const zones = parseDeliveryZones(resto.delivery_zones_json);
  const zoneId =
    typeof body?.deliveryZoneId === 'string' ? body.deliveryZoneId.trim() : '';
  const matchedZone = zoneId ? zones.find((z) => z.id === zoneId) || null : null;

  const rawLat =
    body?.deliveryLat === null ||
    body?.deliveryLat === undefined ||
    body?.deliveryLat === ''
      ? null
      : Number(body.deliveryLat);
  const rawLng =
    body?.deliveryLng === null ||
    body?.deliveryLng === undefined ||
    body?.deliveryLng === ''
      ? null
      : Number(body.deliveryLng);

  return computeDeliveryRouteQuote(
    {
      id: String(resto.id),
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
      address:
        typeof body?.deliveryAddress === 'string' ? body.deliveryAddress : '',
      lat: rawLat !== null && Number.isFinite(rawLat) ? rawLat : null,
      lng: rawLng !== null && Number.isFinite(rawLng) ? rawLng : null,
      placeId: typeof body?.deliveryPlaceId === 'string' ? body.deliveryPlaceId : '',
      fallbackZoneFeeXof: matchedZone ? matchedZone.feeXof : null,
    },
  );
}

export async function submitPublicReservation(
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  if (body?.website) {
    return { ok: true, honeypot: true };
  }

  const rateKey = `pub_res:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    20,
    60_000,
    'Trop de tentatives de réservation en peu de temps. Veuillez patienter une minute.',
  );

  const targetRef = String(body?.restaurantId || body?.slug || '').trim();
  if (!targetRef) {
    throw new AppError(400, 'Veuillez sélectionner un restaurant.');
  }

  const resto = await publicRepository.findPublicRestaurantForReservation(targetRef);
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (Number(resto.reservation_enabled ?? 1) !== 1) {
    throw new AppError(
      403,
      'Cet établissement n’accepte pas les réservations en ligne actuellement.',
    );
  }

  const restaurantId = String(resto.id);
  const idempotencyKey =
    typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 80)
      : null;

  const idempotencyFingerprint = computeRequestFingerprint({
    restaurantId,
    customerName: typeof body?.customerName === 'string' ? body.customerName.trim() : '',
    customerPhone: normalizePhoneKey(
      typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '',
    ),
    customerEmail:
      typeof body?.customerEmail === 'string'
        ? body.customerEmail.trim().toLowerCase()
        : '',
    partySize: Math.round(Number(body?.partySize)),
    reservedAt: typeof body?.reservedAt === 'string' ? body.reservedAt.trim() : '',
    notes: String(body?.notes || '').trim().slice(0, 500),
    acceptedConditions: body?.acceptedConditions === true,
    paymentMethod: String(body?.paymentMethod || '').toUpperCase(),
  });

  if (idempotencyKey) {
    const existing = await publicRepository.findReservationByIdempotencyKey(
      restaurantId,
      idempotencyKey,
    );
    if (existing) {
      if (
        existing.idempotencyFingerprint &&
        existing.idempotencyFingerprint !== idempotencyFingerprint
      ) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée avec des informations de réservation différentes.',
        );
      }
      return {
        ok: true,
        deduplicated: true,
      };
    }
  }

  const customerName =
    typeof body?.customerName === 'string' ? body.customerName.trim() : '';
  if (customerName.length < 2 || customerName.length > 100) {
    throw new AppError(
      400,
      'Veuillez indiquer votre nom complet (minimum 2 caractères).',
    );
  }

  const customerPhoneRaw =
    typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '';
  const phoneDigits = normalizePhoneKey(customerPhoneRaw);
  if (phoneDigits.length < 6 || customerPhoneRaw.length > 30) {
    throw new AppError(400, 'Veuillez saisir un numéro de téléphone valide.');
  }

  const customerEmail =
    typeof body?.customerEmail === 'string'
      ? body.customerEmail.trim().toLowerCase()
      : '';
  if (
    !customerEmail ||
    customerEmail.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
  ) {
    throw new AppError(400, 'Veuillez saisir une adresse e-mail valide.');
  }

  const partySize = Math.round(Number(body?.partySize));
  if (!Number.isFinite(partySize) || partySize < 1 || partySize > 50) {
    throw new AppError(
      400,
      'Le nombre de couverts doit être compris entre 1 et 50.',
    );
  }

  const reservedAtRaw =
    typeof body?.reservedAt === 'string' ? body.reservedAt.trim() : '';
  const reservedDate = new Date(reservedAtRaw);
  if (!reservedAtRaw || Number.isNaN(reservedDate.getTime())) {
    throw new AppError(400, 'Veuillez choisir une date et une heure valides.');
  }
  if (reservedDate.getTime() < Date.now() - 15 * 60_000) {
    throw new AppError(
      400,
      'La date et l’heure de réservation ne peuvent pas être dans le passé.',
    );
  }

  if (body?.acceptedConditions !== true) {
    throw new AppError(
      400,
      'Vous devez accepter les conditions de réservation définies par le restaurant.',
    );
  }

  const requiredDepositXof = Math.max(
    0,
    Math.round(Number(resto.reservation_deposit_xof ?? 5000)),
  );
  let depositPaidXof = 0;
  let paymentMethod = '';
  let paymentRef = '';

  if (requiredDepositXof > 0) {
    throw new AppError(
      409,
      'Le paiement en ligne de l’acompte de réservation requiert une confirmation serveur vérifiée.',
    );
  }

  const notes = String(body?.notes || '').trim().slice(0, 500);
  const now = new Date().toISOString();

  let txOutcome:
    | { deduplicated: true }
    | {
        deduplicated: false;
        created: Awaited<ReturnType<typeof publicRepository.insertPublicReservation>>;
      };
  try {
    txOutcome = await withTransaction(async (trx) => {
      if (idempotencyKey) {
        const existingInTx = await publicRepository.findReservationByIdempotencyKey(
          restaurantId,
          idempotencyKey,
          trx,
        );
        if (existingInTx) {
          if (
            existingInTx.idempotencyFingerprint &&
            existingInTx.idempotencyFingerprint !== idempotencyFingerprint
          ) {
            throw new AppError(
              409,
              'Cette clé d’idempotence a déjà été utilisée avec des informations de réservation différentes.',
            );
          }
          return { deduplicated: true as const };
        }
      }

      const resRecord = await publicRepository.insertPublicReservation(
        {
          restaurantId,
          restaurantName: String(resto.name),
          customerName,
          customerPhone: customerPhoneRaw,
          customerEmail,
          partySize,
          reservedAt: reservedDate.toISOString(),
          notes,
          depositRequiredXof: requiredDepositXof,
          depositPaidXof,
          depositPaymentMethod: paymentMethod,
          depositPaymentRef: paymentRef,
          idempotencyKey,
          idempotencyFingerprint,
          now,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: customerEmail,
        actorRole: 'GUEST_RESERVATION',
        restaurantId,
        action: 'PUBLIC_RESERVATION_CREATED',
        targetType: 'RESERVATION',
        targetId: resRecord.id,
        details: `${customerName} (${partySize} pers.) · Acompte ${depositPaidXof} FCFA${paymentMethod ? ` via ${paymentMethod}` : ''}`,
      });

      return { deduplicated: false as const, created: resRecord };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(500, 'Erreur lors de l’enregistrement de la réservation.');
  }

  if (!('created' in txOutcome)) {
    return {
      ok: true,
      deduplicated: true,
    };
  }

  const created = txOutcome.created;

  broadcastRestaurantEvent(restaurantId, 'reservation:created', {
    reservation: created,
  });

  return {
    ok: true,
    deduplicated: false,
    reservation: created,
    restaurant: {
      id: restaurantId,
      name: String(resto.name),
      slug: String(resto.slug),
      logoUrl: resto.logo_url ? String(resto.logo_url) : null,
      city: String(resto.city || ''),
      address: String(resto.address || ''),
      phone: String(resto.phone || ''),
      openingHours: String(resto.opening_hours || ''),
    },
  };
}

function mapReservationReceiptRow(
  row: Record<string, unknown>,
  restaurantName: string,
) {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    restaurantName,
    customerName: String(row.customer_name || ''),
    customerPhone: String(row.customer_phone || ''),
    customerEmail: String(row.customer_email || ''),
    partySize: Number(row.party_size || 1),
    reservedAt: String(row.reserved_at || ''),
    tableId: row.table_id ? String(row.table_id) : null,
    tableLabel: null,
    status: String(row.status || 'PENDING'),
    notes: String(row.notes || ''),
    depositRequiredXof: Number(row.deposit_required_xof || 0),
    depositPaidXof: Number(row.deposit_paid_xof || 0),
    depositStatus: String(row.deposit_status || 'NONE'),
    depositPaymentMethod: String(row.deposit_payment_method || ''),
    depositPaymentRef: String(row.deposit_payment_ref || ''),
    acceptedConditions: Boolean(row.accepted_conditions),
    source: String(row.source || 'PUBLIC_HOME'),
    createdAt: String(row.created_at || ''),
  };
}

export async function initiatePublicReservationDepositCheckout(
  body: Record<string, unknown>,
  clientIp = 'unknown',
  baseUrl = '',
) {
  if (body?.website) {
    return { ok: true, honeypot: true };
  }

  await consumeRateLimit(
    `pub_res_checkout:${clientIp}`,
    12,
    60_000,
    'Trop de tentatives de réservation en peu de temps. Veuillez patienter une minute.',
  );

  const targetRef = String(body?.restaurantId || body?.slug || '').trim();
  if (!targetRef) {
    throw new AppError(400, 'Veuillez sélectionner un restaurant.');
  }

  const resto = await publicRepository.findPublicRestaurantForReservation(targetRef);
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (Number(resto.reservation_enabled ?? 1) !== 1) {
    throw new AppError(
      403,
      'Cet établissement n’accepte pas les réservations en ligne actuellement.',
    );
  }

  const requiredDepositXof = Math.max(
    0,
    Math.round(Number(resto.reservation_deposit_xof ?? 5000)),
  );
  if (requiredDepositXof === 0) {
    const freeRes = await submitPublicReservation(body, clientIp);
    return {
      ...freeRes,
      requiresPayment: false,
    };
  }

  const restaurantId = String(resto.id);
  const customerName =
    typeof body?.customerName === 'string' ? body.customerName.trim() : '';
  if (customerName.length < 2 || customerName.length > 100) {
    throw new AppError(
      400,
      'Veuillez indiquer votre nom complet (minimum 2 caractères).',
    );
  }

  const customerPhoneRaw =
    typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '';
  const phoneDigits = normalizePhoneKey(customerPhoneRaw);
  if (phoneDigits.length < 6 || customerPhoneRaw.length > 30) {
    throw new AppError(400, 'Veuillez saisir un numéro de téléphone valide.');
  }

  const customerEmail =
    typeof body?.customerEmail === 'string'
      ? body.customerEmail.trim().toLowerCase()
      : '';
  if (
    !customerEmail ||
    customerEmail.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
  ) {
    throw new AppError(400, 'Veuillez saisir une adresse e-mail valide.');
  }

  const partySize = Math.round(Number(body?.partySize));
  if (!Number.isFinite(partySize) || partySize < 1 || partySize > 50) {
    throw new AppError(
      400,
      'Le nombre de couverts doit être compris entre 1 et 50.',
    );
  }

  const reservedAtRaw =
    typeof body?.reservedAt === 'string' ? body.reservedAt.trim() : '';
  const reservedDate = new Date(reservedAtRaw);
  if (!reservedAtRaw || Number.isNaN(reservedDate.getTime())) {
    throw new AppError(400, 'Veuillez choisir une date et une heure valides.');
  }
  if (reservedDate.getTime() < Date.now() - 15 * 60_000) {
    throw new AppError(
      400,
      'La date et l’heure de réservation ne peuvent pas être dans le passé.',
    );
  }

  if (body?.acceptedConditions !== true) {
    throw new AppError(
      400,
      'Vous devez accepter les conditions de réservation définies par le restaurant.',
    );
  }

  const allowedMethods = new Set([
    'WAVE',
    'ORANGE_MONEY',
    'MTN_MOMO',
    'CARD',
  ]);
  const paymentMethod = String(body?.paymentMethod || 'WAVE')
    .trim()
    .toUpperCase();
  if (!allowedMethods.has(paymentMethod)) {
    throw new AppError(400, 'Moyen de paiement invalide.');
  }

  const paymentPhoneRaw = String(body?.paymentPhone || customerPhoneRaw).trim();
  if (
    paymentMethod !== 'CARD' &&
    normalizePhoneKey(paymentPhoneRaw).length < 6
  ) {
    throw new AppError(
      400,
      'Numéro Mobile Money requis pour régler l’acompte de réservation.',
    );
  }

  const notes = String(body?.notes || '').trim().slice(0, 500);
  const idempotencyKey =
    typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 80)
      : null;

  const idempotencyFingerprint = computeRequestFingerprint({
    restaurantId,
    customerName,
    customerPhone: phoneDigits,
    customerEmail,
    partySize,
    reservedAt: reservedDate.toISOString(),
    notes,
    acceptedConditions: true,
    paymentMethod,
    flow: 'RESERVATION_CHECKOUT',
  });

  const restaurantMeta = {
    id: restaurantId,
    name: String(resto.name),
    slug: String(resto.slug),
    logoUrl: resto.logo_url ? String(resto.logo_url) : null,
    city: String(resto.city || ''),
    address: String(resto.address || ''),
    phone: String(resto.phone || ''),
    openingHours: String(resto.opening_hours || ''),
  };

  if (idempotencyKey) {
    const existing = await publicRepository.findReservationByIdempotencyKey(
      restaurantId,
      idempotencyKey,
    );
    if (existing) {
      if (
        existing.idempotencyFingerprint &&
        existing.idempotencyFingerprint !== idempotencyFingerprint
      ) {
        throw new AppError(
          409,
          'Cette clé d’idempotence a déjà été utilisée avec des informations de réservation différentes.',
        );
      }
      const existingId = String(existing.id);
      const existingToken = String(existing.depositPaymentToken || '');
      return {
        ok: true,
        deduplicated: true,
        requiresPayment: String(existing.depositStatus || 'PENDING') !== 'PAID',
        simulated: existingToken.startsWith('pay_sim_'),
        checkoutUrl: String(existing.depositCheckoutUrl || '') || null,
        paymentToken: existingToken,
        reservationToken: createReservationTrackingToken(existingId, restaurantId),
        reservation: existing,
        restaurant: restaurantMeta,
      };
    }
  }

  const restoMode: 'TEST' | 'LIVE' =
    resto.payment_mode === 'LIVE' ? 'LIVE' : 'TEST';
  const requiresExternalGateway =
    restoMode === 'LIVE' || !isPaymentSimulationAllowed();
  if (requiresExternalGateway) {
    const platformCreds = await resolvePaymentPlatformCredentials();
    const hasCreds = Boolean(
      (String(resto.payment_secret_key || '').trim() ||
        platformCreds.secretKey) &&
        (String(resto.payment_webhook_secret || '').trim() ||
          String(resto.payment_public_key || '').trim() ||
          platformCreds.webhookSecret ||
          platformCreds.publicKey),
    );
    if (!hasCreds) {
      throw new AppError(
        502,
        'Passerelle de paiement non configurée : paiement en ligne impossible sans confirmation serveur réelle.',
      );
    }
  }

  const reservationId = generateId('res');
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const checkoutInit = await createUniversalReservationCheckout({
    reservationId,
    restaurantId,
    restaurantName: String(resto.name),
    customerName,
    partySize,
    amountXof: requiredDepositXof,
    paymentMethod,
    baseUrl: cleanBase,
    returnUrl: `${cleanBase}/?reservation_id=${encodeURIComponent(reservationId)}&payment_status=return`,
    cancelUrl: `${cleanBase}/?reservation_id=${encodeURIComponent(reservationId)}&payment_status=cancel`,
    preferredMode: restoMode,
    restaurantCredentials: {
      provider: String(resto.payment_provider || ''),
      gatewayUrl: String(resto.payment_gateway_url || ''),
      publicKey: String(resto.payment_public_key || ''),
      secretKey: String(resto.payment_secret_key || ''),
      webhookSecret: String(resto.payment_webhook_secret || ''),
    },
  });

  const now = new Date().toISOString();
  const created = await withTransaction(async (trx) => {
    const resRecord = await publicRepository.insertPendingDepositReservation(
      {
        reservationId,
        restaurantId,
        restaurantName: String(resto.name),
        customerName,
        customerPhone: customerPhoneRaw,
        customerEmail,
        partySize,
        reservedAt: reservedDate.toISOString(),
        notes,
        depositRequiredXof: requiredDepositXof,
        depositPaymentMethod: paymentMethod,
        paymentToken: checkoutInit.paymentToken,
        checkoutUrl: checkoutInit.checkoutUrl,
        idempotencyKey,
        idempotencyFingerprint,
        now,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: null,
      actorEmail: customerEmail,
      actorRole: 'GUEST_RESERVATION',
      restaurantId,
      action: 'PUBLIC_RESERVATION_CHECKOUT_INITIATED',
      targetType: 'RESERVATION',
      targetId: reservationId,
      details: `${customerName} (${partySize} pers.) · Acompte attendu ${requiredDepositXof} FCFA via ${paymentMethod}`,
    });

    return resRecord;
  });

  return {
    ok: true,
    deduplicated: false,
    requiresPayment: true,
    simulated: checkoutInit.simulated,
    checkoutUrl: checkoutInit.checkoutUrl,
    paymentToken: checkoutInit.paymentToken,
    reservationToken: createReservationTrackingToken(reservationId, restaurantId),
    reservation: created,
    restaurant: restaurantMeta,
  };
}

export async function confirmPublicReservationDeposit(
  reservationId: string,
  trackingToken: string,
) {
  const verified = verifyReservationTrackingToken(trackingToken);
  if (!verified || verified.reservationId !== reservationId) {
    throw new AppError(401, 'Jeton de suivi de réservation invalide ou expiré.');
  }

  const row = await publicRepository.findReservationByIdOrToken({ reservationId });
  if (!row || String(row.restaurant_id) !== verified.restaurantId) {
    throw new AppError(404, 'Réservation introuvable.');
  }

  const resto = await publicRepository.findPublicRestaurantForReservation(
    verified.restaurantId,
  );
  if (!resto) {
    throw new AppError(404, 'Établissement introuvable.');
  }

  const restaurantMeta = {
    id: verified.restaurantId,
    name: String(resto.name),
    slug: String(resto.slug),
    logoUrl: resto.logo_url ? String(resto.logo_url) : null,
    city: String(resto.city || ''),
    address: String(resto.address || ''),
    phone: String(resto.phone || ''),
    openingHours: String(resto.opening_hours || ''),
  };

  if (String(row.deposit_status || '') === 'PAID') {
    return {
      ok: true,
      completed: true,
      alreadyPaid: true,
      status: 'PAID' as const,
      reservation: mapReservationReceiptRow(row, String(resto.name)),
      restaurant: restaurantMeta,
    };
  }

  const sessionToken = String(row.deposit_payment_token || '').trim();
  if (!sessionToken) {
    throw new AppError(409, 'Aucune transaction de paiement associée à cette réservation.');
  }

  const confirmResult = await confirmUniversalPaymentSession(sessionToken, {
    provider: String(resto.payment_provider || ''),
    gatewayUrl: String(resto.payment_gateway_url || ''),
    publicKey: String(resto.payment_public_key || ''),
    secretKey: String(resto.payment_secret_key || ''),
    webhookSecret: String(resto.payment_webhook_secret || ''),
  });
  if (confirmResult.status === 'cancelled' || confirmResult.status === 'failed') {
    const terminalStatus = confirmResult.status === 'failed' ? 'FAILED' : 'CANCELLED';
    await withTransaction(async (trx) => {
      await publicRepository.markPendingReservationDepositTerminalStatus(
        reservationId,
        verified.restaurantId,
        terminalStatus,
        trx,
      );
    });
    throw new AppError(
      402,
      confirmResult.providerMessage || 'Le paiement de l’acompte a été annulé ou refusé.',
    );
  }

  if (!confirmResult.completed) {
    return {
      ok: true,
      completed: false,
      status: 'PENDING' as const,
      providerMessage:
        confirmResult.providerMessage || 'Paiement en attente de confirmation par la passerelle.',
      reservation: mapReservationReceiptRow(row, String(resto.name)),
      restaurant: restaurantMeta,
    };
  }

  const expectedAmount = Math.max(0, Math.round(Number(row.deposit_required_xof || 0)));
  if (
    !Number.isFinite(expectedAmount) ||
    expectedAmount <= 0 ||
    confirmResult.currency !== 'XOF' ||
    confirmResult.amountXof === undefined ||
    !Number.isFinite(Number(confirmResult.amountXof)) ||
    Math.round(Number(confirmResult.amountXof)) !== expectedAmount
  ) {
    throw new AppError(400, 'Confirmation de paiement invalide : montant exact et devise XOF obligatoires.');
  }

  const now = new Date().toISOString();
  const outcome = await withTransaction(async (trx) => {
    const locked = await publicRepository.findReservationByIdOrToken(
      { reservationId },
      trx,
    );
    if (!locked) {
      throw new AppError(404, 'Réservation introuvable.');
    }
    if (String(locked.deposit_status || '') === 'PAID') {
      return {
        alreadyPaid: true,
        row: locked,
      };
    }

    const updated = await publicRepository.confirmPendingReservationDeposit(
      {
        reservationId,
        restaurantId: verified.restaurantId,
        amountXof: expectedAmount,
        paymentRef: sessionToken,
        now,
      },
      trx,
    );
    if (!updated) {
      throw new AppError(
        409,
        'Impossible de confirmer l’acompte : réservation déjà annulée ou traitée.',
      );
    }

    await recordAudit(trx, {
      actorUserId: null,
      actorEmail: String(locked.customer_email || 'guest@restomax.ci'),
      actorRole: 'GUEST_RESERVATION',
      restaurantId: verified.restaurantId,
      action: 'PUBLIC_RESERVATION_DEPOSIT_CONFIRMED',
      targetType: 'RESERVATION',
      targetId: reservationId,
      details: `Acompte confirmé (${expectedAmount} FCFA) · Réf ${sessionToken}`,
    });

    return { alreadyPaid: false, row: updated };
  });

  const mapped = mapReservationReceiptRow(outcome.row, String(resto.name));
  if (!outcome.alreadyPaid) {
    broadcastRestaurantEvent(verified.restaurantId, 'reservation:created', {
      reservation: mapped,
    });
  }

  return {
    ok: true,
    completed: true,
    alreadyPaid: outcome.alreadyPaid,
    status: 'PAID' as const,
    reservation: mapped,
    restaurant: restaurantMeta,
  };
}

export async function getPublicReservationDepositStatus(
  reservationId: string,
  trackingToken: string,
) {
  const verified = verifyReservationTrackingToken(trackingToken);
  if (!verified || verified.reservationId !== reservationId) {
    throw new AppError(401, 'Jeton de suivi de réservation invalide ou expiré.');
  }

  const row = await publicRepository.findReservationByIdOrToken({ reservationId });
  if (!row || String(row.restaurant_id) !== verified.restaurantId) {
    throw new AppError(404, 'Réservation introuvable.');
  }

  const resto = await publicRepository.findPublicRestaurantForReservation(
    verified.restaurantId,
  );
  if (!resto) {
    throw new AppError(404, 'Établissement introuvable.');
  }

  return {
    ok: true,
    reservation: mapReservationReceiptRow(row, String(resto.name)),
    restaurant: {
      id: verified.restaurantId,
      name: String(resto.name),
      slug: String(resto.slug),
      logoUrl: resto.logo_url ? String(resto.logo_url) : null,
      city: String(resto.city || ''),
      address: String(resto.address || ''),
      phone: String(resto.phone || ''),
      openingHours: String(resto.opening_hours || ''),
    },
  };
}
