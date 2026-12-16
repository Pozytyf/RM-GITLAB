import { getActiveIntlLocale } from '../../i18n';
import type { MenuCombo, MenuItem, PaymentMethod } from '../../types';

export interface CartLine {
  key: string;
  kind: 'ITEM' | 'COMBO';
  menuItem?: MenuItem;
  combo?: MenuCombo;
  portionId?: string | null;
  portionLabel?: string | null;
  displayName: string;
  unitPriceXof: number;
  optionIds: string[];
  optionsLabel: string;
  optionsDeltaXof: number;
  quantity: number;
  notes: string;
}

export type PayMode = 'SINGLE' | 'MIXED' | 'EQUAL_SPLIT' | 'ITEMS_SPLIT';

export interface MixedPayPart {
  id: string;
  method: PaymentMethod;
  amountXof: number;
}

export interface ReceiptState {
  orderId?: string;
  orderNumber: string;
  totalXof: number;
  paidAmount: number;
  method: PaymentMethod;
  reference: string;
  offlinePending?: boolean;
  tableLabel?: string | null;
  customerName?: string;
  items?: Array<{ name: string; quantity: number; lineTotalXof?: number }>;
}

export function formatCacheTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString(getActiveIntlLocale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
