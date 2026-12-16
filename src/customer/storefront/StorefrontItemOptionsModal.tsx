import type { Dispatch, SetStateAction } from 'react';
import { X } from 'lucide-react';
import { formatFcfa } from '../../utils/format';
import type { MenuPortion } from '../../types';
import type { StorefrontMenuItem } from './storefrontTypes';

interface StorefrontItemOptionsModalProps {
  selectedItem: StorefrontMenuItem;
  selectedPortionId: string | null;
  onChangePortionId: (portionId: string) => void;
  chosenOpts: string[];
  onChangeChosenOpts: Dispatch<SetStateAction<string[]>>;
  itemNote: string;
  onChangeItemNote: (note: string) => void;
  selectedOptsDelta: number;
  onClose: () => void;
  onAdd: (
    item: StorefrontMenuItem,
    optIds: string[],
    note: string,
    portion: MenuPortion | null,
  ) => void;
}

export function StorefrontItemOptionsModal({
  selectedItem,
  selectedPortionId,
  onChangePortionId,
  chosenOpts,
  onChangeChosenOpts,
  itemNote,
  onChangeItemNote,
  selectedOptsDelta,
  onClose,
  onAdd,
}: StorefrontItemOptionsModalProps) {
  const activePortions = (selectedItem.portions || []).filter(
    (p) => p.active !== false,
  );
  const selectedPortion =
    activePortions.find((p) => p.id === selectedPortionId) ||
    activePortions[0] ||
    null;

  const basePrice = selectedPortion
    ? Number(selectedPortion.effectivePriceXof ?? selectedPortion.priceXof)
    : Number(selectedItem.effectivePriceXof ?? selectedItem.priceXof);
  const totalUnitPrice = basePrice + selectedOptsDelta;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[var(--rm-surface)] border border-[var(--rm-border)] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[var(--rm-ink)]">
              {selectedItem.name}
            </h3>
            <p className="text-sm font-bold text-[#FF8738] tabular-nums">
              {formatFcfa(totalUnitPrice)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--rm-ink-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {activePortions.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[var(--rm-ink)]">
                Portion / format
              </p>
              <span className="text-[11px] text-[var(--rm-ink-muted)]">
                Obligatoire
              </span>
            </div>
            {activePortions.map((por) => {
              const pPrice = Number(por.effectivePriceXof ?? por.priceXof);
              const checked = selectedPortion?.id === por.id;
              return (
                <label
                  key={por.id}
                  className={`flex items-center justify-between p-3 rounded-xl border text-xs cursor-pointer ${
                    checked
                      ? 'border-[#FF8738] bg-[#FF8738]/8'
                      : 'border-[var(--rm-border)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="sf_item_portion"
                      checked={checked}
                      onChange={() => onChangePortionId(por.id)}
                    />
                    <span className="font-semibold text-[var(--rm-ink)]">
                      {por.label}
                    </span>
                  </span>
                  <span className="tabular-nums font-bold text-[var(--rm-ink)]">
                    {pPrice < por.priceXof && (
                      <span className="line-through text-[var(--rm-ink-muted)] font-normal mr-1.5">
                        {formatFcfa(por.priceXof)}
                      </span>
                    )}
                    {formatFcfa(pPrice)}
                  </span>
                </label>
              );
            })}
          </div>
        )}

        {(selectedItem.optionGroups || []).map((grp) => (
          <div key={grp.id} className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[var(--rm-ink)]">{grp.name}</p>
              <span className="text-[11px] text-[var(--rm-ink-muted)]">
                {grp.required ? 'Obligatoire' : 'Facultatif'}
              </span>
            </div>
            {grp.choices.map((ch) => {
              const checked = chosenOpts.includes(ch.id);
              return (
                <label
                  key={ch.id}
                  className="flex items-center justify-between p-3 rounded-xl border border-[var(--rm-border)] text-xs cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type={grp.multiple ? 'checkbox' : 'radio'}
                      name={`sf_grp_${grp.id}`}
                      checked={checked}
                      onChange={(e) => {
                        if (grp.multiple) {
                          onChangeChosenOpts((prev) =>
                            e.target.checked
                              ? [...prev, ch.id]
                              : prev.filter((x) => x !== ch.id),
                          );
                        } else {
                          const ids = new Set(grp.choices.map((x) => x.id));
                          onChangeChosenOpts((prev) => [
                            ...prev.filter((x) => !ids.has(x)),
                            ch.id,
                          ]);
                        }
                      }}
                    />
                    <span>{ch.label}</span>
                  </span>
                  <span className="tabular-nums text-[var(--rm-ink-muted)]">
                    {ch.priceDeltaXof > 0
                      ? `+${formatFcfa(ch.priceDeltaXof)}`
                      : 'Inclus'}
                  </span>
                </label>
              );
            })}
          </div>
        ))}

        {selectedItem.options.map((opt) => (
          <label
            key={opt.id}
            className="flex items-center justify-between p-3 rounded-xl border border-[var(--rm-border)] text-xs cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={chosenOpts.includes(opt.id)}
                onChange={(e) => {
                  if (e.target.checked) {
                    onChangeChosenOpts((p) => [...p, opt.id]);
                  } else {
                    onChangeChosenOpts((p) => p.filter((x) => x !== opt.id));
                  }
                }}
              />
              <span>{opt.label}</span>
            </span>
            <span className="tabular-nums text-[var(--rm-ink-muted)]">
              {opt.priceDeltaXof > 0
                ? `+${formatFcfa(opt.priceDeltaXof)}`
                : 'Inclus'}
            </span>
          </label>
        ))}

        <input
          type="text"
          placeholder="Précision (ex: sans oignons, bien cuit)…"
          value={itemNote}
          onChange={(e) => onChangeItemNote(e.target.value)}
          className="w-full px-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
        />

        <button
          type="button"
          onClick={() => onAdd(selectedItem, chosenOpts, itemNote, selectedPortion)}
          className="w-full h-11 rounded-xl bg-[#FF8738] text-white text-sm font-bold cursor-pointer tabular-nums"
        >
          Ajouter au panier ({formatFcfa(totalUnitPrice)})
        </button>
      </div>
    </div>
  );
}
