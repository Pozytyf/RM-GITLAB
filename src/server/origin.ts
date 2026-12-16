export interface OriginCheckRequestLike {
  headers: Record<string, string | string[] | undefined>;
  secure?: boolean;
  socket?: { encrypted?: boolean } | object | null;
}

function normalizeHostEntry(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!cleaned || !/^[a-z0-9.-]+(:\d{1,5})?$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function getFirstHeaderValue(
  value: string | string[] | undefined,
): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return '';
  return raw.split(',')[0].trim();
}

export function getTrustedOriginHosts(req: OriginCheckRequestLike): Set<string> {
  const hosts = new Set<string>();

  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl) {
    try {
      const parsed = new URL(configuredAppUrl);
      if (parsed.host) {
        hosts.add(parsed.host.toLowerCase());
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }

  if (process.env.VERCEL) {
    for (const candidate of [
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
      process.env.VERCEL_URL,
    ]) {
      if (candidate) {
        const host = normalizeHostEntry(candidate);
        if (host) hosts.add(host);
      }
    }
  }

  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    const railwayHost = normalizeHostEntry(process.env.RAILWAY_PUBLIC_DOMAIN);
    if (railwayHost) hosts.add(railwayHost);
  }

  // Only trust the direct Host header on the socket/proxy hop, never X-Forwarded-Host.
  const directHost = normalizeHostEntry(getFirstHeaderValue(req.headers.host));
  if (directHost) {
    hosts.add(directHost);
  }

  return hosts;
}

export function isRequestHttps(req: OriginCheckRequestLike): boolean {
  if (req.secure) return true;
  const proto = getFirstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase();
  if (proto === 'https') return true;
  return Boolean(
    req.socket &&
      'encrypted' in req.socket &&
      (req.socket as { encrypted?: boolean }).encrypted,
  );
}

export function evaluateTrustedOrigin(
  rawOrigin: string | undefined,
  req: OriginCheckRequestLike,
): { ok: true } | { ok: false; reason: 'missing' | 'invalid' | 'untrusted' } {
  if (!rawOrigin || !rawOrigin.trim()) {
    return { ok: false, reason: 'missing' };
  }
  const origin = rawOrigin.trim();
  if (origin === 'null') {
    return { ok: false, reason: 'invalid' };
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'untrusted' };
  }

  if (isRequestHttps(req) && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'untrusted' };
  }

  const trustedHosts = getTrustedOriginHosts(req);
  if (!trustedHosts.size || !trustedHosts.has(parsed.host.toLowerCase())) {
    return { ok: false, reason: 'untrusted' };
  }

  return { ok: true };
}
