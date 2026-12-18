import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  Boxes,
  ClipboardList,
  Plus,
  RefreshCw,
  Scale,
  Settings2,
  ShoppingCart,
  Utensils,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import {
  formatDateTimeFr,
  formatFcfa,
  formatTimeFr,
  parseDecimalInput,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type {
  MovementRow,
  PoDraftLine,
  StocksTab,
} from './stockTypes';
import { StockUnitField } from './StockUnitField';
import { RawCategorySelector } from './RawCategorySelector';
import { StockInventoryAuditSection } from './StockInventoryAuditSection';
import { StockPurchasesSection } from './StockPurchasesSection';
import { StockAlertsSection } from './StockAlertsSection';
import { StockControlSessionsSection } from './StockControlSessionsSection';
import {
  StockModals,
  type EditStockFormState,
  type KitchenTransferFormState,
} from './StockModals';
import {
  CommercialStocksView,
  RawConsumptionAnalyticsSection,
  RawMaterialsValuationView,
  type StockRowActions,
} from './StockManagementWorkspace';
import type {
  InventoryCount,
  KitchenStockType,
  MenuItem,
  PurchaseOrder,
  RestaurantNotification,
  StockAlertSettings,
  StockControlOverview,
  StockItem,
  StockRawCategory,
  StockSection,
  StockValuationSummary,
} from '../../types';

export function StocksPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can } = useAuth();
  const canWriteStocks = can('stocks:write');
  const canReportManualDecrease = can('stocks:report-decrease');

  const [activeTab, setActiveTab] = useState<StocksTab>(() =>
    canWriteStocks ? 'commercial' : 'raw-materials',
  );
  const [rawCategoryFilter, setRawCategoryFilter] = useState<
    'ALL' | 'RAW_BULK' | 'CONTROLLED' | 'PREPARATION'
  >('ALL');
  const [sectionFilter, setSectionFilter] = useState<'ALL' | StockSection>('ALL');
  const [movementSectionFilter, setMovementSectionFilter] = useState<
    'ALL' | StockSection
  >('ALL');
  const [poSectionFilter, setPoSectionFilter] = useState<'ALL' | StockSection>('ALL');

  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [rawCategories, setRawCategories] = useState<StockRawCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [valuation, setValuation] = useState<StockValuationSummary | null>(null);
  const [controlOverview, setControlOverview] = useState<StockControlOverview | null>(null);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [alertSettings, setAlertSettings] = useState<StockAlertSettings | null>(
    null,
  );
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [recentAlerts, setRecentAlerts] = useState<RestaurantNotification[]>([]);

  const [showAdd, setShowAdd] = useState(false);
  const [showAlertConfig, setShowAlertConfig] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [dispatchingCritical, setDispatchingCritical] = useState(false);

  const [newStock, setNewStock] = useState<{
    name: string;
    unit: string;
    stockSection: StockSection;
    stockCategoryMode:
      | 'RAW_BULK_KITCHEN'
      | 'CONTROLLED_COMPONENT'
      | 'PREP_INGREDIENT'
      | 'SELLABLE_PRODUCT';
    rawCategory: string;
    priceXof: number;
    quantity: number;
    minThreshold: number;
    unitCostXof: number;
    supplierName: string;
    manualTracking: boolean;
    initialPurchase: boolean;
    sourceStockId: string;
  }>({
    name: '',
    unit: 'kg',
    stockSection: 'KITCHEN',
    stockCategoryMode: 'CONTROLLED_COMPONENT',
    rawCategory: '',
    priceXof: 0,
    quantity: 10,
    minThreshold: 5,
    unitCostXof: 2000,
    supplierName: '',
    manualTracking: false,
    initialPurchase: true,
    sourceStockId: '',
  });

  const [editingStock, setEditingStock] = useState<StockItem | null>(null);
  const [editStockForm, setEditStockForm] = useState<EditStockFormState>({
    name: '',
    unit: 'kg',
    stockSection: 'KITCHEN',
    minThreshold: 5,
    unitCostXof: 2000,
    supplierName: '',
    manualTracking: false,
    kitchenStockType: 'CONTROLLED',
    rawCategory: '',
  });
  const [confirmDeleteStockId, setConfirmDeleteStockId] = useState<string | null>(
    null,
  );

  const [moveTarget, setMoveTarget] = useState<StockItem | null>(null);
  const [transferTarget, setTransferTarget] = useState<StockItem | null>(null);
  const [transferForm, setTransferForm] = useState<KitchenTransferFormState>({
    direction: 'RAW_TO_CONTROLLED',
    targetStockId: '',
    quantity: 1,
    unit: 'kg',
    reason: '',
    createControlledIfMissing: true,
    createRawIfMissing: false,
    rawCategory: '',
    rawCategoryFilter: 'ALL',
    newRawStockName: '',
  });
  const [savingTransfer, setSavingTransfer] = useState(false);

  const [reportTarget, setReportTarget] = useState<StockItem | null>(null);
  const [reportForm, setReportForm] = useState({ quantity: 1, reason: '' });
  const [moveForm, setMoveForm] = useState({
    movementType: 'IN',
    quantity: 5,
    reason: '',
  });

  const [showPoForm, setShowPoForm] = useState(false);
  const [poForm, setPoForm] = useState({
    supplierName: '',
    expectedDate: '',
    notes: '',
    markOrdered: true,
  });
  const [poLines, setPoLines] = useState<PoDraftLine[]>([]);
  const [savingPo, setSavingPo] = useState(false);

  const [inventoryCounts, setInventoryCounts] = useState<InventoryCount[]>([]);
  const [showCountForm, setShowCountForm] = useState(false);
  const [countSection, setCountSection] = useState<'ALL' | StockSection>('ALL');
  const [countTitle, setCountTitle] = useState('');
  const [countNotes, setCountNotes] = useState('');
  const [countDraftQty, setCountDraftQty] = useState<Record<string, string>>({});
  const [savingCount, setSavingCount] = useState(false);
  const [validatingCountId, setValidatingCountId] = useState<string | null>(null);

  const [wasteTarget, setWasteTarget] = useState<StockItem | null>(null);
  const [wasteForm, setWasteForm] = useState<{
    wasteCategory: 'EXPIRED' | 'BROKEN' | 'COMPLIMENTARY';
    quantity: number;
    reason: string;
  }>({
    wasteCategory: 'EXPIRED',
    quantity: 1,
    reason: '',
  });
  const [savingWaste, setSavingWaste] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{
        stocks: StockItem[];
        movements: MovementRow[];
        valuation?: StockValuationSummary;
        rawCategories?: StockRawCategory[];
      }>('/api/restaurant/stocks'),
      apiFetch<{ items: MenuItem[] }>('/api/restaurant/menu'),
      canWriteStocks
        ? apiFetch<{
            settings: StockAlertSettings;
            recentAlerts: RestaurantNotification[];
          }>('/api/restaurant/stocks/alerts/config')
        : Promise.resolve({
            settings: null,
            recentAlerts: [] as RestaurantNotification[],
          }),
      canWriteStocks
        ? apiFetch<{ purchaseOrders: PurchaseOrder[] }>(
            '/api/restaurant/purchase-orders',
          )
        : Promise.resolve({ purchaseOrders: [] as PurchaseOrder[] }),
      canWriteStocks
        ? apiFetch<{ counts: InventoryCount[] }>(
            '/api/restaurant/inventory-counts',
          )
        : Promise.resolve({ counts: [] as InventoryCount[] }),
      apiFetch<StockControlOverview>('/api/restaurant/stock-control-sessions'),
    ])
      .then(([s, m, a, po, cnt, scs]) => {
        setStocks(s.stocks);
        setRawCategories(s.rawCategories ?? []);
        setValuation(s.valuation ?? null);
        setMovements(s.movements);
        setMenuItems(m.items || []);
        setAlertSettings(a.settings);
        setRecentAlerts(a.recentAlerts);
        setPurchaseOrders(po.purchaseOrders);
        setInventoryCounts(cnt.counts);
        setControlOverview(scs);
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des stocks.',
        );
      })
      .finally(() => setLoading(false));
  }, [canWriteStocks]);

  useEffect(() => {
    load();
    const pollTimer = window.setInterval(() => load(), 20000);
    return () => window.clearInterval(pollTimer);
  }, [load]);

  const openAddFormWithMode = (
    mode:
      | 'RAW_BULK_KITCHEN'
      | 'CONTROLLED_COMPONENT'
      | 'PREP_INGREDIENT'
      | 'SELLABLE_PRODUCT',
  ) => {
    setNewStock({
      name: '',
      unit: mode === 'SELLABLE_PRODUCT' ? 'bouteille' : 'kg',
      stockSection:
        mode === 'RAW_BULK_KITCHEN'
          ? 'KITCHEN'
          : mode === 'SELLABLE_PRODUCT'
            ? 'BEVERAGE'
            : sectionFilter === 'BEVERAGE'
              ? 'BEVERAGE'
              : 'KITCHEN',
      stockCategoryMode: mode,
      rawCategory: '',
      priceXof: 0,
      quantity: 10,
      minThreshold: 5,
      unitCostXof: 2000,
      supplierName: '',
      manualTracking: mode === 'PREP_INGREDIENT',
      initialPurchase: mode !== 'SELLABLE_PRODUCT',
      sourceStockId: '',
    });
    setShowAdd(true);
  };

  const handleCreateRawCategory = async (name: string): Promise<string | null> => {
    try {
      const res = await apiFetch<{
        category: StockRawCategory;
        rawCategories: StockRawCategory[];
      }>('/api/restaurant/stocks/raw-categories', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setRawCategories(res.rawCategories);
      notify(`Catégorie de stock brut « ${res.category.name} » prête.`, 'success');
      return res.category.name;
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
      return null;
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const stockKind: 'COMPONENT' | 'PRODUCT' =
        newStock.stockCategoryMode === 'SELLABLE_PRODUCT' ? 'PRODUCT' : 'COMPONENT';
      const isRawBulk =
        newStock.stockCategoryMode === 'RAW_BULK_KITCHEN' &&
        newStock.stockSection === 'KITCHEN';
      const isPrep = newStock.stockCategoryMode === 'PREP_INGREDIENT';
      const kitchenStockType: KitchenStockType | null =
        newStock.stockSection === 'KITCHEN' && stockKind === 'COMPONENT'
          ? isRawBulk
            ? 'RAW_BULK'
            : 'CONTROLLED'
          : null;
      await apiFetch('/api/restaurant/stocks', {
        method: 'POST',
        body: JSON.stringify({
          name: newStock.name,
          unit: newStock.unit,
          stockSection: isRawBulk ? 'KITCHEN' : newStock.stockSection,
          stockKind,
          kitchenStockType,
          rawCategory: isRawBulk ? newStock.rawCategory : '',
          sourceStockId:
            kitchenStockType === 'CONTROLLED' && newStock.sourceStockId
              ? newStock.sourceStockId
              : null,
          manualTracking: isPrep,
          initialPurchase: stockKind === 'COMPONENT' ? newStock.initialPurchase : false,
          priceXof:
            stockKind === 'PRODUCT' && newStock.priceXof > 0
              ? newStock.priceXof
              : undefined,
          quantity: newStock.quantity,
          minThreshold: newStock.minThreshold,
          unitCostXof: newStock.unitCostXof,
          supplierName: newStock.supplierName,
        }),
      });
      notify(
        newStock.quantity <= newStock.minThreshold
          ? t('stocks.createdCriticalToast')
          : t('stocks.createdSuccessToast'),
        newStock.quantity <= newStock.minThreshold ? 'info' : 'success',
      );
      setShowAdd(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openEditStock = (st: StockItem) => {
    const sec = st.stockSection || 'KITCHEN';
    setEditingStock(st);
    setEditStockForm({
      name: st.name,
      unit: st.unit,
      stockSection: sec,
      minThreshold: Math.max(0, Number(st.minThreshold) || 0),
      unitCostXof: Math.max(0, Math.round(Number(st.unitCostXof) || 0)),
      supplierName: st.supplierName || '',
      manualTracking: Boolean(st.manualTracking),
      kitchenStockType:
        sec === 'BEVERAGE' || st.stockKind === 'PRODUCT'
          ? null
          : st.kitchenStockType || 'CONTROLLED',
      rawCategory: st.rawCategory || '',
    });
  };

  const handleUpdateStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStock) return;
    try {
      const payload = {
        ...editStockForm,
        kitchenStockType:
          editStockForm.stockSection === 'BEVERAGE' ||
          editingStock.stockKind === 'PRODUCT'
            ? null
            : editStockForm.kitchenStockType || 'CONTROLLED',
      };
      const res = await apiFetch<{
        ok: boolean;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(`/api/restaurant/stocks/${editingStock.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      if (res.alertTriggered) {
        if (res.emailStatus === 'FAILED') {
          notify(
            `Seuil critique atteint pour ${editStockForm.name}, mais échec SMTP : ${res.emailError || 'vérifiez les paramètres SMTP.'}`,
            'error',
          );
        } else {
          notify(
            `Article mis à jour — alerte seuil critique déclenchée (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })}).`,
            'info',
          );
        }
      } else {
        notify('Article mis à jour.', 'success');
      }
      setEditingStock(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteStock = async (stockId: string) => {
    try {
      await apiFetch(`/api/restaurant/stocks/${stockId}`, {
        method: 'DELETE',
      });
      notify(
        'Stock supprimé. Les fiches techniques liées ont été détachées sans supprimer vos plats du catalogue.',
        'info',
      );
      setConfirmDeleteStockId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openTransferModal = (
    st: StockItem,
    direction: 'RAW_TO_CONTROLLED' | 'CONTROLLED_TO_RAW',
  ) => {
    setTransferTarget(st);
    setTransferForm({
      direction,
      targetStockId: direction === 'CONTROLLED_TO_RAW' ? st.sourceStockId || '' : '',
      quantity: 1,
      unit: st.unit,
      reason:
        direction === 'RAW_TO_CONTROLLED'
          ? 'Dotation confection repas du jour'
          : 'Retour surplus fin de service vers stock brut',
      createControlledIfMissing: direction === 'RAW_TO_CONTROLLED',
      createRawIfMissing: false,
      rawCategory: st.kitchenStockType === 'RAW_BULK' ? st.rawCategory || '' : '',
      rawCategoryFilter: 'ALL',
      newRawStockName: '',
    });
  };

  const openTransferSheet = () => {
    const firstRaw =
      kitchenRawBulkStocks.find((s) => s.quantity > 0) || kitchenRawBulkStocks[0];
    if (firstRaw) {
      openTransferModal(firstRaw, 'RAW_TO_CONTROLLED');
      return;
    }
    const firstControlled = controlledStocks.find(
      (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN',
    );
    if (firstControlled) {
      openTransferModal(firstControlled, 'CONTROLLED_TO_RAW');
    }
  };

  const handleKitchenTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setSavingTransfer(true);
    try {
      const payload = {
        sourceStockId: transferTarget.id,
        targetStockId:
          transferForm.direction === 'CONTROLLED_TO_RAW' && transferForm.createRawIfMissing
            ? undefined
            : transferForm.targetStockId || undefined,
        direction: transferForm.direction,
        quantity: transferForm.quantity,
        unit: transferForm.unit || transferTarget.unit,
        reason:
          transferForm.reason.trim() ||
          (transferForm.direction === 'RAW_TO_CONTROLLED'
            ? 'Transfert stock brut vers stock contrôlé'
            : 'Remise surplus vers stock brut'),
        createControlledIfMissing:
          transferForm.direction === 'RAW_TO_CONTROLLED' && !transferForm.targetStockId,
        createRawIfMissing:
          transferForm.direction === 'CONTROLLED_TO_RAW' && transferForm.createRawIfMissing,
        sourceRawCategory:
          transferForm.direction === 'RAW_TO_CONTROLLED'
            ? transferForm.rawCategory
            : undefined,
        targetRawCategory:
          transferForm.direction === 'CONTROLLED_TO_RAW'
            ? transferForm.createRawIfMissing
              ? transferForm.rawCategory
              : transferForm.rawCategoryFilter !== 'ALL'
                ? transferForm.rawCategoryFilter
                : undefined
            : undefined,
        targetName:
          transferForm.direction === 'CONTROLLED_TO_RAW' &&
          transferForm.createRawIfMissing &&
          transferForm.newRawStockName.trim().length >= 2
            ? transferForm.newRawStockName.trim()
            : undefined,
      };
      const res = await apiFetch<{
        targetStockName: string;
        targetAddedQty: number;
        targetUnit: string;
      }>('/api/restaurant/stocks/kitchen-transfer', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify(
        `Transfert effectué : +${res.targetAddedQty} ${res.targetUnit} vers « ${res.targetStockName} ».`,
        'success',
      );
      setTransferTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingTransfer(false);
    }
  };

  const openMoveModal = (
    st: StockItem,
    movementType: 'IN' | 'OUT' | 'INVENTORY',
  ) => {
    setMoveTarget(st);
    setMoveForm({
      movementType,
      quantity:
        movementType === 'INVENTORY'
          ? Math.max(0, Number(st.quantity) || 0)
          : 1,
      reason:
        movementType === 'IN'
          ? 'Approvisionnement fournisseur'
          : movementType === 'INVENTORY'
            ? st.manualTracking
              ? 'Ajustement manuel ingrédient de préparation'
              : 'Ajustement manuel inventaire'
            : 'Sortie / consommation cuisine',
    });
  };

  const handleOpenCreatePo = () => {
    setShowPoForm((v) => !v);
    if (!showPoForm && poLines.length === 0 && stocks.length > 0) {
      const first = stocks[0];
      setPoLines([
        {
          stockId: first.id,
          quantity: 10,
          unitCostXof: first.unitCostXof || 1000,
        },
      ]);
      if (!poForm.supplierName && first.supplierName) {
        setPoForm((p) => ({ ...p, supplierName: first.supplierName }));
      }
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (poLines.length === 0) {
      notify('Ajoutez au moins un article au bon de commande.', 'error');
      return;
    }
    setSavingPo(true);
    try {
      await apiFetch('/api/restaurant/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          ...poForm,
          items: poLines,
        }),
      });
      notify('Bon de commande fournisseur créé.', 'success');
      setShowPoForm(false);
      setPoForm({ supplierName: '', expectedDate: '', notes: '', markOrdered: true });
      setPoLines([]);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handlePoStatus = async (
    poId: string,
    status: 'ORDERED' | 'RECEIVED' | 'CANCELLED',
  ) => {
    try {
      await apiFetch(`/api/restaurant/purchase-orders/${poId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(
        status === 'RECEIVED'
          ? 'Livraison réceptionnée : les stocks ont été incrémentés.'
          : status === 'ORDERED'
            ? 'Bon marqué comme commandé.'
            : 'Bon de commande annulé.',
        status === 'RECEIVED' ? 'success' : 'info',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleReportManualDecrease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await apiFetch(`/api/restaurant/stocks/${reportTarget.id}/report-decrease`, {
        method: 'POST',
        body: JSON.stringify({
          movementType: 'OUT',
          quantity: reportForm.quantity,
          reason: reportForm.reason,
        }),
      });
      notify('Baisse de stock signalée et enregistrée.', 'success');
      setReportTarget(null);
      setReportForm({ quantity: 1, reason: '' });
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors du signalement.',
        'error',
      );
    }
  };

  const handleMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    try {
      const res = await apiFetch<{
        quantity: number;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(`/api/restaurant/stocks/${moveTarget.id}/move`, {
        method: 'POST',
        body: JSON.stringify({
          ...moveForm,
          reason: moveForm.reason || t('stocks.moveDefaultReason'),
        }),
      });
      if (res.alertTriggered && res.emailStatus === 'FAILED') {
        notify(
          `Seuil critique atteint pour ${moveTarget.name}, mais échec d'envoi SMTP : ${res.emailError || 'vérifiez la configuration SMTP.'}`,
          'error',
        );
      } else {
        notify(
          res.alertTriggered
            ? `${t('stocks.moveCriticalToast', { name: moveTarget.name })} (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })})`
            : t('stocks.moveSuccessToast'),
          res.alertTriggered ? 'info' : 'success',
        );
      }
      setMoveTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const buildCountTitleForSection = (sec: 'ALL' | StockSection) => {
    const d = new Date().toLocaleDateString('fr-FR');
    if (sec === 'KITCHEN') return `Inventaire Cuisine — ${d}`;
    if (sec === 'BEVERAGE') return `Inventaire Boissons & Bar — ${d}`;
    return `Inventaire complet — ${d}`;
  };

  const handleOpenCountForm = () => {
    setShowCountForm((prev) => {
      const next = !prev;
      if (next) {
        const defaultSection: 'ALL' | StockSection =
          sectionFilter !== 'ALL' ? sectionFilter : 'ALL';
        setCountSection(defaultSection);
        const init: Record<string, string> = {};
        for (const st of stocks) {
          init[st.id] = String(st.quantity);
        }
        setCountDraftQty(init);
        setCountTitle(buildCountTitleForSection(defaultSection));
        setCountNotes('');
      }
      return next;
    });
  };

  const handleSelectCountSection = (sec: 'ALL' | StockSection) => {
    setCountSection(sec);
    setCountTitle(buildCountTitleForSection(sec));
  };

  const scopedCountStocks =
    countSection === 'ALL'
      ? stocks
      : stocks.filter((st) => (st.stockSection || 'KITCHEN') === countSection);

  const handleSubmitInventoryCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scopedCountStocks.length === 0) {
      notify('Aucun article dans cette section à inventorier.', 'error');
      return;
    }
    setSavingCount(true);
    try {
      const lines = scopedCountStocks.map((st) => ({
        stockId: st.id,
        countedQty: parseDecimalInput(
          countDraftQty[st.id] ?? String(st.quantity),
          0,
          0,
        ),
      }));
      await apiFetch('/api/restaurant/inventory-counts', {
        method: 'POST',
        body: JSON.stringify({
          title: countTitle.trim() || buildCountTitleForSection(countSection),
          stockSection: countSection,
          notes: countNotes.trim(),
          validateImmediately: false,
          lines,
        }),
      });
      notify(
        'Comptage physique enregistré. Cliquez sur « Valider le stock en présence » pour ajuster les stocks.',
        'info',
      );
      setShowCountForm(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingCount(false);
    }
  };

  const handleValidateInventoryCount = async (countId: string) => {
    setValidatingCountId(countId);
    try {
      await apiFetch(`/api/restaurant/inventory-counts/${countId}/validate`, {
        method: 'POST',
      });
      notify(
        'Stock en présence validé : les quantités théoriques et le menu ont été mis à jour.',
        'success',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setValidatingCountId(null);
    }
  };

  const handleRecordWaste = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wasteTarget) return;
    setSavingWaste(true);
    try {
      const res = await apiFetch<{
        quantity: number;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(`/api/restaurant/stocks/${wasteTarget.id}/waste`, {
        method: 'POST',
        body: JSON.stringify(wasteForm),
      });
      if (res.alertTriggered) {
        if (res.emailStatus === 'FAILED') {
          notify(
            `Perte enregistrée sur ${wasteTarget.name}. Seuil critique atteint, mais échec SMTP : ${res.emailError || 'vérifiez les paramètres SMTP.'}`,
            'error',
          );
        } else {
          notify(
            `Perte enregistrée sur ${wasteTarget.name}. Alerte stock critique déclenchée (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })}).`,
            'info',
          );
        }
      } else {
        notify(`Perte enregistrée sur ${wasteTarget.name}.`, 'info');
      }
      setWasteTarget(null);
      setWasteForm({ wasteCategory: 'EXPIRED', quantity: 1, reason: '' });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingWaste(false);
    }
  };

  const persistAlertSettings = async () => {
    if (!alertSettings) return null;
    const payload: Record<string, unknown> = {
      inAppEnabled: alertSettings.inAppEnabled,
      emailEnabled: alertSettings.emailEnabled,
      recipientEmails: alertSettings.recipientEmails,
      smtpHost: alertSettings.smtpHost || '',
      smtpPort: alertSettings.smtpPort || 587,
      smtpSecure: Boolean(alertSettings.smtpSecure),
      smtpUser: alertSettings.smtpUser || '',
      smtpFrom: alertSettings.smtpFrom || '',
    };
    if (smtpPassInput.trim().length > 0) {
      payload.smtpPass = smtpPassInput;
    }
    const res = await apiFetch<{ settings: StockAlertSettings }>(
      '/api/restaurant/stocks/alerts/config',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    setAlertSettings(res.settings);
    setSmtpPassInput('');
    return res.settings;
  };

  const handleSaveAlertConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alertSettings) return;
    setSavingAlerts(true);
    try {
      await persistAlertSettings();
      notify(t('stocks.alertsSavedToast'), 'success');
      setShowAlertConfig(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleTestSmtpEmail = async () => {
    if (!alertSettings) return;
    setTestingSmtp(true);
    try {
      await persistAlertSettings();
      const res = await apiFetch<{
        dispatched: boolean;
        status: string;
        recipients: string[];
        errorMessage?: string;
      }>('/api/restaurant/stocks/alerts/test-email', {
        method: 'POST',
      });
      if (res.dispatched) {
        notify(
          t('stocks.testEmailSentToast', {
            recipients: res.recipients.join(', '),
          }),
          'success',
        );
      } else if (res.status === 'QUEUED_NO_SMTP') {
        notify(t('stocks.testEmailQueuedToast'), 'info');
      } else {
        notify(
          res.errorMessage
            ? `${t('stocks.testEmailErrorToast')} (${res.errorMessage})`
            : t('stocks.testEmailErrorToast'),
          'error',
        );
      }
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('stocks.testEmailErrorToast'),
        'error',
      );
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleDispatchCriticalSummary = async () => {
    setDispatchingCritical(true);
    try {
      const res = await apiFetch<{
        criticalCount: number;
        dispatched: boolean;
        status: string;
        recipients: string[];
        errorMessage?: string;
        message?: string;
      }>('/api/restaurant/stocks/alerts/dispatch-critical', {
        method: 'POST',
      });
      if (res.dispatched) {
        notify(
          `Bilan critique (${res.criticalCount} article(s)) envoyé par e-mail à ${res.recipients.join(', ')}.`,
          'success',
        );
      } else if (res.status === 'QUEUED_NO_SMTP') {
        notify(
          `SMTP non configuré : alerte interne enregistrée pour ${res.criticalCount} article(s) critique(s).`,
          'info',
        );
      } else if (res.status === 'FAILED') {
        notify(
          `Échec d'envoi SMTP : ${res.errorMessage || 'Vérifiez vos paramètres SMTP.'}`,
          'error',
        );
      } else {
        notify(res.message || 'Aucune alerte critique envoyée.', 'info');
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setDispatchingCritical(false);
    }
  };

  const handleManualAlert = async (st: StockItem) => {
    try {
      const res = await apiFetch<{
        emailStatus: string;
        recipients: string[];
        errorMessage?: string;
      }>(`/api/restaurant/stocks/${st.id}/alert-test`, {
        method: 'POST',
      });
      const translatedStatus = t(`stocks.emailStatuses.${res.emailStatus}`, {
        defaultValue: res.emailStatus,
      });
      if (res.emailStatus === 'FAILED') {
        notify(
          `Échec d'envoi SMTP pour ${st.name} : ${res.errorMessage || 'Vérifiez la configuration SMTP.'}`,
          'error',
        );
      } else {
        notify(
          t('stocks.manualAlertToast', {
            name: st.name,
            status: translatedStatus,
          }),
          'success',
        );
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  // Derived data for the 2 stock families & top metrics
  const trackedMenuItems = useMemo(
    () => menuItems.filter((x) => x.stockTrackingEnabled),
    [menuItems],
  );
  const standaloneProducts = useMemo(
    () =>
      stocks.filter(
        (s) =>
          s.stockKind === 'PRODUCT' &&
          !trackedMenuItems.some((mi) => mi.stockId === s.id),
      ),
    [stocks, trackedMenuItems],
  );
  const rawMaterials = useMemo(
    () => stocks.filter((s) => (s.stockKind || 'COMPONENT') === 'COMPONENT'),
    [stocks],
  );
  const kitchenRawBulkStocks = useMemo(
    () =>
      rawMaterials.filter(
        (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN' && s.kitchenStockType === 'RAW_BULK',
      ),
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

  const commercialCount = trackedMenuItems.length + standaloneProducts.length;
  const commercialAlertsCount =
    trackedMenuItems.filter(
      (x) => Number(x.stockQuantity || 0) <= Number(x.stockMinQuantity || 0),
    ).length +
    standaloneProducts.filter((s) => s.quantity <= s.minThreshold).length;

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
  const rawAlertsCount = rawMaterials.filter(
    (s) => s.quantity <= s.minThreshold,
  ).length;

  const commercialValueXof = useMemo(() => {
    if (
      valuation?.commercialProducts.totalValueXof !== undefined &&
      standaloneProducts.length === 0 &&
      trackedMenuItems.every((m) => m.stockId)
    ) {
      return valuation.commercialProducts.totalValueXof;
    }
    const menuVal = trackedMenuItems.reduce(
      (n, x) =>
        n +
        Math.max(0, Number(x.stockQuantity || 0)) *
          Math.max(0, Number(x.costPriceXof || 0)),
      0,
    );
    const standaloneVal = standaloneProducts.reduce(
      (n, s) => n + Math.max(0, s.quantity) * Math.max(0, s.unitCostXof),
      0,
    );
    return Math.round(menuVal + standaloneVal);
  }, [valuation, trackedMenuItems, standaloneProducts]);

  const criticalItems = useMemo(
    () => stocks.filter((st) => st.quantity <= st.minThreshold),
    [stocks],
  );

  const rowActions: StockRowActions = {
    canWriteStocks,
    canReportManualDecrease,
    confirmDeleteStockId,
    setConfirmDeleteStockId,
    onOpenMove: openMoveModal,
    onOpenWaste: (st) => {
      setWasteTarget(st);
      setWasteForm({ wasteCategory: 'EXPIRED', quantity: 1, reason: '' });
    },
    onOpenEdit: openEditStock,
    onDeleteStock: handleDeleteStock,
    onOpenReportDecrease: (st) => {
      setReportTarget(st);
      setReportForm({ quantity: 1, reason: '' });
    },
    onManualAlert: handleManualAlert,
    onOpenTransfer: openTransferModal,
  };

  const inlineAddForm = showAdd && canWriteStocks && (
    <form
      onSubmit={handleCreate}
      className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start"
    >
      <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between gap-2 pb-1 border-b border-[var(--rm-border-subtle)]">
        <span className="text-xs font-bold text-[var(--rm-ink)]">
          Ajouter un nouvel article en stock
        </span>
        <button
          type="button"
          onClick={() => setShowAdd(false)}
          className="text-xs text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
        >
          Fermer
        </button>
      </div>
      <div className="sm:col-span-2 lg:col-span-4">
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          Catégorie / Type de stock
        </label>
        <select
          data-testid="new-stock-category-mode"
          value={newStock.stockCategoryMode}
          onChange={(e) => {
            const mode = e.target.value as typeof newStock.stockCategoryMode;
            setNewStock((prev) => ({
              ...prev,
              stockCategoryMode: mode,
              manualTracking: mode === 'PREP_INGREDIENT',
              stockSection:
                mode === 'RAW_BULK_KITCHEN'
                  ? 'KITCHEN'
                  : mode === 'SELLABLE_PRODUCT' && prev.stockSection === 'KITCHEN'
                    ? 'BEVERAGE'
                    : prev.stockSection,
              sourceStockId: mode === 'CONTROLLED_COMPONENT' ? prev.sourceStockId : '',
              unit:
                mode === 'SELLABLE_PRODUCT' && prev.unit === 'kg'
                  ? 'bouteille'
                  : prev.unit,
            }));
          }}
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm font-medium"
        >
          <option value="RAW_BULK_KITCHEN">
            Stock brut cuisine · Réserve globale (non liée aux fiches plats, transférable vers stock contrôlé)
          </option>
          <option value="CONTROLLED_COMPONENT">
            Stock contrôlé (Cuisine du jour / Boissons) · Confection repas du jour & déduction auto
          </option>
          <option value="PREP_INGREDIENT">
            Ingrédient de préparation : suivi manuel (piment, huile, oignon, tomate, sel, épices)
          </option>
          <option value="SELLABLE_PRODUCT">
            Produit commercialisable (boisson / plat fini en stock lié au menu)
          </option>
        </select>
      </div>
      <div>
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          {t('stocks.nameLabel')}
        </label>
        <input
          required
          type="text"
          placeholder={
            newStock.stockCategoryMode === 'RAW_BULK_KITCHEN'
              ? 'Ex: Sac riz 50 kg, Caisse poulets congelés...'
              : newStock.stockCategoryMode === 'PREP_INGREDIENT'
                ? "Ex: Piment, Huile d'arachide, Sel..."
                : newStock.stockCategoryMode === 'SELLABLE_PRODUCT'
                  ? 'Ex: Jus de bissap 1L, Eau minérale...'
                  : 'Ex: Poulets du jour, Filet bœuf contrôlé...'
          }
          value={newStock.name}
          onChange={(e) => setNewStock({ ...newStock, name: e.target.value })}
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          {t('stocks.sectionLabel')}
        </label>
        <select
          data-testid="new-stock-section"
          value={newStock.stockSection}
          disabled={newStock.stockCategoryMode === 'RAW_BULK_KITCHEN'}
          onChange={(e) => {
            const nextSec = e.target.value as StockSection;
            setNewStock({
              ...newStock,
              stockSection: nextSec,
              sourceStockId: nextSec === 'BEVERAGE' ? '' : newStock.sourceStockId,
            });
          }}
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm disabled:opacity-70"
        >
          <option value="KITCHEN">{t('stocks.sectionKitchen')}</option>
          <option value="BEVERAGE">{t('stocks.sectionBeverage')}</option>
        </select>
      </div>
      {newStock.stockCategoryMode === 'RAW_BULK_KITCHEN' && (
        <div className="sm:col-span-2">
          <RawCategorySelector
            value={newStock.rawCategory}
            onChange={(rawCategory) => setNewStock({ ...newStock, rawCategory })}
            rawCategories={rawCategories}
            onCreateCategory={handleCreateRawCategory}
            testIdPrefix="new-stock-raw-category"
          />
        </div>
      )}
      {newStock.stockCategoryMode === 'CONTROLLED_COMPONENT' &&
        newStock.stockSection === 'KITCHEN' &&
        kitchenRawBulkStocks.length > 0 && (
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
              Rattacher à un stock brut d’origine (optionnel)
            </label>
            <select
              value={newStock.sourceStockId}
              onChange={(e) =>
                setNewStock({ ...newStock, sourceStockId: e.target.value })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
            >
              <option value="">Aucun stock brut rattaché pour l’instant</option>
              {kitchenRawBulkStocks.map((rb) => (
                <option key={rb.id} value={rb.id}>
                  {rb.rawCategory ? `[${rb.rawCategory}] ` : ''}
                  {rb.name} ({rb.quantity} {rb.unit})
                </option>
              ))}
            </select>
          </div>
        )}
      <div>
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          {t('stocks.unitLabel')}
        </label>
        <StockUnitField
          testId="new-stock-unit"
          value={newStock.unit}
          onChange={(unit) => setNewStock({ ...newStock, unit })}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          Prix d’achat unitaire (FCFA)
        </label>
        <input
          required
          type="number"
          min={0}
          step={1}
          inputMode="numeric"
          onKeyDown={(e) => preventDecimalKeyDown(e)}
          value={newStock.unitCostXof}
          onChange={(e) =>
            setNewStock({
              ...newStock,
              unitCostXof: parseIntInput(e.target.value, 0, 0),
            })
          }
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
          {t('stocks.initQtyLabel')}
        </label>
        <input
          required
          type="number"
          min={0}
          step="any"
          inputMode="decimal"
          value={newStock.quantity}
          onChange={(e) =>
            setNewStock({
              ...newStock,
              quantity: parseDecimalInput(e.target.value, 0, 0),
            })
          }
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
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
          value={newStock.minThreshold}
          onChange={(e) =>
            setNewStock({
              ...newStock,
              minThreshold: parseDecimalInput(e.target.value, 0, 0),
            })
          }
          className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
        />
      </div>
      {newStock.stockCategoryMode === 'SELLABLE_PRODUCT' && (
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            Prix de vente menu (FCFA)
          </label>
          <input
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            onKeyDown={(e) => preventDecimalKeyDown(e)}
            value={newStock.priceXof}
            onChange={(e) =>
              setNewStock({
                ...newStock,
                priceXof: parseIntInput(e.target.value, 0, 0),
              })
            }
            placeholder="Optionnel"
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
          />
        </div>
      )}
      {newStock.stockCategoryMode !== 'SELLABLE_PRODUCT' && (
        <label className="sm:col-span-2 flex items-start gap-2 text-xs text-[var(--rm-ink)] pt-2">
          <input
            type="checkbox"
            checked={newStock.initialPurchase}
            onChange={(e) =>
              setNewStock({ ...newStock, initialPurchase: e.target.checked })
            }
            className="mt-0.5"
          />
          <span>
            <strong>Enregistrer le stock initial comme un achat / approvisionnement</strong>
            <span className="block text-[var(--rm-ink-muted)]">
              Crée une dépense d’approvisionnement (quantité initiale × prix d’achat).
            </span>
          </span>
        </label>
      )}
      <div className="sm:col-span-2 flex gap-2 items-end">
        <div className="flex-1 min-w-0">
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('stocks.supplierLabel')}
          </label>
          <input
            type="text"
            value={newStock.supplierName}
            onChange={(e) =>
              setNewStock({ ...newStock, supplierName: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <button
          type="submit"
          data-testid="submit-new-stock-btn"
          className="py-2.5 px-5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer shrink-0"
        >
          {t('common.add')}
        </button>
      </div>
    </form>
  );

  const filteredMovements = useMemo(
    () =>
      movements.filter(
        (m) =>
          movementSectionFilter === 'ALL' ||
          (m.stockSection || 'KITCHEN') === movementSectionFilter,
      ),
    [movements, movementSectionFilter],
  );

  const content = (
    <>
      {loading ? (
        <TableSkeleton
          rows={6}
          columns={6}
          testId="stocks-loading-skeleton"
        />
      ) : (
        <div className="space-y-3.5" data-testid="stock-management-workspace">
          {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}

          {/* Compact interactive overview & quick-jump strip */}
          <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--rm-border-subtle)] overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setActiveTab('commercial');
                setShowAdd(false);
              }}
              className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeTab === 'commercial'
                  ? 'bg-[#182333]/5 dark:bg-[#FF8738]/10'
                  : 'hover:bg-[var(--rm-surface-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--rm-ink-muted)] truncate">
                  Plats & Boissons
                </span>
                <span className="text-base font-bold text-[var(--rm-ink)] tabular-nums">
                  {commercialCount}
                </span>
              </div>
              <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate mt-0.5">
                {commercialAlertsCount} alerte(s)
                {canWriteStocks ? ` · ${formatFcfa(commercialValueXof)}` : ''}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('raw-materials');
                setRawCategoryFilter('RAW_BULK');
                setSectionFilter('ALL');
                setShowAdd(false);
              }}
              className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeTab === 'raw-materials' && rawCategoryFilter === 'RAW_BULK'
                  ? 'bg-[#182333]/5 dark:bg-[#FF8738]/10'
                  : 'hover:bg-[var(--rm-surface-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--rm-ink-muted)] truncate">
                  Stock brut cuisine
                </span>
                <span className="text-base font-bold text-[var(--rm-ink)] tabular-nums">
                  {kitchenRawBulkStocks.length}
                </span>
              </div>
              <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate mt-0.5">
                {canWriteStocks ? formatFcfa(kitchenRawBulkValueXof) : 'Réserve globale'} · Non lié aux plats
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('raw-materials');
                setRawCategoryFilter('CONTROLLED');
                setSectionFilter('ALL');
                setShowAdd(false);
              }}
              className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeTab === 'raw-materials' && rawCategoryFilter === 'CONTROLLED'
                  ? 'bg-[#182333]/5 dark:bg-[#FF8738]/10'
                  : 'hover:bg-[var(--rm-surface-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--rm-ink-muted)] truncate">
                  Stock contrôlé
                </span>
                <span className="text-base font-bold text-[var(--rm-ink)] tabular-nums">
                  {controlledStocks.length}
                </span>
              </div>
              <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate mt-0.5">
                {canWriteStocks ? `${formatFcfa(controlledValueXof)} · ` : ''}
                {rawAlertsCount} alerte(s) · Déduit auto
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('raw-materials');
                setRawCategoryFilter('PREPARATION');
                setSectionFilter('ALL');
                setShowAdd(false);
              }}
              className={`px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                activeTab === 'raw-materials' && rawCategoryFilter === 'PREPARATION'
                  ? 'bg-[#182333]/5 dark:bg-[#FF8738]/10'
                  : 'hover:bg-[var(--rm-surface-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--rm-ink-muted)] truncate">
                  Prép. ({prepStocks.length}) & Total
                </span>
                <span className="text-base font-bold text-[#FF8738] tabular-nums">
                  {canWriteStocks ? formatFcfa(rawTotalValueXof) : `${prepStocks.length} réf.`}
                </span>
              </div>
              <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums truncate mt-0.5">
                Prép. manuelle : {canWriteStocks ? formatFcfa(prepValueXof) : `${prepStocks.length} réf.`}
              </p>
            </button>
          </div>

          {/* Critical banner outside Mouvements & Inventaire tab: slim 1-line link */}
          {activeTab !== 'movements-counts' &&
            criticalItems.length > 0 &&
            !showAlertConfig && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-[var(--rm-ink)]">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#E05252] shrink-0" />
                  <span>
                    {criticalItems.length} critique(s) :{' '}
                    <span className="font-normal text-[var(--rm-ink-muted)]">
                      {criticalItems
                        .slice(0, 4)
                        .map((c) => `${c.name} (${c.quantity} ${c.unit})`)
                        .join(' · ')}
                      {criticalItems.length > 4
                        ? ` (+${criticalItems.length - 4})`
                        : ''}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('movements-counts')}
                  className="font-semibold text-[#E05252] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  Alertes & inventaire →
                </button>
              </div>
            )}

          {showAlertConfig && activeTab !== 'movements-counts' && (
            <StockAlertsSection
              alertSettings={alertSettings}
              setAlertSettings={setAlertSettings}
              criticalItems={criticalItems}
              canWriteStocks={canWriteStocks}
              showAlertConfig={showAlertConfig}
              setShowAlertConfig={setShowAlertConfig}
              smtpPassInput={smtpPassInput}
              setSmtpPassInput={setSmtpPassInput}
              savingAlerts={savingAlerts}
              testingSmtp={testingSmtp}
              dispatchingCritical={dispatchingCritical}
              onSaveAlertConfig={handleSaveAlertConfig}
              onTestSmtpEmail={handleTestSmtpEmail}
              onDispatchCriticalSummary={() => void handleDispatchCriticalSummary()}
            />
          )}

          {/* Top-Level Navigation Bar */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex items-center p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1 overflow-x-auto max-w-full">
              <button
                type="button"
                data-testid="stocks-tab-commercial"
                onClick={() => {
                  setActiveTab('commercial');
                  setShowAdd(false);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'commercial'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <Utensils className="w-3.5 h-3.5" />
                <span>{t('uiMenus.stocksTabs.commercial', { count: commercialCount })}</span>
              </button>

              <button
                type="button"
                data-testid="stocks-tab-raw"
                onClick={() => {
                  setActiveTab('raw-materials');
                  setShowAdd(false);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'raw-materials'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>{t('uiMenus.stocksTabs.rawMaterials', { count: rawMaterials.length })}</span>
              </button>

              <button
                type="button"
                data-testid="stocks-tab-control-sessions"
                onClick={() => {
                  setActiveTab('control-sessions');
                  setShowAdd(false);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'control-sessions'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>
                  Sessions contrôle{controlOverview?.activeSession ? ' · En cours' : ''}
                </span>
              </button>

              {canWriteStocks && (
                <button
                  type="button"
                  data-testid="stocks-tab-po"
                  onClick={() => {
                    setActiveTab('purchases');
                    setShowAdd(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'purchases'
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  <span>{t('uiMenus.stocksTabs.purchases', { count: purchaseOrders.length })}</span>
                </button>
              )}

              <button
                type="button"
                data-testid="stocks-tab-counts"
                onClick={() => {
                  setActiveTab('movements-counts');
                  setShowAdd(false);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'movements-counts'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>
                  {t('uiMenus.stocksTabs.movementsCounts')}
                  {canWriteStocks ? ` (${inventoryCounts.length})` : ''}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Actualiser</span>
            </button>
          </div>

          {activeTab === 'commercial' && (
            <CommercialStocksView
              menuItems={trackedMenuItems}
              standaloneProducts={standaloneProducts}
              actions={rowActions}
              onReload={load}
              onOpenAddCommercial={() => openAddFormWithMode('SELLABLE_PRODUCT')}
              addFormSlot={inlineAddForm}
            />
          )}

          {activeTab === 'raw-materials' && (
            <RawMaterialsValuationView
              rawMaterials={rawMaterials}
              commercialValueXof={commercialValueXof}
              valuation={valuation}
              rawCategories={rawCategories}
              categoryFilter={rawCategoryFilter}
              setCategoryFilter={setRawCategoryFilter}
              sectionFilter={sectionFilter}
              setSectionFilter={setSectionFilter}
              actions={rowActions}
              onOpenAddRaw={(defaultMode) => openAddFormWithMode(defaultMode)}
              onOpenTransferSheet={openTransferSheet}
              addFormSlot={inlineAddForm}
            />
          )}

          {activeTab === 'control-sessions' && (
            <StockControlSessionsSection
              overview={controlOverview}
              rawBulkStocks={kitchenRawBulkStocks}
              controlledKitchenStocks={controlledStocks.filter(
                (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN',
              )}
              rawCategories={rawCategories}
              onCreateRawCategory={handleCreateRawCategory}
              canWriteStocks={canWriteStocks}
              onReload={load}
            />
          )}

          {activeTab === 'purchases' && canWriteStocks && (
            <StockPurchasesSection
              stocks={stocks}
              purchaseOrders={purchaseOrders}
              canWriteStocks={canWriteStocks}
              poSectionFilter={poSectionFilter}
              setPoSectionFilter={setPoSectionFilter}
              showPoForm={showPoForm}
              poForm={poForm}
              setPoForm={setPoForm}
              poLines={poLines}
              setPoLines={setPoLines}
              savingPo={savingPo}
              onCreatePo={handleCreatePo}
              onPoStatus={handlePoStatus}
            />
          )}

          {activeTab === 'movements-counts' && (
            <div className="space-y-6">
              <StockAlertsSection
                alertSettings={alertSettings}
                setAlertSettings={setAlertSettings}
                criticalItems={criticalItems}
                canWriteStocks={canWriteStocks}
                showAlertConfig={showAlertConfig}
                setShowAlertConfig={setShowAlertConfig}
                smtpPassInput={smtpPassInput}
                setSmtpPassInput={setSmtpPassInput}
                savingAlerts={savingAlerts}
                testingSmtp={testingSmtp}
                dispatchingCritical={dispatchingCritical}
                onSaveAlertConfig={handleSaveAlertConfig}
                onTestSmtpEmail={handleTestSmtpEmail}
                onDispatchCriticalSummary={() => void handleDispatchCriticalSummary()}
              />

              {canWriteStocks && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                        Inventaires physiques
                      </h2>
                      <p className="text-xs text-[var(--rm-ink-muted)]">
                        Comparez le stock physique compté avec le stock théorique et validez l’écart.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleOpenCountForm}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Scale className="w-3.5 h-3.5" />
                      <span>
                        {showCountForm
                          ? 'Fermer la saisie'
                          : 'Nouveau comptage physique'}
                      </span>
                    </button>
                  </div>

                  <StockInventoryAuditSection
                    stocks={stocks}
                    inventoryCounts={inventoryCounts}
                    canWriteStocks={canWriteStocks}
                    showCountForm={showCountForm}
                    setShowCountForm={setShowCountForm}
                    countSection={countSection}
                    onSelectCountSection={handleSelectCountSection}
                    countTitle={countTitle}
                    setCountTitle={setCountTitle}
                    countNotes={countNotes}
                    setCountNotes={setCountNotes}
                    countDraftQty={countDraftQty}
                    setCountDraftQty={setCountDraftQty}
                    savingCount={savingCount}
                    onSubmitCount={handleSubmitInventoryCount}
                    validatingCountId={validatingCountId}
                    onValidateCount={handleValidateInventoryCount}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                      {t('stocks.recentMovementsTitle')}
                    </h2>
                    <select
                      aria-label="Filtrer les mouvements par section"
                      value={movementSectionFilter}
                      onChange={(e) =>
                        setMovementSectionFilter(
                          e.target.value as 'ALL' | StockSection,
                        )
                      }
                      className="rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] px-2.5 py-1 text-xs text-[var(--rm-ink)]"
                    >
                      <option value="ALL">Cuisine & Bar</option>
                      <option value="KITCHEN">Cuisine</option>
                      <option value="BEVERAGE">Bar / Boissons</option>
                    </select>
                  </div>

                  {filteredMovements.length === 0 ? (
                    <p className="text-xs text-[var(--rm-ink-muted)] py-4 text-center">
                      {t('stocks.noMovementsYet')}
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--rm-border-subtle)] text-xs max-h-[420px] overflow-y-auto">
                      {filteredMovements.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between py-2.5 gap-3"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[var(--rm-ink)]">
                              {m.stockName}
                            </span>
                            <span className="ml-1.5 text-[11px] text-[var(--rm-ink-muted)]">
                              · {m.stockSection === 'BEVERAGE' ? 'Boissons' : 'Cuisine'}
                            </span>
                            {m.movementType === 'AUTO_ORDER' && (
                              <span className="ml-1.5 text-[11px] font-semibold text-[#FF8738]">
                                · {t('stocks.autoOrderBadge')}
                              </span>
                            )}
                            {m.movementType === 'WASTE' && m.wasteCategory && (
                              <span className="ml-1.5 text-[11px] font-semibold text-[#E05252]">
                                ·{' '}
                                {m.wasteCategory === 'EXPIRED'
                                  ? 'Péremption'
                                  : m.wasteCategory === 'COMPLIMENTARY'
                                    ? 'Offert'
                                    : 'Casse'}
                              </span>
                            )}
                            <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                              {m.reason}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 tabular-nums shrink-0">
                            <span
                              className={`font-bold ${
                                m.quantityDelta >= 0
                                  ? 'text-[#14B8A6]'
                                  : 'text-[#E05252]'
                              }`}
                            >
                              {m.quantityDelta >= 0
                                ? `+${m.quantityDelta}`
                                : m.quantityDelta}
                              {m.stockUnit ? ` ${m.stockUnit}` : ''}
                            </span>
                            <span className="text-[var(--rm-ink-muted)]">
                              {formatTimeFr(m.createdAt)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-6">
                  <RawConsumptionAnalyticsSection
                    rawMaterials={rawMaterials}
                    movements={movements}
                    purchaseOrders={purchaseOrders}
                  />

                  {canWriteStocks && (
                    <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-3">
                      <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                        {t('stocks.recentAlertsTitle')}
                      </h2>
                      {recentAlerts.length === 0 ? (
                        <p className="text-xs text-[var(--rm-ink-muted)]">
                          {t('stocks.noAlertsYet')}
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--rm-border-subtle)] text-xs">
                          {recentAlerts.map((al) => (
                            <div key={al.id} className="py-2.5 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[var(--rm-ink)]">
                                  {al.title}
                                </span>
                                <span className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums shrink-0">
                                  {formatDateTimeFr(al.createdAt)}
                                </span>
                              </div>
                              <p className="text-[var(--rm-ink-muted)]">{al.message}</p>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span
                                  className={`font-semibold ${
                                    al.emailStatus === 'SENT'
                                      ? 'text-[#14B8A6]'
                                      : al.emailStatus === 'FAILED'
                                        ? 'text-[#E05252]'
                                        : al.emailStatus === 'QUEUED_NO_SMTP'
                                          ? 'text-[#D97706]'
                                          : 'text-[var(--rm-ink-muted)]'
                                  }`}
                                >
                                  {t(`stocks.emailStatuses.${al.emailStatus}`, {
                                    defaultValue: al.emailStatus,
                                  })}
                                  {al.emailRecipients ? ` → ${al.emailRecipients}` : ''}
                                </span>
                                <span
                                  className={
                                    al.isRead
                                      ? 'text-[var(--rm-ink-muted)]'
                                      : 'font-semibold text-[#FF8738]'
                                  }
                                >
                                  {al.isRead
                                    ? t('stocks.readState')
                                    : t('stocks.unreadState')}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleReportManualDecrease}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-[var(--rm-ink)]">
              Signaler une baisse — {reportTarget.name}
            </h3>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              Déclarez la quantité réellement constatée par la cuisine. Aucune consommation de recette ne sera calculée.
            </p>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">
              Quantité observée ({reportTarget.unit})
              <input
                required
                type="number"
                min={0.001}
                step="any"
                inputMode="decimal"
                value={reportForm.quantity}
                onChange={(e) =>
                  setReportForm({
                    ...reportForm,
                    quantity: parseDecimalInput(e.target.value, 0, 0),
                  })
                }
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
              />
            </label>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">
              Observation / motif
              <textarea
                required
                value={reportForm.reason}
                onChange={(e) =>
                  setReportForm({ ...reportForm, reason: e.target.value })
                }
                className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
                rows={3}
                placeholder="Ex. baisse constatée pendant la préparation"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="flex-1 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                Enregistrer la baisse
              </button>
            </div>
          </form>
        </div>
      )}

      <StockModals
        editingStock={editingStock}
        editStockForm={editStockForm}
        setEditStockForm={setEditStockForm}
        onCloseEditStock={() => setEditingStock(null)}
        onUpdateStock={handleUpdateStock}
        moveTarget={moveTarget}
        moveForm={moveForm}
        setMoveForm={setMoveForm}
        onCloseMoveTarget={() => setMoveTarget(null)}
        onMove={handleMove}
        wasteTarget={wasteTarget}
        wasteForm={wasteForm}
        setWasteForm={setWasteForm}
        savingWaste={savingWaste}
        onCloseWasteTarget={() => setWasteTarget(null)}
        onRecordWaste={handleRecordWaste}
        transferTarget={transferTarget}
        transferForm={transferForm}
        setTransferForm={setTransferForm}
        onChangeTransferTarget={(st) =>
          openTransferModal(
            st,
            st.kitchenStockType === 'RAW_BULK'
              ? 'RAW_TO_CONTROLLED'
              : 'CONTROLLED_TO_RAW',
          )
        }
        kitchenComponentStocks={rawMaterials.filter(
          (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN',
        )}
        rawCategories={rawCategories}
        onCreateRawCategory={handleCreateRawCategory}
        savingTransfer={savingTransfer}
        onCloseTransfer={() => setTransferTarget(null)}
        onTransfer={handleKitchenTransfer}
      />
    </>
  );

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {canWriteStocks && (
        <button
          type="button"
          onClick={() => setShowAlertConfig((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          <Settings2 className="w-4 h-4 text-[#FF8738]" />
          <span>{t('pages.autoAlertsBtn')}</span>
        </button>
      )}
      {canWriteStocks &&
        (activeTab === 'commercial' || activeTab === 'raw-materials') && (
          <button
            type="button"
            onClick={() => {
              if (showAdd) {
                setShowAdd(false);
              } else {
                openAddFormWithMode(
                  activeTab === 'commercial'
                    ? 'SELLABLE_PRODUCT'
                    : 'CONTROLLED_COMPONENT',
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{t('pages.newIngredientBtn')}</span>
          </button>
        )}
      {canWriteStocks && activeTab === 'purchases' && (
        <button
          type="button"
          data-testid="new-po-btn"
          onClick={handleOpenCreatePo}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Nouveau bon de commande</span>
        </button>
      )}
      {canWriteStocks && activeTab === 'movements-counts' && (
        <button
          type="button"
          data-testid="new-inventory-count-btn"
          onClick={handleOpenCountForm}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Nouvelle session de comptage</span>
        </button>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {headerActions}
        </div>
        {content}
      </div>
    );
  }

  return (
    <RestaurantLayout
      title={t('pages.stocksTitle')}
      onRealtimeEvent={load}
      actions={headerActions}
    >
      {content}
    </RestaurantLayout>
  );
}
