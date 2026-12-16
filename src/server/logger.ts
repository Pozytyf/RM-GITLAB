const SENSITIVE_KEY_RE =
  /^(password|passwordHash|pin|pinCode|pinHash|secret|jwtSecret|token|accessToken|refreshToken|trackingToken|authorization|cookie|privateKey|paymentSecretKey|paymentWebhookSecret|paymentPublicKey|smtpPass|whatsappAccessToken|serviceRoleKey)$/i;

const SENSITIVE_SUBSTRING_RE =
  /(password|secret|private[_-]?key|access[_-]?token|api[_-]?key|service[_-]?role|authorization|cookie|smtp[_-]?pass)/i;

function maskStringValue(val: string): string {
  if (/^Bearer\s+\S+/i.test(val)) {
    return 'Bearer [REDACTED]';
  }
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(val.trim())) {
    return '[REDACTED_JWT]';
  }
  return val;
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return maskStringValue(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskStringValue(value.message),
      ...(process.env.NODE_ENV !== 'production' && value.stack
        ? { stack: value.stack.split('\n').slice(0, 6).join('\n') }
        : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key) || SENSITIVE_SUBSTRING_RE.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

function shouldLog(level: Exclude<LogLevel, 'silent'>): boolean {
  const configured = (
    process.env.LOG_LEVEL ||
    (process.env.NODE_ENV === 'test' ? 'error' : 'info')
  ).toLowerCase() as LogLevel;
  if (configured === 'silent') return false;
  const rank: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 100,
  };
  return (rank[level] ?? 20) >= (rank[configured] ?? 20);
}

export function logStructured(
  level: Exclude<LogLevel, 'silent'>,
  event: string,
  meta?: Record<string, unknown>,
): void {
  if (!shouldLog(level)) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: 'restomax-api',
    event,
    ...(meta ? (redactSensitiveData(meta) as Record<string, unknown>) : {}),
  };
  const serialized = JSON.stringify(entry);
  if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}
