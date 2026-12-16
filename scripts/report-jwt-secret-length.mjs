const rawSecret = process.env.JWT_SECRET;
const configured = typeof rawSecret === 'string' ? rawSecret.trim() : '';

if (!configured) {
  console.log('[security-config] JWT_SECRET: absent in this build environment; length not measurable here.');
  process.exit(0);
}

const length = configured.length;
const trimmedWhitespace = rawSecret !== configured;
console.log(
  `[security-config] JWT_SECRET effective length: ${length} characters; minimum 64: ${length >= 64 ? 'satisfied' : 'NOT satisfied'}; surrounding whitespace trimmed by runtime: ${trimmedWhitespace ? 'yes' : 'no'}.`,
);
