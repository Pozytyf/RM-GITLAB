import React from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, X } from 'lucide-react';
import { formatFcfa } from '../../utils/format';
import { areStockUnitsCompatible } from '../../shared/stockUnits';
import type { MenuCategory, MenuItem, StockItem } from '../../types';

export interface DraftRecipeLine {
  stockId: string;
  stockName: string;
  unit: string;
  recipeUnit: string;
  quantityPerUnit: number;
  isOptional: boolean;
  manualTracking: boolean;
  unitCostXof: number;
  currentStockQty: number;
}

const RECIPE_UNIT_OPTIONS = [
  'unité',
  'demi-poulet',
  'poulet',
  'kg',
  'g',
  'L',
  'cl',
  'ml',
  'bouteille',
  'canette',
  'pièce',
  'portion',
];

function getCompatibleRecipeUnits(baseUnit: string): string[] {
  const candidates = Array.from(
    new Set([baseUnit, ...RECIPE_UNIT_OPTIONS.filter((u) => areStockUnitsCompatible(u, baseUnit))]),
  );
  return candidates;
}

interface EditCategoryModalProps {
  editingCat: MenuCategory | null;
  editCatForm: { name: string; station: string };
  setEditCatForm: (next: { name: string; station: string }) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function EditCategoryModal({
  editingCat,
  editCatForm,
  setEditCatForm,
  onClose,
  onSubmit,
}: EditCategoryModalProps) {
  const { t } = useTranslation();
  if (!editingCat) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
      <form
        onSubmit={onSubmit}
        className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-sm w-full p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-[var(--rm-ink)]">
            Modifier la catégorie
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('menu.catNameLabel')}
          </label>
          <input
            required
            type="text"
            value={editCatForm.name}
            onChange={(e) =>
              setEditCatForm({ ...editCatForm, name: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('menu.kdsStationLabel')}
          </label>
          <select
            value={editCatForm.station}
            onChange={(e) =>
              setEditCatForm({ ...editCatForm, station: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          >
            <option value="KITCHEN">{t('common.kitchen')}</option>
            <option value="BAR">{t('common.bar')}</option>
          </select>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
          >
            {t('common.save')}
          </button>
        </div>
      </form>
    </div>
  );
}

interface RecipeEditorModalProps {
  recipeModalItem: MenuItem | null;
  stocks: StockItem[];
  draftLines: DraftRecipeLine[];
  setDraftLines: React.Dispatch<React.SetStateAction<DraftRecipeLine[]>>;
  addStockId: string;
  setAddStockId: (val: string) => void;
  addQty: number;
  setAddQty: (val: number) => void;
  addRecipeUnit: string;
  setAddRecipeUnit: (val: string) => void;
  addIsOptional: boolean;
  setAddIsOptional: (val: boolean) => void;
  savingRecipe: boolean;
  computedFoodCost: number;
  onAddDraftLine: () => void;
  onSaveRecipe: () => void;
  onClose: () => void;
}

export function RecipeEditorModal({
  recipeModalItem,
  stocks,
  draftLines,
  setDraftLines,
  addStockId,
  setAddStockId,
  addQty,
  setAddQty,
  addRecipeUnit,
  setAddRecipeUnit,
  addIsOptional,
  setAddIsOptional,
  savingRecipe,
  computedFoodCost,
  onAddDraftLine,
  onSaveRecipe,
  onClose,
}: RecipeEditorModalProps) {
  const { t } = useTranslation();
  if (!recipeModalItem) return null;

  const rawMaterials = stocks.filter(
    (s) =>
      (s.stockKind || 'COMPONENT') === 'COMPONENT' &&
      !((s.stockSection || 'KITCHEN') === 'KITCHEN' && s.kitchenStockType === 'RAW_BULK'),
  );
  const hasKitchenRawBulkStocks = stocks.some(
    (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN' && s.kitchenStockType === 'RAW_BULK',
  );
  const selectableStocks = rawMaterials;
  const controlledStocks = selectableStocks.filter((s) => !s.manualTracking);
  const prepStocks = selectableStocks.filter((s) => Boolean(s.manualTracking));
  const selectedStock = selectableStocks.find((s) => s.id === addStockId);
  const selectedIsManual = Boolean(selectedStock?.manualTracking);
  const compatibleAddUnits = selectedStock
    ? getCompatibleRecipeUnits(selectedStock.unit)
    : [];

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
      <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-2xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[var(--rm-ink)]">
              {t('menu.recipeModalTitle', { name: recipeModalItem.name })}
            </h3>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
              {t('menu.recipeModalSubtitle')}
            </p>
            {hasKitchenRawBulkStocks && (
              <p className="text-[11px] text-[var(--rm-ink-muted)] mt-1">
                Le stock brut cuisine (réserve globale) n’est pas assignable directement : transférez d’abord les quantités vers le stock contrôlé du jour.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {selectableStocks.length > 0 && (
          <div className="p-3.5 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-3">
            <div className="flex flex-wrap gap-2 items-end">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.colIngredient')}
                </label>
                <select
                  data-testid="recipe-stock-select"
                  value={addStockId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setAddStockId(nextId);
                    const picked = selectableStocks.find((s) => s.id === nextId);
                    if (picked) {
                      setAddRecipeUnit(picked.unit);
                      if (picked.manualTracking) {
                        setAddIsOptional(true);
                        setAddQty(0);
                      } else {
                        setAddIsOptional(false);
                        setAddQty(1);
                      }
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                >
                  <option value="">
                    {t('menu.selectIngredientPlaceholder')}
                  </option>
                  {controlledStocks.length > 0 && (
                    <optgroup label="Stock contrôlé (Cuisine du jour & Boissons)">
                      {controlledStocks.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} · {st.stockSection === 'BEVERAGE' ? 'Boissons' : 'Cuisine contrôlée'} ({st.quantity} {st.unit})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {prepStocks.length > 0 && (
                    <optgroup label="Ingrédients de préparation (suivi manuel)">
                      {prepStocks.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} (préparation · {st.quantity} {st.unit})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
              <div className="w-24">
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('menu.qtyPerPortionLabel')}
                </label>
                <input
                  data-testid="recipe-qty-input"
                  type="number"
                  min={addIsOptional || selectedIsManual ? 0 : 0.01}
                  step="any"
                  value={addQty}
                  onChange={(e) => setAddQty(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
                />
              </div>
              {selectedStock && (
                <div className="w-28">
                  <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                    Unité recette
                  </label>
                  <select
                    value={addRecipeUnit || selectedStock.unit}
                    onChange={(e) => setAddRecipeUnit(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                  >
                    {compatibleAddUnits.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="button"
                data-testid="recipe-add-line-btn"
                onClick={onAddDraftLine}
                className="px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                {t('menu.addIngredientLineBtn')}
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={addIsOptional || selectedIsManual}
                disabled={selectedIsManual}
                onChange={(e) => setAddIsOptional(e.target.checked)}
              />
              <span>
                Composant facultatif / non suivi automatiquement
                <span className="text-[var(--rm-ink-muted)]">
                  {' '}
                  (quantité exacte non requise, aucune déduction auto à la vente)
                </span>
              </span>
            </label>
          </div>
        )}

        <div className="max-h-64 overflow-y-auto space-y-2">
          {draftLines.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)] py-4 text-center">
              {t('menu.noRecipeLinesYet')}
            </p>
          ) : (
            draftLines.map((line) => {
              const nonDeducted = line.isOptional || line.manualTracking;
              const units = getCompatibleRecipeUnits(line.unit);
              return (
                <div
                  key={line.stockId}
                  className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface)] text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-[var(--rm-ink)]">
                        {line.stockName}
                      </p>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          nonDeducted
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-teal-100 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                        }`}
                      >
                        {line.manualTracking
                          ? 'Préparation · non déduit auto'
                          : line.isOptional
                            ? 'Facultatif · non déduit auto'
                            : 'Stock contrôlé · déduit auto'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums mt-0.5">
                      {t('menu.currentStockUnit', {
                        qty: line.currentStockQty,
                        unit: line.unit,
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-1 text-[11px] text-[var(--rm-ink-muted)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={nonDeducted}
                        disabled={line.manualTracking}
                        onChange={(e) => {
                          const nextOpt = e.target.checked;
                          setDraftLines((prev) =>
                            prev.map((p) =>
                              p.stockId === line.stockId
                                ? {
                                    ...p,
                                    isOptional: nextOpt,
                                    quantityPerUnit:
                                      !nextOpt && p.quantityPerUnit <= 0 ? 1 : p.quantityPerUnit,
                                  }
                                : p,
                            ),
                          );
                        }}
                      />
                      <span>Facultatif</span>
                    </label>
                    <input
                      type="number"
                      min={nonDeducted ? 0 : 0.01}
                      step="any"
                      value={line.quantityPerUnit}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        const val = nonDeducted ? raw : Math.max(0.01, raw);
                        setDraftLines((prev) =>
                          prev.map((p) =>
                            p.stockId === line.stockId
                              ? { ...p, quantityPerUnit: val }
                              : p,
                          ),
                        );
                      }}
                      className="w-20 px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-right tabular-nums"
                    />
                    <select
                      value={line.recipeUnit || line.unit}
                      onChange={(e) => {
                        const nextUnit = e.target.value;
                        setDraftLines((prev) =>
                          prev.map((p) =>
                            p.stockId === line.stockId
                              ? { ...p, recipeUnit: nextUnit }
                              : p,
                          ),
                        );
                      }}
                      className="px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                    >
                      {units.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftLines((prev) =>
                          prev.filter((p) => p.stockId !== line.stockId),
                        )
                      }
                      className="p-1 text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                      aria-label={t('common.delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-[var(--rm-ink-muted)]">
              {t('menu.estimatedFoodCost')}{' '}
            </span>
            <strong className="text-[var(--rm-ink)] tabular-nums">
              {formatFcfa(computedFoodCost)}
            </strong>
          </div>
          <div>
            <span className="text-[var(--rm-ink-muted)]">
              {t('menu.marginEstimate')}{' '}
            </span>
            <strong className="text-[#14B8A6] tabular-nums">
              {formatFcfa(
                Math.max(0, recipeModalItem.priceXof - computedFoodCost),
              )}
            </strong>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            data-testid="save-recipe-btn"
            disabled={savingRecipe}
            onClick={onSaveRecipe}
            className="flex-1 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {t('menu.saveRecipeBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
