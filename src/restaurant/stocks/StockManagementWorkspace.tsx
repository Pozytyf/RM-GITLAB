import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../services/api';
import { formatFcfa, parseDecimalInput } from '../../utils/format';
import { useToast } from '../../components/Toast';
import type {
  MenuItem,
  PurchaseOrder,
  StockItem,
  StockSection,
  StockValuationSummary,
} from '../../types';
import type { MovementRow } from './stockTypes';

export interface StockRowActions {
  canWriteStocks: boolean;
  canReportManualDecrease: boolean;
  confirmDeleteStockId: string | null;
  setConfirmDeleteStockId: (id: string | null) => void;
  onOpenMove: (stock: StockItem, movementType: 'IN' | 'OUT' | 'INVENTORY') => void;
  onOpenWaste: (stock: StockItem) => void;
  onOpenEdit: (stock: StockItem) => void;
  onDeleteStock: (stockId: string) => void;
  onOpenReportDecrease: (stock: StockItem) => void;
  onManualAlert: (stock: StockItem) => void;
  onOpenTransfer?: (stock: StockItem, direction: 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW') => void;
}

function StatusText({
  quantity,
  minThreshold,
  available = true,
}: {
  quantity: number;
  minThreshold: number;
  available?: boolean;
}) {
  if (quantity <= 0) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E05252] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[#E05252]" />
        Rupture
      </span>
    );
  }
  if (quantity <= minThreshold) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D97706] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
        À surveiller
      </span>
    );
  }
  if (!available) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--rm-ink-muted)] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--rm-ink-muted)]" />
        Masqué menu
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14B8A6] whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-[#14B8A6]" />
      Disponible
    </span>
  );
}

export function CommercialStocksView({
  menuItems,
  standaloneProducts,
  actions,
  onReload,
  onOpenAddCommercial,
  addFormSlot,
}: {
  menuItems: MenuItem[];
  standaloneProducts: StockItem[];
  actions: StockRowActions;
  onReload: () => Promise<void> | void;
  onOpenAddCommercial: () => void;
  addFormSlot?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [search, setSearch] = useState('');
  const [stationFilter, setStationFilter] = useState<'ALL' | 'KITCHEN' | 'BAR'>('ALL');
  const [adjustItem, setAdjustItem] = useState<MenuItem | null>(null);
  const [adjustMode, setAdjustMode] = useState<'IN' | 'OUT'>('IN');
  const [adjustQty, setAdjustQty] = useState(1);
  const [adjustReason, setAdjustReason] = useState('Réapprovisionnement');
  const [busyId, setBusyId] = useState<string | null>(null);

  const q = search.trim().toLowerCase();

  const filteredMenu = useMemo(
    () =>
      menuItems.filter((item) => {
        if (q && !item.name.toLowerCase().includes(q)) return false;
        if (stationFilter === 'BAR' && item.station !== 'BAR') return false;
        if (stationFilter === 'KITCHEN' && item.station === 'BAR') return false;
        return true;
      }),
    [menuItems, q, stationFilter],
  );

  const filteredStandalone = useMemo(
    () =>
      standaloneProducts.filter((st) => {
        if (q && !st.name.toLowerCase().includes(q)) return false;
        const isBev = st.stockSection === 'BEVERAGE';
        if (stationFilter === 'BAR' && !isBev) return false;
        if (stationFilter === 'KITCHEN' && isBev) return false;
        return true;
      }),
    [standaloneProducts, q, stationFilter],
  );

  const submitMenuAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustItem || !adjustReason.trim() || adjustQty <= 0) return;
    setBusyId(adjustItem.id);
    try {
      await apiFetch(`/api/restaurant/menu/items/${adjustItem.id}/stock-adjustment`, {
        method: 'POST',
        body: JSON.stringify({
          quantity: adjustQty,
          direction: adjustMode,
          reason: adjustReason.trim(),
        }),
      });
      notify('Mouvement de stock commercial enregistré.', 'success');
      setAdjustItem(null);
      await onReload();
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : 'Impossible d’enregistrer le mouvement.',
        'error',
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="commercial-stocks-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
            {(
              [
                {
                  id: 'ALL',
                  label: t('uiMenus.rawSubtabs.commercialAll', {
                    count: menuItems.length + standaloneProducts.length,
                  }),
                },
                { id: 'KITCHEN', label: t('uiMenus.rawSubtabs.commercialKitchen') },
                { id: 'BAR', label: t('uiMenus.rawSubtabs.commercialBar') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStationFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  stationFilter === opt.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="relative min-w-[220px]">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--rm-ink-muted)]" />
            <input
              aria-label="Rechercher un plat ou une boisson"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un plat ou une boisson..."
              className="w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--rm-ink)]"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-[var(--rm-ink-muted)] hidden xl:inline">
            Déduction automatique à la vente · Rétablissement sur annulation avant préparation
          </span>
          {actions.canWriteStocks && (
            <button
              type="button"
              onClick={onOpenAddCommercial}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Ajouter un produit fini</span>
            </button>
          )}
        </div>
      </div>

      {addFormSlot}

      <div className="overflow-x-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
            <tr>
              <th className="px-4 py-3 font-semibold">Plat / Boisson</th>
              <th className="px-4 py-3 font-semibold text-right">En stock</th>
              <th className="px-4 py-3 font-semibold text-right">Seuil</th>
              {actions.canWriteStocks && (
                <>
                  <th className="px-4 py-3 font-semibold text-right">Coût unitaire</th>
                  <th className="px-4 py-3 font-semibold text-right">Valeur</th>
                </>
              )}
              <th className="px-4 py-3 font-semibold">État</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--rm-border-subtle)]">
            {filteredMenu.map((item) => {
              const qty = Number(item.stockQuantity || 0);
              const threshold = Number(item.stockMinQuantity || 0);
              const low = qty <= threshold;
              const unitCost = Math.max(0, Number(item.costPriceXof || 0));
              return (
                <tr
                  key={item.id}
                  className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {low && <AlertTriangle className="w-3.5 h-3.5 text-[#E05252] shrink-0" />}
                      <span className="font-semibold text-[var(--rm-ink)]">{item.name}</span>
                    </div>
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      {item.categoryName || 'Catalogue'} ·{' '}
                      {item.station === 'BAR' ? 'Boisson / Bar' : 'Plat préparé / Cuisine'}
                    </p>
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-bold tabular-nums ${
                      low ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                    }`}
                  >
                    {qty}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums">
                    {threshold}
                  </td>
                  {actions.canWriteStocks && (
                    <>
                      <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums">
                        {formatFcfa(unitCost)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[var(--rm-ink)] tabular-nums">
                        {formatFcfa(Math.round(Math.max(0, qty) * unitCost))}
                      </td>
                    </>
                  )}
                  <td className="px-4 py-3">
                    <StatusText
                      quantity={qty}
                      minThreshold={threshold}
                      available={Boolean(item.available)}
                    />
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {actions.canWriteStocks && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustItem(item);
                          setAdjustMode('IN');
                          setAdjustQty(1);
                          setAdjustReason('Réapprovisionnement');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--rm-border)] px-2.5 py-1 text-xs font-semibold text-[#FF8738] hover:border-[#FF8738] cursor-pointer whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>Ajuster</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}

            {filteredStandalone.map((st) => {
              const low = st.quantity <= st.minThreshold;
              return (
                <tr
                  key={st.id}
                  className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {low && <AlertTriangle className="w-3.5 h-3.5 text-[#E05252] shrink-0" />}
                      <span className="font-semibold text-[var(--rm-ink)]">{st.name}</span>
                    </div>
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      Produit commercialisable ·{' '}
                      {st.stockSection === 'BEVERAGE' ? 'Boisson / Bar' : 'Cuisine'}
                    </p>
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-bold tabular-nums ${
                      low ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                    }`}
                  >
                    {st.quantity} {st.unit}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums">
                    {st.minThreshold} {st.unit}
                  </td>
                  {actions.canWriteStocks && (
                    <>
                      <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums">
                        {formatFcfa(st.unitCostXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[var(--rm-ink)] tabular-nums">
                        {formatFcfa(
                          Math.round(Math.max(0, st.quantity) * Math.max(0, st.unitCostXof)),
                        )}
                      </td>
                    </>
                  )}
                  <td className="px-4 py-3">
                    <StatusText quantity={st.quantity} minThreshold={st.minThreshold} />
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {actions.canWriteStocks && (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => actions.onOpenMove(st, 'INVENTORY')}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--rm-border)] px-2.5 py-1 text-xs font-semibold text-[#FF8738] hover:border-[#FF8738] cursor-pointer whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Ajuster</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`waste-stock-${st.id}`}
                          onClick={() => actions.onOpenWaste(st)}
                          className="text-xs font-semibold text-[#D97706] hover:underline cursor-pointer px-1"
                        >
                          Perte
                        </button>
                        <button
                          type="button"
                          onClick={() => actions.onOpenEdit(st)}
                          aria-label={`Modifier ${st.name}`}
                          className="p-1 text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}

            {filteredMenu.length === 0 && filteredStandalone.length === 0 && (
              <tr>
                <td
                  colSpan={actions.canWriteStocks ? 7 : 5}
                  className="px-4 py-10 text-center text-xs text-[var(--rm-ink-muted)]"
                >
                  Aucun plat préparé ou boisson suivi en stock commercial pour ce filtre. Activez le suivi sur un plat du catalogue ou cliquez sur « Ajouter un produit fini ».
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {adjustItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={submitMenuAdjustment}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5"
          >
            <div>
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Ajuster le stock — {adjustItem.name}
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums mt-0.5">
                Stock actuel : {Number(adjustItem.stockQuantity || 0)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setAdjustMode('IN');
                  setAdjustReason('Réapprovisionnement');
                }}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                  adjustMode === 'IN'
                    ? 'bg-[#14B8A6] text-white'
                    : 'border border-[var(--rm-border)] text-[var(--rm-ink)]'
                }`}
              >
                Entrée (+)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjustMode('OUT');
                  setAdjustReason('Sortie / perte');
                }}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold cursor-pointer ${
                  adjustMode === 'OUT'
                    ? 'bg-[#E05252] text-white'
                    : 'border border-[var(--rm-border)] text-[var(--rm-ink)]'
                }`}
              >
                Sortie (-)
              </button>
            </div>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">
              Quantité
              <input
                required
                type="number"
                min={0.001}
                step="any"
                inputMode="decimal"
                value={adjustQty}
                onChange={(e) => setAdjustQty(parseDecimalInput(e.target.value, 0, 0))}
                className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-2 text-sm tabular-nums"
              />
            </label>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">
              Motif *
              <input
                required
                minLength={2}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-2 text-sm"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAdjustItem(null)}
                className="flex-1 rounded-lg border border-[var(--rm-border)] py-2 text-xs font-semibold cursor-pointer"
              >
                Annuler
              </button>
              <button
                disabled={busyId === adjustItem.id}
                type="submit"
                className="flex-1 rounded-lg bg-[#FF8738] py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {busyId === adjustItem.id ? 'Enregistrement...' : 'Confirmer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function RawMaterialsValuationView({
  rawMaterials,
  commercialValueXof,
  valuation,
  sectionFilter,
  setSectionFilter,
  actions,
  onOpenAddRaw,
  addFormSlot,
}: {
  rawMaterials: StockItem[];
  commercialValueXof: number;
  valuation?: StockValuationSummary | null;
  sectionFilter: 'ALL' | StockSection;
  setSectionFilter: (s: 'ALL' | StockSection) => void;
  actions: StockRowActions;
  onOpenAddRaw: (
    defaultCategory: 'RAW_BULK_KITCHEN' | 'CONTROLLED_COMPONENT' | 'PREP_INGREDIENT',
  ) => void;
  addFormSlot?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [categoryFilter, setCategoryFilter] = useState<
    'ALL' | 'RAW_BULK' | 'CONTROLLED' | 'PREPARATION'
  >('ALL');
  const [search, setSearch] = useState('');

  const kitchenRawBulkStocks = useMemo(
    () =>
      rawMaterials.filter(
        (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN' && s.kitchenStockType === 'RAW_BULK',
      ),
    [rawMaterials],
  );
  const kitchenControlledStocks = useMemo(
    () =>
      rawMaterials.filter(
        (s) =>
          (s.stockSection || 'KITCHEN') === 'KITCHEN' &&
          s.kitchenStockType !== 'RAW_BULK' &&
          !s.manualTracking,
      ),
    [rawMaterials],
  );
  const beverageComponentStocks = useMemo(
    () => rawMaterials.filter((s) => s.stockSection === 'BEVERAGE'),
    [rawMaterials],
  );
  const controlledStocks = useMemo(
    () => rawMaterials.filter((s) => !s.manualTracking && s.kitchenStockType !== 'RAW_BULK'),
    [rawMaterials],
  );
  const prepStocks = useMemo(
    () => rawMaterials.filter((s) => Boolean(s.manualTracking)),
    [rawMaterials],
  );

  const kitchenRawBulkValueXof = useMemo(
    () =>
      valuation?.kitchenRawBulk?.totalValueXof ??
      Math.round(
        kitchenRawBulkStocks.reduce(
          (sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
          0,
        ),
      ),
    [valuation, kitchenRawBulkStocks],
  );

  const kitchenControlledValueXof = useMemo(
    () =>
      valuation?.kitchenControlled?.totalValueXof ??
      Math.round(
        kitchenControlledStocks.reduce(
          (sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
          0,
        ),
      ),
    [valuation, kitchenControlledStocks],
  );

  const beverageValueXof = useMemo(
    () =>
      valuation?.beverage?.totalValueXof ??
      Math.round(
        beverageComponentStocks.reduce(
          (sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
          0,
        ),
      ),
    [valuation, beverageComponentStocks],
  );

  const controlledValueXof = useMemo(
    () =>
      valuation?.rawMaterials.controlledValueXof ??
      Math.round(
        controlledStocks.reduce(
          (sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
          0,
        ),
      ),
    [valuation, controlledStocks],
  );

  const prepValueXof = useMemo(
    () =>
      valuation?.rawMaterials.preparationValueXof ??
      Math.round(
        prepStocks.reduce(
          (sum, s) => sum + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
          0,
        ),
      ),
    [valuation, prepStocks],
  );

  const rawTotalValueXof = kitchenRawBulkValueXof + controlledValueXof + prepValueXof;
  const globalTotalValueXof = rawTotalValueXof + commercialValueXof;

  const query = search.trim().toLowerCase();

  const rows = useMemo(() => {
    return rawMaterials
      .filter((s) => {
        if (
          categoryFilter === 'RAW_BULK' &&
          !((s.stockSection || 'KITCHEN') === 'KITCHEN' && s.kitchenStockType === 'RAW_BULK')
        ) {
          return false;
        }
        if (
          categoryFilter === 'CONTROLLED' &&
          (s.manualTracking || s.kitchenStockType === 'RAW_BULK')
        ) {
          return false;
        }
        if (categoryFilter === 'PREPARATION' && !s.manualTracking) return false;
        if (sectionFilter !== 'ALL' && (s.stockSection || 'KITCHEN') !== sectionFilter) {
          return false;
        }
        if (query && !s.name.toLowerCase().includes(query)) return false;
        return true;
      })
      .map((stock) => ({
        stock,
        lineValueXof: Math.round(
          Math.max(0, stock.quantity) * Math.max(0, stock.unitCostXof),
        ),
      }));
  }, [rawMaterials, categoryFilter, sectionFilter, query]);

  const filteredValuationTotal = useMemo(
    () => rows.reduce((sum, r) => sum + r.lineValueXof, 0),
    [rows],
  );

  return (
    <div className="space-y-4" data-testid="raw-valuation-panel">
      {actions.canWriteStocks && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <div className="space-y-0.5">
            <p className="text-[11px] font-medium text-[var(--rm-ink-muted)]">
              Stock brut cuisine ({kitchenRawBulkStocks.length} réf.)
            </p>
            <p className="text-lg font-bold text-[var(--rm-ink)] tabular-nums">
              {formatFcfa(kitchenRawBulkValueXof)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Réserve globale · non liée aux fiches plats
            </p>
          </div>
          <div className="space-y-0.5 sm:border-l sm:border-[var(--rm-border-subtle)] sm:pl-4">
            <p className="text-[11px] font-medium text-[var(--rm-ink-muted)]">
              Stock contrôlé cuisine ({kitchenControlledStocks.length} réf.)
            </p>
            <p className="text-lg font-bold text-[var(--rm-ink)] tabular-nums">
              {formatFcfa(kitchenControlledValueXof)}
            </p>
            <p className="text-[11px] text-teal-700 dark:text-teal-300">
              Repas du jour · doté depuis brut · déduit auto
            </p>
          </div>
          <div className="space-y-0.5 lg:border-l lg:border-[var(--rm-border-subtle)] lg:pl-4">
            <p className="text-[11px] font-medium text-[var(--rm-ink-muted)]">
              Stock boissons & bar ({beverageComponentStocks.length} réf.)
            </p>
            <p className="text-lg font-bold text-[#14B8A6] tabular-nums">
              {formatFcfa(beverageValueXof)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Distinct des stocks cuisine
            </p>
          </div>
          <div className="space-y-0.5 sm:border-l sm:border-[var(--rm-border-subtle)] sm:pl-4">
            <p className="text-[11px] font-medium text-[var(--rm-ink-muted)]">
              Valeur globale tous stocks
            </p>
            <p className="text-lg font-bold text-[#FF8738] tabular-nums">
              {formatFcfa(globalTotalValueXof)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Brut + contrôlé + prép. ({prepStocks.length}) + commercial
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1 overflow-x-auto max-w-full">
            {(
              [
                { id: 'ALL', label: t('uiMenus.rawSubtabs.all', { count: rawMaterials.length }) },
                {
                  id: 'RAW_BULK',
                  label: t('uiMenus.rawSubtabs.rawBulk', { count: kitchenRawBulkStocks.length }),
                },
                {
                  id: 'CONTROLLED',
                  label: t('uiMenus.rawSubtabs.controlled', { count: controlledStocks.length }),
                },
                {
                  id: 'PREPARATION',
                  label: t('uiMenus.rawSubtabs.preparation', { count: prepStocks.length }),
                },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                data-testid={`raw-subtab-${cat.id === 'ALL' ? 'valuation' : cat.id === 'RAW_BULK' ? 'raw-bulk' : cat.id === 'CONTROLLED' ? 'controlled' : 'preparation'}`}
                onClick={() => setCategoryFilter(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  categoryFilter === cat.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="inline-flex p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
            <button
              type="button"
              data-testid="stocks-section-all"
              onClick={() => setSectionFilter('ALL')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                sectionFilter === 'ALL'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {t('uiMenus.rawSubtabs.allSections')}
            </button>
            <button
              type="button"
              data-testid="stocks-section-kitchen"
              onClick={() => setSectionFilter('KITCHEN')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                sectionFilter === 'KITCHEN'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {t('uiMenus.rawSubtabs.kitchen')}
            </button>
            <button
              type="button"
              data-testid="stocks-section-beverage"
              onClick={() => setSectionFilter('BEVERAGE')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                sectionFilter === 'BEVERAGE'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {t('uiMenus.rawSubtabs.beverage')}
            </button>
          </div>

          <div className="relative min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--rm-ink-muted)]" />
            <input
              aria-label="Rechercher une matière première"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher..."
              className="w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--rm-ink)]"
            />
          </div>
        </div>

        {actions.canWriteStocks && (
          <button
            type="button"
            onClick={() =>
              onOpenAddRaw(
                categoryFilter === 'RAW_BULK'
                  ? 'RAW_BULK_KITCHEN'
                  : categoryFilter === 'PREPARATION'
                    ? 'PREP_INGREDIENT'
                    : 'CONTROLLED_COMPONENT',
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nouvelle matière première</span>
          </button>
        )}
      </div>

      {addFormSlot}

      <div className="overflow-x-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
            <tr>
              <th className="px-4 py-3 font-semibold">Matière première</th>
              <th className="px-4 py-3 font-semibold">Catégorie & suivi</th>
              <th className="px-4 py-3 font-semibold text-right">Stock</th>
              <th className="px-4 py-3 font-semibold text-right">Seuil</th>
              {actions.canWriteStocks && (
                <>
                  <th className="px-4 py-3 font-semibold text-right">Prix d’achat</th>
                  <th className="px-4 py-3 font-semibold text-right">Estimation détaillée</th>
                </>
              )}
              <th className="px-4 py-3 font-semibold">État</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--rm-border-subtle)]">
            {rows.map(({ stock, lineValueXof }) => {
              const critical = stock.quantity <= stock.minThreshold;
              const isPrep = Boolean(stock.manualTracking);
              const isBeverage = stock.stockSection === 'BEVERAGE';
              const isRawBulk = !isBeverage && stock.kitchenStockType === 'RAW_BULK';
              const share =
                rawTotalValueXof > 0
                  ? Math.round((lineValueXof / rawTotalValueXof) * 1000) / 10
                  : 0;
              return (
                <tr
                  key={stock.id}
                  data-testid={`stock-row-${stock.id}`}
                  className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {critical && (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#E05252] shrink-0" />
                      )}
                      <span className="font-semibold text-[var(--rm-ink)]">
                        {stock.name}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      {isBeverage ? 'Boissons & Bar (distinct)' : 'Cuisine'}
                      {stock.sourceStockName ? ` · Issu de ${stock.sourceStockName}` : ''}
                      {stock.supplierName ? ` · ${stock.supplierName}` : ''}
                      {(stock.usedInRecipesCount ?? 0) > 0
                        ? ` · ${stock.usedInRecipesCount} recette(s)`
                        : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`text-xs font-semibold ${
                        isRawBulk
                          ? 'text-[var(--rm-ink)]'
                          : isPrep
                            ? 'text-[#B45309] dark:text-amber-300'
                            : isBeverage
                              ? 'text-sky-700 dark:text-sky-300'
                              : 'text-teal-700 dark:text-teal-300'
                      }`}
                    >
                      {isBeverage
                        ? isPrep
                          ? 'Boissons · Suivi manuel'
                          : 'Stock boissons · Déduit auto'
                        : isRawBulk
                          ? 'Stock brut cuisine · Non lié aux plats'
                          : isPrep
                            ? 'Préparation cuisine · Manuel'
                            : 'Stock contrôlé cuisine · Repas du jour'}
                    </span>
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-bold tabular-nums whitespace-nowrap ${
                      critical ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                    }`}
                  >
                    {stock.quantity} {stock.unit}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                    {stock.minThreshold} {stock.unit}
                  </td>
                  {actions.canWriteStocks && (
                    <>
                      <td className="px-4 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {formatFcfa(stock.unitCostXof)} / {stock.unit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-[var(--rm-ink)]">
                          {formatFcfa(lineValueXof)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-[var(--rm-ink-muted)]">
                          ({share}%)
                        </span>
                      </td>
                    </>
                  )}
                  <td className="px-4 py-3">
                    <StatusText
                      quantity={stock.quantity}
                      minThreshold={stock.minThreshold}
                    />
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      {actions.canReportManualDecrease && stock.manualTracking && (
                        <button
                          type="button"
                          onClick={() => actions.onOpenReportDecrease(stock)}
                          className="text-xs font-semibold text-[#D97706] hover:underline cursor-pointer mr-1"
                        >
                          Signaler baisse
                        </button>
                      )}
                      {actions.canWriteStocks && critical && (
                        <button
                          type="button"
                          title="Envoyer alerte seuil critique"
                          aria-label={`Notifier ${stock.name}`}
                          onClick={() => actions.onManualAlert(stock)}
                          className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#E05252] hover:border-[#E05252] cursor-pointer"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {actions.canWriteStocks && (
                        <>
                          {!isBeverage && !isPrep && actions.onOpenTransfer && (
                            <button
                              type="button"
                              data-testid={`transfer-stock-${stock.id}`}
                              title={
                                isRawBulk
                                  ? 'Transférer vers le stock contrôlé (repas du jour)'
                                  : 'Remettre le reste dans le stock brut cuisine'
                              }
                              onClick={() =>
                                actions.onOpenTransfer!(
                                  stock,
                                  isRawBulk ? 'RAW_TO_CONTROLLED' : 'CONTROLLED_TO_RAW',
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--rm-border)] px-2 py-1 text-xs font-semibold text-[#14B8A6] hover:border-[#14B8A6] cursor-pointer"
                            >
                              <span>{isRawBulk ? '→ Contrôlé' : '↩ Brut'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            title="Approvisionner (+)"
                            aria-label={`Approvisionner ${stock.name}`}
                            onClick={() => actions.onOpenMove(stock, 'IN')}
                            className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#14B8A6] hover:border-[#14B8A6] cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Ajuster la quantité (motif obligatoire)"
                            aria-label={`Ajustement manuel ${stock.name}`}
                            onClick={() => actions.onOpenMove(stock, 'INVENTORY')}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--rm-border)] px-2 py-1 text-xs font-semibold text-[#FF8738] hover:border-[#FF8738] cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            <span>Ajuster</span>
                          </button>
                          <button
                            type="button"
                            title="Sortie manuelle (-)"
                            aria-label={`Sortie ${stock.name}`}
                            onClick={() => actions.onOpenMove(stock, 'OUT')}
                            className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#E05252] hover:border-[#E05252] cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            data-testid={`waste-stock-${stock.id}`}
                            onClick={() => actions.onOpenWaste(stock)}
                            className="text-xs font-semibold text-[#D97706] hover:underline cursor-pointer px-1"
                          >
                            Perte
                          </button>
                          <button
                            type="button"
                            onClick={() => actions.onOpenEdit(stock)}
                            aria-label={`Modifier ${stock.name}`}
                            className="p-1 text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {actions.confirmDeleteStockId === stock.id ? (
                            <span
                              className="inline-flex items-center gap-1 ml-1"
                              title="Supprimer ce stock détache les fiches recettes liées sans supprimer vos plats du menu"
                            >
                              <button
                                type="button"
                                data-testid={`confirm-delete-stock-${stock.id}`}
                                onClick={() => void actions.onDeleteStock(stock.id)}
                                className="px-2 py-0.5 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                              >
                                {(stock.usedInRecipesCount ?? 0) > 0 ? 'Détacher & Suppr.' : 'Confirmer'}
                              </button>
                              <button
                                type="button"
                                onClick={() => actions.setConfirmDeleteStockId(null)}
                                className="px-2 py-0.5 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[11px] cursor-pointer"
                              >
                                Annuler
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              data-testid={`delete-stock-${stock.id}`}
                              onClick={() => actions.setConfirmDeleteStockId(stock.id)}
                              aria-label={`Supprimer ${stock.name}`}
                              className="p-1 text-[#E05252] hover:opacity-80 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}

            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={actions.canWriteStocks ? 8 : 6}
                  className="px-4 py-10 text-center text-xs text-[var(--rm-ink-muted)]"
                >
                  Aucune matière première ne correspond aux filtres sélectionnés.
                </td>
              </tr>
            )}
          </tbody>
          {actions.canWriteStocks && rows.length > 0 && (
            <tfoot className="bg-[var(--rm-surface-muted)] border-t border-[var(--rm-border)] text-xs font-bold">
              <tr>
                <td colSpan={5} className="px-4 py-3 text-right text-[var(--rm-ink)]">
                  Total sélection ({rows.length} référence(s)) :
                </td>
                <td className="px-4 py-3 text-right text-sm text-[#14B8A6] tabular-nums">
                  {formatFcfa(filteredValuationTotal)}
                </td>
                <td colSpan={2} className="px-4 py-3 text-xs text-[var(--rm-ink-muted)] tabular-nums">
                  {rawTotalValueXof > 0
                    ? `${Math.round((filteredValuationTotal / rawTotalValueXof) * 100)}% du stock matières`
                    : '0%'}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

export function RawConsumptionAnalyticsSection({
  rawMaterials,
  movements,
  purchaseOrders,
}: {
  rawMaterials: StockItem[];
  movements: MovementRow[];
  purchaseOrders: PurchaseOrder[];
}) {
  const [period, setPeriod] = useState<'7' | '30' | '90' | 'all'>('30');

  const periodStart =
    period === 'all' ? null : new Date(Date.now() - Number(period) * 86400000);
  const inPeriod = (date: string) => !periodStart || new Date(date) >= periodStart;

  const rawStockIds = useMemo(
    () => new Set(rawMaterials.map((s) => s.id)),
    [rawMaterials],
  );

  const usageByStock = useMemo(() => {
    const rawMovements = movements.filter(
      (m) => rawStockIds.has(m.stockId) && inPeriod(m.createdAt),
    );
    return rawMaterials
      .map((stock) => {
        const rows = rawMovements.filter(
          (m) =>
            m.stockId === stock.id &&
            Number(m.quantityDelta) < 0 &&
            m.movementType !== 'INVENTORY',
        );
        return {
          stock,
          quantity: rows.reduce((sum, m) => sum + Math.abs(Number(m.quantityDelta)), 0),
          events: rows.length,
        };
      })
      .filter((row) => row.events > 0)
      .sort((a, b) => b.quantity - a.quantity);
  }, [rawMaterials, movements, rawStockIds, period]);

  const receivedSpendXof = useMemo(() => {
    return purchaseOrders
      .filter((po) => po.status === 'RECEIVED' && po.receivedAt && inPeriod(po.receivedAt))
      .flatMap((po) => po.items)
      .filter((line) => rawStockIds.has(line.stockId))
      .reduce(
        (sum, line) => sum + Number(line.lineTotalXof || line.quantity * line.unitCostXof),
        0,
      );
  }, [purchaseOrders, rawStockIds, period]);

  return (
    <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[var(--rm-ink)]">
            Consommation & sorties matières premières
          </h3>
          <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
            {usageByStock.reduce((n, r) => n + r.events, 0)} sortie(s) enregistrée(s) · Achats matières réceptionnés :{' '}
            <strong className="text-[var(--rm-ink)]">{formatFcfa(receivedSpendXof)}</strong>
          </p>
        </div>
        <select
          aria-label="Période d'analyse"
          value={period}
          onChange={(e) => setPeriod(e.target.value as typeof period)}
          className="rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] px-3 py-1.5 text-xs text-[var(--rm-ink)]"
        >
          <option value="7">7 derniers jours</option>
          <option value="30">30 derniers jours</option>
          <option value="90">90 derniers jours</option>
          <option value="all">Toute la période chargée</option>
        </select>
      </div>

      {usageByStock.length === 0 ? (
        <p className="text-xs text-[var(--rm-ink-muted)] py-4 text-center">
          Aucune sortie matière première enregistrée sur cette période.
        </p>
      ) : (
        <div className="overflow-x-auto border border-[var(--rm-border-subtle)] rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-3 py-2 font-semibold">Matière première</th>
                <th className="px-3 py-2 font-semibold text-right">Quantité sortie</th>
                <th className="px-3 py-2 font-semibold text-right">Fréquence</th>
                <th className="px-3 py-2 font-semibold text-right">Coût estimé</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)]">
              {usageByStock.map((row) => (
                <tr key={row.stock.id}>
                  <td className="px-3 py-2 font-semibold text-[var(--rm-ink)]">
                    {row.stock.name}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--rm-ink)]">
                    {row.quantity} {row.stock.unit}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--rm-ink-muted)]">
                    {row.events} mouvement(s)
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-[var(--rm-ink)]">
                    {formatFcfa(Math.round(row.quantity * row.stock.unitCostXof))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
