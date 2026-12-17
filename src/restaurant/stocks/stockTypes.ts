import type { StockSection } from '../../types';

export interface MovementRow {
  id: string;
  stockId: string;
  stockName: string;
  stockSection?: StockSection;
  stockUnit?: string;
  movementType: string;
  wasteCategory?: string;
  quantityDelta: number;
  reason: string;
  createdAt: string;
}

export type StocksTab =
  | 'commercial'
  | 'raw-materials'
  | 'control-sessions'
  | 'purchases'
  | 'movements-counts';

export interface PoDraftLine {
  stockId: string;
  quantity: number;
  unitCostXof: number;
}

export const STOCK_UNIT_GROUPS: Array<{
  label: string;
  options: Array<{ value: string; label: string }>;
}> = [
  {
    label: 'Unités & Volailles / Poissons',
    options: [
      { value: 'unité', label: 'Unité (poulet, poisson, article)' },
      { value: 'demi-poulet', label: 'Demi-poulet' },
      { value: 'pièce', label: 'Pièce' },
      { value: 'portion', label: 'Portion' },
    ],
  },
  {
    label: 'Poids (Viandes, Poissons, Vrac)',
    options: [
      { value: 'kg', label: 'Kilogramme (kg)' },
      { value: 'g', label: 'Gramme (g)' },
    ],
  },
  {
    label: 'Boissons & Liquides',
    options: [
      { value: 'bouteille', label: 'Bouteille' },
      { value: 'canette', label: 'Canette' },
      { value: 'L', label: 'Litre (L)' },
      { value: 'cl', label: 'Centilitre (cl)' },
      { value: 'ml', label: 'Millilitre (ml)' },
      { value: 'verre', label: 'Verre' },
      { value: 'fût', label: 'Fût' },
      { value: 'pack', label: 'Pack' },
      { value: 'carton', label: 'Carton' },
      { value: 'caisse', label: 'Caisse' },
    ],
  },
  {
    label: 'Ingrédients de préparation & Cuisine',
    options: [
      { value: 'boîte', label: 'Boîte' },
      { value: 'sachet', label: 'Sachet' },
      { value: 'botte', label: 'Botte' },
      { value: 'régime', label: 'Régime' },
      { value: 'plateau', label: 'Plateau' },
    ],
  },
];

export const ALL_PRESET_UNITS = new Set(
  STOCK_UNIT_GROUPS.flatMap((g) => g.options.map((o) => o.value)),
);
