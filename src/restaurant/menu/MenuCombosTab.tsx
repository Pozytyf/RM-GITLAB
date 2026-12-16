import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { formatFcfa, normalizeSearchText, parseIntInput, preventDecimalKeyDown } from '../../utils/format';
import type { MenuCombo, MenuItem } from '../../types';

interface MenuCombosTabProps {
  combos: MenuCombo[];
  items: MenuItem[];
  showComboForm: boolean;
  onCloseForm: () => void;
  onReload: () => void;
  errorGenericText: string;
  canWrite: boolean;
}

interface ComboFormRow {
  label: string;
  quantity: number;
  menuItemId: string;
  unitPriceXof: number;
}

const DISCOUNT_PRESETS = [0, 5, 10, 15, 20] as const;

function getItemRealPrice(item: MenuItem | undefined): number {
  if (!item) return 0;
  return Math.max(0, Math.round(Number(item.effectivePriceXof ?? item.priceXof ?? 0)));
}

function createInitialRows(): ComboFormRow[] {
  return [
    { label: '', quantity: 1, menuItemId: '', unitPriceXof: 0 },
    { label: '', quantity: 1, menuItemId: '', unitPriceXof: 0 },
  ];
}

export function MenuCombosTab({
  combos,
  items,
  showComboForm,
  onCloseForm,
  onReload,
  errorGenericText,
  canWrite,
}: MenuCombosTabProps) {
  const { notify } = useToast();
  const [editingComboId, setEditingComboId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [discountError, setDiscountError] = useState<string | null>(null);

  const [comboForm, setComboForm] = useState<{
    name: string;
    description: string;
    discountPercent: number;
    isDailySpecial: boolean;
    items: ComboFormRow[];
  }>({
    name: '',
    description: '',
    discountPercent: 10,
    isDailySpecial: true,
    items: createInitialRows(),
  });

  const itemById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const quickFilteredItems = useMemo(() => {
    const q = normalizeSearchText(quickSearch);
    if (!q) return items.slice(0, 8);
    return items
      .filter((it) => normalizeSearchText(it.name).includes(q))
      .slice(0, 10);
  }, [items, quickSearch]);

  const resetForm = () => {
    setEditingComboId(null);
    setQuickSearch('');
    setDiscountError(null);
    setComboForm({
      name: '',
      description: '',
      discountPercent: 10,
      isDailySpecial: true,
      items: createInitialRows(),
    });
  };

  const startEditingCombo = (combo: MenuCombo) => {
    setEditingComboId(combo.id);
    setDiscountError(null);
    setQuickSearch('');
    const mappedRows: ComboFormRow[] = combo.items.map((ci) => {
      const matched = ci.menuItemId ? itemById.get(ci.menuItemId) : undefined;
      const unitPrice =
        ci.unitPriceXof !== undefined
          ? Math.max(0, Math.round(Number(ci.unitPriceXof)))
          : getItemRealPrice(matched);
      return {
        label: ci.label,
        quantity: Math.max(1, Number(ci.quantity || 1)),
        menuItemId: ci.menuItemId || '',
        unitPriceXof: unitPrice,
      };
    });
    setComboForm({
      name: combo.name,
      description: combo.description || '',
      discountPercent: Math.min(20, Math.max(0, Number(combo.discountPercent ?? 0))),
      isDailySpecial: Boolean(combo.isDailySpecial),
      items: mappedRows.length > 0 ? mappedRows : createInitialRows(),
    });
  };

  const addCatalogItemToCombo = (item: MenuItem) => {
    const unitPrice = getItemRealPrice(item);
    setComboForm((prev) => {
      const existingIdx = prev.items.findIndex((row) => row.menuItemId === item.id);
      if (existingIdx >= 0) {
        return {
          ...prev,
          items: prev.items.map((row, idx) =>
            idx === existingIdx
              ? { ...row, quantity: Math.min(20, row.quantity + 1), unitPriceXof: unitPrice }
              : row,
          ),
        };
      }
      const emptyIdx = prev.items.findIndex((row) => !row.menuItemId && !row.label.trim());
      if (emptyIdx >= 0) {
        return {
          ...prev,
          items: prev.items.map((row, idx) =>
            idx === emptyIdx
              ? { label: item.name, quantity: 1, menuItemId: item.id, unitPriceXof: unitPrice }
              : row,
          ),
        };
      }
      return {
        ...prev,
        items: [
          ...prev.items,
          { label: item.name, quantity: 1, menuItemId: item.id, unitPriceXof: unitPrice },
        ],
      };
    });
  };

  const resolvedRows = useMemo(
    () =>
      comboForm.items.map((row) => {
        const linked = row.menuItemId ? itemById.get(row.menuItemId) : undefined;
        const unitPrice = linked ? getItemRealPrice(linked) : Math.max(0, Math.round(row.unitPriceXof || 0));
        const quantity = Math.max(1, Math.min(20, Math.round(row.quantity || 1)));
        return {
          ...row,
          unitPrice,
          quantity,
          subtotal: unitPrice * quantity,
        };
      }),
    [comboForm.items, itemById],
  );

  const realTotalXof = useMemo(
    () => resolvedRows.reduce((sum, row) => sum + row.subtotal, 0),
    [resolvedRows],
  );

  const clampedDiscount = Math.min(20, Math.max(0, Number(comboForm.discountPercent) || 0));
  const finalPriceXof = Math.max(0, Math.round(realTotalXof * (1 - clampedDiscount / 100)));
  const savingsXof = Math.max(0, realTotalXof - finalPriceXof);

  const handleDiscountChange = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) {
      setDiscountError(null);
      setComboForm((prev) => ({ ...prev, discountPercent: 0 }));
      return;
    }
    if (rawValue > 20) {
      setDiscountError('La réduction maximale autorisée pour un combo est de 20 %.');
      setComboForm((prev) => ({ ...prev, discountPercent: 20 }));
      return;
    }
    if (rawValue < 0) {
      setDiscountError('La réduction doit être comprise entre 0 % et 20 %.');
      setComboForm((prev) => ({ ...prev, discountPercent: 0 }));
      return;
    }
    setDiscountError(null);
    setComboForm((prev) => ({
      ...prev,
      discountPercent: Math.round(rawValue),
    }));
  };

  const handleSubmitCombo = async (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = resolvedRows.filter((row) => row.label.trim().length > 0);
    if (validItems.length === 0) {
      notify('Sélectionnez ou ajoutez au moins un article dans le combo.', 'error');
      return;
    }
    if (realTotalXof <= 0) {
      notify('Sélectionnez des articles ou renseignez leur prix réel.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: comboForm.name.trim(),
        description: comboForm.description.trim(),
        isDailySpecial: comboForm.isDailySpecial,
        basePriceXof: realTotalXof,
        discountPercent: clampedDiscount,
        priceXof: finalPriceXof,
        items: validItems.map((row) => ({
          label: row.label.trim(),
          quantity: row.quantity,
          ...(row.menuItemId ? { menuItemId: row.menuItemId } : {}),
          unitPriceXof: row.unitPrice,
        })),
      };

      if (editingComboId) {
        await apiFetch(`/api/restaurant/combos/${editingComboId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Combo mis à jour.', 'success');
      } else {
        await apiFetch('/api/restaurant/combos', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Combo créé et publié sur la carte.', 'success');
      }
      resetForm();
      onCloseForm();
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleComboActive = async (c: MenuCombo) => {
    try {
      await apiFetch(`/api/restaurant/combos/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !c.active }),
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    }
  };

  const deleteCombo = async (id: string) => {
    try {
      await apiFetch(`/api/restaurant/combos/${id}`, { method: 'DELETE' });
      if (editingComboId === id) {
        resetForm();
      }
      notify('Formule supprimée.', 'info');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    }
  };

  const isFormOpen = canWrite && (showComboForm || editingComboId !== null);

  return (
    <div className="space-y-5" data-testid="combos-panel">
      {isFormOpen && (
        <form
          onSubmit={handleSubmitCombo}
          data-testid="combo-config-form"
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                {editingComboId ? 'Modifier le combo' : 'Configurer un combo ou une formule'}
              </h2>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                Associez les articles de votre carte pour additionner leurs prix réels et appliquez une réduction jusqu’à 20 %.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                resetForm();
                onCloseForm();
              }}
              aria-label="Fermer le formulaire combo"
              className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5">
              <label className="block text-xs font-semibold mb-1">Nom du combo *</label>
              <input
                required
                type="text"
                data-testid="combo-name-input"
                placeholder="Ex : Combo Dîner Kedjenou & Choukouya"
                value={comboForm.name}
                onChange={(e) => setComboForm({ ...comboForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-xs font-semibold mb-1">Description courte</label>
              <input
                type="text"
                data-testid="combo-desc-input"
                placeholder="Ex : Kedjenou de poulet + Vin + Eau + Choukouya"
                value={comboForm.description}
                onChange={(e) =>
                  setComboForm({ ...comboForm, description: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
              />
            </div>
            <label className="md:col-span-3 flex items-center gap-2 md:pt-6 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={comboForm.isDailySpecial}
                onChange={(e) =>
                  setComboForm({ ...comboForm, isDailySpecial: e.target.checked })
                }
              />
              <span>Mettre en avant (Menu du jour)</span>
            </label>
          </div>

          {/* Quick Add Bar from restaurant articles */}
          {items.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[var(--rm-bg)] border border-[var(--rm-border)] space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--rm-ink)]">
                  Ajout rapide depuis vos articles
                </span>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={quickSearch}
                    onChange={(e) => setQuickSearch(e.target.value)}
                    placeholder="Rechercher un plat, vin, eau…"
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickFilteredItems.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    data-testid={`combo-quick-add-${it.id}`}
                    onClick={() => addCatalogItemToCombo(it)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-xs font-medium text-[var(--rm-ink)] cursor-pointer transition-colors"
                  >
                    <Plus className="w-3 h-3 text-[#FF8738]" />
                    <span>{it.name}</span>
                    <span className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                      {formatFcfa(getItemRealPrice(it))}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Selected combo rows */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--rm-ink)]">
                Articles inclus et prix réels
              </span>
              <button
                type="button"
                onClick={() =>
                  setComboForm((prev) => ({
                    ...prev,
                    items: [
                      ...prev.items,
                      { label: '', quantity: 1, menuItemId: '', unitPriceXof: 0 },
                    ],
                  }))
                }
                className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
              >
                + Ajouter une ligne
              </button>
            </div>

            <div className="space-y-2">
              {resolvedRows.map((ci, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-bg)]/50"
                >
                  <select
                    data-testid={`combo-row-select-${idx}`}
                    value={ci.menuItemId}
                    onChange={(e) => {
                      const found = itemById.get(e.target.value);
                      setComboForm((prev) => ({
                        ...prev,
                        items: prev.items.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                menuItemId: e.target.value,
                                label: found ? found.name : row.label,
                                unitPriceXof: found ? getItemRealPrice(found) : row.unitPriceXof,
                              }
                            : row,
                        ),
                      }));
                    }}
                    className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                  >
                    <option value="">Choisir un article du menu…</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({formatFcfa(getItemRealPrice(it))})
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    placeholder="Libellé affiché sur la carte"
                    value={ci.label}
                    onChange={(e) =>
                      setComboForm((prev) => ({
                        ...prev,
                        items: prev.items.map((row, i) =>
                          i === idx ? { ...row, label: e.target.value } : row,
                        ),
                      }))
                    }
                    className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                  />

                  <div className="sm:col-span-2 flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--rm-ink-muted)]">Qté</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      inputMode="numeric"
                      onKeyDown={(e) => preventDecimalKeyDown(e)}
                      data-testid={`combo-row-qty-${idx}`}
                      value={ci.quantity}
                      onChange={(e) =>
                        setComboForm((prev) => ({
                          ...prev,
                          items: prev.items.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  quantity: parseIntInput(e.target.value, 1, 1, 20),
                                }
                              : row,
                          ),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-2 text-right">
                    {ci.menuItemId ? (
                      <p
                        data-testid={`combo-row-subtotal-${idx}`}
                        className="text-xs font-bold text-[var(--rm-ink)] tabular-nums"
                      >
                        {formatFcfa(ci.subtotal)}
                      </p>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        step={50}
                        inputMode="numeric"
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        placeholder="Prix unitaire"
                        value={ci.unitPriceXof || ''}
                        onChange={(e) =>
                          setComboForm((prev) => ({
                            ...prev,
                            items: prev.items.map((row, i) =>
                              i === idx
                                ? { ...row, unitPriceXof: parseIntInput(e.target.value, 0, 0) }
                                : row,
                            ),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-right tabular-nums"
                      />
                    )}
                  </div>

                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setComboForm((prev) => ({
                          ...prev,
                          items:
                            prev.items.length > 1
                              ? prev.items.filter((_, i) => i !== idx)
                              : [{ label: '', quantity: 1, menuItemId: '', unitPriceXof: 0 }],
                        }))
                      }
                      aria-label="Retirer cette ligne"
                      className="p-1.5 text-[#E05252] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Real price + 0..20% discount calculation */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-[var(--rm-border-subtle)]">
            <div className="lg:col-span-7 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="combo-discount-input"
                  className="text-xs font-semibold text-[var(--rm-ink)]"
                >
                  Taux de réduction sur le combo (0 % à 20 % max)
                </label>
                <span className="text-xs font-bold text-[#FF8738] tabular-nums">
                  -{clampedDiscount} %
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="combo-discount-input"
                  data-testid="combo-discount-input"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  inputMode="numeric"
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  value={comboForm.discountPercent}
                  onChange={(e) => handleDiscountChange(parseIntInput(e.target.value, 0, 0, 20))}
                  className="w-24 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm font-bold tabular-nums"
                />
                <input
                  type="range"
                  min={0}
                  max={20}
                  step={1}
                  aria-label="Curseur taux de réduction"
                  value={clampedDiscount}
                  onChange={(e) => handleDiscountChange(Number(e.target.value))}
                  className="flex-1 min-w-[140px] accent-[#FF8738] cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {DISCOUNT_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => handleDiscountChange(pct)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition-colors tabular-nums ${
                        clampedDiscount === pct
                          ? 'bg-[#FF8738] text-white border-[#FF8738]'
                          : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:border-[#FF8738]'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              {discountError && (
                <p className="text-xs font-semibold text-[#E05252]">{discountError}</p>
              )}
            </div>

            <div className="lg:col-span-5 p-3.5 rounded-xl bg-[var(--rm-bg)] border border-[var(--rm-border)] space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                <span>Prix réel cumulé des articles</span>
                <span data-testid="combo-real-total" className="font-semibold tabular-nums">
                  {formatFcfa(realTotalXof)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-[#14B8A6]">
                <span>Réduction appliquée (-{clampedDiscount} %)</span>
                <span data-testid="combo-savings-amount" className="font-semibold tabular-nums">
                  -{formatFcfa(savingsXof)}
                </span>
              </div>
              <div className="pt-1.5 border-t border-[var(--rm-border-subtle)] flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--rm-ink)]">
                  Prix final du combo
                </span>
                <span
                  data-testid="combo-final-price"
                  className="text-base font-extrabold text-[#FF8738] tabular-nums"
                >
                  {formatFcfa(finalPriceXof)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                resetForm();
                onCloseForm();
              }}
              className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink-muted)] cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="combo-submit-btn"
              className="px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#EA580C] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {saving
                ? 'Enregistrement…'
                : editingComboId
                  ? 'Mettre à jour le combo'
                  : 'Enregistrer le combo'}
            </button>
          </div>
        </form>
      )}

      {combos.length === 0 ? (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-8 text-center text-sm text-[var(--rm-ink-muted)]">
          Aucun combo configuré pour le moment. Composez un menu combiné pour proposer une remise jusqu’à 20 % sur vos plats et boissons.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {combos.map((c) => {
            const basePrice = Number(c.basePriceXof ?? 0);
            const discountPct = Number(c.discountPercent ?? 0);
            const hasDiscount = basePrice > c.priceXof && discountPct > 0;
            return (
              <div
                key={c.id}
                data-testid={`combo-card-${c.id}`}
                className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#FF8738]">
                      {c.isDailySpecial ? 'Menu du jour' : 'Combo'}
                      {hasDiscount ? ` · -${discountPct} %` : ''}
                    </span>
                    <span
                      className={
                        c.active
                          ? 'text-[#14B8A6] font-semibold'
                          : 'text-[#E05252] font-semibold'
                      }
                    >
                      {c.active ? 'Actif' : 'Inactif'}
                    </span>
                  </div>
                  <h3 className="mt-1 text-base font-bold text-[var(--rm-ink)]">{c.name}</h3>
                  {c.description && (
                    <p className="text-xs text-[var(--rm-ink-muted)] mt-1">{c.description}</p>
                  )}
                  <ul className="mt-2.5 space-y-1 text-xs text-[var(--rm-ink-muted)]">
                    {c.items.map((ci, idx) => (
                      <li key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          {ci.quantity}× {ci.label}
                        </span>
                        {ci.unitPriceXof !== undefined && ci.unitPriceXof > 0 && (
                          <span className="shrink-0 tabular-nums text-[11px]">
                            {formatFcfa(ci.unitPriceXof * ci.quantity)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-[var(--rm-border-subtle)] flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-extrabold text-sm tabular-nums text-[var(--rm-ink)]">
                      {formatFcfa(c.priceXof)}
                    </span>
                    {hasDiscount && (
                      <span className="text-xs text-[var(--rm-ink-muted)] line-through tabular-nums">
                        {formatFcfa(basePrice)}
                      </span>
                    )}
                  </div>
                  {canWrite && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEditingCombo(c)}
                        aria-label={`Modifier ${c.name}`}
                        className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:border-[#FF8738] hover:text-[var(--rm-ink)] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleComboActive(c)}
                        className="px-2.5 py-1 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
                      >
                        {c.active ? 'Désactiver' : 'Activer'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteCombo(c.id)}
                        className="p-1.5 text-[#E05252] cursor-pointer"
                        aria-label={`Supprimer ${c.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
