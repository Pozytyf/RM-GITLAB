import React from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { StockUnitField } from './StockUnitField';
import { RawCategorySelector } from './RawCategorySelector';
import { areStockUnitsCompatible } from '../../shared/stockUnits';
import {
  parseDecimalInput,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type {
  KitchenStockType,
  StockItem,
  StockRawCategory,
  StockSection,
} from '../../types';

export interface EditStockFormState {
  name: string;
  unit: string;
  stockSection: StockSection;
  minThreshold: number;
  unitCostXof: number;
  supplierName: string;
  manualTracking: boolean;
  kitchenStockType: KitchenStockType | null;
  rawCategory: string;
}

export interface KitchenTransferFormState {
  direction: 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW';
  targetStockId: string;
  quantity: number;
  unit: string;
  reason: string;
  createControlledIfMissing: boolean;
  createRawIfMissing: boolean;
  rawCategory: string;
  rawCategoryFilter: string;
  newRawStockName: string;
}

interface StockModalsProps {
  editingStock: StockItem | null;
  editStockForm: EditStockFormState;
  setEditStockForm: React.Dispatch<React.SetStateAction<EditStockFormState>>;
  onCloseEditStock: () => void;
  onUpdateStock: (e: React.FormEvent) => void;
  moveTarget: StockItem | null;
  moveForm: {
    movementType: string;
    quantity: number;
    reason: string;
  };
  setMoveForm: React.Dispatch<
    React.SetStateAction<{
      movementType: string;
      quantity: number;
      reason: string;
    }>
  >;
  onCloseMoveTarget: () => void;
  onMove: (e: React.FormEvent) => void;
  wasteTarget: StockItem | null;
  wasteForm: {
    wasteCategory: 'EXPIRED' | 'BROKEN' | 'COMPLIMENTARY';
    quantity: number;
    reason: string;
  };
  setWasteForm: React.Dispatch<
    React.SetStateAction<{
      wasteCategory: 'EXPIRED' | 'BROKEN' | 'COMPLIMENTARY';
      quantity: number;
      reason: string;
    }>
  >;
  savingWaste: boolean;
  onCloseWasteTarget: () => void;
  onRecordWaste: (e: React.FormEvent) => void;
  transferTarget: StockItem | null;
  transferForm: KitchenTransferFormState;
  setTransferForm: React.Dispatch<React.SetStateAction<KitchenTransferFormState>>;
  onChangeTransferTarget?: (stock: StockItem) => void;
  kitchenComponentStocks: StockItem[];
  rawCategories: StockRawCategory[];
  onCreateRawCategory: (name: string) => Promise<string | null>;
  savingTransfer: boolean;
  onCloseTransfer: () => void;
  onTransfer: (e: React.FormEvent) => void;
}

export function StockModals({
  editingStock,
  editStockForm,
  setEditStockForm,
  onCloseEditStock,
  onUpdateStock,
  moveTarget,
  moveForm,
  setMoveForm,
  onCloseMoveTarget,
  onMove,
  wasteTarget,
  wasteForm,
  setWasteForm,
  savingWaste,
  onCloseWasteTarget,
  onRecordWaste,
  transferTarget,
  transferForm,
  setTransferForm,
  onChangeTransferTarget,
  kitchenComponentStocks,
  rawCategories,
  onCreateRawCategory,
  savingTransfer,
  onCloseTransfer,
  onTransfer,
}: StockModalsProps) {
  const { t } = useTranslation();

  const eligibleSourceStocks = transferTarget
    ? kitchenComponentStocks.filter((s) => {
        if ((s.stockSection || 'KITCHEN') !== 'KITCHEN') return false;
        if (s.manualTracking) return false;
        if (transferForm.direction === 'RAW_TO_CONTROLLED') {
          if (s.kitchenStockType !== 'RAW_BULK') return false;
          if (
            transferForm.rawCategoryFilter &&
            transferForm.rawCategoryFilter !== 'ALL' &&
            (s.rawCategory || '') !== transferForm.rawCategoryFilter
          ) {
            return false;
          }
          return true;
        }
        return s.kitchenStockType !== 'RAW_BULK';
      })
    : [];

  const compatibleTransferCandidates = transferTarget
    ? kitchenComponentStocks.filter((candidate) => {
        if (candidate.id === transferTarget.id) return false;
        if ((candidate.stockSection || 'KITCHEN') !== 'KITCHEN') return false;
        if (transferForm.direction === 'RAW_TO_CONTROLLED') {
          return (
            candidate.kitchenStockType !== 'RAW_BULK' &&
            !candidate.manualTracking &&
            areStockUnitsCompatible(transferTarget.unit, candidate.unit)
          );
        }
        if (candidate.kitchenStockType !== 'RAW_BULK') return false;
        if (!areStockUnitsCompatible(transferTarget.unit, candidate.unit)) return false;
        if (
          transferForm.rawCategoryFilter &&
          transferForm.rawCategoryFilter !== 'ALL' &&
          (candidate.rawCategory || '') !== transferForm.rawCategoryFilter
        ) {
          return false;
        }
        return true;
      })
    : [];

  const transferUnitOptions = transferTarget
    ? Array.from(
        new Set([
          transferTarget.unit,
          ...['kg', 'g', 'L', 'cl', 'ml', 'unité', 'pièce', 'portion', 'demi-poulet', 'poulet'].filter(
            (u) => areStockUnitsCompatible(u, transferTarget.unit),
          ),
        ]),
      )
    : [];

  return (
    <>
      {editingStock && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onUpdateStock}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Modifier {editingStock.name}
              </h3>
              <button
                type="button"
                onClick={onCloseEditStock}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.nameLabel')}
              </label>
              <input
                required
                type="text"
                value={editStockForm.name}
                onChange={(e) =>
                  setEditStockForm({ ...editStockForm, name: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.sectionLabel')}
              </label>
              <select
                value={editStockForm.stockSection}
                onChange={(e) => {
                  const nextSec = e.target.value as StockSection;
                  setEditStockForm({
                    ...editStockForm,
                    stockSection: nextSec,
                    kitchenStockType:
                      nextSec === 'BEVERAGE'
                        ? null
                        : editStockForm.kitchenStockType || 'CONTROLLED',
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              >
                <option value="KITCHEN">{t('stocks.sectionKitchen')}</option>
                <option value="BEVERAGE">{t('stocks.sectionBeverage')}</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.unitLabel')}
                </label>
                <StockUnitField
                  testId="edit-stock-unit"
                  value={editStockForm.unit}
                  onChange={(unit) =>
                    setEditStockForm({ ...editStockForm, unit })
                  }
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.thresholdLabel')}
                </label>
                <input
                  required
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  value={editStockForm.minThreshold}
                  onChange={(e) =>
                    setEditStockForm({
                      ...editStockForm,
                      minThreshold: parseDecimalInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Coût unitaire (FCFA)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  value={editStockForm.unitCostXof}
                  onChange={(e) =>
                    setEditStockForm({
                      ...editStockForm,
                      unitCostXof: parseIntInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.supplierLabel')}
                </label>
                <input
                  type="text"
                  value={editStockForm.supplierName}
                  onChange={(e) =>
                    setEditStockForm({
                      ...editStockForm,
                      supplierName: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
            </div>
            {editingStock.stockKind === 'PRODUCT' ? (
              <div className="rounded-lg border border-teal-200 bg-teal-50/70 dark:border-teal-900/50 dark:bg-teal-950/20 px-3 py-2 text-xs text-teal-800 dark:text-teal-300">
                <strong>Type 1 · Produit commercialisable</strong> — Stock déduit automatiquement lors des ventes (plats préparés / boissons).
              </div>
            ) : editStockForm.stockSection === 'BEVERAGE' ? (
              <div className="space-y-1.5">
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 dark:border-sky-900/50 dark:bg-sky-950/20 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                  <strong>Stock Boissons & Bar (distinct)</strong> — Géré séparément des stocks bruts et contrôlés cuisine.
                </div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)]">
                  Suivi boisson
                </label>
                <select
                  value={editStockForm.manualTracking ? 'PREP' : 'CONTROLLED'}
                  onChange={(e) =>
                    setEditStockForm({
                      ...editStockForm,
                      manualTracking: e.target.value === 'PREP',
                      kitchenStockType: null,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                >
                  <option value="CONTROLLED">
                    Stock boissons contrôlé (déduit auto à la vente)
                  </option>
                  <option value="PREP">
                    Ingrédient bar / préparation (suivi manuel)
                  </option>
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[var(--rm-ink)]">
                  Rôle dans le stock cuisine
                </label>
                <select
                  data-testid="edit-kitchen-stock-type"
                  value={
                    editStockForm.manualTracking
                      ? 'PREP'
                      : editStockForm.kitchenStockType === 'RAW_BULK'
                        ? 'RAW_BULK'
                        : 'CONTROLLED'
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'RAW_BULK') {
                      setEditStockForm({
                        ...editStockForm,
                        kitchenStockType: 'RAW_BULK',
                        manualTracking: false,
                      });
                    } else if (v === 'PREP') {
                      setEditStockForm({
                        ...editStockForm,
                        kitchenStockType: 'CONTROLLED',
                        manualTracking: true,
                      });
                    } else {
                      setEditStockForm({
                        ...editStockForm,
                        kitchenStockType: 'CONTROLLED',
                        manualTracking: false,
                      });
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                >
                  <option value="RAW_BULK">
                    Stock brut cuisine · Réserve globale (non liée aux fiches plats)
                  </option>
                  <option value="CONTROLLED">
                    Stock contrôlé cuisine · Confection repas du jour (déduit auto)
                  </option>
                  <option value="PREP">
                    Ingrédient de préparation cuisine (suivi manuel)
                  </option>
                </select>
                {editStockForm.kitchenStockType === 'RAW_BULK' &&
                  !editStockForm.manualTracking && (
                    <div className="pt-2">
                      <RawCategorySelector
                        value={editStockForm.rawCategory}
                        onChange={(rawCategory) =>
                          setEditStockForm({ ...editStockForm, rawCategory })
                        }
                        rawCategories={rawCategories}
                        onCreateCategory={onCreateRawCategory}
                        testIdPrefix="edit-raw-category"
                        compact
                      />
                    </div>
                  )}
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseEditStock}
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
      )}

      {moveTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onMove}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div>
              <h3 className="text-lg font-bold text-[var(--rm-ink)]">
                {t('stocks.moveModalTitle', { name: moveTarget.name })}
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                Stock actuel : {moveTarget.quantity} {moveTarget.unit}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.moveTypeLabel')}
              </label>
              <select
                value={moveForm.movementType}
                onChange={(e) =>
                  setMoveForm({ ...moveForm, movementType: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="IN">{t('stocks.moveTypes.IN')}</option>
                <option value="OUT">{t('stocks.moveTypes.OUT')}</option>
                <option value="LOSS">{t('stocks.moveTypes.LOSS')}</option>
                <option value="INVENTORY">
                  {t('stocks.moveTypes.INVENTORY')}
                </option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.moveQtyLabel', { unit: moveTarget.unit })}
              </label>
              <input
                required
                type="number"
                min={moveForm.movementType === 'INVENTORY' ? 0 : 0.001}
                step="any"
                inputMode="decimal"
                value={moveForm.quantity}
                onChange={(e) =>
                  setMoveForm({
                    ...moveForm,
                    quantity: parseDecimalInput(
                      e.target.value,
                      moveForm.movementType === 'INVENTORY' ? 0 : 1,
                      0,
                    ),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--rm-ink)]">
                {t('stocks.moveReasonLabel')} *
              </label>
              <input
                required
                minLength={2}
                type="text"
                placeholder={t('stocks.moveDefaultReason')}
                value={moveForm.reason}
                onChange={(e) =>
                  setMoveForm({ ...moveForm, reason: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[
                  'Approvisionnement fournisseur',
                  'Ajustement manuel inventaire',
                  'Consommation préparation cuisine',
                  'Perte / casse',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMoveForm({ ...moveForm, reason: preset })}
                    className="px-2 py-1 rounded border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[11px] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseMoveTarget}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
              >
                {t('stocks.validateBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {wasteTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onRecordWaste}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Déclarer une perte — {wasteTarget.name}
              </h3>
              <button
                type="button"
                onClick={onCloseWasteTarget}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Nature de la perte
              </label>
              <select
                value={wasteForm.wasteCategory}
                onChange={(e) =>
                  setWasteForm({
                    ...wasteForm,
                    wasteCategory: e.target.value as
                      | 'EXPIRED'
                      | 'BROKEN'
                      | 'COMPLIMENTARY',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="EXPIRED">Péremption / Date dépassée</option>
                <option value="BROKEN">Casse / Erreur cuisine</option>
                <option value="COMPLIMENTARY">Offert client / Dégustation</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Quantité perdue ({wasteTarget.unit})
              </label>
              <input
                required
                type="number"
                min={0.001}
                step="any"
                inputMode="decimal"
                value={wasteForm.quantity}
                onChange={(e) =>
                  setWasteForm({
                    ...wasteForm,
                    quantity: parseDecimalInput(e.target.value, 0, 0),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Commentaire / Motif
              </label>
              <input
                type="text"
                placeholder="Ex: Lot périmé chambre froide"
                value={wasteForm.reason}
                onChange={(e) =>
                  setWasteForm({ ...wasteForm, reason: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseWasteTarget}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingWaste}
                className="flex-1 py-2.5 rounded-lg bg-[#E05252] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingWaste ? 'Enregistrement...' : 'Valider la perte'}
              </button>
            </div>
          </form>
        </div>
      )}
      {transferTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={onTransfer}
            data-testid="kitchen-transfer-modal"
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-lg w-full p-6 space-y-4 my-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#14B8A6]">
                  Fiche de transfert cuisine
                </span>
                <h3 className="text-base font-bold text-[var(--rm-ink)]">
                  {transferForm.direction === 'RAW_TO_CONTROLLED'
                    ? 'Affecter au stock contrôlé (repas du jour)'
                    : 'Remettre le reste dans le stock brut'}
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 tabular-nums">
                  {transferTarget.name} · Disponible : {transferTarget.quantity} {transferTarget.unit}
                  {transferTarget.kitchenStockType === 'RAW_BULK' && transferTarget.rawCategory
                    ? ` · ${transferTarget.rawCategory}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseTransfer}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Sens du transfert (Stock cuisine uniquement)
              </label>
              <select
                data-testid="transfer-direction-select"
                value={transferForm.direction}
                onChange={(e) => {
                  const nextDir = e.target.value as 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW';
                  if (onChangeTransferTarget) {
                    const candidate = kitchenComponentStocks.find((s) =>
                      nextDir === 'RAW_TO_CONTROLLED'
                        ? (s.stockSection || 'KITCHEN') === 'KITCHEN' &&
                          s.kitchenStockType === 'RAW_BULK'
                        : (s.stockSection || 'KITCHEN') === 'KITCHEN' &&
                          !s.manualTracking &&
                          s.kitchenStockType !== 'RAW_BULK',
                    );
                    if (candidate && candidate.id !== transferTarget.id) {
                      onChangeTransferTarget(candidate);
                      return;
                    }
                  }
                  setTransferForm({
                    ...transferForm,
                    direction: nextDir,
                    targetStockId: '',
                    createControlledIfMissing: nextDir === 'RAW_TO_CONTROLLED',
                    createRawIfMissing: false,
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                <option value="RAW_TO_CONTROLLED">
                  Stock brut → Stock contrôlé cuisine (confection du jour)
                </option>
                <option value="CONTROLLED_TO_RAW">
                  Stock contrôlé → Remise dans le stock brut cuisine
                </option>
              </select>
            </div>

            <div className="rounded-xl border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3 space-y-2.5">
              {transferForm.direction === 'RAW_TO_CONTROLLED' ? (
                <>
                  <RawCategorySelector
                    label="Catégorie de stock brut (créer ou classer)"
                    emptyOptionLabel="Aucune catégorie / Non classé"
                    value={transferForm.rawCategory}
                    onChange={(rawCategory) =>
                      setTransferForm({
                        ...transferForm,
                        rawCategory,
                      })
                    }
                    rawCategories={rawCategories}
                    onCreateCategory={onCreateRawCategory}
                    testIdPrefix="transfer-raw-category"
                    compact
                  />
                  {onChangeTransferTarget && eligibleSourceStocks.length > 1 && (
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                        Article du stock brut source
                      </label>
                      <select
                        data-testid="transfer-source-select"
                        value={transferTarget.id}
                        onChange={(e) => {
                          const next = kitchenComponentStocks.find(
                            (s) => s.id === e.target.value,
                          );
                          if (next) onChangeTransferTarget(next);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                      >
                        {eligibleSourceStocks.map((src) => (
                          <option key={src.id} value={src.id}>
                            {src.rawCategory ? `[${src.rawCategory}] ` : ''}
                            {src.name} ({src.quantity} {src.unit})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {onChangeTransferTarget && eligibleSourceStocks.length > 1 && (
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                        Article du stock contrôlé à remettre
                      </label>
                      <select
                        data-testid="transfer-source-select"
                        value={transferTarget.id}
                        onChange={(e) => {
                          const next = kitchenComponentStocks.find(
                            (s) => s.id === e.target.value,
                          );
                          if (next) onChangeTransferTarget(next);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                      >
                        {eligibleSourceStocks.map((src) => (
                          <option key={src.id} value={src.id}>
                            {src.name} ({src.quantity} {src.unit})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <RawCategorySelector
                    label="Catégorie de stock brut (destination / création)"
                    emptyOptionLabel="Toutes / Non classé"
                    allowAllOption
                    allOptionValue="ALL"
                    allOptionLabel="Toutes les catégories de stock brut"
                    value={
                      transferForm.createRawIfMissing
                        ? transferForm.rawCategory
                        : transferForm.rawCategoryFilter
                    }
                    onChange={(cat) => {
                      if (transferForm.createRawIfMissing) {
                        setTransferForm({
                          ...transferForm,
                          rawCategory: cat === 'ALL' ? '' : cat,
                        });
                      } else {
                        setTransferForm({
                          ...transferForm,
                          rawCategoryFilter: cat || 'ALL',
                          rawCategory: cat === 'ALL' ? '' : cat,
                        });
                      }
                    }}
                    rawCategories={rawCategories}
                    onCreateCategory={async (name) => {
                      const created = await onCreateRawCategory(name);
                      if (created) {
                        setTransferForm((prev) => ({
                          ...prev,
                          rawCategory: created,
                          rawCategoryFilter: prev.createRawIfMissing ? 'ALL' : created,
                        }));
                      }
                      return created;
                    }}
                    testIdPrefix="transfer-raw-category"
                    compact
                  />
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {transferForm.direction === 'RAW_TO_CONTROLLED'
                  ? 'Stock contrôlé de destination'
                  : 'Stock brut de destination'}
              </label>
              <select
                data-testid="transfer-target-select"
                value={
                  transferForm.direction === 'CONTROLLED_TO_RAW' && transferForm.createRawIfMissing
                    ? '__CREATE_NEW__'
                    : transferForm.targetStockId
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (transferForm.direction === 'CONTROLLED_TO_RAW' && val === '__CREATE_NEW__') {
                    const baseName = transferTarget.name
                      .replace(/\s*\((Contrôlé|Cuisine du jour)\)\s*$/i, '')
                      .trim();
                    setTransferForm({
                      ...transferForm,
                      targetStockId: '',
                      createRawIfMissing: true,
                      rawCategory:
                        transferForm.rawCategory ||
                        (transferForm.rawCategoryFilter !== 'ALL'
                          ? transferForm.rawCategoryFilter
                          : ''),
                      newRawStockName:
                        transferForm.newRawStockName || `${baseName || transferTarget.name} (Stock brut)`,
                    });
                    return;
                  }
                  setTransferForm({
                    ...transferForm,
                    targetStockId: val,
                    createControlledIfMissing:
                      transferForm.direction === 'RAW_TO_CONTROLLED' && !val,
                    createRawIfMissing: false,
                  });
                }}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                {transferForm.direction === 'RAW_TO_CONTROLLED' ? (
                  <option value="">
                    Créer / utiliser automatiquement le stock contrôlé lié ({transferTarget.name} · Contrôlé)
                  </option>
                ) : (
                  <>
                    <option value="">
                      {transferTarget.sourceStockName
                        ? `Stock brut d’origine (${transferTarget.sourceStockName})`
                        : 'Sélectionnez un stock brut compatible'}
                    </option>
                    <option value="__CREATE_NEW__">
                      + Créer un nouveau stock brut dans la catégorie sélectionnée
                    </option>
                  </>
                )}
                {compatibleTransferCandidates.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.rawCategory ? `[${cand.rawCategory}] ` : ''}
                    {cand.name} ({cand.quantity} {cand.unit})
                  </option>
                ))}
              </select>
            </div>

            {transferForm.direction === 'CONTROLLED_TO_RAW' &&
              transferForm.createRawIfMissing && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    Nom du nouveau stock brut *
                  </label>
                  <input
                    required
                    type="text"
                    data-testid="transfer-new-raw-name-input"
                    value={transferForm.newRawStockName}
                    onChange={(e) =>
                      setTransferForm({
                        ...transferForm,
                        newRawStockName: e.target.value,
                      })
                    }
                    placeholder="Ex: Poulets entiers (Réserve)"
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                  />
                </div>
              )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Quantité à transférer
                </label>
                <input
                  required
                  data-testid="transfer-qty-input"
                  type="number"
                  min={0.01}
                  step="any"
                  inputMode="decimal"
                  value={transferForm.quantity}
                  onChange={(e) =>
                    setTransferForm({
                      ...transferForm,
                      quantity: parseDecimalInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Unité
                </label>
                <select
                  value={transferForm.unit || transferTarget.unit}
                  onChange={(e) =>
                    setTransferForm({ ...transferForm, unit: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                >
                  {transferUnitOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Motif
              </label>
              <input
                type="text"
                placeholder={
                  transferForm.direction === 'RAW_TO_CONTROLLED'
                    ? 'Dotation confection repas du jour'
                    : 'Retour surplus fin de service vers stock brut'
                }
                value={transferForm.reason}
                onChange={(e) =>
                  setTransferForm({ ...transferForm, reason: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseTransfer}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingTransfer || transferForm.quantity <= 0}
                data-testid="submit-kitchen-transfer-btn"
                className="flex-1 py-2.5 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingTransfer ? 'Transfert...' : 'Confirmer le transfert'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
