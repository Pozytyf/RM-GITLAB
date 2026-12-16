let inMemoryAuthToken: string | null = null;

export function getStoredToken(): string | null {
  return inMemoryAuthToken;
}

export function setStoredToken(token: string | null): void {
  inMemoryAuthToken = token && token.trim() ? token.trim() : null;
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isConnectivityError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof ApiError) {
    return (
      err.status === 0 ||
      err.status === 502 ||
      err.status === 503 ||
      err.status === 504
    );
  }
  return err instanceof TypeError;
}

export const CSRF_COOKIE_NAME = 'restomax_csrf';

export function getCsrfCookieToken(): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === CSRF_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const method = String(options.method || 'GET').toUpperCase();
  const isMutating =
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH' ||
    method === 'DELETE';

  const buildHeaders = (csrfOverride?: string | null): Headers => {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && options.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (isMutating) {
      const csrfToken = csrfOverride ?? getCsrfCookieToken();
      if (csrfToken && !headers.has('X-CSRF-Token')) {
        headers.set('X-CSRF-Token', csrfToken);
      }
    }
    return headers;
  };

  const hadCsrfBefore = isMutating ? Boolean(getCsrfCookieToken()) : true;

  let response = await fetch(path, {
    ...options,
    headers: buildHeaders(),
    credentials: 'include',
  });

  if (response.status === 403 && isMutating && !hadCsrfBefore) {
    const bootstrappedCsrf = getCsrfCookieToken();
    if (bootstrappedCsrf) {
      response = await fetch(path, {
        ...options,
        headers: buildHeaders(bootstrappedCsrf),
        credentials: 'include',
      });
    }
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    let errorMsg = `Erreur serveur (${response.status})`;
    if (contentType.includes('application/json')) {
      const errJson = await response.json().catch(() => null);
      if (errJson && typeof errJson.error === 'string') {
        errorMsg = errJson.error;
      }
    }
    throw new ApiError(errorMsg, response.status);
  }

  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}
