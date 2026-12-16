import type { MenuCombo, MenuItem, PaymentMethod } from '../../types';

export type MobileTab = 'tables' | 'order' | 'alerts' | 'pay';

export interface MobileCartLine {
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

export interface LastReceiptState {
  orderNumber: string;
  tableLabel?: string | null;
  customerName: string;
  totalXof: number;
  paidAmount: number;
  method: PaymentMethod;
  reference: string;
  items: Array<{ name: string; quantity: number; lineTotalXof: number }>;
}

export const SOUND_KEY = 'restomax_waiter_mobile_sound_v1';

export function playWaiterChime(kind: 'order' | 'call') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = kind === 'order' ? [659.25, 880, 1174.66] : [784, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.09;
      osc.type = kind === 'order' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.09, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.28);
    });
  } catch {
    // Ignore autoplay restriction
  }
}

export const PAYMENT_METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Espèces' },
  { id: 'WAVE', label: 'Wave' },
  { id: 'ORANGE_MONEY', label: 'Orange Money' },
  { id: 'MTN_MOMO', label: 'MTN MoMo' },
  { id: 'CARD', label: 'Carte' },
];
