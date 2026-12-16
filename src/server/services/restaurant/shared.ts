import { AppError } from '../errors.ts';

export function assertTenantId(rid: string): void {
  if (!rid || typeof rid !== 'string' || rid.trim().length === 0) {
    throw new AppError(400, 'Contexte restaurant requis.');
  }
}

export function parseDateFilter(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new AppError(400, 'Format de date invalide (attendu YYYY-MM-DD).');
  }
  return trimmed;
}

export function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  const safe = /^[\s\u0000-\u001F]*[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}
