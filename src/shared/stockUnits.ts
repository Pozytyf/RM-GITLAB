export type StockOutPolicy = 'ALLOW_NEGATIVE' | 'BLOCK_ON_INSUFFICIENT';

type UnitDimension = 'MASS' | 'VOLUME' | 'POULTRY';

const UNIT_CONVERSIONS: Record<
  string,
  { dimension: UnitDimension; factorToBase: number }
> = {
  // Mass base: gram (g)
  mg: { dimension: 'MASS', factorToBase: 0.001 },
  g: { dimension: 'MASS', factorToBase: 1 },
  gr: { dimension: 'MASS', factorToBase: 1 },
  gramme: { dimension: 'MASS', factorToBase: 1 },
  grammes: { dimension: 'MASS', factorToBase: 1 },
  kg: { dimension: 'MASS', factorToBase: 1000 },
  kilogramme: { dimension: 'MASS', factorToBase: 1000 },
  kilogrammes: { dimension: 'MASS', factorToBase: 1000 },

  // Volume base: millilitre (ml)
  ml: { dimension: 'VOLUME', factorToBase: 1 },
  millilitre: { dimension: 'VOLUME', factorToBase: 1 },
  millilitres: { dimension: 'VOLUME', factorToBase: 1 },
  cl: { dimension: 'VOLUME', factorToBase: 10 },
  centilitre: { dimension: 'VOLUME', factorToBase: 10 },
  centilitres: { dimension: 'VOLUME', factorToBase: 10 },
  dl: { dimension: 'VOLUME', factorToBase: 100 },
  l: { dimension: 'VOLUME', factorToBase: 1000 },
  litre: { dimension: 'VOLUME', factorToBase: 1000 },
  litres: { dimension: 'VOLUME', factorToBase: 1000 },

  // Poultry portions base: demi-poulet (1 poulet = 2 demi-poulets)
  'demi-poulet': { dimension: 'POULTRY', factorToBase: 1 },
  'demi poulet': { dimension: 'POULTRY', factorToBase: 1 },
  poulet: { dimension: 'POULTRY', factorToBase: 2 },
};

export function normalizeStockUnit(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function roundStockQty(val: number): number {
  return Math.round(val * 1000) / 1000;
}

export function areStockUnitsCompatible(
  fromUnitRaw?: string | null,
  toUnitRaw?: string | null,
): boolean {
  const from = normalizeStockUnit(fromUnitRaw);
  const to = normalizeStockUnit(toUnitRaw);
  if (!from || !to || from === to) return true;
  const fromMeta = UNIT_CONVERSIONS[from];
  const toMeta = UNIT_CONVERSIONS[to];
  if (!fromMeta || !toMeta) return false;
  return fromMeta.dimension === toMeta.dimension;
}

export function convertStockUnit(
  quantity: number,
  fromUnitRaw?: string | null,
  toUnitRaw?: string | null,
): { ok: true; quantity: number } | { ok: false; error: string } {
  const numericQty = Number(quantity);
  if (!Number.isFinite(numericQty)) {
    return { ok: false, error: 'Quantité numérique invalide.' };
  }
  const from = normalizeStockUnit(fromUnitRaw);
  const to = normalizeStockUnit(toUnitRaw);
  if (!from || !to || from === to) {
    return { ok: true, quantity: roundStockQty(numericQty) };
  }
  const fromMeta = UNIT_CONVERSIONS[from];
  const toMeta = UNIT_CONVERSIONS[to];
  if (!fromMeta || !toMeta || fromMeta.dimension !== toMeta.dimension) {
    return {
      ok: false,
      error: `Unités incompatibles (${fromUnitRaw} vs ${toUnitRaw}).`,
    };
  }
  const converted = (numericQty * fromMeta.factorToBase) / toMeta.factorToBase;
  return { ok: true, quantity: roundStockQty(converted) };
}
