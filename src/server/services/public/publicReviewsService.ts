import { getKnex } from '../../db.ts';
import { verifyOrderTrackingToken } from '../../auth.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { consumeRateLimit } from '../../rateLimit.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import { assertRestaurantOpen } from './shared.ts';

function parseReviewRatings(body: Record<string, unknown>) {
  const parseStar = (raw: unknown): number | null => {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Math.round(Number(raw));
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw new AppError(400, 'Chaque note doit être comprise entre 1 et 5 étoiles.');
    }
    return n;
  };

  const explicitRating = parseStar(body?.rating);
  const explicitService = parseStar(body?.serviceRating);
  const explicitFood = parseStar(body?.foodRating);
  const explicitSpeed = parseStar(body?.speedRating);

  const base = explicitRating ?? explicitService;
  if (!base) {
    throw new AppError(400, 'Veuillez choisir une note entre 1 et 5 étoiles.');
  }

  const serviceRating = explicitService ?? base;
  const foodRating = explicitFood ?? base;
  const speedRating = explicitSpeed ?? base;
  const rating =
    explicitRating ??
    Math.max(1, Math.min(5, Math.round((serviceRating + foodRating + speedRating) / 3)));

  return {
    rating,
    serviceRating,
    foodRating,
    speedRating,
    waiterName: String(body?.waiterName || '').trim().slice(0, 80),
    comment: String(body?.comment || '').trim().slice(0, 600),
  };
}

async function createReviewForTrackedOrder(
  tracked: {
    order: Record<string, unknown>;
    review: Record<string, unknown> | null;
  },
  body: Record<string, unknown>,
) {
  const { order, review } = tracked;
  if (review) {
    throw new AppError(
      409,
      'Un avis a déjà été déposé pour cette commande. Merci !',
    );
  }
  const status = String(order.status);
  if (status !== 'PAID' && status !== 'SERVED') {
    throw new AppError(
      400,
      'Vous pourrez laisser votre avis dès que la commande sera servie ou réglée.',
    );
  }

  const parsed = parseReviewRatings(body);
  const customerName = String(body?.customerName || order.customer_name || 'Client')
    .trim()
    .slice(0, 80);

  const ordRow = (await getKnex()('orders')
    .select('restaurant_id')
    .where('id', String(order.id))
    .first()) as { restaurant_id: string } | undefined;
  if (!ordRow) {
    throw new AppError(404, 'Commande introuvable.');
  }

  const orderType = String(order.order_type || 'QR_TABLE');
  const channel =
    orderType === 'CLICK_COLLECT' || orderType === 'DELIVERY'
      ? 'STOREFRONT_ORDER'
      : 'QR_ORDER';

  const created = await publicRepository.insertCustomerReview({
    restaurantId: ordRow.restaurant_id,
    orderId: String(order.id),
    orderNumber: String(order.order_number),
    tableLabel: String(order.table_label || orderType || ''),
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel,
    comment: parsed.comment,
  });

  broadcastRestaurantEvent(ordRow.restaurant_id, 'review:created', {
    review: created,
  });
  return { review: created };
}

export async function submitQrReview(
  token: string,
  orderId: string,
  body: Record<string, unknown>,
  trackingToken = '',
) {
  const tracked = await publicRepository.findTrackedQrOrder(token, orderId);
  if (!tracked) {
    throw new AppError(404, 'Commande introuvable pour cette table.');
  }
  const rawTrackingToken = String(
    trackingToken || body?.token || body?.trackingToken || '',
  ).trim();
  const verified = rawTrackingToken
    ? verifyOrderTrackingToken(rawTrackingToken)
    : null;
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(tracked.order.restaurant_id)
  ) {
    throw new AppError(403, 'Jeton de suivi de commande requis ou invalide.');
  }
  return createReviewForTrackedOrder(tracked, body);
}

export async function submitStorefrontReview(
  slug: string,
  orderId: string,
  body: Record<string, unknown>,
) {
  const tracked = await publicRepository.findTrackedStorefrontOrder(slug, orderId);
  if (!tracked) {
    throw new AppError(404, 'Commande introuvable.');
  }
  const verified = verifyOrderTrackingToken(String(body?.token || ''));
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(tracked.order.restaurant_id)
  ) {
    throw new AppError(404, 'Commande introuvable.');
  }
  return createReviewForTrackedOrder(tracked, body);
}

export async function submitQrServiceRating(
  token: string,
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const rateKey = `pub_qr_rating:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    5,
    60_000,
    'Trop d’évaluations envoyées en peu de temps. Veuillez patienter un instant.',
  );

  const qrRow = await publicRepository.findQrContextByToken(token);
  if (!qrRow) {
    throw new AppError(404, 'QR code introuvable ou invalide.');
  }
  if (qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'Ce QR code a été révoqué.');
  }
  assertRestaurantOpen(qrRow);
  if (!qrRow.table_id) {
    throw new AppError(409, 'QR code non encore affecté à une table.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client salle').trim().slice(0, 80) || 'Client salle';
  const restaurantId = String(qrRow.restaurant_id);

  const created = await publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel: String(qrRow.table_label || ''),
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'QR_SERVICE',
    comment: parsed.comment,
  });

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await publicRepository.findPublicRatingStats(restaurantId),
  };
}

export async function submitStorefrontServiceRating(
  slug: string,
  body: Record<string, unknown>,
) {
  const resto = await publicRepository.findStorefrontBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Vitrine restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (!resto.storefront_enabled) {
    throw new AppError(403, 'Vitrine en ligne désactivée.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client en ligne').trim().slice(0, 80) ||
    'Client en ligne';
  const restaurantId = String(resto.id);

  const created = await publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel: 'En ligne',
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'STOREFRONT_SERVICE',
    comment: parsed.comment,
  });

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await publicRepository.findPublicRatingStats(restaurantId),
  };
}

export async function getPublicReviewsContext(slug: string) {
  const resto = await publicRepository.findActiveRestaurantBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  if (
    resto.deleted_at ||
    resto.status === 'SUSPENDED' ||
    resto.status === 'DELETED'
  ) {
    throw new AppError(403, 'Cet établissement n’est pas disponible.');
  }
  const restaurantId = String(resto.id);
  return {
    restaurant: {
      id: restaurantId,
      name: String(resto.name),
      slug: String(resto.slug),
      city: String(resto.city || ''),
      address: String(resto.address || ''),
      openingHours: String(resto.opening_hours || ''),
    },
    ratingSummary: await publicRepository.findPublicRatingStats(restaurantId),
    waiters: await publicRepository.findServiceWaiterNames(restaurantId),
    recentReviews: await publicRepository.findPublicRecentReviews(restaurantId, 30),
  };
}

export async function submitPublicServiceRatingBySlug(
  slug: string,
  body: Record<string, unknown>,
) {
  const resto = await publicRepository.findActiveRestaurantBySlug(slug);
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  if (
    resto.deleted_at ||
    resto.status === 'SUSPENDED' ||
    resto.status === 'DELETED'
  ) {
    throw new AppError(403, 'Cet établissement n’est pas disponible.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client').trim().slice(0, 80) || 'Client';
  const tableLabel =
    String(body?.tableLabel || 'Salle / Lien public').trim().slice(0, 40) ||
    'Salle / Lien public';
  const restaurantId = String(resto.id);

  const created = await publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel,
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'PUBLIC_LINK',
    comment: parsed.comment,
  });

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await publicRepository.findPublicRatingStats(restaurantId),
    recentReviews: await publicRepository.findPublicRecentReviews(restaurantId, 30),
  };
}
