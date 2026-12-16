export interface RouteQuoteRestaurantInput {
  id: string;
  name: string;
  address: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  deliveryBaseFeeXof: number;
  deliveryPerKmXof: number;
  deliveryMaxKm: number;
}

export interface RouteQuoteCustomerInput {
  address?: string;
  lat?: number | null;
  lng?: number | null;
  placeId?: string;
  fallbackZoneFeeXof?: number | null;
}

export interface DeliveryQuoteComputation {
  distanceKm: number | null;
  durationMinutes: number | null;
  deliveryFeeXof: number;
  baseFeeXof: number;
  perKmFeeXof: number;
  maxKm: number;
  outOfRange: boolean;
  provider: 'GOOGLE_ROUTES' | 'HAVERSINE_FALLBACK' | 'ZONE_FALLBACK';
  resolvedAddress: string;
  resolvedLat: number | null;
  resolvedLng: number | null;
  restaurantLat: number | null;
  restaurantLng: number | null;
  quotaExceeded: boolean;
}

const GMP_SOLUTION_ID = 'gmp_git_agentskills_v1';

export function getGoogleMapsApiKey(): string {
  return String(process.env.GOOGLE_MAPS_SERVER_API_KEY || '').trim();
}

export function roundDeliveryFeeXof(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount / 50) * 50;
}

export function calculateDynamicDeliveryFee(params: {
  distanceKm: number;
  baseFeeXof: number;
  perKmFeeXof: number;
}): number {
  const base = Math.max(0, Number(params.baseFeeXof) || 0);
  const perKm = Math.max(0, Number(params.perKmFeeXof) || 0);
  const km = Math.max(0, Number(params.distanceKm) || 0);
  return roundDeliveryFeeXof(base + km * perKm);
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function isFiniteCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function isQuotaError(httpStatus: number, body: Record<string, unknown> | null): boolean {
  if (httpStatus === 429) return true;
  const topStatus = String(body?.status || '').toUpperCase();
  const errObj = body?.error as Record<string, unknown> | undefined;
  const errStatus = String(errObj?.status || '').toUpperCase();
  return (
    topStatus === 'OVER_QUERY_LIMIT' ||
    topStatus === 'RESOURCE_EXHAUSTED' ||
    errStatus === 'RESOURCE_EXHAUSTED'
  );
}

interface ForwardGeocodeResult {
  lat: number;
  lng: number;
  placeId: string;
  formattedAddress: string;
}

export async function forwardGeocodeAddressServer(
  address: string,
  apiKey: string,
): Promise<{
  location: ForwardGeocodeResult | null;
  quotaExceeded: boolean;
}> {
  const trimmed = address.trim();
  if (!trimmed || !apiKey) {
    return { location: null, quotaExceeded: false };
  }

  try {
    const url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(
      trimmed,
    )}?regionCode=ci&languageCode=fr`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.location,results.formattedAddress',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      signal: AbortSignal.timeout(5000),
    });

    const payload = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (isQuotaError(response.status, payload)) {
      return { location: null, quotaExceeded: true };
    }
    if (!response.ok || !payload) {
      return { location: null, quotaExceeded: false };
    }

    const results = Array.isArray(payload.results)
      ? (payload.results as Array<Record<string, unknown>>)
      : [];
    const first = results[0];
    const loc = first?.location as Record<string, unknown> | undefined;
    const lat = Number(loc?.latitude);
    const lng = Number(loc?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { location: null, quotaExceeded: false };
    }

    return {
      location: {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        placeId: String(first?.placeId || '').slice(0, 200),
        formattedAddress: String(first?.formattedAddress || trimmed).slice(0, 300),
      },
      quotaExceeded: false,
    };
  } catch {
    return { location: null, quotaExceeded: false };
  }
}

type RoutesWaypoint =
  | { location: { latLng: { latitude: number; longitude: number } } }
  | { placeId: string }
  | { address: string };

async function callGoogleComputeRoutes(params: {
  origin: RoutesWaypoint;
  destination: RoutesWaypoint;
  apiKey: string;
}): Promise<{
  distanceKm: number | null;
  durationMinutes: number | null;
  quotaExceeded: boolean;
}> {
  try {
    const response = await fetch(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': params.apiKey,
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
          'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        },
        body: JSON.stringify({
          origin: params.origin,
          destination: params.destination,
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          units: 'METRIC',
          languageCode: 'fr',
          regionCode: 'ci',
        }),
        signal: AbortSignal.timeout(5000),
      },
    );

    const payload = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;

    if (isQuotaError(response.status, payload)) {
      return { distanceKm: null, durationMinutes: null, quotaExceeded: true };
    }
    if (!response.ok || !payload) {
      return { distanceKm: null, durationMinutes: null, quotaExceeded: false };
    }

    const routes = Array.isArray(payload.routes)
      ? (payload.routes as Array<Record<string, unknown>>)
      : [];
    const route = routes[0];
    if (!route) {
      return { distanceKm: null, durationMinutes: null, quotaExceeded: false };
    }

    const distanceMeters = Number(route.distanceMeters);
    if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
      return { distanceKm: null, durationMinutes: null, quotaExceeded: false };
    }

    const distanceKm = Number((distanceMeters / 1000).toFixed(1));
    const rawDuration = String(route.duration || '');
    const durationSec = Number.parseInt(rawDuration.replace(/s$/i, ''), 10);
    const durationMinutes =
      Number.isFinite(durationSec) && durationSec > 0
        ? Math.max(1, Math.round(durationSec / 60))
        : Math.max(3, Math.round(distanceKm * 2.5));

    return { distanceKm, durationMinutes, quotaExceeded: false };
  } catch {
    return { distanceKm: null, durationMinutes: null, quotaExceeded: false };
  }
}

export async function computeDeliveryRouteQuote(
  restaurant: RouteQuoteRestaurantInput,
  customer: RouteQuoteCustomerInput,
): Promise<DeliveryQuoteComputation> {
  const baseFeeXof = Math.max(0, Math.round(Number(restaurant.deliveryBaseFeeXof ?? 1000)));
  const perKmFeeXof = Math.max(0, Math.round(Number(restaurant.deliveryPerKmXof ?? 300)));
  const maxKm = Math.max(0, Number(restaurant.deliveryMaxKm ?? 25));

  const apiKey = getGoogleMapsApiKey();
  let quotaExceeded = false;

  let originLat = isFiniteCoord(restaurant.latitude, restaurant.longitude)
    ? Number(restaurant.latitude.toFixed(6))
    : null;
  let originLng = isFiniteCoord(restaurant.latitude, restaurant.longitude)
    ? Number(restaurant.longitude.toFixed(6))
    : null;

  let destLat = isFiniteCoord(customer.lat, customer.lng)
    ? Number((customer.lat as number).toFixed(6))
    : null;
  let destLng = isFiniteCoord(customer.lat, customer.lng)
    ? Number((customer.lng as number).toFixed(6))
    : null;

  const rawAddress = String(customer.address || '').trim().slice(0, 300);
  let resolvedAddress = rawAddress;
  const cleanPlaceId = String(customer.placeId || '').trim().slice(0, 200);

  if (apiKey && (originLat === null || originLng === null)) {
    const restoQuery = [restaurant.address, restaurant.city, "Côte d'Ivoire"]
      .filter((s) => s && s.trim().length > 0)
      .join(', ');
    const geo = await forwardGeocodeAddressServer(restoQuery, apiKey);
    if (geo.quotaExceeded) quotaExceeded = true;
    if (geo.location) {
      originLat = geo.location.lat;
      originLng = geo.location.lng;
    }
  }

  if (apiKey && !quotaExceeded && (destLat === null || destLng === null) && rawAddress.length >= 3) {
    const hasCountryOrCity =
      rawAddress.toLowerCase().includes('abidjan') ||
      rawAddress.toLowerCase().includes('bassam') ||
      rawAddress.toLowerCase().includes('ivoire');
    const query =
      hasCountryOrCity || !restaurant.city
        ? rawAddress
        : `${rawAddress}, ${restaurant.city}, Côte d'Ivoire`;
    const geo = await forwardGeocodeAddressServer(query, apiKey);
    if (geo.quotaExceeded) quotaExceeded = true;
    if (geo.location) {
      destLat = geo.location.lat;
      destLng = geo.location.lng;
      if (!resolvedAddress) {
        resolvedAddress = geo.location.formattedAddress;
      }
    }
  }

  const originWaypoint: RoutesWaypoint | null =
    originLat !== null && originLng !== null
      ? { location: { latLng: { latitude: originLat, longitude: originLng } } }
      : restaurant.address || restaurant.city
        ? {
            address: [restaurant.address, restaurant.city, "Côte d'Ivoire"]
              .filter(Boolean)
              .join(', '),
          }
        : null;

  const destWaypoint: RoutesWaypoint | null =
    destLat !== null && destLng !== null
      ? { location: { latLng: { latitude: destLat, longitude: destLng } } }
      : cleanPlaceId
        ? { placeId: cleanPlaceId }
        : rawAddress.length >= 3
          ? { address: rawAddress }
          : null;

  if (apiKey && !quotaExceeded && originWaypoint && destWaypoint) {
    const gRoute = await callGoogleComputeRoutes({
      origin: originWaypoint,
      destination: destWaypoint,
      apiKey,
    });
    if (gRoute.quotaExceeded) quotaExceeded = true;
    if (gRoute.distanceKm !== null) {
      const deliveryFeeXof = calculateDynamicDeliveryFee({
        distanceKm: gRoute.distanceKm,
        baseFeeXof,
        perKmFeeXof,
      });
      return {
        distanceKm: gRoute.distanceKm,
        durationMinutes: gRoute.durationMinutes,
        deliveryFeeXof,
        baseFeeXof,
        perKmFeeXof,
        maxKm,
        outOfRange: maxKm > 0 && gRoute.distanceKm > maxKm,
        provider: 'GOOGLE_ROUTES',
        resolvedAddress,
        resolvedLat: destLat,
        resolvedLng: destLng,
        restaurantLat: originLat,
        restaurantLng: originLng,
        quotaExceeded,
      };
    }
  }

  if (originLat !== null && originLng !== null && destLat !== null && destLng !== null) {
    const rawKm = haversineKm(originLat, originLng, destLat, destLng);
    const roadKm =
      rawKm < 0.05 ? 0.1 : Number((rawKm * 1.25).toFixed(1));
    const durationMinutes = Math.max(5, Math.round(roadKm * 3));
    const deliveryFeeXof = calculateDynamicDeliveryFee({
      distanceKm: roadKm,
      baseFeeXof,
      perKmFeeXof,
    });
    return {
      distanceKm: roadKm,
      durationMinutes,
      deliveryFeeXof,
      baseFeeXof,
      perKmFeeXof,
      maxKm,
      outOfRange: maxKm > 0 && roadKm > maxKm,
      provider: 'HAVERSINE_FALLBACK',
      resolvedAddress,
      resolvedLat: destLat,
      resolvedLng: destLng,
      restaurantLat: originLat,
      restaurantLng: originLng,
      quotaExceeded,
    };
  }

  const fallbackFee =
    typeof customer.fallbackZoneFeeXof === 'number' &&
    Number.isFinite(customer.fallbackZoneFeeXof)
      ? Math.max(0, Math.round(customer.fallbackZoneFeeXof))
      : baseFeeXof;

  return {
    distanceKm: null,
    durationMinutes: null,
    deliveryFeeXof: fallbackFee,
    baseFeeXof,
    perKmFeeXof,
    maxKm,
    outOfRange: false,
    provider: 'ZONE_FALLBACK',
    resolvedAddress,
    resolvedLat: destLat,
    resolvedLng: destLng,
    restaurantLat: originLat,
    restaurantLng: originLng,
    quotaExceeded,
  };
}
