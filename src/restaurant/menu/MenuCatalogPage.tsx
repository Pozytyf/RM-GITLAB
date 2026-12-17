import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChefHat,
  ClipboardList,
  Flame,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { ResilientImage } from '../../components/ResilientImage';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { formatFcfa, normalizeSearchText } from '../../utils/format';
import { convertStockUnit } from '../../shared/stockUnits';
import {
  MenuItemSheetModal,
  type MenuItemSheetSubmitPayload,
} from './MenuItemSheetModal';
import { MenuCombosTab } from './MenuCombosTab';
import { MenuPromotionsTab } from './MenuPromotionsTab';
import {
  EditCategoryModal,
  RecipeEditorModal,
  type DraftRecipeLine,
} from './MenuCategoryAndRecipeModals';
import type {
  MenuCategory,
  MenuCombo,
  MenuItem,
  Promotion,
  StockItem,
} from '../../types';

type MenuTab = 'catalog' | 'combos' | 'promotions';

export function MenuCatalogPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can } = useAuth();
  const canWriteMenu = can('menu:write');
  const canReadStocks = can('stocks:read') || canWriteMenu;
  const [activeTab, setActiveTab] = useState<MenuTab>('catalog');
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [combos, setCombos] = useState<MenuCombo[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCategoryFilter, setSelectedCategoryFilter] =
    useState<string>('ALL');
  const [stationFilter, setStationFilter] = useState<'ALL' | 'KITCHEN' | 'BAR'>(
    'ALL',
  );
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [manageCategories, setManageCategories] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [showCatForm, setShowCatForm] = useState(false);

  const [catForm, setCatForm] = useState({ name: '', station: 'KITCHEN' });
  const [editingCat, setEditingCat] = useState<MenuCategory | null>(null);
  const [editCatForm, setEditCatForm] = useState({ name: '', station: 'KITCHEN' });
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);

  const [recipeModalItem, setRecipeModalItem] = useState<MenuItem | null>(null);
  const [draftLines, setDraftLines] = useState<DraftRecipeLine[]>([]);
  const [addStockId, setAddStockId] = useState('');
  const [addQty, setAddQty] = useState(1);
  const [addRecipeUnit, setAddRecipeUnit] = useState('');
  const [addIsOptional, setAddIsOptional] = useState(false);
  const [savingRecipe, setSavingRecipe] = useState(false);

  const [showComboForm, setShowComboForm] = useState(false);
  const [showPromoForm, setShowPromoForm] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>(
        '/api/restaurant/menu',
      ),
      apiFetch<{ combos: MenuCombo[] }>('/api/restaurant/combos').catch(
        (cmbErr) => {
          console.warn('[Menu] Formules indisponibles:', cmbErr);
          return { combos: [] as MenuCombo[] };
        },
      ),
      apiFetch<{ promotions: Promotion[] }>('/api/restaurant/promotions').catch(
        (prmErr) => {
          console.warn('[Menu] Promotions indisponibles:', prmErr);
          return { promotions: [] as Promotion[] };
        },
      ),
      canReadStocks
        ? apiFetch<{ stocks: StockItem[] }>('/api/restaurant/stocks').catch(
            () => ({ stocks: [] as StockItem[] }),
          )
        : Promise.resolve({ stocks: [] as StockItem[] }),
    ])
      .then(([res, cRes, pRes, sRes]) => {
        setCategories(res.categories);
        setItems(res.items);
        setCombos(cRes.combos);
        setPromotions(pRes.promotions);
        setStocks(sRes.stocks || []);
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement du menu.',
        );
      });
  }, [canReadStocks]);

  useEffect(() => {
    load();
  }, [load]);

  const openRecipeModal = (item: MenuItem) => {
    setRecipeModalItem(item);
    setDraftLines(
      (item.recipeLines || []).map((rl) => ({
        stockId: rl.stockId,
        stockName: rl.stockName,
        unit: rl.unit,
        recipeUnit: rl.recipeUnit || rl.unit,
        quantityPerUnit: Number(rl.quantityPerUnit || 0),
        isOptional: Boolean(rl.isOptional),
        manualTracking: Boolean(rl.manualTracking),
        unitCostXof: Number(rl.unitCostXof || 0),
        currentStockQty: Number(rl.currentStockQty || 0),
      })),
    );
    setAddStockId('');
    setAddQty(1);
    setAddRecipeUnit('');
    setAddIsOptional(false);
  };

  const handleAddDraftLine = () => {
    const picked = stocks.find((s) => s.id === addStockId);
    if (!picked) {
      notify('Sélectionnez un produit ou ingrédient.', 'error');
      return;
    }
    if ((picked.stockSection || 'KITCHEN') === 'KITCHEN' && picked.kitchenStockType === 'RAW_BULK') {
      notify(
        'Le stock brut cuisine ne peut pas être lié directement à une fiche plat. Transférez-le d’abord vers le stock contrôlé.',
        'error',
      );
      return;
    }
    const isPrep = Boolean(picked.manualTracking);
    const effectiveOptional = isPrep || addIsOptional;
    const qty = Math.max(0, Number(addQty || 0));
    if (!effectiveOptional && qty <= 0) {
      notify('Saisissez une quantité positive pour un produit contrôlé.', 'error');
      return;
    }
    const chosenUnit = addRecipeUnit || picked.unit;
    setDraftLines((prev) => {
      const idx = prev.findIndex((p) => p.stockId === picked.id);
      const nextLine: DraftRecipeLine = {
        stockId: picked.id,
        stockName: picked.name,
        unit: picked.unit,
        recipeUnit: chosenUnit,
        quantityPerUnit: qty,
        isOptional: effectiveOptional,
        manualTracking: isPrep,
        unitCostXof: picked.unitCostXof,
        currentStockQty: picked.quantity,
      };
      if (idx >= 0) {
        return prev.map((p, i) => (i === idx ? nextLine : p));
      }
      return [...prev, nextLine];
    });
    setAddStockId('');
    setAddQty(1);
    setAddRecipeUnit('');
    setAddIsOptional(false);
  };

  const computedFoodCost = useMemo(() => {
    return Math.round(
      draftLines.reduce((sum, line) => {
        if (line.isOptional || line.quantityPerUnit <= 0) return sum;
        const conv = convertStockUnit(
          line.quantityPerUnit,
          line.recipeUnit || line.unit,
          line.unit,
        );
        const factor = 'error' in conv ? line.quantityPerUnit : conv.quantity;
        return sum + factor * line.unitCostXof;
      }, 0),
    );
  }, [draftLines]);

  const handleSaveRecipe = async () => {
    if (!recipeModalItem) return;
    setSavingRecipe(true);
    try {
      await apiFetch(`/api/restaurant/menu/items/${recipeModalItem.id}/recipe`, {
        method: 'PUT',
        body: JSON.stringify({
          lines: draftLines.map((l) => ({
            stockId: l.stockId,
            quantityPerUnit: l.quantityPerUnit,
            recipeUnit: l.recipeUnit || l.unit,
            isOptional: l.isOptional || l.manualTracking,
          })),
        }),
      });
      notify(t('menu.recipeSavedToast'), 'success');
      setRecipeModalItem(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingRecipe(false);
    }
  };

  const handleCreateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/menu/categories', {
        method: 'POST',
        body: JSON.stringify(catForm),
      });
      notify(t('menu.catAdded'), 'success');
      setCatForm({ name: '', station: 'KITCHEN' });
      setShowCatForm(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleUpdateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat) return;
    try {
      await apiFetch(`/api/restaurant/menu/categories/${editingCat.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editCatForm),
      });
      notify('Catégorie mise à jour.', 'success');
      setEditingCat(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteCat = async (catId: string) => {
    try {
      await apiFetch(`/api/restaurant/menu/categories/${catId}`, {
        method: 'DELETE',
      });
      notify('Catégorie supprimée.', 'info');
      setConfirmDeleteCatId(null);
      if (selectedCategoryFilter === catId) {
        setSelectedCategoryFilter('ALL');
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await apiFetch(`/api/restaurant/menu/items/${itemId}`, {
        method: 'DELETE',
      });
      notify(
        'Plat retiré du catalogue. Ses ingrédients et stocks contrôlés restent conservés pour d’autres plats.',
        'info',
      );
      setConfirmDeleteItemId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleSaveItemSheet = async (
    payload: MenuItemSheetSubmitPayload,
    editingItemId?: string,
  ) => {
    try {
      if (editingItemId) {
        await apiFetch(`/api/restaurant/menu/items/${editingItemId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch<{ id: string }>('/api/restaurant/menu/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      notify(
        editingItemId
          ? t('menu.itemUpdated', { name: payload.name })
          : t('menu.itemAdded'),
        'success',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
      throw err;
    }
  };

  const itemsMatchingBaseFilters = useMemo(() => {
    const q = normalizeSearchText(searchQuery);
    return items.filter((it) => {
      if (stationFilter !== 'ALL' && it.station !== stationFilter) {
        return false;
      }
      if (onlyAvailable && !it.available) {
        return false;
      }
      if (!q) return true;
      const haystack = normalizeSearchText(
        [
          it.name,
          it.description || '',
          it.categoryName || '',
          it.station === 'BAR' ? 'bar boisson drink' : 'cuisine plat',
          ...(it.portions || []).map((p) => p.label),
          ...(it.options || []).map((o) => o.label),
        ].join(' '),
      );
      return haystack.includes(q);
    });
  }, [items, searchQuery, stationFilter, onlyAvailable]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of itemsMatchingBaseFilters) {
      counts.set(item.categoryId, (counts.get(item.categoryId) || 0) + 1);
    }
    return counts;
  }, [itemsMatchingBaseFilters]);

  const visibleCategories = useMemo(
    () =>
      categories.filter(
        (c) => stationFilter === 'ALL' || c.station === stationFilter,
      ),
    [categories, stationFilter],
  );

  const filteredItems = useMemo(() => {
    if (selectedCategoryFilter === 'ALL') return itemsMatchingBaseFilters;
    return itemsMatchingBaseFilters.filter(
      (it) => it.categoryId === selectedCategoryFilter,
    );
  }, [itemsMatchingBaseFilters, selectedCategoryFilter]);

  const hasActiveFilters =
    selectedCategoryFilter !== 'ALL' ||
    stationFilter !== 'ALL' ||
    onlyAvailable ||
    searchQuery.trim().length > 0;

  const resetCatalogFilters = () => {
    setSearchQuery('');
    setSelectedCategoryFilter('ALL');
    setStationFilter('ALL');
    setOnlyAvailable(false);
  };

  const toggleAvailable = async (item: MenuItem) => {
    try {
      await apiFetch(`/api/restaurant/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ available: !item.available }),
      });
      notify(
        !item.available
          ? t('menu.markedAvailable', { name: item.name })
          : t('menu.markedUnavailable', { name: item.name }),
        'info',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  return (
    <RestaurantLayout
      title={t('pages.menuTitle')}
      actions={
        <div className="flex items-center gap-2">
          {canWriteMenu && activeTab === 'catalog' && (
            <>
              <button
                type="button"
                onClick={() => setShowCatForm((v) => !v)}
                className="px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer transition-colors"
              >
                {t('pages.newCategory')}
              </button>
              <button
                type="button"
                data-testid="menu-new-item-btn"
                onClick={() => {
                  setEditingItem(null);
                  setSheetOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('pages.newItem')}</span>
              </button>
            </>
          )}
          {canWriteMenu && activeTab === 'combos' && (
            <button
              type="button"
              data-testid="new-combo-btn"
              onClick={() => setShowComboForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouvelle formule / Menu du jour</span>
            </button>
          )}
          {canWriteMenu && activeTab === 'promotions' && (
            <button
              type="button"
              data-testid="new-promo-btn"
              onClick={() => setShowPromoForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouveau Happy Hour / Code Promo</span>
            </button>
          )}
        </div>
      }
    >
      {loadError && (
        <LoadErrorBanner
          message={loadError}
          onRetry={load}
          className="mb-5"
        />
      )}
      <div className="space-y-6">
        <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'catalog'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>{t('uiMenus.menuTabs.catalog', { count: items.length })}</span>
          </button>
          <button
            type="button"
            data-testid="menu-tab-combos"
            onClick={() => setActiveTab('combos')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'combos'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            <span>{t('uiMenus.menuTabs.combos', { count: combos.length })}</span>
          </button>
          <button
            type="button"
            data-testid="menu-tab-promotions"
            onClick={() => setActiveTab('promotions')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'promotions'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span>{t('uiMenus.menuTabs.promotions', { count: promotions.length })}</span>
          </button>
        </div>

        {activeTab === 'combos' && (
          <MenuCombosTab
            combos={combos}
            items={items}
            showComboForm={showComboForm}
            onCloseForm={() => setShowComboForm(false)}
            onReload={load}
            errorGenericText={t('menu.errorGeneric')}
            canWrite={canWriteMenu}
          />
        )}

        {activeTab === 'promotions' && (
          <MenuPromotionsTab
            promotions={promotions}
            categories={categories}
            showPromoForm={showPromoForm}
            onCloseForm={() => setShowPromoForm(false)}
            onReload={load}
            errorGenericText={t('menu.errorGeneric')}
            canWrite={canWriteMenu}
          />
        )}

        {canWriteMenu && activeTab === 'catalog' && showCatForm && (
          <form
            onSubmit={handleCreateCat}
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-wrap gap-4 items-end"
          >
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('menu.catNameLabel')}
              </label>
              <input
                required
                type="text"
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('menu.kdsStationLabel')}
              </label>
              <select
                value={catForm.station}
                onChange={(e) =>
                  setCatForm({ ...catForm, station: e.target.value })
                }
                className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="KITCHEN">{t('common.kitchen')}</option>
                <option value="BAR">{t('common.bar')}</option>
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer"
            >
              {t('common.save')}
            </button>
          </form>
        )}

        {activeTab === 'catalog' && (
          <MotionConfig reducedMotion="user">
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 space-y-3.5">
              {/* Row 1: Instant Search + Dish Type (Kitchen / Bar) + Availability */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    data-testid="menu-catalog-search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Rechercher instantanément un plat, une boisson, un accompagnement ou une catégorie…"
                    className="w-full pl-9 pr-8 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface-muted)] focus:bg-[var(--rm-surface)] text-xs sm:text-sm text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] focus:outline-none focus:border-[#FF8738] transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Effacer la recherche"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Filtrer par type de plat"
                    className="inline-flex items-center p-1 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] gap-1"
                  >
                    {(
                      [
                        { id: 'ALL', label: 'Tout', icon: null },
                        { id: 'KITCHEN', label: 'Cuisine & Plats', icon: ChefHat },
                        { id: 'BAR', label: 'Bar & Boissons', icon: Wine },
                      ] as const
                    ).map((st) => {
                      const active = stationFilter === st.id;
                      const Icon = st.icon;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          data-testid={`menu-station-filter-${st.id}`}
                          onClick={() => {
                            setStationFilter(st.id);
                            if (
                              st.id !== 'ALL' &&
                              selectedCategoryFilter !== 'ALL'
                            ) {
                              const currentCat = categories.find(
                                (c) => c.id === selectedCategoryFilter,
                              );
                              if (currentCat && currentCat.station !== st.id) {
                                setSelectedCategoryFilter('ALL');
                              }
                            }
                          }}
                          className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'text-white'
                              : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="menu-catalog-station-pill"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                              className="absolute inset-0 rounded-md bg-[#182333] dark:bg-[#FF8738]"
                            />
                          )}
                          {Icon && <Icon className="w-3.5 h-3.5 relative z-10" />}
                          <span className="relative z-10">{st.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    data-testid="menu-only-available-btn"
                    onClick={() => setOnlyAvailable((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                      onlyAvailable
                        ? 'border-[#14B8A6] bg-[#14B8A6]/12 text-[#0D9488] dark:text-[#14B8A6]'
                        : 'border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Disponibles</span>
                  </button>
                </div>
              </div>

              {/* Row 2: Scannable Category Tabs + Dynamic Counts + Optional Management */}
              {categories.length > 0 && (
                <div className="pt-2.5 border-t border-[var(--rm-border-subtle)] space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 min-w-0 flex-1">
                      <button
                        type="button"
                        data-testid="menu-category-filter-ALL"
                        onClick={() => setSelectedCategoryFilter('ALL')}
                        className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          selectedCategoryFilter === 'ALL'
                            ? 'text-white border-transparent'
                            : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)]'
                        }`}
                      >
                        {selectedCategoryFilter === 'ALL' && (
                          <motion.span
                            layoutId="menu-catalog-cat-pill"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                          />
                        )}
                        <span className="relative z-10">
                          {t('menu.allCategoriesFilter')}
                        </span>
                        <span
                          className={`relative z-10 tabular-nums text-[11px] ${
                            selectedCategoryFilter === 'ALL'
                              ? 'text-white/80'
                              : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          ({itemsMatchingBaseFilters.length})
                        </span>
                      </button>

                      {visibleCategories.map((c) => {
                        const matchingCount = categoryCounts.get(c.id) || 0;
                        const active = selectedCategoryFilter === c.id;
                        const isDimmed = !active && matchingCount === 0 && hasActiveFilters;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            data-testid={`menu-category-filter-${c.id}`}
                            onClick={() => setSelectedCategoryFilter(c.id)}
                            className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              active
                                ? 'text-white border-transparent'
                                : isDimmed
                                  ? 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)]/55 border-[var(--rm-border-subtle)] hover:text-[var(--rm-ink)]'
                                  : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)] hover:border-[#FF8738]/60'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="menu-catalog-cat-pill"
                                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                                className="absolute inset-0 rounded-lg bg-[#182333] dark:bg-[#FF8738]"
                              />
                            )}
                            {c.station === 'BAR' ? (
                              <Wine
                                className={`w-3 h-3 relative z-10 ${
                                  active ? 'text-white/85' : 'text-[#14B8A6]'
                                }`}
                              />
                            ) : (
                              <UtensilsCrossed
                                className={`w-3 h-3 relative z-10 ${
                                  active ? 'text-white/85' : 'text-[#FF8738]'
                                }`}
                              />
                            )}
                            <span className="relative z-10">{c.name}</span>
                            <span
                              className={`relative z-10 tabular-nums text-[11px] ${
                                active
                                  ? 'text-white/80'
                                  : 'text-[var(--rm-ink-muted)]'
                              }`}
                            >
                              ({matchingCount})
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="hidden sm:inline text-xs font-semibold text-[var(--rm-ink-muted)] tabular-nums whitespace-nowrap">
                        {filteredItems.length} article{filteredItems.length > 1 ? 's' : ''}
                      </span>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={resetCatalogFilters}
                          className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[11px] font-semibold text-[#FF8738] hover:bg-[#FF8738]/10 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Réinitialiser
                        </button>
                      )}
                      {canWriteMenu && (
                        <button
                          type="button"
                          data-testid="menu-manage-categories-btn"
                          onClick={() => setManageCategories((v) => !v)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                            manageCategories
                              ? 'border-[#FF8738] bg-[#FF8738]/10 text-[#FF8738]'
                              : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Gérer</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Optional Inline Category Edit / Delete Tray */}
                  <AnimatePresence initial={false}>
                    {canWriteMenu && manageCategories && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16 }}
                        className="flex flex-wrap gap-2 pt-2 border-t border-[var(--rm-border-subtle)]"
                      >
                        {categories.map((c) => (
                          <div
                            key={c.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-xs"
                          >
                            <span className="font-medium text-[var(--rm-ink)]">
                              {c.name}
                            </span>
                            <span className="text-[10px] text-[var(--rm-ink-muted)]">
                              · {c.station === 'BAR' ? t('common.bar') : t('common.kitchen')}
                            </span>
                            <button
                              type="button"
                              aria-label={`Modifier catégorie ${c.name}`}
                              onClick={() => {
                                setEditingCat(c);
                                setEditCatForm({ name: c.name, station: c.station });
                              }}
                              className="p-1 text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            {confirmDeleteCatId === c.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCat(c.id)}
                                  className="px-1.5 py-0.5 rounded bg-[#E05252] text-white text-[10px] font-bold cursor-pointer"
                                >
                                  OK
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCatId(null)}
                                  className="px-1.5 py-0.5 rounded bg-[var(--rm-surface)] text-[var(--rm-ink)] text-[10px] cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Supprimer catégorie ${c.name}`}
                                onClick={() => setConfirmDeleteCatId(c.id)}
                                className="p-1 text-[var(--rm-ink-muted)] hover:text-[#E05252] cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          </MotionConfig>
        )}

        {activeTab === 'catalog' && filteredItems.length === 0 && (
          <div
            data-testid="menu-catalog-empty-state"
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-10 text-center space-y-3"
          >
            <UtensilsCrossed className="w-8 h-8 text-[var(--rm-ink-muted)] mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-[var(--rm-ink)]">
                Aucun plat ou boisson trouvé
              </p>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                {items.length === 0
                  ? 'Ajoutez votre premier article ou piochez dans la bibliothèque de menu.'
                  : 'Essayez un autre mot-clé, type de plat ou réinitialisez les filtres actifs.'}
              </p>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                data-testid="menu-reset-filters-btn"
                onClick={resetCatalogFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                <span>Réinitialiser les filtres</span>
              </button>
            )}
          </div>
        )}

        {activeTab === 'catalog' && filteredItems.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => {
              const activePortions = (item.portions || []).filter(
                (p) => p.active !== false,
              );
              const portionPrices = activePortions.map(
                (p) => p.effectivePriceXof ?? p.priceXof,
              );
              const minPortionPrice =
                portionPrices.length > 0 ? Math.min(...portionPrices) : item.priceXof;
              const maxPortionPrice =
                portionPrices.length > 0 ? Math.max(...portionPrices) : item.priceXof;
              const hasStockDisplay =
                item.stockTrackingEnabled ||
                (item.stockQuantity !== null && item.stockQuantity !== undefined);
              return (
                <div
                  key={item.id}
                  data-testid={`catalog-item-card-${item.id}`}
                  className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="h-36 w-full overflow-hidden bg-[var(--rm-surface-muted)] flex items-center justify-center p-2">
                      <ResilientImage
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-contain"
                        fallbackTitle={item.name}
                      />
                    </div>
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                        <span className="truncate">
                          {item.categoryName} ·{' '}
                          {item.station === 'BAR'
                            ? t('common.bar')
                            : t('common.kitchen')}
                        </span>
                        <span
                          className={`font-semibold shrink-0 ${
                            item.available ? 'text-[#14B8A6]' : 'text-[#E05252]'
                          }`}
                        >
                          {item.available
                            ? t('menu.availableStatus')
                            : t('menu.unavailableStatus')}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[var(--rm-ink)]">
                        {item.name}
                      </h3>
                      <p className="text-xs text-[var(--rm-ink-muted)] line-clamp-2">
                        {item.description || t('menu.noDescription')}
                      </p>
                      {activePortions.length > 0 && (
                        <div
                          className="pt-2 border-t border-[var(--rm-border-subtle)] space-y-1"
                          data-testid={`catalog-item-portions-${item.id}`}
                        >
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--rm-ink-muted)]">
                            Portions & tarifs
                          </p>
                          <div className="space-y-0.5">
                            {activePortions.map((portion) => (
                              <div
                                key={portion.id}
                                className="flex items-center justify-between gap-2 text-xs text-[var(--rm-ink)]"
                              >
                                <span className="truncate">
                                  {portion.label}
                                  {portion.stockMultiplier !== 1 && (
                                    <span className="text-[11px] text-[var(--rm-ink-muted)] ml-1 tabular-nums">
                                      (×{portion.stockMultiplier})
                                    </span>
                                  )}
                                </span>
                                <span className="font-bold tabular-nums shrink-0">
                                  {formatFcfa(
                                    portion.effectivePriceXof ?? portion.priceXof,
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {hasStockDisplay && (
                        <p
                          className={`pt-1 text-[11px] font-semibold tabular-nums ${
                            Math.trunc(Number(item.stockQuantity || 0)) <= Math.trunc(Number(item.stockMinQuantity || 0))
                              ? 'text-[#E05252]'
                              : 'text-[var(--rm-ink-muted)]'
                          }`}
                        >
                          Stock commercial : {Math.trunc(Number(item.stockQuantity || 0))}
                          {Math.trunc(Number(item.stockMinQuantity || 0)) > 0
                            ? ` · seuil : ${Math.trunc(Number(item.stockMinQuantity || 0))}`
                            : ''}
                        </p>
                      )}
                      {(() => {
                        const rLines = item.recipeLines || [];
                        const controlledCount = rLines.filter(
                          (l) => !l.isOptional && !l.manualTracking && Number(l.quantityPerUnit) > 0,
                        ).length;
                        const optCount = rLines.length - controlledCount;
                        return (
                          <p className="text-[11px] text-[var(--rm-ink-muted)]">
                            {rLines.length > 0 ? (
                              <span className="font-medium text-[#14B8A6]">
                                Fiche : {controlledCount} suivi(s)
                                {optCount > 0 ? ` · ${optCount} facultatif(s)` : ''}
                              </span>
                            ) : (
                              <span>{t('menu.recipeUnlinkedBadge')}</span>
                            )}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="px-4 py-3 border-t border-[var(--rm-border-subtle)] flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-[var(--rm-ink)] text-sm tabular-nums">
                      {activePortions.length > 0
                        ? minPortionPrice === maxPortionPrice
                          ? formatFcfa(minPortionPrice)
                          : `${formatFcfa(minPortionPrice)} – ${formatFcfa(maxPortionPrice)}`
                        : formatFcfa(item.priceXof)}
                    </span>
                    {canWriteMenu && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`recipe-item-btn-${item.id}`}
                        onClick={() => openRecipeModal(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#14B8A6] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        <ClipboardList className="w-3.5 h-3.5 text-[#14B8A6]" />
                        <span>{t('menu.recipeBtn')}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`edit-item-btn-${item.id}`}
                        onClick={() => {
                          setEditingItem(item);
                          setSheetOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[var(--rm-ink-muted)]" />
                        <span>{t('menu.editItemBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAvailable(item)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          item.available
                            ? 'border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[#E05252]'
                            : 'bg-[#14B8A6] text-white'
                        }`}
                      >
                        {item.available
                          ? t('menu.setOutBtn')
                          : t('menu.setAvailableBtn')}
                      </button>
                      {confirmDeleteItemId === item.id ? (
                        <div className="inline-flex items-center gap-1" title="Le plat sera retiré mais ses ingrédients restent disponibles pour d’autres plats">
                          <button
                            type="button"
                            data-testid={`confirm-delete-item-btn-${item.id}`}
                            onClick={() => void handleDeleteItem(item.id)}
                            className="px-2 py-1 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Retirer du menu
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItemId(null)}
                            className="px-2 py-1 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[11px] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid={`delete-item-btn-${item.id}`}
                          onClick={() => setConfirmDeleteItemId(item.id)}
                          aria-label={`Supprimer ${item.name}`}
                          className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {canWriteMenu && (
      <>
      <EditCategoryModal
        editingCat={editingCat}
        editCatForm={editCatForm}
        setEditCatForm={setEditCatForm}
        onClose={() => setEditingCat(null)}
        onSubmit={handleUpdateCat}
      />

      <MenuItemSheetModal
        open={sheetOpen}
        editingItem={editingItem}
        categories={categories}
        onClose={() => {
          setSheetOpen(false);
          setEditingItem(null);
        }}
        onSubmit={handleSaveItemSheet}
      />

      <RecipeEditorModal
        recipeModalItem={recipeModalItem}
        stocks={stocks}
        draftLines={draftLines}
        setDraftLines={setDraftLines}
        addStockId={addStockId}
        setAddStockId={setAddStockId}
        addQty={addQty}
        setAddQty={setAddQty}
        addRecipeUnit={addRecipeUnit}
        setAddRecipeUnit={setAddRecipeUnit}
        addIsOptional={addIsOptional}
        setAddIsOptional={setAddIsOptional}
        savingRecipe={savingRecipe}
        computedFoodCost={computedFoodCost}
        onAddDraftLine={handleAddDraftLine}
        onSaveRecipe={handleSaveRecipe}
        onClose={() => setRecipeModalItem(null)}
      />
      </>
      )}
    </RestaurantLayout>
  );
}
