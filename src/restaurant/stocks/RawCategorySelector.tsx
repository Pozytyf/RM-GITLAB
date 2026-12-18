import React, { useMemo, useState } from 'react';
import { FolderPlus, Check, X } from 'lucide-react';
import {
  DEFAULT_RAW_BULK_CATEGORIES,
  normalizeRawCategoryName,
} from '../../shared/stockCategories';
import type { StockRawCategory } from '../../types';

interface RawCategorySelectorProps {
  value: string;
  onChange: (categoryName: string) => void;
  rawCategories: StockRawCategory[];
  onCreateCategory?: (name: string) => Promise<string | null>;
  label?: string;
  emptyOptionLabel?: string;
  allowAllOption?: boolean;
  allOptionValue?: string;
  allOptionLabel?: string;
  testIdPrefix?: string;
  compact?: boolean;
}

export function RawCategorySelector({
  value,
  onChange,
  rawCategories,
  onCreateCategory,
  label = 'Catégorie de stock brut',
  emptyOptionLabel = 'Non classé',
  allowAllOption = false,
  allOptionValue = 'ALL',
  allOptionLabel = 'Toutes les catégories brut',
  testIdPrefix = 'raw-category',
  compact = false,
}: RawCategorySelectorProps) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [saving, setSaving] = useState(false);

  const categoryNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (raw: string) => {
      const clean = normalizeRawCategoryName(raw);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(clean);
    };
    for (const def of DEFAULT_RAW_BULK_CATEGORIES) push(def);
    for (const rc of rawCategories) push(rc.name);
    if (value && value !== allOptionValue) push(value);
    return list;
  }, [rawCategories, value, allOptionValue]);

  const handleConfirmCreate = async () => {
    if (!onCreateCategory) return;
    const clean = normalizeRawCategoryName(draftName);
    if (clean.length < 2) return;
    setSaving(true);
    try {
      const createdName = await onCreateCategory(clean);
      if (createdName) {
        onChange(createdName);
        setDraftName('');
        setCreating(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        {label && (
          <label className="block text-xs font-semibold text-[var(--rm-ink)]">
            {label}
          </label>
        )}
        {onCreateCategory && !creating && (
          <button
            type="button"
            data-testid={`${testIdPrefix}-new-btn`}
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF8738] hover:underline cursor-pointer shrink-0"
          >
            <FolderPlus className="w-3 h-3" />
            <span>Créer une catégorie</span>
          </button>
        )}
      </div>

      <select
        data-testid={`${testIdPrefix}-select`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs sm:text-sm'
        }`}
      >
        {allowAllOption && <option value={allOptionValue}>{allOptionLabel}</option>}
        <option value="">{emptyOptionLabel}</option>
        {categoryNames.map((cat) => (
          <option key={cat} value={cat}>
            {cat}
          </option>
        ))}
      </select>

      {creating && onCreateCategory && (
        <div
          data-testid={`${testIdPrefix}-create-box`}
          className="flex items-center gap-1.5 rounded-lg border border-[#FF8738]/40 bg-[var(--rm-surface-muted)] p-2"
        >
          <input
            type="text"
            data-testid={`${testIdPrefix}-new-input`}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleConfirmCreate();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setCreating(false);
                setDraftName('');
              }
            }}
            placeholder="Ex: Gibiers, Épices locales, Congelés..."
            maxLength={80}
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
            autoFocus
          />
          <button
            type="button"
            data-testid={`${testIdPrefix}-save-btn`}
            disabled={saving || draftName.trim().length < 2}
            onClick={() => void handleConfirmCreate()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Check className="w-3 h-3" />
            <span>{saving ? '...' : 'Créer'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setDraftName('');
            }}
            aria-label="Annuler"
            className="p-1.5 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
