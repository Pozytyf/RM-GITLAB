import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import {
  formatDateTimeFr,
  formatFcfa,
  parseDecimalInput,
  sanitizeDecimalInputText,
} from '../../utils/format';
import type { InventoryCount, StockItem, StockSection } from '../../types';

interface StockInventoryAuditSectionProps {
  stocks: StockItem[];
  inventoryCounts: InventoryCount[];
  canWriteStocks: boolean;
  showCountForm: boolean;
  setShowCountForm: (open: boolean) => void;
  countSection: 'ALL' | StockSection;
  onSelectCountSection: (sec: 'ALL' | StockSection) => void;
  countTitle: string;
  setCountTitle: (title: string) => void;
  countNotes: string;
  setCountNotes: (notes: string) => void;
  countDraftQty: Record<string, string>;
  setCountDraftQty: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  savingCount: boolean;
  onSubmitCount: (e: React.FormEvent) => void;
  validatingCountId?: string | null;
  onValidateCount?: (countId: string) => void;
}

export function StockInventoryAuditSection({
  stocks,
  inventoryCounts,
  canWriteStocks,
  showCountForm,
  setShowCountForm,
  countSection,
  onSelectCountSection,
  countTitle,
  setCountTitle,
  countNotes,
  setCountNotes,
  countDraftQty,
  setCountDraftQty,
  savingCount,
  onSubmitCount,
  validatingCountId,
  onValidateCount,
}: StockInventoryAuditSectionProps) {
  const { t } = useTranslation();
  const [countHistoryFilter, setCountHistoryFilter] = useState<'ALL' | StockSection>('ALL');
  const [expandedCountId, setExpandedCountId] = useState<string | null>(null);

  const scopedCountStocks =
    countSection === 'ALL'
      ? stocks
      : stocks.filter((st) => (st.stockSection || 'KITCHEN') === countSection);

  return (
    <div className="space-y-5" data-testid="inventory-counts-panel">
      {showCountForm && canWriteStocks && (
        <form
          onSubmit={onSubmitCount}
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                Comptage d’inventaire physique vs stock théorique
              </h2>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Enregistrez le comptage physique, puis cliquez sur « Valider le stock en présence » pour appliquer les écarts aux stocks.
              </p>
            </div>
            <div className="inline-flex p-1 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] gap-1">
              {(
                [
                  { id: 'ALL', label: `Complet (${stocks.length})` },
                  {
                    id: 'KITCHEN',
                    label: `Cuisine (${stocks.filter((s) => (s.stockSection || 'KITCHEN') === 'KITCHEN').length})`,
                  },
                  {
                    id: 'BEVERAGE',
                    label: `Boissons (${stocks.filter((s) => s.stockSection === 'BEVERAGE').length})`,
                  },
                ] as const
              ).map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`count-section-${sec.id}`}
                  onClick={() => onSelectCountSection(sec.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    countSection === sec.id
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  {sec.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Intitulé de session *
              </label>
              <input
                required
                type="text"
                value={countTitle}
                onChange={(e) => setCountTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Observations
              </label>
              <input
                type="text"
                placeholder="Fin de service, contrôle bar / cuisine..."
                value={countNotes}
                onChange={(e) => setCountNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-[var(--rm-border)] rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Article</th>
                  <th className="px-4 py-2.5 font-semibold">Section</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Stock théorique</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Stock physique compté</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Écart qté</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Écart valorisé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                {scopedCountStocks.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-xs text-[var(--rm-ink-muted)]"
                    >
                      Aucun article enregistré dans cette section.
                    </td>
                  </tr>
                ) : (
                  scopedCountStocks.map((st) => {
                    const rawVal = countDraftQty[st.id] ?? String(Math.max(0, Number(st.quantity) || 0));
                    const counted = parseDecimalInput(rawVal, 0, 0);
                    const varianceQty =
                      Math.round((counted - st.quantity) * 1000) / 1000;
                    const varianceXof = Math.round(varianceQty * st.unitCostXof);
                    const isBev = st.stockSection === 'BEVERAGE';
                    return (
                      <tr key={st.id}>
                        <td className="px-4 py-2 font-semibold text-[var(--rm-ink)]">
                          {st.name}
                        </td>
                        <td className="px-4 py-2 text-[var(--rm-ink-muted)]">
                          {isBev ? 'Boissons' : 'Cuisine'}
                        </td>
                        <td className="px-4 py-2 text-right text-[var(--rm-ink-muted)] tabular-nums">
                          {st.quantity} {st.unit}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            inputMode="decimal"
                            value={rawVal}
                            onChange={(e) =>
                              setCountDraftQty((prev) => ({
                                ...prev,
                                [st.id]: sanitizeDecimalInputText(e.target.value),
                              }))
                            }
                            className="w-28 px-2.5 py-1 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-right tabular-nums"
                          />
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-bold tabular-nums ${
                            varianceQty < 0
                              ? 'text-[#E05252]'
                              : varianceQty > 0
                                ? 'text-[#14B8A6]'
                                : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          {varianceQty > 0 ? `+${varianceQty}` : varianceQty} {st.unit}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-bold tabular-nums ${
                            varianceXof < 0
                              ? 'text-[#E05252]'
                              : varianceXof > 0
                                ? 'text-[#14B8A6]'
                                : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          {formatFcfa(varianceXof)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs font-bold text-[var(--rm-ink)] tabular-nums">
              Impact total estimé :{' '}
              {formatFcfa(
                scopedCountStocks.reduce((sum, st) => {
                  const counted = parseDecimalInput(
                    countDraftQty[st.id] ?? String(st.quantity),
                    0,
                    0,
                  );
                  return (
                    sum +
                    Math.round((counted - st.quantity) * st.unitCostXof)
                  );
                }, 0),
              )}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowCountForm(false)}
                className="px-4 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingCount || scopedCountStocks.length === 0}
                data-testid="submit-inventory-count-btn"
                className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingCount ? 'Enregistrement...' : 'Enregistrer le comptage (à valider)'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="flex items-center gap-1 p-1 rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] w-fit">
        {(
          [
            { id: 'ALL', label: 'Tous les inventaires' },
            { id: 'KITCHEN', label: 'Cuisine' },
            { id: 'BEVERAGE', label: 'Boissons & Bar' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setCountHistoryFilter(f.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              countHistoryFilter === f.id
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
        {inventoryCounts.filter(
          (c) =>
            countHistoryFilter === 'ALL' ||
            c.stockSection === countHistoryFilter,
        ).length === 0 ? (
          <p className="p-8 text-center text-xs text-[var(--rm-ink-muted)]">
            Aucune session d’inventaire physique enregistrée pour ce filtre.
          </p>
        ) : (
          <div className="divide-y divide-[var(--rm-border-subtle)]">
            {inventoryCounts
              .filter(
                (c) =>
                  countHistoryFilter === 'ALL' ||
                  c.stockSection === countHistoryFilter,
              )
              .map((cnt) => {
                const expanded = expandedCountId === cnt.id;
                const secLabel =
                  cnt.stockSection === 'BEVERAGE'
                    ? 'Boissons & Bar'
                    : cnt.stockSection === 'KITCHEN'
                      ? 'Cuisine'
                      : 'Complet';
                const isPending = cnt.status === 'PENDING_VALIDATION';
                return (
                  <div key={cnt.id} className="p-5 space-y-3" data-testid={`inventory-count-card-${cnt.id}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-[var(--rm-ink)]">
                            {cnt.title}
                          </span>
                          <span className="text-[11px] text-[var(--rm-ink-muted)]">
                            · {secLabel} ·{' '}
                            <span
                              className={`font-semibold ${
                                isPending ? 'text-[#D97706]' : 'text-[#14B8A6]'
                              }`}
                            >
                              {isPending
                                ? 'En attente de validation en présence'
                                : 'Stock en présence validé'}
                            </span>
                          </span>
                        </div>
                        <p className="text-xs text-[var(--rm-ink-muted)]">
                          Par {cnt.createdByName} ·{' '}
                          {formatDateTimeFr(cnt.validatedAt || cnt.createdAt)} ·{' '}
                          {cnt.lines.length} ligne(s)
                          {cnt.notes ? ` · ${cnt.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`font-extrabold text-sm tabular-nums ${
                            cnt.totalVarianceXof < 0
                              ? 'text-[#E05252]'
                              : cnt.totalVarianceXof > 0
                                ? 'text-[#14B8A6]'
                                : 'text-[var(--rm-ink)]'
                          }`}
                        >
                          Écart : {formatFcfa(cnt.totalVarianceXof)}
                        </span>
                        {isPending && canWriteStocks && onValidateCount && (
                          <button
                            type="button"
                            data-testid={`validate-inventory-count-${cnt.id}`}
                            disabled={validatingCountId === cnt.id}
                            onClick={() => onValidateCount(cnt.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {validatingCountId === cnt.id
                              ? 'Validation...'
                              : 'Valider le stock en présence'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCountId(expanded ? null : cnt.id)
                          }
                          className="px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                        >
                          {expanded ? 'Masquer' : 'Détails'}
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Imprimer</span>
                        </button>
                      </div>
                    </div>
                    {expanded && (
                      <div className="overflow-x-auto border border-[var(--rm-border)] rounded-lg">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                            <tr>
                              <th className="px-3 py-2 font-semibold">Article</th>
                              <th className="px-3 py-2 font-semibold text-right">Théorique</th>
                              <th className="px-3 py-2 font-semibold text-right">Compté</th>
                              <th className="px-3 py-2 font-semibold text-right">Écart</th>
                              <th className="px-3 py-2 font-semibold text-right">Valeur</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                            {cnt.lines.map((ln) => (
                              <tr key={ln.id}>
                                <td className="px-3 py-1.5 font-medium text-[var(--rm-ink)]">
                                  {ln.stockName}
                                </td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-[var(--rm-ink-muted)]">
                                  {ln.expectedQty} {ln.unit}
                                </td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-[var(--rm-ink)]">
                                  {ln.countedQty} {ln.unit}
                                </td>
                                <td
                                  className={`px-3 py-1.5 text-right tabular-nums font-bold ${
                                    ln.varianceQty < 0
                                      ? 'text-[#E05252]'
                                      : ln.varianceQty > 0
                                        ? 'text-[#14B8A6]'
                                        : 'text-[var(--rm-ink-muted)]'
                                  }`}
                                >
                                  {ln.varianceQty > 0 ? `+${ln.varianceQty}` : ln.varianceQty}{' '}
                                  {ln.unit}
                                </td>
                                <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-[var(--rm-ink)]">
                                  {formatFcfa(ln.varianceXof)}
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
