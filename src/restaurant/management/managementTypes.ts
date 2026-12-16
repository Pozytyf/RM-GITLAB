import type { StructuredExpense, TreasuryAccount } from '../../types';

export type ManagementSectionKey =
  | 'dashboard'
  | 'treasury'
  | 'register'
  | 'expenses'
  | 'suppliers'
  | 'stocks'
  | 'payroll'
  | 'customers'
  | 'accounting'
  | 'reports'
  | 'controls'
  | 'settings';

export interface ManagementSectionDef {
  id: ManagementSectionKey;
  label: string;
  shortDesc: string;
}

export const MANAGEMENT_SECTIONS: ManagementSectionDef[] = [
  {
    id: 'dashboard',
    label: 'Tableau de bord',
    shortDesc: 'Synthèse unifiée des flux, marges et alertes',
  },
  {
    id: 'treasury',
    label: 'Finances et trésorerie',
    shortDesc: 'Caisses, coffre, banque, Mobile Money et virements',
  },
  {
    id: 'register',
    label: 'Caisses et encaissements',
    shortDesc: 'Sessions POS, clôtures Z et calendrier des recettes',
  },
  {
    id: 'expenses',
    label: 'Dépenses et charges',
    shortDesc: 'Charges fixes/variables reliées à la trésorerie',
  },
  {
    id: 'suppliers',
    label: 'Achats et fournisseurs',
    shortDesc: 'Répertoire fournisseurs, réceptions et règlements',
  },
  {
    id: 'stocks',
    label: 'Stocks et inventaires',
    shortDesc: 'Stocks cuisine/bar, pertes, inventaires et commandes',
  },
  {
    id: 'payroll',
    label: 'Personnel et rémunérations',
    shortDesc: 'Barèmes salariaux, pointages et paiement de la paie',
  },
  {
    id: 'customers',
    label: 'Clients, crédits et fidélité',
    shortDesc: 'Ardoises, plafonds clients, recouvrements et fidélité',
  },
  {
    id: 'accounting',
    label: 'Comptabilité et rentabilité',
    shortDesc: 'Food Cost, Prime Cost et Grand Livre SYSCOHADA',
  },
  {
    id: 'reports',
    label: 'Rapports et statistiques',
    shortDesc: 'Analyse comparative par période et exports CSV',
  },
  {
    id: 'controls',
    label: "Contrôles et journal d'audit",
    shortDesc: 'Détection d’anomalies et intégrité SHA-256 / HMAC',
  },
  {
    id: 'settings',
    label: 'Paramètres financiers',
    shortDesc: 'Règles de tolérance, TVA, paie et synchronisation',
  },
];

export const VALID_MANAGEMENT_SECTIONS = new Set<ManagementSectionKey>(
  MANAGEMENT_SECTIONS.map((s) => s.id),
);

export const PERIOD_SCOPED_SECTIONS = new Set<ManagementSectionKey>([
  'dashboard',
  'treasury',
  'expenses',
  'accounting',
  'reports',
]);

export const PAYMENT_METHOD_OPTIONS = [
  { value: 'CASH', label: 'Espèces' },
  { value: 'WAVE', label: 'Wave' },
  { value: 'ORANGE_MONEY', label: 'Orange Money' },
  { value: 'MTN_MOMO', label: 'MTN MoMo' },
  { value: 'CARD', label: 'Carte bancaire' },
  { value: 'BANK', label: 'Virement / Banque' },
] as const;

export function inferPaymentMethodFromWallet(wallet?: TreasuryAccount | null): string {
  if (!wallet) return 'CASH';
  if (wallet.accountType === 'BANK') return 'BANK';
  if (wallet.accountType === 'MOBILE_MONEY') return 'WAVE';
  return 'CASH';
}

export interface TreasuryPagination {
  limit: number;
  offset: number;
  totalCount: number;
  hasMore: boolean;
}

export interface FinanceSummaryExpenseResponse {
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
  expenses: StructuredExpense[];
  byMethod: Array<{ method: string; amountXof: number; count: number }>;
}

export function formatDateIso(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
