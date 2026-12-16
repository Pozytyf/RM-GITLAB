export type FinanceTab = 'overview' | 'calendar' | 'b2b' | 'fne' | 'accounting' | 'z-reports';

export interface ExpenseRow {
  id: string;
  category: string;
  description: string;
  amountXof: number;
  expenseDate: string;
}

export interface FinanceData {
  summary: {
    grossSalesXof: number;
    collectedXof: number;
    refundsXof: number;
    salesRefundsXof: number;
    netSalesXof: number;
    taxCollectedXof: number;
    cogsXof: number;
    cogsEstimatedLegacyLines: number;
    expensesXof: number;
    netEstimatedMarginXof: number;
  };
  today?: {
    date: string;
    revenueXof: number;
    collectedXof: number;
    ordersCount: number;
    avgBasketXof: number;
  };
  expenses: ExpenseRow[];
  byMethod: Array<{ method: string; amountXof: number; count: number }>;
}

export interface B2bFormState {
  docType: 'PROFORMA' | 'INVOICE';
  clientName: string;
  clientCompany: string;
  clientTaxId: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  taxRatePercent: number;
  dueDate: string;
  notes: string;
}

export interface B2bLineInput {
  description: string;
  quantity: number;
  unitPriceXof: number;
}

export const EXPENSE_CATEGORY_SUGGESTIONS = [
  'Approvisionnement',
  'Électricité & Eau',
  'Gaz & Charbon',
  'Loyer & Charges',
  'Salaires & Primes',
  'Livraison & Transport',
  'Maintenance & Équipement',
  'Marketing & Communication',
  'Divers',
];

export function formatDateIso(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
