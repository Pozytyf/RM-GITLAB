export const DEFAULT_RAW_BULK_CATEGORIES = [
  'Volailles & Viandes',
  'Poissons & Fruits de mer',
  'Riz, Céréales & Féculents',
  'Légumes & Produits frais',
  'Huiles, Sauces & Condiments',
  'Produits laitiers & Œufs',
  'Épicerie & Secs',
  'Autres réserves brutes',
] as const;

export function normalizeRawCategoryName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 80);
}
