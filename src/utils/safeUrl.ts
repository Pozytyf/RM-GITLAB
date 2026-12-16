const SAFE_RASTER_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i;

export interface SafeUrlOptions {
  allowHttp?: boolean;
  allowRelative?: boolean;
  allowDataImage?: boolean;
  allowBlob?: boolean;
}

export function sanitizeSafeUrl(
  rawUrl: string | null | undefined,
  options: SafeUrlOptions = {},
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject ASCII control characters & whitespace injection vectors.
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  if (options.allowRelative && /^\/(?!\/)[^\s"'<>\\]*$/.test(trimmed)) {
    return trimmed;
  }

  if (options.allowDataImage && SAFE_RASTER_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }

  if (options.allowBlob && /^blob:https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  const proto = parsed.protocol.toLowerCase();
  if (proto === 'https:') {
    return parsed.toString();
  }
  if (options.allowHttp && proto === 'http:') {
    return parsed.toString();
  }

  return null;
}

export function sanitizeExternalHref(
  rawUrl: string | null | undefined,
): string | null {
  return sanitizeSafeUrl(rawUrl, { allowHttp: false, allowRelative: false });
}

export function sanitizeImageSrc(
  rawUrl: string | null | undefined,
): string | null {
  return sanitizeSafeUrl(rawUrl, {
    allowHttp: true,
    allowRelative: true,
    allowDataImage: true,
    allowBlob: true,
  });
}
