import type {
  PaymentMethod,
  Plan,
  PlatformInvoice,
  PrinterSettings,
} from '../../types';

export const DEFAULT_PRINTER: PrinterSettings = {
  paperWidth: '80mm',
  connectionType: 'BROWSER',
  printerHost: '',
  printerPort: 9100,
  autoPrintReceipt: false,
  autoPrintKitchenTicket: false,
};

export interface WhatsappLogRow {
  id: string;
  recipientPhone: string;
  messageType: string;
  body: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface SubscriptionPortalData {
  currentSubscription: {
    id: string;
    planId: string;
    billingCycle: 'MONTHLY' | 'YEARLY';
    status: string;
    currentPeriodEnd: string;
    planName: string;
    planCode: string;
    priceMonthlyXof: number;
    priceYearlyXof: number;
  } | null;
  plans: Plan[];
  invoices: PlatformInvoice[];
}

export interface SubscriptionSummary {
  planName: string;
  status: string;
  priceMonthlyXof: number;
  currentPeriodEnd: string;
}

export interface PaymentGatewayKeysInput {
  paymentPublicKey: string;
  paymentSecretKey: string;
  paymentWebhookSecret: string;
}

export interface SupportTicketRow {
  id: string;
  subject: string;
  status: string;
  priority: string;
}

export interface TicketFormState {
  subject: string;
  category: string;
  priority: string;
  message: string;
}

export type BillingCycle = 'MONTHLY' | 'YEARLY';
export type SubPayMethod = Exclude<PaymentMethod, 'CASH'>;
