import React from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { StockUnitField } from './StockUnitField';
import { areStockUnitsCompatible } from '../../shared/stockUnits';
import {
  parseDecimalInput,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type { KitchenStockType, StockItem, StockSection } from '../../types';

export interface EditStockFormState {
  name: string;
  unit: string;
  stockSection: StockSection;
  minThreshold: number;
  unitCostXof: number;
  supplierName: string;
  manualTracking: boolean;
  kitchenStockType: KitchenStockType | null;
}

export interface KitchenTransferFormState {
  direction: 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW';
  targetStockId: string;
  quantity: number;
  unit: string;
  reason: string;
  createControlledIfMissing: boolean;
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
  kitchenComponentStocks: StockItem[];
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
  kitchenComponentStocks,
  savingTransfer,
  onCloseTransfer,
  onTransfer,
}: StockModalsProps) {
  const { t } = useTranslation();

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
        return (
          candidate.kitchenStockType === 'RAW_BULK' &&
          areStockUnitsCompatible(transferTarget.unit, candidate.unit)
        );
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
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onTransfer}
            data-testid="kitchen-transfer-modal"
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)]">
                  {transferForm.direction === 'RAW_TO_CONTROLLED'
                    ? 'Affecter au stock contrôlé (repas du jour)'
                    : 'Remettre le reste dans le stock brut'}
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 tabular-nums">
                  {transferTarget.name} · Disponible : {transferTarget.quantity} {transferTarget.unit}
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
                onChange={(e) =>
                  setTransferForm({
                    ...transferForm,
                    direction: e.target.value as 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW',
                    targetStockId: '',
                    createControlledIfMissing: e.target.value === 'RAW_TO_CONTROLLED',
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                {transferTarget.kitchenStockType === 'RAW_BULK' ? (
                  <option value="RAW_TO_CONTROLLED">
                    Stock brut → Stock contrôlé cuisine (confection du jour)
                  </option>
                ) : (
                  <option value="CONTROLLED_TO_RAW">
                    Stock contrôlé → Remise dans le stock brut cuisine
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {transferForm.direction === 'RAW_TO_CONTROLLED'
                  ? 'Stock contrôlé de destination'
                  : 'Stock brut de destination'}
              </label>
              <select
                data-testid="transfer-target-select"
                value={transferForm.targetStockId}
                onChange={(e) =>
                  setTransferForm({
                    ...transferForm,
                    targetStockId: e.target.value,
                    createControlledIfMissing: !e.target.value,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                {transferForm.direction === 'RAW_TO_CONTROLLED' ? (
                  <option value="">
                    Créer / utiliser automatiquement le stock contrôlé lié ({transferTarget.name} · Contrôlé)
                  </option>
                ) : (
                  <option value="">
                    {transferTarget.sourceStockName
                      ? `Stock brut d’origine (${transferTarget.sourceStockName})`
                      : 'Sélectionnez un stock brut compatible'}
                  </option>
                )}
                {compatibleTransferCandidates.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.name} ({cand.quantity} {cand.unit})
                  </option>
                ))}
              </select>
            </div>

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
                  value={transferForm.quantity}
                  onChange={(e) =>
                    setTransferForm({
                      ...transferForm,
                      quantity: Math.max(0, Number(e.target.value) || 0),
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
