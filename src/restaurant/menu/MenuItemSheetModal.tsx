import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Link2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ResilientImage } from '../../components/ResilientImage';
import {
  normalizeSearchText,
  parseIntInput,
  preventDecimalKeyDown,
  sanitizeDigitsOnly,
} from '../../utils/format';
import {
  PRESET_DISH_IMAGES,
  optimizeImageFileToDataUrl,
  validateMenuImageUrl,
} from './imageUpload';
import {
  MENU_TEMPLATE_LIBRARY,
  matchRestaurantCategoryId,
  type MenuTemplateItem,
} from './menuTemplateLibrary';
import type {
  MenuCategory,
  MenuItem,
  MenuOption,
  MenuOptionGroup,
  MenuPortion,
} from '../../types';

export interface MenuItemSheetSubmitPayload {
  categoryId: string;
  name: string;
  description: string;
  priceXof: number;
  costPriceXof: number;
  imageUrl: string | null;
  available: boolean;
  stockTrackingEnabled: boolean;
  stockQuantity?: number | null;
  stockMinQuantity: number;
  sortOrder: number;
  portions: Array<{
    id?: string;
    label: string;
    priceXof: number;
    costPriceXof?: number | null;
    stockMultiplier: number;
    isDefault: boolean;
    active: boolean;
  }>;
  options: Array<{ id?: string; label: string; priceDeltaXof: number }>;
  optionGroups: MenuOptionGroup[];
}

interface DraftPortionRow {
  localId: string;
  id?: string;
  label: string;
  priceXof: number;
  stockMultiplier: number;
  isDefault: boolean;
  active: boolean;
}

interface DraftOptionRow {
  localId: string;
  id?: string;
  label: string;
  priceDeltaXof: number;
}

interface DraftOptionGroupRow {
  localId: string;
  id: string;
  name: string;
  required: boolean;
  multiple: boolean;
  choices: DraftOptionRow[];
}

interface MenuItemSheetModalProps {
  open: boolean;
  editingItem: MenuItem | null;
  categories: MenuCategory[];
  onClose: () => void;
  onSubmit: (
    payload: MenuItemSheetSubmitPayload,
    editingItemId?: string,
  ) => Promise<void>;
}

export function MenuItemSheetModal({
  open,
  editingItem,
  categories,
  onClose,
  onSubmit,
}: MenuItemSheetModalProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  const [categoryId, setCategoryId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [priceInput, setPriceInput] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [available, setAvailable] = useState<boolean>(true);
  const [stockQuantityInput, setStockQuantityInput] = useState<string>('');
  const [stockQuantityDirty, setStockQuantityDirty] = useState(false);
  const [stockMinQuantity, setStockMinQuantity] = useState(0);
  const [sortOrder, setSortOrder] = useState<number>(10);
  const [portions, setPortions] = useState<DraftPortionRow[]>([]);
  const [options, setOptions] = useState<DraftOptionRow[]>([]);
  const [optionGroups, setOptionGroups] = useState<DraftOptionGroupRow[]>([]);

  const [showPortionsPanel, setShowPortionsPanel] = useState(false);
  const [showOptionsPanel, setShowOptionsPanel] = useState(false);
  const [showStockHistory, setShowStockHistory] = useState(false);

  const [libraryOpen, setLibraryOpen] = useState<boolean>(true);
  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [libraryCategoryId, setLibraryCategoryId] = useState<string>('ALL');
  const [appliedTemplate, setAppliedTemplate] = useState<{
    name: string;
    categoryLabel: string;
  } | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const priceXof = Math.max(0, Math.trunc(Number(priceInput) || 0));

  useEffect(() => {
    if (!open) return;

    if (editingItem) {
      setCategoryId(editingItem.categoryId || categories[0]?.id || '');
      setName(editingItem.name);
      setDescription(editingItem.description || '');
      setPriceInput(String(Math.max(0, Math.round(Number(editingItem.priceXof ?? 0)))));
      setImageUrl(editingItem.imageUrl || '');
      setAvailable(editingItem.available);
      const hasStockQty =
        editingItem.stockQuantity !== null &&
        editingItem.stockQuantity !== undefined;
      setStockQuantityInput(
        hasStockQty
          ? String(Math.max(0, Math.trunc(Number(editingItem.stockQuantity))))
          : editingItem.stockTrackingEnabled
            ? '0'
            : '',
      );
      setStockQuantityDirty(false);
      setStockMinQuantity(Math.max(0, Math.trunc(Number(editingItem.stockMinQuantity ?? 0))));
      setSortOrder(Math.max(0, Math.trunc(Number(editingItem.sortOrder ?? 10))));

      const loadedPortions: DraftPortionRow[] = (editingItem.portions || []).map(
        (p: MenuPortion, idx) => ({
          localId: `${p.id || 'portion'}-${idx}`,
          id: p.id,
          label: p.label,
          priceXof: Number(p.priceXof) || 0,
          stockMultiplier:
            Number(p.stockMultiplier) > 0 ? Number(p.stockMultiplier) : 1,
          isDefault: Boolean(p.isDefault),
          active: p.active !== false,
        }),
      );
      const loadedOptions: DraftOptionRow[] = (editingItem.options || []).map(
        (opt: MenuOption, idx) => ({
          localId: `${opt.id}-${idx}`,
          id: opt.id,
          label: opt.label,
          priceDeltaXof: opt.priceDeltaXof,
        }),
      );
      const loadedGroups: DraftOptionGroupRow[] = (
        editingItem.optionGroups || []
      ).map((grp, idx) => ({
        localId: `${grp.id}-${idx}`,
        id: grp.id,
        name: grp.name,
        required: Boolean(grp.required),
        multiple: Boolean(grp.multiple),
        choices: (grp.choices || []).map((ch, cIdx) => ({
          localId: `${ch.id}-${cIdx}`,
          id: ch.id,
          label: ch.label,
          priceDeltaXof: ch.priceDeltaXof,
        })),
      }));

      setPortions(loadedPortions);
      setOptions(loadedOptions);
      setOptionGroups(loadedGroups);
      setShowPortionsPanel(loadedPortions.length > 0);
      setShowOptionsPanel(loadedOptions.length > 0 || loadedGroups.length > 0);
      setShowStockHistory(false);
      setLibraryOpen(false);
    } else {
      setCategoryId(categories[0]?.id || '');
      setName('');
      setDescription('');
      setPriceInput('');
      setImageUrl('');
      setAvailable(true);
      setStockQuantityInput('');
      setStockQuantityDirty(false);
      setStockMinQuantity(0);
      setSortOrder(10);
      setPortions([]);
      setOptions([]);
      setOptionGroups([]);
      setShowPortionsPanel(false);
      setShowOptionsPanel(false);
      setShowStockHistory(false);
      setLibraryOpen(true);
    }

    setLibrarySearch('');
    setLibraryCategoryId('ALL');
    setAppliedTemplate(null);
    setPhotoError(null);
    setDragActive(false);
  }, [categories, editingItem, open]);

  const totalLibraryItemsCount = useMemo(
    () => MENU_TEMPLATE_LIBRARY.reduce((sum, cat) => sum + cat.items.length, 0),
    [],
  );

  const libraryBaseMatches = useMemo(() => {
    const q = normalizeSearchText(librarySearch);
    return MENU_TEMPLATE_LIBRARY.flatMap((cat) =>
      cat.items
        .filter((item) => {
          if (!q) return true;
          const haystack = normalizeSearchText(
            [
              cat.label,
              cat.shortLabel,
              item.name,
              item.description,
              ...(item.variants || []),
            ].join(' '),
          );
          return haystack.includes(q);
        })
        .map((item) => ({
          ...item,
          categoryLabel: cat.label,
        })),
    );
  }, [librarySearch]);

  const libraryCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of libraryBaseMatches) {
      counts.set(item.categoryId, (counts.get(item.categoryId) || 0) + 1);
    }
    return counts;
  }, [libraryBaseMatches]);

  const filteredLibraryItems = useMemo(() => {
    if (libraryCategoryId === 'ALL') return libraryBaseMatches;
    return libraryBaseMatches.filter(
      (item) => item.categoryId === libraryCategoryId,
    );
  }, [libraryBaseMatches, libraryCategoryId]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === categoryId) || null,
    [categories, categoryId],
  );

  const hasPriceEntered = priceInput.trim() !== '';

  if (!open) return null;

  const handleApplyLibraryTemplate = (
    item: MenuTemplateItem & { categoryLabel: string },
    chosenName?: string,
  ) => {
    const finalName = (chosenName || item.name).trim();
    setName(finalName);
    setDescription(item.description);
    const matchedCategoryId = matchRestaurantCategoryId(
      categories,
      item.categoryId,
    );
    if (matchedCategoryId) {
      setCategoryId(matchedCategoryId);
    }
    if (!editingItem) {
      setPriceInput('');
    }
    setAppliedTemplate({
      name: finalName,
      categoryLabel: item.categoryLabel,
    });
    setLibraryOpen(false);
    setTimeout(() => {
      priceInputRef.current?.focus();
    }, 120);
  };

  const processPhotoFile = async (file: File | undefined | null) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      const optimizedDataUrl = await optimizeImageFileToDataUrl(file);
      setImageUrl(optimizedDataUrl);
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : t('menu.photoInvalidError'),
      );
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    void processPhotoFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    void processPhotoFile(file);
  };

  const handleAddPortion = () => {
    setShowPortionsPanel(true);
    setPortions((prev) => {
      const hasDefault = prev.some((p) => p.isDefault);
      return [
        ...prev,
        {
          localId: `por-${Date.now()}-${Math.random()}`,
          label: '',
          priceXof:
            prev.length === 0
              ? priceXof
              : Math.round((priceXof * 0.6) / 100) * 100,
          stockMultiplier: prev.length === 0 ? 1 : 0.5,
          isDefault: !hasDefault,
          active: true,
        },
      ];
    });
  };

  const handleApplyPortionPreset = (preset: 'DISH' | 'LIQUOR') => {
    setShowPortionsPanel(true);
    if (preset === 'DISH') {
      const fullPrice = priceXof > 0 && priceXof !== 5000 ? priceXof : 12000;
      const halfPrice =
        priceXof > 0 && priceXof !== 5000
          ? Math.round((priceXof * 0.58) / 100) * 100
          : 7000;
      setPortions([
        {
          localId: `por-${Date.now()}-1`,
          label: 'Entier',
          priceXof: fullPrice,
          stockMultiplier: 1,
          isDefault: true,
          active: true,
        },
        {
          localId: `por-${Date.now()}-2`,
          label: 'Demi',
          priceXof: halfPrice,
          stockMultiplier: 0.5,
          isDefault: false,
          active: true,
        },
      ]);
      setPriceInput(String(fullPrice));
    } else {
      const bottlePrice = priceXof > 0 && priceXof !== 5000 ? priceXof : 40000;
      setPortions([
        {
          localId: `por-${Date.now()}-1`,
          label: 'Bouteille',
          priceXof: bottlePrice,
          stockMultiplier: 1,
          isDefault: true,
          active: true,
        },
        {
          localId: `por-${Date.now()}-2`,
          label: 'Tournée',
          priceXof: 3000,
          stockMultiplier: 0.1,
          isDefault: false,
          active: true,
        },
      ]);
      setPriceInput(String(bottlePrice));
    }
  };

  const handleAddOption = () => {
    setShowOptionsPanel(true);
    setOptions((prev) => [
      ...prev,
      {
        localId: `opt-${Date.now()}-${Math.random()}`,
        label: '',
        priceDeltaXof: 0,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = imageUrl.trim();
    if (trimmedUrl && !validateMenuImageUrl(trimmedUrl)) {
      setPhotoError(t('menu.photoInvalidError'));
      return;
    }

    setSaving(true);
    try {
      const validPortions = portions
        .filter((p) => p.label.trim().length > 0)
        .map((p, idx) => ({
          id: p.id,
          label: p.label.trim(),
          priceXof: Math.max(0, Math.round(Number(p.priceXof) || 0)),
          stockMultiplier: Math.max(
            0.01,
            Math.round((Number(p.stockMultiplier) || 1) * 1000) / 1000,
          ),
          isDefault: p.isDefault,
          active: p.active,
          idx,
        }));
      if (validPortions.length > 0 && !validPortions.some((p) => p.isDefault)) {
        const firstActiveIdx = validPortions.findIndex((p) => p.active);
        const fallbackIdx = firstActiveIdx >= 0 ? firstActiveIdx : 0;
        validPortions[fallbackIdx].isDefault = true;
      }
      const defaultPortion =
        validPortions.find((p) => p.isDefault) || validPortions[0];
      const basePrice = Math.max(0, Math.round(Number(priceXof) || 0));

      const hasStockQtyEntered = stockQuantityInput.trim() !== '';
      const parsedStockQty = hasStockQtyEntered
        ? parseIntInput(stockQuantityInput, 0, 0)
        : null;
      const shouldTrackStock = hasStockQtyEntered
        ? true
        : Boolean(editingItem?.stockTrackingEnabled);

      await onSubmit(
        {
          categoryId,
          name: name.trim(),
          description: description.trim(),
          priceXof:
            defaultPortion && basePrice === 0
              ? defaultPortion.priceXof
              : basePrice,
          costPriceXof: editingItem?.costPriceXof ?? 0,
          imageUrl: trimmedUrl || null,
          available,
          stockTrackingEnabled: shouldTrackStock,
          ...(hasStockQtyEntered && (!editingItem || stockQuantityDirty)
            ? { stockQuantity: parsedStockQty }
            : {}),
          stockMinQuantity: Math.max(0, Math.trunc(Number(stockMinQuantity) || 0)),
          sortOrder: Math.max(0, Math.trunc(Number(sortOrder) || 0)),
          portions: validPortions.map(({ idx: _idx, ...rest }) => rest),
          options: options
            .filter((o) => o.label.trim().length > 0)
            .map((o) => ({
              id: o.id,
              label: o.label.trim(),
              priceDeltaXof: Math.max(0, Math.round(Number(o.priceDeltaXof) || 0)),
            })),
          optionGroups: optionGroups
            .filter((g) => g.name.trim().length > 0)
            .map((g) => ({
              id: g.id,
              name: g.name.trim(),
              required: g.required,
              multiple: g.multiple,
              choices: g.choices
                .filter((ch) => ch.label.trim().length > 0)
                .map((ch, idx) => ({
                  id: ch.id || `opt_${Date.now()}_${idx}`,
                  label: ch.label.trim(),
                  priceDeltaXof: Math.max(
                    0,
                    Math.round(Number(ch.priceDeltaXof) || 0),
                  ),
                })),
            }))
            .filter((g) => g.choices.length > 0),
        },
        editingItem?.id,
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-testid="menu-item-sheet-modal"
        className="fixed inset-0 z-50 bg-[#0B1220]/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      >
        <motion.form
          initial={{ opacity: 0, scale: 0.98, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          onSubmit={handleSubmit}
          className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        >
          {/* Header */}
          <div className="px-6 py-4 border-b border-[var(--rm-border)] flex items-center justify-between gap-4 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-extrabold text-[var(--rm-ink)]">
                  {editingItem
                    ? t('menu.sheetEditTitle', { name: editingItem.name })
                    : t('menu.sheetCreateTitle')}
                </h2>
                {selectedCategory && (
                  <span className="text-xs font-semibold text-[var(--rm-ink-muted)]">
                    · {selectedCategory.name} (
                    {selectedCategory.station === 'BAR'
                      ? t('common.bar')
                      : t('common.kitchen')}
                    )
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                {t('menu.sheetSubtitle')}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="toggle-menu-library-btn"
                onClick={() => setLibraryOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  libraryOpen
                    ? 'border-[#FF8738] bg-[#FF8738]/10 text-[#FF8738]'
                    : 'border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[var(--rm-ink)] hover:border-[#FF8738]'
                }`}
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>Bibliothèque de menu</span>
                {libraryOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="p-2 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Shared Menu Template Library */}
            <div
              data-testid="menu-template-library-section"
              className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] overflow-hidden"
            >
              <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[var(--rm-surface)] border-b border-[var(--rm-border-subtle)]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <BookMarked className="w-4 h-4 text-[#FF8738] shrink-0" />
                    <h3 className="text-xs font-bold text-[var(--rm-ink)]">
                      Bibliothèque de menu partagée ({totalLibraryItemsCount} modèles)
                    </h3>
                  </div>
                  <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                    {appliedTemplate
                      ? `Modèle « ${appliedTemplate.name} » chargé sans tarif — renseignez votre prix et votre stock.`
                      : 'Sélectionnez un plat ou une boisson pour pré-remplir le nom et la description.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLibraryOpen((v) => !v)}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  {libraryOpen
                    ? 'Masquer la bibliothèque'
                    : appliedTemplate
                      ? 'Changer de modèle'
                      : 'Ouvrir la bibliothèque'}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {libraryOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="p-4 space-y-3"
                  >
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        data-testid="menu-library-search-input"
                        value={librarySearch}
                        onChange={(e) => setLibrarySearch(e.target.value)}
                        placeholder="Rechercher un plat, accompagnement, dessert ou boisson (ex: Garba, Bissap, Poulet)…"
                        className="w-full pl-8 pr-8 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                      />
                      {librarySearch && (
                        <button
                          type="button"
                          onClick={() => setLibrarySearch('')}
                          aria-label="Effacer la recherche"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setLibraryCategoryId('ALL')}
                        className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          libraryCategoryId === 'ALL'
                            ? 'text-white border-transparent'
                            : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)]'
                        }`}
                      >
                        {libraryCategoryId === 'ALL' && (
                          <motion.span
                            layoutId="library-active-cat"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                          />
                        )}
                        <span className="relative z-10">Toutes</span>
                        <span
                          className={`relative z-10 tabular-nums text-[10px] ${
                            libraryCategoryId === 'ALL'
                              ? 'text-white/80'
                              : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          ({libraryBaseMatches.length})
                        </span>
                      </button>
                      {MENU_TEMPLATE_LIBRARY.map((cat) => {
                        const active = libraryCategoryId === cat.id;
                        const count = libraryCategoryCounts.get(cat.id) || 0;
                        const isDimmed =
                          !active && count === 0 && librarySearch.trim().length > 0;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            title={cat.label}
                            data-testid={`menu-library-cat-${cat.id}`}
                            onClick={() => setLibraryCategoryId(cat.id)}
                            className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              active
                                ? 'text-white border-transparent'
                                : isDimmed
                                  ? 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)]/50 border-[var(--rm-border-subtle)] hover:text-[var(--rm-ink)]'
                                  : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)] hover:border-[#FF8738]/60'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="library-active-cat"
                                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                                className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                              />
                            )}
                            <span className="relative z-10">{cat.shortLabel}</span>
                            <span
                              className={`relative z-10 tabular-nums text-[10px] ${
                                active
                                  ? 'text-white/80'
                                  : 'text-[var(--rm-ink-muted)]'
                              }`}
                            >
                              ({count})
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {filteredLibraryItems.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--rm-ink-muted)]">
                        Aucun article de la bibliothèque ne correspond à votre recherche.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto pr-1">
                        {filteredLibraryItems.map((tpl) => {
                          const isSelected = appliedTemplate?.name === tpl.name;
                          return (
                            <div
                              key={tpl.id}
                              data-testid={`menu-library-item-${tpl.id}`}
                              className={`rounded-lg border p-3 bg-[var(--rm-surface)] flex flex-col justify-between gap-2 transition-colors ${
                                isSelected
                                  ? 'border-[#14B8A6]'
                                  : 'border-[var(--rm-border)] hover:border-[#FF8738]/70'
                              }`}
                            >
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--rm-ink-muted)]">
                                  <span className="truncate">
                                    {tpl.categoryLabel} ·{' '}
                                    {tpl.suggestedStation === 'BAR'
                                      ? t('common.bar')
                                      : t('common.kitchen')}
                                  </span>
                                </div>
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="text-xs font-bold text-[var(--rm-ink)]">
                                    {tpl.name}
                                  </h4>
                                  <button
                                    type="button"
                                    data-testid={`menu-library-use-${tpl.id}`}
                                    onClick={() => handleApplyLibraryTemplate(tpl)}
                                    className="px-2.5 py-1 rounded-md bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] text-white text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0"
                                  >
                                    Utiliser
                                  </button>
                                </div>
                                <p className="text-[11px] text-[var(--rm-ink-muted)] leading-relaxed">
                                  {tpl.description}
                                </p>
                              </div>

                              {tpl.variants && tpl.variants.length > 0 && (
                                <div className="pt-2 border-t border-[var(--rm-border-subtle)] flex flex-wrap gap-1">
                                  {tpl.variants.map((variantName) => (
                                    <button
                                      key={variantName}
                                      type="button"
                                      onClick={() =>
                                        handleApplyLibraryTemplate(tpl, variantName)
                                      }
                                      className="px-2 py-1 rounded border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] hover:text-[#FF8738] text-[10px] font-medium text-[var(--rm-ink)] cursor-pointer transition-colors"
                                    >
                                      + {variantName}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Photo */}
              <div className="lg:col-span-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)] flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-[#FF8738]" />
                    <span>{t('menu.photoSectionTitle')}</span>
                  </label>
                  {imageUrl && (
                    <button
                      type="button"
                      data-testid="item-photo-clear-btn"
                      onClick={() => {
                        setImageUrl('');
                        setPhotoError(null);
                      }}
                      className="text-[11px] font-semibold text-[#E05252] hover:underline cursor-pointer"
                    >
                      {t('menu.removePhotoBtn')}
                    </button>
                  )}
                </div>

                <div className="relative h-40 w-full rounded-xl overflow-hidden border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex items-center justify-center p-2">
                  <ResilientImage
                    src={imageUrl || null}
                    alt={name || t('menu.photoPreviewAlt')}
                    className="w-full h-full object-contain"
                    fallbackTitle={name || t('menu.photoEmptyPreview')}
                  />
                  {photoBusy && (
                    <div className="absolute inset-0 bg-[#0B1220]/70 flex items-center justify-center text-xs font-semibold text-white">
                      {t('menu.photoOptimizing')}
                    </div>
                  )}
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`rounded-xl border border-dashed p-3 text-center transition-colors ${
                    dragActive
                      ? 'border-[#FF8738] bg-[#FF8738]/10'
                      : 'border-[var(--rm-border-input)] bg-[var(--rm-surface-muted)]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
                    onChange={handleFileChange}
                    data-testid="item-photo-file-input"
                    className="sr-only"
                  />
                  <Upload className="w-4 h-4 text-[#FF8738] mx-auto mb-1" />
                  <p className="text-[11px] font-medium text-[var(--rm-ink-muted)]">
                    {t('menu.photoDropTitle')}
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer transition-colors"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{t('menu.choosePhotoBtn')}</span>
                  </button>
                </div>

                {photoError && (
                  <p className="text-xs font-medium text-[#E05252]">{photoError}</p>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Link2 className="w-3 h-3 text-[var(--rm-ink-muted)]" />
                      <span>{t('menu.photoUrlLabel')}</span>
                    </span>
                  </label>
                  <input
                    type="text"
                    data-testid="item-photo-url-input"
                    value={imageUrl.startsWith('data:') ? '' : imageUrl}
                    onChange={(e) => {
                      setPhotoError(null);
                      setImageUrl(e.target.value);
                    }}
                    placeholder={
                      imageUrl.startsWith('data:')
                        ? t('menu.photoUploadedLocalPlaceholder')
                        : 'https://…'
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                  />
                </div>

                <div>
                  <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)] mb-1.5">
                    {t('menu.photoGalleryLabel')}
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PRESET_DISH_IMAGES.map((preset) => {
                      const selected = imageUrl === preset.url;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`item-photo-preset-${preset.id}`}
                          onClick={() => {
                            setPhotoError(null);
                            setImageUrl(preset.url);
                          }}
                          className={`relative rounded-lg overflow-hidden border text-left cursor-pointer transition-all ${
                            selected
                              ? 'border-[#FF8738] ring-2 ring-[#FF8738]/40'
                              : 'border-[var(--rm-border)] hover:border-[#FF8738]/60'
                          }`}
                        >
                          <img
                            src={preset.url}
                            alt={t(preset.labelKey)}
                            className="w-full h-12 object-cover"
                          />
                          {selected && (
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#FF8738] text-white flex items-center justify-center">
                              <Check className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right Column: Simplified Article Fields */}
              <div className="lg:col-span-8 space-y-5">
                {/* 1. Informations essentielles */}
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
                    {t('menu.generalSectionTitle')}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        {t('menu.itemNameLabel')} *
                      </label>
                      <input
                        required
                        minLength={2}
                        type="text"
                        data-testid="item-name-input"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t('menu.itemNamePlaceholder')}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        {t('menu.categoryLabel')} *
                      </label>
                      <select
                        required
                        data-testid="item-category-select"
                        value={categoryId}
                        onChange={(e) => setCategoryId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} (
                            {c.station === 'BAR'
                              ? t('common.bar')
                              : t('common.kitchen')}
                            )
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('menu.descriptionLabel')}
                    </label>
                    <textarea
                      rows={2}
                      data-testid="item-description-input"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={t('menu.descriptionPlaceholder')}
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm resize-y"
                    />
                  </div>
                </div>

                {/* 2. Prix de vente & Quantité en stock directe (sans case à cocher) */}
                <div className="pt-4 border-t border-[var(--rm-border-subtle)] space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
                    Tarif & Stock
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        {t('menu.salePriceLabel')} *
                      </label>
                      <input
                        ref={priceInputRef}
                        required
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        data-testid="item-price-input"
                        value={priceInput}
                        placeholder="Ex: 5000"
                        onChange={(e) => setPriceInput(sanitizeDigitsOnly(e.target.value))}
                        className={`w-full px-3 py-2 rounded-lg border bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums ${
                          appliedTemplate && !hasPriceEntered
                            ? 'border-[#FF8738] ring-2 ring-[#FF8738]/20'
                            : 'border-[var(--rm-border-input)]'
                        }`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        {editingItem ? 'Quantité en stock' : 'Quantité initiale en stock'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        data-testid="item-stock-qty-input"
                        value={stockQuantityInput}
                        placeholder="Ex: 25"
                        onChange={(e) => {
                          setStockQuantityInput(sanitizeDigitsOnly(e.target.value));
                          setStockQuantityDirty(true);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        Seuil d’alerte stock
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        data-testid="item-stock-min-input"
                        value={stockMinQuantity}
                        onChange={(e) =>
                          setStockMinQuantity(parseIntInput(e.target.value, 0, 0))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  {appliedTemplate && !hasPriceEntered && (
                    <p className="text-[11px] font-medium text-[#FF8738]">
                      La bibliothèque ne contient aucun tarif : saisissez votre prix de vente en FCFA avant d’enregistrer.
                    </p>
                  )}

                  <p className="text-[11px] text-[var(--rm-ink-muted)]">
                    {editingItem
                      ? 'La modification de la quantité met à jour directement le stock commercial du plat ou de la boisson et sa disponibilité à la vente.'
                      : 'Renseigner une quantité crée automatiquement le stock commercial de cet article (déduit à la vente, rétabli si la commande est annulée avant préparation). Laissez vide pour gérer uniquement via sa fiche technique matières premières.'}
                  </p>

                  {editingItem && (editingItem.stockAdjustments || []).length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setShowStockHistory((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                      >
                        <span>
                          Historique du stock ({editingItem.stockAdjustments!.length})
                        </span>
                        {showStockHistory ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                      {showStockHistory && (
                        <ul className="mt-2 rounded-lg border border-[var(--rm-border)] p-3 space-y-1.5">
                          {editingItem.stockAdjustments!.slice(0, 6).map((movement, index) => (
                            <li
                              key={`${movement.createdAt}-${index}`}
                              className="flex items-start justify-between gap-3 text-[11px]"
                            >
                              <span className="text-[var(--rm-ink-muted)]">
                                {movement.reason} ·{' '}
                                {new Date(movement.createdAt).toLocaleString('fr-FR')}
                              </span>
                              <strong
                                className={`tabular-nums whitespace-nowrap ${
                                  movement.quantityDelta >= 0
                                    ? 'text-emerald-600'
                                    : 'text-red-600'
                                }`}
                              >
                                {movement.quantityDelta > 0 ? '+' : ''}
                                {movement.quantityDelta}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 items-center">
                    <label className="flex items-center gap-2.5 p-2.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={available}
                        onChange={(e) => setAvailable(e.target.checked)}
                        data-testid="item-available-checkbox"
                        className="accent-[#14B8A6] rounded cursor-pointer"
                      />
                      <span className="text-xs font-semibold text-[var(--rm-ink)]">
                        {t('menu.availableImmediatelyLabel')}
                      </span>
                    </label>

                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-[var(--rm-ink-muted)] whitespace-nowrap">
                        {t('menu.sortOrderLabel')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        value={sortOrder}
                        onChange={(e) =>
                          setSortOrder(parseIntInput(e.target.value, 0, 0))
                        }
                        className="w-24 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Portions & Options (facultatifs, repliés par défaut pour simplifier la création) */}
                <div className="pt-4 border-t border-[var(--rm-border-subtle)] space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPortionsPanel((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                        showPortionsPanel || portions.length > 0
                          ? 'border-[#FF8738] bg-[#FF8738]/10 text-[#FF8738]'
                          : 'border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738]'
                      }`}
                    >
                      <span>
                        Portions & formats ({portions.length})
                      </span>
                      {showPortionsPanel ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowOptionsPanel((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                        showOptionsPanel ||
                        options.length > 0 ||
                        optionGroups.length > 0
                          ? 'border-[#14B8A6] bg-[#14B8A6]/10 text-[#0D9488] dark:text-[#14B8A6]'
                          : 'border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#14B8A6]'
                      }`}
                    >
                      <span>
                        Options & variantes ({options.length + optionGroups.length})
                      </span>
                      {showOptionsPanel ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {showPortionsPanel && (
                    <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-[var(--rm-ink-muted)]">
                          Formats vendables (Entier / Demi, Bouteille / Tournée…).
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="portion-preset-dish-btn"
                            onClick={() => handleApplyPortionPreset('DISH')}
                            className="px-2.5 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer"
                          >
                            Entier / Demi
                          </button>
                          <button
                            type="button"
                            data-testid="portion-preset-liquor-btn"
                            onClick={() => handleApplyPortionPreset('LIQUOR')}
                            className="px-2.5 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer"
                          >
                            Bouteille / Tournée
                          </button>
                          <button
                            type="button"
                            data-testid="item-add-portion-btn"
                            onClick={handleAddPortion}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-[#FF8738]" />
                            <span>Ajouter</span>
                          </button>
                        </div>
                      </div>

                      {portions.length > 0 && (
                        <div className="space-y-2">
                          {portions.map((por, idx) => (
                            <div
                              key={por.localId}
                              data-testid={`portion-row-${idx}`}
                              className="p-2.5 rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface)] space-y-2"
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                <div className="sm:col-span-5">
                                  <label className="block text-[10px] font-semibold text-[var(--rm-ink-muted)] mb-0.5">
                                    Libellé de portion *
                                  </label>
                                  <input
                                    type="text"
                                    data-testid={`portion-label-${idx}`}
                                    value={por.label}
                                    onChange={(e) =>
                                      setPortions((prev) =>
                                        prev.map((row) =>
                                          row.localId === por.localId
                                            ? { ...row, label: e.target.value }
                                            : row,
                                        ),
                                      )
                                    }
                                    placeholder="Ex: Entier, Demi, Tournée"
                                    className="w-full px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                                  />
                                </div>
                                <div className="sm:col-span-4">
                                  <label className="block text-[10px] font-semibold text-[var(--rm-ink-muted)] mb-0.5">
                                    Prix (FCFA) *
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    inputMode="numeric"
                                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                                    data-testid={`portion-price-${idx}`}
                                    value={por.priceXof}
                                    onChange={(e) => {
                                      const val = parseIntInput(e.target.value, 0, 0);
                                      setPortions((prev) =>
                                        prev.map((row) =>
                                          row.localId === por.localId
                                            ? { ...row, priceXof: val }
                                            : row,
                                        ),
                                      );
                                      if (por.isDefault) {
                                        setPriceInput(String(val));
                                      }
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs text-right tabular-nums"
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <label
                                    className="block text-[10px] font-semibold text-[var(--rm-ink-muted)] mb-0.5"
                                    title="1 = unité entière, 0.5 = demi, 0.1 = tournée"
                                  >
                                    Facteur stock
                                  </label>
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="0.01"
                                    data-testid={`portion-multiplier-${idx}`}
                                    value={por.stockMultiplier}
                                    onChange={(e) => {
                                      const val = Math.max(
                                        0.01,
                                        Number(e.target.value) || 1,
                                      );
                                      setPortions((prev) =>
                                        prev.map((row) =>
                                          row.localId === por.localId
                                            ? { ...row, stockMultiplier: val }
                                            : row,
                                        ),
                                      );
                                    }}
                                    className="w-full px-2 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs text-right tabular-nums"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <div className="flex items-center gap-4">
                                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--rm-ink)] cursor-pointer">
                                    <input
                                      type="radio"
                                      name="default-portion"
                                      checked={por.isDefault}
                                      onChange={() => {
                                        setPortions((prev) =>
                                          prev.map((row) => ({
                                            ...row,
                                            isDefault: row.localId === por.localId,
                                          })),
                                        );
                                        setPriceInput(String(por.priceXof));
                                      }}
                                      className="accent-[#FF8738] cursor-pointer"
                                    />
                                    <span>Par défaut</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--rm-ink)] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={por.active}
                                      onChange={(e) =>
                                        setPortions((prev) =>
                                          prev.map((row) =>
                                            row.localId === por.localId
                                              ? { ...row, active: e.target.checked }
                                              : row,
                                          ),
                                        )
                                      }
                                      className="accent-[#14B8A6] cursor-pointer"
                                    />
                                    <span>Active</span>
                                  </label>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPortions((prev) => {
                                      const next = prev.filter(
                                        (row) => row.localId !== por.localId,
                                      );
                                      if (
                                        next.length > 0 &&
                                        !next.some((row) => row.isDefault)
                                      ) {
                                        next[0] = { ...next[0], isDefault: true };
                                      }
                                      return next;
                                    })
                                  }
                                  aria-label="Supprimer cette portion"
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E05252] hover:underline cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Retirer</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {showOptionsPanel && (
                    <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--rm-ink)]">
                          {t('menu.optionsSectionTitle')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="item-add-option-btn"
                            onClick={handleAddOption}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-[#FF8738]" />
                            <span>{t('menu.addOptionBtn')}</span>
                          </button>
                          <button
                            type="button"
                            data-testid="item-add-option-group-btn"
                            onClick={() =>
                              setOptionGroups((prev) => [
                                ...prev,
                                {
                                  localId: `grp-${Date.now()}-${Math.random()}`,
                                  id: `grp_${Date.now().toString(36)}`,
                                  name: '',
                                  required: true,
                                  multiple: false,
                                  choices: [
                                    {
                                      localId: `ch-${Date.now()}-1`,
                                      id: `opt_${Date.now().toString(36)}_1`,
                                      label: '',
                                      priceDeltaXof: 0,
                                    },
                                  ],
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#14B8A6] text-[11px] font-semibold text-[var(--rm-ink)] cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-[#14B8A6]" />
                            <span>Ajouter un groupe</span>
                          </button>
                        </div>
                      </div>

                      {options.length > 0 && (
                        <div className="space-y-2">
                          {options.map((opt) => (
                            <div
                              key={opt.localId}
                              className="flex items-center gap-2 bg-[var(--rm-surface)] p-2 rounded-lg border border-[var(--rm-border-subtle)]"
                            >
                              <input
                                type="text"
                                value={opt.label}
                                onChange={(e) =>
                                  setOptions((prev) =>
                                    prev.map((row) =>
                                      row.localId === opt.localId
                                        ? { ...row, label: e.target.value }
                                        : row,
                                    ),
                                  )
                                }
                                placeholder={t('menu.optionLabelPlaceholder')}
                                className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                              />
                              <div className="flex items-center gap-1 shrink-0">
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  inputMode="numeric"
                                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                                  value={opt.priceDeltaXof}
                                  onChange={(e) => {
                                    const val = parseIntInput(e.target.value, 0, 0);
                                    setOptions((prev) =>
                                      prev.map((row) =>
                                        row.localId === opt.localId
                                          ? { ...row, priceDeltaXof: val }
                                          : row,
                                      ),
                                    );
                                  }}
                                  className="w-24 px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs text-right tabular-nums"
                                />
                                <span className="text-[11px] text-[var(--rm-ink-muted)]">
                                  FCFA
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setOptions((prev) =>
                                    prev.filter((row) => row.localId !== opt.localId),
                                  )
                                }
                                aria-label={t('common.delete')}
                                className="p-1.5 text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {optionGroups.map((grp) => (
                        <div
                          key={grp.localId}
                          className="p-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] space-y-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              placeholder="Nom du groupe (ex: Cuisson)"
                              value={grp.name}
                              onChange={(e) =>
                                setOptionGroups((prev) =>
                                  prev.map((g) =>
                                    g.localId === grp.localId
                                      ? { ...g, name: e.target.value }
                                      : g,
                                  ),
                                )
                              }
                              className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-md border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-semibold"
                            />
                            <label className="inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer">
                              <input
                                type="checkbox"
                                checked={grp.required}
                                onChange={(e) =>
                                  setOptionGroups((prev) =>
                                    prev.map((g) =>
                                      g.localId === grp.localId
                                        ? { ...g, required: e.target.checked }
                                        : g,
                                    ),
                                  )
                                }
                              />
                              <span>Obligatoire</span>
                            </label>
                            <label className="inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer">
                              <input
                                type="checkbox"
                                checked={grp.multiple}
                                onChange={(e) =>
                                  setOptionGroups((prev) =>
                                    prev.map((g) =>
                                      g.localId === grp.localId
                                        ? { ...g, multiple: e.target.checked }
                                        : g,
                                    ),
                                  )
                                }
                              />
                              <span>Multiple</span>
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setOptionGroups((prev) =>
                                  prev.filter((g) => g.localId !== grp.localId),
                                )
                              }
                              className="p-1 text-[#E05252] cursor-pointer"
                              aria-label="Supprimer groupe"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="space-y-1.5 pl-3 border-t border-[var(--rm-border-subtle)] pt-2">
                            {grp.choices.map((ch) => (
                              <div key={ch.localId} className="flex items-center gap-2">
                                <input
                                  type="text"
                                  placeholder="Choix (ex: Bien cuit)"
                                  value={ch.label}
                                  onChange={(e) =>
                                    setOptionGroups((prev) =>
                                      prev.map((g) =>
                                        g.localId === grp.localId
                                          ? {
                                              ...g,
                                              choices: g.choices.map((c) =>
                                                c.localId === ch.localId
                                                  ? { ...c, label: e.target.value }
                                                  : c,
                                              ),
                                            }
                                          : g,
                                      ),
                                    )
                                  }
                                  className="flex-1 px-2.5 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  inputMode="numeric"
                                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                                  value={ch.priceDeltaXof}
                                  onChange={(e) =>
                                    setOptionGroups((prev) =>
                                      prev.map((g) =>
                                        g.localId === grp.localId
                                          ? {
                                              ...g,
                                              choices: g.choices.map((c) =>
                                                c.localId === ch.localId
                                                  ? {
                                                      ...c,
                                                      priceDeltaXof: parseIntInput(
                                                        e.target.value,
                                                        0,
                                                        0,
                                                      ),
                                                    }
                                                  : c,
                                              ),
                                            }
                                          : g,
                                      ),
                                    )
                                  }
                                  className="w-20 px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-right tabular-nums"
                                />
                                <span className="text-[10px] text-[var(--rm-ink-muted)]">
                                  FCFA
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOptionGroups((prev) =>
                                      prev.map((g) =>
                                        g.localId === grp.localId
                                          ? {
                                              ...g,
                                              choices: g.choices.filter(
                                                (c) => c.localId !== ch.localId,
                                              ),
                                            }
                                          : g,
                                      ),
                                    )
                                  }
                                  className="p-1 text-[#E05252] cursor-pointer"
                                  aria-label="Retirer choix"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() =>
                                setOptionGroups((prev) =>
                                  prev.map((g) =>
                                    g.localId === grp.localId
                                      ? {
                                          ...g,
                                          choices: [
                                            ...g.choices,
                                            {
                                              localId: `ch-${Date.now()}-${Math.random()}`,
                                              id: `opt_${Date.now().toString(36)}`,
                                              label: '',
                                              priceDeltaXof: 0,
                                            },
                                          ],
                                        }
                                      : g,
                                  ),
                                )
                              }
                              className="text-[11px] font-semibold text-[#FF8738] hover:underline cursor-pointer"
                            >
                              + Ajouter un choix
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="px-6 py-4 border-t border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || photoBusy || !categoryId}
              data-testid="item-sheet-submit-btn"
              className="px-5 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving
                ? t('menu.savingItemBtn')
                : editingItem
                  ? t('menu.saveItemChangesBtn')
                  : t('menu.addToMenuBtn')}
            </button>
          </div>
        </motion.form>
      </div>
    </MotionConfig>
  );
}
