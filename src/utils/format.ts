import i18n, { getActiveIntlLocale } from '../i18n';
export { getActiveIntlLocale };

export function formatFcfa(amount: number | null | undefined): string {
  const safe = Number.isFinite(Number(amount)) ? Math.round(Number(amount)) : 0;
  return `${new Intl.NumberFormat(getActiveIntlLocale()).format(safe)} FCFA`;
}

export function formatNumber(amount: number | null | undefined): string {
  const safe = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return new Intl.NumberFormat(getActiveIntlLocale()).format(safe);
}

export function formatDateTimeFr(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(getActiveIntlLocale(), {
    timeZone: 'Africa/Abidjan',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTimeFr(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(getActiveIntlLocale(), {
    timeZone: 'Africa/Abidjan',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateFr(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(getActiveIntlLocale(), {
    timeZone: 'Africa/Abidjan',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super-admin',
  OWNER: 'Propriétaire',
  MANAGER: 'Manager',
  CASHIER: 'Caissier',
  WAITER: 'Serveur',
  KITCHEN_BAR: 'Cuisine / Bar',
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: 'En attente',
  PREPARING: 'En préparation',
  IN_PREPARATION: 'En préparation',
  READY: 'Prête',
  SERVED: 'Servie',
  PAID: 'Encaissée',
  CANCELLED: 'Annulée',
};

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Commande reçue',
  PREPARING: 'En préparation',
  IN_PREPARATION: 'En préparation',
  READY: 'En cours de livraison',
  SERVED: 'Livrée à table',
  PAID: 'Livrée & encaissée',
  CANCELLED: 'Annulée',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'Espèces',
  ORANGE_MONEY: 'Orange Money',
  MTN_MOMO: 'MTN MoMo',
  WAVE: 'Wave',
  CARD: 'Carte bancaire',
  BANK: 'Virement / Banque',
  TRANSFER: 'Virement bancaire',
};

export function getRoleLabel(role: string): string {
  return i18n.t(`common.roles.${role}`, {
    defaultValue: ROLE_LABELS[role] || role,
  });
}

export function getOrderStatusLabel(status: string): string {
  return i18n.t(`common.orderStatus.${status}`, {
    defaultValue: ORDER_STATUS_LABELS[status] || status,
  });
}

export function getDeliveryStatusLabel(status: string): string {
  return i18n.t(`common.deliveryStatus.${status}`, {
    defaultValue: DELIVERY_STATUS_LABELS[status] || status,
  });
}

export function getPaymentMethodLabel(method: string): string {
  return i18n.t(`common.paymentMethods.${method}`, {
    defaultValue: PAYMENT_METHOD_LABELS[method] || method,
  });
}

export function normalizeSearchText(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function preventDecimalKeyDown(
  e: { key: string; preventDefault: () => void },
  allowNegative = false,
): void {
  const blocked = allowNegative ? ['.', ',', 'e', 'E', '+'] : ['.', ',', 'e', 'E', '+', '-'];
  if (blocked.includes(e.key)) {
    e.preventDefault();
  }
}

export function parseIntInput(
  raw: string,
  fallback = 0,
  min = 0,
  max?: number,
): number {
  const trimmed = raw.trim();
  if (!trimmed) return Math.max(min, fallback);
  const parsed = Number(trimmed.replace(/[^\d]/g, ''));
  const base = Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
  const floored = Math.max(min, base);
  return max !== undefined ? Math.min(max, floored) : floored;
}

export function parseSignedIntInput(raw: string, fallback = 0): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') return fallback;
  const negative = trimmed.startsWith('-');
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return fallback;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed)) return fallback;
  return negative ? -Math.trunc(parsed) : Math.trunc(parsed);
}

export function sanitizeDigitsOnly(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

export function parseDecimalInput(
  raw: string,
  fallback = 0,
  min = 0,
  max?: number,
): number {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return Math.max(min, fallback);
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return Math.max(min, fallback);
  const rounded = Math.round(parsed * 1000) / 1000;
  const floored = Math.max(min, rounded);
  return max !== undefined ? Math.min(max, floored) : floored;
}

export function sanitizeDecimalInputText(raw: string): string {
  const cleaned = raw.replace(',', '.').replace(/[^\d.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 1) return cleaned;
  return `${parts[0]}.${parts.slice(1).join('').slice(0, 3)}`;
}
