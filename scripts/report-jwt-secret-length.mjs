const rawSecret = process.env.JWT_SECRET;
const configured = typeof rawSecret === 'string' ? rawSecret.trim() : '';

if (!configured) {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT) {
    console.error('[security-config] JWT_SECRET is required in production-like builds.');
    process.exit(1);
  }
  console.log('[security-config] JWT_SECRET absent in this non-production build environment.');
  process.exit(0);
}

const length = configured.length;
const trimmedWhitespace = rawSecret !== configured;
console.log(
  `[security-config] JWT_SECRET effective length: ${length} characters; minimum 64: ${length >= 64 ? 'satisfied' : 'NOT satisfied'}; surrounding whitespace trimmed by runtime: ${trimmedWhitespace ? 'yes' : 'no'}.`,
);
if (length < 64 && (process.env.NODE_ENV === 'production' || process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT)) {
  process.exit(1);
}
