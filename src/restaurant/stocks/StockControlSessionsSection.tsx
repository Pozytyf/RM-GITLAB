import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { areStockUnitsCompatible } from '../../shared/stockUnits';
import { formatDateTimeFr, formatFcfa, parseDecimalInput } from '../../utils/format';
import { RawCategorySelector } from './RawCategorySelector';
import type {
  StockControlOverview,
  StockControlSession,
  StockItem,
  StockRawCategory,
} from '../../types';

interface ImportDraftLine {
  rawStockId: string;
  targetControlledStockId: string;
  quantity: number;
  unit: string;
}

interface StockControlSessionsSectionProps {
  overview: StockControlOverview | null;
  rawBulkStocks: StockItem[];
  controlledKitchenStocks: StockItem[];
  rawCategories: StockRawCategory[];
  onCreateRawCategory: (name: string) => Promise<string | null>;
  canWriteStocks: boolean;
  onReload: () => Promise<void> | void;
}

function buildDefaultDraftLine(rawBulkStocks: StockItem[]): ImportDraftLine | null {
  if (rawBulkStocks.length === 0) return null;
  const first = rawBulkStocks.find((s) => s.quantity > 0) || rawBulkStocks[0];
  return {
    rawStockId: first.id,
    targetControlledStockId: '',
    quantity: 1,
    unit: first.unit,
  };
}

export function StockControlSessionsSection({
  overview,
  rawBulkStocks,
  controlledKitchenStocks,
  rawCategories,
  onCreateRawCategory,
  canWriteStocks,
  onReload,
}: StockControlSessionsSectionProps) {
  const { notify } = useToast();
  const [showPrepDetails, setShowPrepDetails] = useState(false);
  const [rawCategoryFilter, setRawCategoryFilter] = useState<string>('ALL');

  const [showOpenForm, setShowOpenForm] = useState(false);
  const [openNotes, setOpenNotes] = useState('');
  const [openLines, setOpenLines] = useState<ImportDraftLine[]>([]);
  const [openingBusy, setOpeningBusy] = useState(false);

  const [showImportForm, setShowImportForm] = useState(false);
  const [importLines, setImportLines] = useState<ImportDraftLine[]>([]);
  const [importingBusy, setImportingBusy] = useState(false);

  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [closeNotes, setCloseNotes] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);

  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const activeSession = overview?.activeSession ?? null;
  const prepSummary = overview?.prepSummary ?? {
    totalCount: 0,
    totalEstimateXof: 0,
    items: [],
  };
  const closedSessions = useMemo(
    () => (overview?.sessions ?? []).filter((s) => s.status === 'CLOSED'),
    [overview?.sessions],
  );

  const rawById = useMemo(
    () => new Map(rawBulkStocks.map((s) => [s.id, s])),
    [rawBulkStocks],
  );

  const getUnitOptionsForRaw = (rawStock: StockItem | undefined): string[] => {
    if (!rawStock) return ['unité'];
    return Array.from(
      new Set([
        rawStock.unit,
        ...[
          'kg',
          'g',
          'L',
          'cl',
          'ml',
          'unité',
          'pièce',
          'poulet',
          'demi-poulet',
          'demi-pièce',
          'demi-unité',
        ].filter((u) => areStockUnitsCompatible(u, rawStock.unit)),
      ]),
    );
  };

  const getCompatibleControlledForRaw = (
    rawStock: StockItem | undefined,
  ): StockItem[] => {
    if (!rawStock) return [];
    return controlledKitchenStocks.filter((c) =>
      areStockUnitsCompatible(rawStock.unit, c.unit),
    );
  };

  const handleToggleOpenForm = () => {
    setShowOpenForm((prev) => {
      const next = !prev;
      if (next && openLines.length === 0) {
        const def = buildDefaultDraftLine(rawBulkStocks);
        if (def) setOpenLines([def]);
      }
      return next;
    });
  };

  const handleToggleImportForm = () => {
    setShowImportForm((prev) => {
      const next = !prev;
      if (next && importLines.length === 0) {
        const def = buildDefaultDraftLine(rawBulkStocks);
        if (def) setImportLines([def]);
      }
      return next;
    });
  };

  const handleOpenSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (openLines.length === 0) {
      notify('Ajoutez au moins un élément du stock brut cuisine.', 'error');
      return;
    }
    setOpeningBusy(true);
    try {
      const payload = {
        notes: openNotes.trim(),
        imports: openLines.map((ln) => ({
          rawStockId: ln.rawStockId,
          targetControlledStockId: ln.targetControlledStockId || null,
          quantity: ln.quantity,
          unit: ln.unit,
        })),
      };
      const res = await apiFetch<{ session: StockControlSession }>(
        '/api/restaurant/stock-control-sessions',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      notify(
        `Session ${res.session.sessionNumber} ouverte : les éléments ont été transférés vers le stock contrôlé.`,
        'success',
      );
      setShowOpenForm(false);
      setOpenNotes('');
      setOpenLines([]);
      await onReload();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’ouvrir la session de contrôle.',
        'error',
      );
    } finally {
      setOpeningBusy(false);
    }
  };

  const handleImportMore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || importLines.length === 0) return;
    setImportingBusy(true);
    try {
      await apiFetch(
        `/api/restaurant/stock-control-sessions/${activeSession.id}/import`,
        {
          method: 'POST',
          body: JSON.stringify({
            imports: importLines.map((ln) => ({
              rawStockId: ln.rawStockId,
              targetControlledStockId: ln.targetControlledStockId || null,
              quantity: ln.quantity,
              unit: ln.unit,
            })),
          }),
        },
      );
      notify('Import vers le stock contrôlé enregistré.', 'success');
      setShowImportForm(false);
      setImportLines([]);
      await onReload();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’importer dans la session en cours.',
        'error',
      );
    } finally {
      setImportingBusy(false);
    }
  };

  const handleCloseSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setClosingBusy(true);
    try {
      await apiFetch(
        `/api/restaurant/stock-control-sessions/${activeSession.id}/close`,
        {
          method: 'POST',
          body: JSON.stringify({ notes: closeNotes.trim() }),
        },
      );
      notify(
        `Session ${activeSession.sessionNumber} clôturée : les quantités restantes ont été réattribuées au stock global brut.`,
        'success',
      );
      setConfirmCloseOpen(false);
      setCloseNotes('');
      setShowImportForm(false);
      await onReload();
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible de clôturer la session de contrôle.',
        'error',
      );
    } finally {
      setClosingBusy(false);
    }
  };

  const filteredRawBulkStocks = useMemo(() => {
    if (rawCategoryFilter === 'ALL') return rawBulkStocks;
    if (rawCategoryFilter === '') {
      return rawBulkStocks.filter((rb) => !(rb.rawCategory || '').trim());
    }
    return rawBulkStocks.filter(
      (rb) => (rb.rawCategory || '').toLowerCase() === rawCategoryFilter.toLowerCase(),
    );
  }, [rawBulkStocks, rawCategoryFilter]);

  const renderDraftLinesEditor = (
    lines: ImportDraftLine[],
    setLines: React.Dispatch<React.SetStateAction<ImportDraftLine[]>>,
    prefix: string,
  ) => (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <span className="text-xs font-semibold text-[var(--rm-ink)]">
          Éléments à importer du stock brut cuisine vers le stock contrôlé
        </span>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="min-w-[220px]">
            <RawCategorySelector
              label="Filtrer / créer catégorie brut"
              allowAllOption
              allOptionValue="ALL"
              allOptionLabel="Toutes les catégories brut"
              emptyOptionLabel="Non classé"
              value={rawCategoryFilter}
              onChange={(cat) => setRawCategoryFilter(cat)}
              rawCategories={rawCategories}
              onCreateCategory={onCreateRawCategory}
              testIdPrefix={`${prefix}-raw-category`}
              compact
            />
          </div>
          <button
            type="button"
            onClick={() => {
              const sourcePool =
                filteredRawBulkStocks.length > 0 ? filteredRawBulkStocks : rawBulkStocks;
              const def = buildDefaultDraftLine(sourcePool);
              if (def) setLines((prev) => [...prev, def]);
            }}
            className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer whitespace-nowrap"
          >
            + Ajouter une ligne
          </button>
        </div>
      </div>
      {lines.map((line, idx) => {
        const rawStock = rawById.get(line.rawStockId);
        const unitOptions = getUnitOptionsForRaw(rawStock);
        const targetOptions = getCompatibleControlledForRaw(rawStock);
        const selectableRawStocks =
          filteredRawBulkStocks.length > 0
            ? filteredRawBulkStocks.some((s) => s.id === line.rawStockId) || !rawStock
              ? filteredRawBulkStocks
              : [rawStock, ...filteredRawBulkStocks]
            : rawBulkStocks;
        return (
          <div
            key={`${prefix}-${idx}`}
            className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-xl border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3"
          >
            <div className="md:col-span-4">
              <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                Stock brut source
              </label>
              <select
                data-testid={`${prefix}-raw-select-${idx}`}
                value={line.rawStockId}
                onChange={(e) => {
                  const nextRaw = rawById.get(e.target.value);
                  setLines((prev) =>
                    prev.map((l, i) =>
                      i === idx
                        ? {
                            ...l,
                            rawStockId: e.target.value,
                            unit: nextRaw?.unit || l.unit,
                            targetControlledStockId: '',
                          }
                        : l,
                    ),
                  );
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                {selectableRawStocks.map((rb) => (
                  <option key={rb.id} value={rb.id}>
                    {rb.rawCategory ? `[${rb.rawCategory}] ` : ''}
                    {rb.name} ({rb.quantity} {rb.unit} disp.)
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                Stock contrôlé cible
              </label>
              <select
                data-testid={`${prefix}-target-select-${idx}`}
                value={line.targetControlledStockId}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, i) =>
                      i === idx
                        ? { ...l, targetControlledStockId: e.target.value }
                        : l,
                    ),
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                <option value="">
                  Auto : {rawStock ? `${rawStock.name} (Contrôlé)` : 'Créer / lier'}
                </option>
                {targetOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.quantity} {c.unit})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                Quantité
              </label>
              <input
                required
                data-testid={`${prefix}-qty-input-${idx}`}
                type="number"
                min={0.01}
                step="any"
                inputMode="decimal"
                value={line.quantity}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((l, i) =>
                      i === idx
                        ? {
                            ...l,
                            quantity: parseDecimalInput(e.target.value, 0, 0),
                          }
                        : l,
                    ),
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>

            <div className="md:col-span-2 flex items-end gap-1.5">
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1">
                  Unité
                </label>
                <select
                  value={line.unit}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, unit: e.target.value } : l,
                      ),
                    )
                  }
                  className="w-full px-2 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                >
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLines((prev) => prev.filter((_, i) => i !== idx))
                  }
                  aria-label="Retirer la ligne"
                  className="p-2 text-[#E05252] cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const activeTotals = useMemo(() => {
    if (!activeSession) {
      return { imported: 0, sold: 0, losses: 0, remaining: 0 };
    }
    return activeSession.lines.reduce(
      (acc, l) => ({
        imported: Math.round((acc.imported + l.importedQty) * 1000) / 1000,
        sold: Math.round((acc.sold + l.soldConsumedQty) * 1000) / 1000,
        losses: Math.round((acc.losses + l.manualOrLossQty) * 1000) / 1000,
        remaining: Math.round((acc.remaining + l.currentRemainingQty) * 1000) / 1000,
      }),
      { imported: 0, sold: 0, losses: 0, remaining: 0 },
    );
  }, [activeSession]);

  return (
    <div className="space-y-5" data-testid="stock-control-sessions-panel">
      {/* Preparation Ingredients Global Estimation Card */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#D97706]">
              Ingrédients de préparation · Suivi manuel (exclus des sessions de contrôle)
            </p>
            <h2 className="text-base font-bold text-[var(--rm-ink)] mt-0.5">
              Estimation globale :{' '}
              <span className="tabular-nums text-[#FF8738]">
                {formatFcfa(prepSummary.totalEstimateXof)}
              </span>{' '}
              <span className="text-xs font-normal text-[var(--rm-ink-muted)]">
                ({prepSummary.totalCount} référence(s))
              </span>
            </h2>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
              Huile, épices, condiments et ingrédients de base suivis manuellement : non déduits automatiquement à la vente.
            </p>
          </div>
          {prepSummary.items.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPrepDetails((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
            >
              {showPrepDetails ? 'Masquer le détail' : 'Voir le détail'}
            </button>
          )}
        </div>

        {showPrepDetails && prepSummary.items.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-[var(--rm-border)]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">Ingrédient</th>
                  <th className="px-3 py-2 font-semibold text-right">Quantité</th>
                  <th className="px-3 py-2 font-semibold text-right">Coût unitaire</th>
                  <th className="px-3 py-2 font-semibold text-right">Estimation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {prepSummary.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-2 font-medium text-[var(--rm-ink)]">
                      {item.name}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--rm-ink-muted)]">
                      {item.quantity} {item.unit}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--rm-ink-muted)]">
                      {formatFcfa(item.unitCostXof)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-[var(--rm-ink)]">
                      {formatFcfa(item.estimatedValueXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Active Control Session or Open Session CTA */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-4">
        {!activeSession ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-[#14B8A6]" />
                  <span>Session de contrôle de stock du jour</span>
                </h2>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
                  Importez des pièces du stock brut cuisine (ex. poulets entiers) vers le stock contrôlé. Chaque repas vendu déduit immédiatement la fraction correspondante (ex. 0,5 pour un demi-poulet, 1 pour un entier) et le reste retourne au stock global en fin de journée.
                </p>
              </div>
              {canWriteStocks && (
                <button
                  type="button"
                  data-testid="open-control-session-toggle"
                  onClick={handleToggleOpenForm}
                  disabled={rawBulkStocks.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {showOpenForm
                      ? 'Fermer le formulaire'
                      : 'Ouvrir une session de contrôle'}
                  </span>
                </button>
              )}
            </div>

            {rawBulkStocks.length === 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/20 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                Aucun article n’est encore classé en <strong>Stock brut cuisine</strong>. Créez d’abord vos réserves brutes dans l’onglet « Matières premières » pour pouvoir les importer dans une session de contrôle.
              </div>
            )}

            {showOpenForm && canWriteStocks && rawBulkStocks.length > 0 && (
              <form
                onSubmit={handleOpenSession}
                data-testid="open-control-session-form"
                className="space-y-4 pt-2 border-t border-[var(--rm-border-subtle)]"
              >
                {renderDraftLinesEditor(openLines, setOpenLines, 'open-session')}
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    Note d’ouverture (optionnel)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Service midi & soir..."
                    value={openNotes}
                    onChange={(e) => setOpenNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOpenForm(false)}
                    className="px-4 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={openingBusy}
                    data-testid="submit-open-control-session"
                    className="px-4 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {openingBusy
                      ? 'Ouverture & transfert...'
                      : 'Valider l’ouverture & importer'}
                  </button>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="space-y-4" data-testid="active-control-session-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-mono text-sm font-bold text-[var(--rm-ink)]">
                    {activeSession.sessionNumber}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14B8A6]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#14B8A6]" />
                    Session ouverte · Calcul temps réel actif
                  </span>
                </div>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                  Ouverte le {formatDateTimeFr(activeSession.openedAt)} par{' '}
                  {activeSession.openedByName}
                  {activeSession.notes ? ` · ${activeSession.notes}` : ''}
                </p>
              </div>

              {canWriteStocks && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="toggle-import-session-btn"
                    onClick={handleToggleImportForm}
                    disabled={rawBulkStocks.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer disabled:opacity-50"
                  >
                    <ArrowRight className="w-3.5 h-3.5 text-[#FF8738]" />
                    <span>Importer du stock brut</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-close-session-confirm-btn"
                    onClick={() => setConfirmCloseOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Clôturer fin de journée</span>
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3">
                <p className="text-[11px] text-[var(--rm-ink-muted)]">Lignes contrôlées</p>
                <p className="text-lg font-bold text-[var(--rm-ink)] tabular-nums">
                  {activeSession.lines.length}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3">
                <p className="text-[11px] text-[var(--rm-ink-muted)]">Total importé du brut</p>
                <p className="text-lg font-bold text-[var(--rm-ink)] tabular-nums">
                  {activeTotals.imported}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3">
                <p className="text-[11px] text-[var(--rm-ink-muted)]">Sorties repas (temps réel)</p>
                <p className="text-lg font-bold text-[#FF8738] tabular-nums">
                  {activeTotals.sold}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface-muted)] p-3">
                <p className="text-[11px] text-[var(--rm-ink-muted)]">Restant à réattribuer</p>
                <p className="text-lg font-bold text-[#14B8A6] tabular-nums">
                  {activeTotals.remaining}
                </p>
              </div>
            </div>

            {showImportForm && canWriteStocks && (
              <form
                onSubmit={handleImportMore}
                data-testid="session-import-form"
                className="rounded-xl border border-[#FF8738]/40 bg-[var(--rm-surface)] p-4 space-y-3"
              >
                {renderDraftLinesEditor(importLines, setImportLines, 'mid-import')}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowImportForm(false)}
                    className="px-3.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={importingBusy}
                    data-testid="submit-mid-import-btn"
                    className="px-4 py-1.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {importingBusy ? 'Transfert...' : 'Confirmer l’import'}
                  </button>
                </div>
              </form>
            )}

            {confirmCloseOpen && canWriteStocks && (
              <form
                onSubmit={handleCloseSession}
                data-testid="close-session-confirm-form"
                className="rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/20 p-4 space-y-3"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#14B8A6] mt-0.5 shrink-0" />
                  <div className="text-xs text-[var(--rm-ink)]">
                    <p className="font-bold">
                      Confirmer la clôture de fin de journée ({activeSession.sessionNumber}) ?
                    </p>
                    <p className="text-[var(--rm-ink-muted)] mt-0.5">
                      Toutes les quantités restantes du stock contrôlé seront automatiquement remises dans leur stock global brut d’origine et la session passera en statut clôturée.
                    </p>
                  </div>
                </div>
                <input
                  type="text"
                  placeholder="Observation de clôture (optionnel)..."
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmCloseOpen(false)}
                    className="px-3.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={closingBusy}
                    data-testid="confirm-close-session-btn"
                    className="px-4 py-1.5 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {closingBusy
                      ? 'Clôture & réattribution...'
                      : 'Clôturer & réattribuer au stock global'}
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-xl border border-[var(--rm-border)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Stock contrôlé</th>
                    <th className="px-4 py-2.5 font-semibold">Stock brut source</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Ouverture</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Importé (+)</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Sorties repas</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Pertes / Manuel</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Restant actuel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                  {activeSession.lines.map((ln) => (
                    <tr key={ln.id} data-testid={`session-line-${ln.controlledStockId}`}>
                      <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">
                        {ln.controlledStockName}
                      </td>
                      <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                        {ln.rawStockName}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-[var(--rm-ink-muted)]">
                        {ln.openingControlledQty} {ln.controlledStockUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-[#14B8A6]">
                        +{ln.importedQty} {ln.controlledStockUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-[#FF8738]">
                        {ln.soldConsumedQty} {ln.controlledStockUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-[var(--rm-ink-muted)]">
                        {ln.manualOrLossQty} {ln.controlledStockUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-[var(--rm-ink)]">
                        {ln.currentRemainingQty} {ln.controlledStockUnit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Closed Sessions History */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--rm-border-subtle)] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-[var(--rm-ink-muted)]" />
            <span>Historique des sessions clôturées ({closedSessions.length})</span>
          </h3>
        </div>
        {closedSessions.length === 0 ? (
          <p className="p-6 text-center text-xs text-[var(--rm-ink-muted)]">
            Aucune session de contrôle clôturée pour le moment.
          </p>
        ) : (
          <div className="divide-y divide-[var(--rm-border-subtle)]">
            {closedSessions.map((sess) => {
              const expanded = expandedHistoryId === sess.id;
              const totalReturned = sess.lines.reduce(
                (sum, l) => Math.round((sum + l.returnedQty) * 1000) / 1000,
                0,
              );
              const totalConsumed = sess.lines.reduce(
                (sum, l) => Math.round((sum + l.consumedQty) * 1000) / 1000,
                0,
              );
              return (
                <div key={sess.id} className="p-4 space-y-3" data-testid={`closed-session-${sess.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-bold text-[var(--rm-ink)]">
                          {sess.sessionNumber}
                        </span>
                        <span className="text-xs font-semibold text-[var(--rm-ink-muted)]">
                          · Clôturée · {sess.lines.length} ligne(s)
                        </span>
                      </div>
                      <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                        Ouverte le {formatDateTimeFr(sess.openedAt)} ({sess.openedByName}) · Clôturée le{' '}
                        {sess.closedAt ? formatDateTimeFr(sess.closedAt) : '—'}{' '}
                        {sess.closedByName ? `(${sess.closedByName})` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-xs text-[var(--rm-ink-muted)]">
                        Consommé : <strong className="text-[var(--rm-ink)]">{totalConsumed}</strong> · Réattribué brut :{' '}
                        <strong className="text-[#14B8A6]">{totalReturned}</strong> · Prép. :{' '}
                        <strong>{formatFcfa(sess.prepEstimateXof)}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHistoryId(expanded ? null : sess.id)
                        }
                        className="px-3 py-1 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                      >
                        {expanded ? 'Masquer' : 'Détails'}
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="overflow-x-auto rounded-lg border border-[var(--rm-border)]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Stock contrôlé</th>
                            <th className="px-3 py-2 font-semibold">Brut source</th>
                            <th className="px-3 py-2 font-semibold text-right">Importé</th>
                            <th className="px-3 py-2 font-semibold text-right">Consommé</th>
                            <th className="px-3 py-2 font-semibold text-right">Réattribué brut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                          {sess.lines.map((ln) => (
                            <tr key={ln.id}>
                              <td className="px-3 py-1.5 font-medium text-[var(--rm-ink)]">
                                {ln.controlledStockName}
                              </td>
                              <td className="px-3 py-1.5 text-[var(--rm-ink-muted)]">
                                {ln.rawStockName}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                +{ln.importedQty} {ln.controlledStockUnit}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums text-[#FF8738] font-semibold">
                                {ln.consumedQty} {ln.controlledStockUnit}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums text-[#14B8A6] font-semibold">
                                {ln.returnedQty} {ln.controlledStockUnit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
