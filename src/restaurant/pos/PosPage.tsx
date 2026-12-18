import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, Flame, Search } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch, isConnectivityError } from '../../services/api';
import { useToast } from '../../components/Toast';
import { PosPinEntryModal } from './PosPinEntryModal';
import { CashRegisterModal } from './CashRegisterModal';
import { PosOptionModal } from './PosOptionModal';
import {
  PosRegisterPanel,
  PosOfflineQueueSection,
  PosRevenueSummarySection,
} from './PosRegisterPanel';
import { PosCartAndCheckout, PosOpenBillsSection } from './PosCartAndCheckout';
import { PosModals } from './PosModals';
import { formatFcfa } from '../../utils/format';
import {
  formatCacheTime,
  type CartLine,
  type MixedPayPart,
  type PayMode,
  type ReceiptState,
} from './posTypes';
import {
  type OfflineCreateOrderEntry,
  type OfflinePayOrderEntry,
  type OfflineQueueEntry,
} from './posOfflineDb';
import { syncOfflinePosQueue } from './posOfflineSync';
import { PosOfflineVaultGate } from './PosOfflineVaultGate';
import { isPosOfflineVaultUnlocked, lockPosOfflineVault } from './posOfflineCrypto';
import { backupPosOfflineVaultRemotely } from './posOfflineVaultBackup';
import { attachPaymentToOfflineOrder, listOfflineQueue, loadPosSnapshot, putOfflineQueueEntry, removeOfflineQueueEntry, resetOfflineQueueEntryToPending, savePosSnapshot } from './posOfflineVaultStorage';
import type {
  CustomerProfile,
  DiningTable,
  MenuCategory,
  MenuCombo,
  MenuItem,
  MenuPortion,
  Order,
  PaymentMethod,
  RegisterDailySummary,
  RegisterGlobalSummary,
  TableCall,
} from '../../types';

export function PosPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { user, can } = useAuth();
  const restaurantId = user?.restaurantId || 'default';
  const vaultScope = `${restaurantId}:${user?.id || 'unknown-user'}`;
  const [unlockedScope, setUnlockedScope] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const vaultUnlocked = unlockedScope === vaultScope && isPosOfflineVaultUnlocked(vaultScope);
  useEffect(() => { lockPosOfflineVault(); return () => lockPosOfflineVault(); }, [vaultScope]);

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [combos, setCombos] = useState<MenuCombo[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [openOrders, setOpenOrders] = useState<Order[]>([]);
  const [billCalls, setBillCalls] = useState<TableCall[]>([]);
  const [customersList, setCustomersList] = useState<CustomerProfile[]>([]);
  const [registerOpen, setRegisterOpen] = useState<boolean | null>(null);
  const [registerDaily, setRegisterDaily] =
    useState<RegisterDailySummary | null>(null);
  const [registerGlobal, setRegisterGlobal] =
    useState<RegisterGlobalSummary | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueEntry[]>([]);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const wasOnlineRef = useRef(isOnline);

  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [tableId, setTableId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState(false);
  const [discountXof, setDiscountXof] = useState<number>(0);
  const [cart, setCart] = useState<CartLine[]>([]);

  const [optionPickerItem, setOptionPickerItem] = useState<MenuItem | null>(null);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerModalTab, setRegisterModalTab] = useState<
    'session' | 'calendar'
  >('session');

  const [payModalOrder, setPayModalOrder] = useState<Order | null>(null);
  const [payMode, setPayMode] = useState<PayMode>('SINGLE');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [mixedParts, setMixedParts] = useState<MixedPayPart[]>([
    { id: 'p1', method: 'WAVE', amountXof: 0 },
    { id: 'p2', method: 'CASH', amountXof: 0 },
  ]);
  const [splitCount, setSplitCount] = useState<number>(2);
  const [splitItemIds, setSplitItemIds] = useState<string[]>([]);

  const [receipt, setReceipt] = useState<ReceiptState | null>(null);
  const [printingThermal, setPrintingThermal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [waPhone, setWaPhone] = useState('');
  const [waLink, setWaLink] = useState<string | null>(null);
  const [sendingWa, setSendingWa] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const customerInputRef = useRef<HTMLInputElement | null>(null);
  const openBillsRef = useRef<HTMLDivElement | null>(null);
  const [searchParams] = useSearchParams();
  const focusCheckout = searchParams.get('focus') === 'checkout';
  const requestedOrderId = searchParams.get('orderId');
  const handledOrderIdRef = useRef<string | null>(null);

  const refreshQueue = useCallback(async () => {
    const entries = await listOfflineQueue(restaurantId, vaultScope);
    setOfflineQueue(entries);
    return entries;
  }, [restaurantId, vaultScope]);

  const fetchOnlineData = useCallback(async () => {
    const [m, tRes, o, cRes, regRes, custRes, callsRes] = await Promise.all([
      apiFetch<{ categories: MenuCategory[]; items: MenuItem[]; combos?: MenuCombo[] }>(
        '/api/restaurant/menu',
      ),
      apiFetch<{ tables: DiningTable[] }>('/api/restaurant/tables'),
      apiFetch<{ orders: Order[] }>('/api/restaurant/orders'),
      apiFetch<{ combos: MenuCombo[] }>('/api/restaurant/combos').catch(() => ({
        combos: [] as MenuCombo[],
      })),
      apiFetch<{
        activeSession: unknown;
        dailySummary?: RegisterDailySummary;
        globalSummary?: RegisterGlobalSummary;
      }>('/api/restaurant/pos/register').catch(() => null),
      can('customers:read')
        ? apiFetch<{ customers: CustomerProfile[] }>('/api/restaurant/customers').catch(
            () => ({ customers: [] as CustomerProfile[] }),
          )
        : Promise.resolve({ customers: [] as CustomerProfile[] }),
      can('orders:read')
        ? apiFetch<{ calls: TableCall[] }>('/api/restaurant/table-calls').catch(
            (callsErr) => {
              console.warn('[POS] Appels table indisponibles:', callsErr);
              return { calls: [] as TableCall[] };
            },
          )
        : Promise.resolve({ calls: [] as TableCall[] }),
    ]);

    const availableItems = m.items.filter((i) => i.available);
    const activeOrders = o.orders.filter(
      (ord) => ord.status !== 'PAID' && ord.status !== 'CANCELLED',
    );
    const now = new Date().toISOString();

    setCategories(m.categories);
    setItems(availableItems);
    setCombos((cRes.combos || m.combos || []).filter((c) => c.active));
    setTables(tRes.tables);
    setOpenOrders(activeOrders);
    setBillCalls(
      (callsRes.calls || []).filter(
        (c) => c.status === 'PENDING' && c.callType === 'BILL',
      ),
    );
    setCustomersList(custRes.customers || []);
    if (regRes) {
      setRegisterOpen(Boolean(regRes.activeSession));
      setRegisterDaily(regRes.dailySummary || null);
      setRegisterGlobal(regRes.globalSummary || null);
    }
    setIsOnline(true);
    wasOnlineRef.current = true;
    setCachedAt(now);

    if (vaultUnlocked) {
      try {
        await savePosSnapshot({
          restaurantId,
          categories: m.categories,
          items: availableItems,
          tables: tRes.tables,
          openOrders: activeOrders,
          updatedAt: now,
        }, vaultScope);
      } catch (snapshotErr) {
        console.warn('[POS] Sauvegarde du instantané hors-ligne impossible:', snapshotErr);
      }
    }
  }, [can, restaurantId, vaultScope, vaultUnlocked]);

  const runSync = useCallback(
    async (includeFailed = false) => {
      if (!vaultUnlocked || syncingRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      const currentQueue = await listOfflineQueue(restaurantId, vaultScope);
      const hasWork = currentQueue.some(
        (entry) => includeFailed || entry.status === 'PENDING',
      );
      if (!hasWork) return;

      syncingRef.current = true;
      setSyncing(true);
      try {
        const res = await syncOfflinePosQueue(restaurantId, { includeFailed, vaultScope });
        await refreshQueue();

        if (res.syncedCount > 0) {
          await fetchOnlineData().catch((refreshErr) => {
            console.warn('[POS] Actualisation post-synchro impossible:', refreshErr);
          });
          notify(t('pos.toastSynced', { count: res.syncedCount }), 'success');
        }

        if (res.abortedAuth) {
          notify(t('pos.toastSyncAuthPaused'), 'error');
        } else if (res.abortedOffline) {
          wasOnlineRef.current = false;
          setIsOnline(false);
        } else if (res.failedCount > 0) {
          notify(t('pos.toastSyncErrors', { count: res.failedCount }), 'error');
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [fetchOnlineData, notify, refreshQueue, restaurantId, t, vaultScope, vaultUnlocked],
  );

  const handleVaultBackup = useCallback(async () => {
    setBackupBusy(true);
    try {
      const result = await backupPosOfflineVaultRemotely(vaultScope, restaurantId);
      const sizeMb = (result.totalBytes / (1024 * 1024)).toFixed(2);
      notify(`Sauvegarde chiffrée confirmée sur le serveur (${sizeMb} Mio).`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'La sauvegarde chiffrée a échoué.', 'error');
    } finally {
      setBackupBusy(false);
    }
  }, [notify, restaurantId, vaultScope]);

  const loadData = useCallback(async () => {
    if (!vaultUnlocked) return;
    try {
      await fetchOnlineData();
      const pending = await refreshQueue();
      if (pending.some((e) => e.status === 'PENDING')) {
        void runSync(false);
      }
    } catch (err) {
      if (isConnectivityError(err)) {
        if (wasOnlineRef.current) {
          notify(t('pos.toastDroppedOffline'), 'info');
        }
        wasOnlineRef.current = false;
        setIsOnline(false);
      }
    }
  }, [fetchOnlineData, notify, refreshQueue, runSync, t, vaultUnlocked]);

  useEffect(() => {
    if (!vaultUnlocked) return;
    let active = true;
    (async () => {
      try {
        const [snapshot, queueEntries] = await Promise.all([
          loadPosSnapshot(restaurantId, vaultScope),
          listOfflineQueue(restaurantId, vaultScope),
        ]);
        if (!active) return;

        if (snapshot) {
          setCategories(snapshot.categories);
          setItems(snapshot.items);
          setTables(snapshot.tables);
          setOpenOrders(snapshot.openOrders);
          setCachedAt(snapshot.updatedAt);
        }
        setOfflineQueue(queueEntries);
      } catch (offlineErr) {
        console.warn('[POS] Chargement du cache hors-ligne impossible:', offlineErr);
      }
      if (active) {
        await loadData();
      }
    })();

    return () => {
      active = false;
    };
  }, [loadData, restaurantId, vaultScope, vaultUnlocked]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      wasOnlineRef.current = true;
      notify(t('pos.toastReconnected'), 'info');
      void loadData();
    };

    const handleOffline = () => {
      if (wasOnlineRef.current) {
        notify(t('pos.toastOfflineMode'), 'info');
      }
      wasOnlineRef.current = false;
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadData, notify, t]);

  const pendingCount = useMemo(
    () => offlineQueue.filter((e) => e.status === 'PENDING').length,
    [offlineQueue],
  );
  const failedCount = useMemo(
    () => offlineQueue.filter((e) => e.status === 'FAILED').length,
    [offlineQueue],
  );

  useEffect(() => {
    if (focusCheckout && openOrders.length > 0 && openBillsRef.current) {
      openBillsRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [focusCheckout, openOrders.length]);

  useEffect(() => {
    if (!requestedOrderId || handledOrderIdRef.current === requestedOrderId) {
      return;
    }
    const targetOrder = openOrders.find((o) => o.id === requestedOrderId);
    if (targetOrder) {
      handledOrderIdRef.current = requestedOrderId;
      const due = Math.max(0, targetOrder.totalXof - targetOrder.paidXof);
      openPayModalForOrder(targetOrder, due);
    }
  }, [openOrders, requestedOrderId]);

  useEffect(() => {
    // Refresh online orders periodically as a safety net in case WebSocket delivery is interrupted.
    const timer = window.setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      void loadData();
    }, 10000);

    return () => window.clearInterval(timer);
  }, [loadData]);

  const openPayModalForOrder = (ord: Order, due: number) => {
    setPayModalOrder(ord);
    setPayMode('SINGLE');
    setPayAmount(due);
    setSplitCount(2);
    setSplitItemIds([]);
    const half = Math.floor(due / 2);
    setMixedParts([
      { id: 'p1', method: 'WAVE', amountXof: half },
      { id: 'p2', method: 'CASH', amountXof: Math.max(0, due - half) },
    ]);
  };

  const commitItemWithOptions = (
    item: MenuItem,
    optionIds: string[],
    note: string,
    portion: MenuPortion | null = null,
  ) => {
    const unitPrice = portion
      ? Number(portion.effectivePriceXof ?? portion.priceXof)
      : Number(item.effectivePriceXof ?? item.priceXof);
    let delta = 0;
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const grp of item.optionGroups || []) {
      for (const ch of grp.choices) {
        if (optionIds.includes(ch.id)) {
          seen.add(ch.id);
          labels.push(ch.label);
          delta += Number(ch.priceDeltaXof || 0);
        }
      }
    }
    for (const opt of item.options || []) {
      if (optionIds.includes(opt.id) && !seen.has(opt.id)) {
        labels.push(opt.label);
        delta += Number(opt.priceDeltaXof || 0);
      }
    }

    const sortedIds = [...optionIds].sort();
    const portionId = portion?.id ?? null;
    const portionLabel = portion?.label ?? null;
    const displayName = portionLabel ? `${item.name} · ${portionLabel}` : item.name;
    const key = `${item.id}::${portionId || ''}::${sortedIds.join(',')}::${note.trim()}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key,
          kind: 'ITEM',
          menuItem: item,
          portionId,
          portionLabel,
          displayName,
          unitPriceXof: unitPrice,
          optionIds: sortedIds,
          optionsLabel: labels.join(', '),
          optionsDeltaXof: delta,
          quantity: 1,
          notes: note.trim(),
        },
      ];
    });
  };

  const addToCart = (item: MenuItem) => {
    const activePortions = (item.portions || []).filter((p) => p.active !== false);
    const hasCustomizations =
      activePortions.length > 0 ||
      (item.optionGroups?.length || 0) > 0 ||
      (item.options?.length || 0) > 0;
    if (hasCustomizations) {
      setOptionPickerItem(item);
      return;
    }
    commitItemWithOptions(item, [], '', null);
  };

  const addComboToCart = (combo: MenuCombo) => {
    const key = `combo::${combo.id}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key,
          kind: 'COMBO',
          combo,
          displayName: `Formule · ${combo.name}`,
          unitPriceXof: combo.priceXof,
          optionIds: [],
          optionsLabel: combo.items.map((i) => `${i.quantity}× ${i.label}`).join(' + '),
          optionsDeltaXof: 0,
          quantity: 1,
          notes: '',
        },
      ];
    });
  };

  const updateQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.key === key ? { ...c, quantity: c.quantity + delta } : c,
        )
        .filter((c) => c.quantity > 0),
    );
  };

  const matchedLoyaltyCustomer = useMemo(() => {
    const normalized = customerPhone.replace(/[^\d]/g, '');
    if (normalized.length < 6) return null;
    return (
      customersList.find((c) => {
        const cDigits = c.phone.replace(/[^\d]/g, '');
        return cDigits.endsWith(normalized) || normalized.endsWith(cDigits);
      }) || null
    );
  }, [customerPhone, customersList]);

  const grossTotal = cart.reduce(
    (acc, c) => acc + (c.unitPriceXof + c.optionsDeltaXof) * c.quantity,
    0,
  );
  const netTotal = Math.max(0, grossTotal - Math.max(0, discountXof));

  const persistOrderOffline = async (
    idempotencyKey: string,
    payImmediately: boolean,
  ) => {
    const resolvedTableId =
      orderType === 'DINE_IN' && tableId ? tableId : null;
    const selectedTable = resolvedTableId
      ? tables.find((tbl) => tbl.id === resolvedTableId) || null
      : null;
    const resolvedCustomer =
      customerName.trim() ||
      (orderType === 'TAKEAWAY'
        ? t('pos.defaultTakeawayCustomer')
        : t('pos.defaultDineInCustomer'));
    const shortCode = Math.floor(100 + Math.random() * 900);
    const localOrderNumber = `HL-${shortCode}-${idempotencyKey.slice(-4).toUpperCase()}`;
    const localId = `offline-${idempotencyKey}`;

    const entry: OfflineCreateOrderEntry = {
      localId,
      restaurantId,
      kind: 'CREATE_ORDER',
      localOrderNumber,
      payload: {
        orderType,
        tableId: resolvedTableId,
        customerName: resolvedCustomer,
        discountXof: Math.max(0, discountXof),
        idempotencyKey,
        items: cart
          .filter((c) => c.kind === 'ITEM' && c.menuItem)
          .map((c) => ({
            menuItemId: c.menuItem!.id,
            portionId: c.portionId ?? null,
            optionIds: c.optionIds,
            quantity: c.quantity,
            notes: c.notes,
          })),
      },
      preview: {
        tableLabel: selectedTable
          ? `${selectedTable.label} (${selectedTable.zone})`
          : null,
        customerName: resolvedCustomer,
        totalXof: netTotal,
        itemsSummary: cart.map((c) => ({
          name: c.displayName,
          quantity: c.quantity,
          lineTotalXof: (c.unitPriceXof + c.optionsDeltaXof) * c.quantity,
        })),
      },
      pendingPayment: null,
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
    };

    await putOfflineQueueEntry(entry, vaultScope);
    await refreshQueue();

    setCart([]);
    setDiscountXof(0);
    setCustomerName('');
    setCustomerPhone('');
    setPromoCode('');
    setUseLoyaltyPoints(false);
    notify(
      t('pos.toastSavedOffline', { orderNumber: localOrderNumber }),
      'info',
    );

    if (payImmediately) {
      openPayModalForOrder(
        {
          id: entry.localId,
          restaurantId,
          orderNumber: entry.localOrderNumber,
          orderType: entry.payload.orderType,
          tableId: entry.payload.tableId,
          tableLabel: entry.preview.tableLabel,
          customerName: entry.preview.customerName,
          status: 'PENDING',
          subtotalXof: netTotal,
          discountXof: entry.payload.discountXof,
          taxXof: 0,
          totalXof: netTotal,
          paidXof: 0,
          notes: '',
          createdByUserId: null,
          createdAt: entry.createdAt,
          updatedAt: entry.createdAt,
          items: [],
        },
        netTotal,
      );
    }
  };

  const submitOrder = async (payImmediately: boolean) => {
    if (cart.length === 0) return;
    setBusy(true);
    const idempotencyKey = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const hasCombo = cart.some((c) => c.kind === 'COMBO');
    try {
      if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        if (hasCombo) {
          notify('Les formules nécessitent une connexion active pour l’envoi hors-ligne.', 'error');
          return;
        }
        await persistOrderOffline(idempotencyKey, payImmediately);
        return;
      }

      const resolvedName =
        customerName.trim() ||
        matchedLoyaltyCustomer?.fullName ||
        (orderType === 'TAKEAWAY'
          ? t('pos.defaultTakeawayCustomer')
          : t('pos.defaultDineInCustomer'));

      const res = await apiFetch<{
        order: { id: string; orderNumber: string; totalXof: number };
      }>('/api/restaurant/orders', {
        method: 'POST',
        body: JSON.stringify({
          orderType,
          tableId: orderType === 'DINE_IN' && tableId ? tableId : null,
          customerName: resolvedName,
          customerPhone: customerPhone.trim() || undefined,
          promoCode: promoCode.trim() || undefined,
          loyaltyPointsToUse:
            useLoyaltyPoints && matchedLoyaltyCustomer
              ? matchedLoyaltyCustomer.loyaltyPoints
              : 0,
          discountXof: Math.max(0, discountXof),
          idempotencyKey,
          items: cart.map((c) =>
            c.kind === 'COMBO' && c.combo
              ? {
                  comboId: c.combo.id,
                  quantity: c.quantity,
                  notes: c.notes,
                }
              : {
                  menuItemId: c.menuItem!.id,
                  portionId: c.portionId ?? null,
                  optionIds: c.optionIds,
                  quantity: c.quantity,
                  notes: c.notes,
                },
          ),
        }),
      });

      const submittedItems = cart.map((c) => ({
        name: c.displayName,
        quantity: c.quantity,
        lineTotalXof: (c.unitPriceXof + c.optionsDeltaXof) * c.quantity,
      }));
      const selectedTbl =
        orderType === 'DINE_IN' && tableId
          ? tables.find((tbl) => tbl.id === tableId)
          : null;

      setCart([]);
      setDiscountXof(0);
      setCustomerName('');
      setCustomerPhone('');
      setPromoCode('');
      setUseLoyaltyPoints(false);
      notify(
        t('pos.toastSentKitchen', { orderNumber: res.order.orderNumber }),
        'success',
      );
      void loadData();

      if (payImmediately) {
        openPayModalForOrder(
          {
            id: res.order.id,
            orderNumber: res.order.orderNumber,
            totalXof: res.order.totalXof,
            paidXof: 0,
            tableLabel: selectedTbl ? selectedTbl.label : null,
            customerName: resolvedName,
            items: submittedItems.map((si, idx) => ({
              id: `tmp-${idx}`,
              orderId: res.order.id,
              menuItemId: '',
              name: si.name,
              station: 'KITCHEN',
              unitPriceXof: si.lineTotalXof,
              optionsSummary: '',
              optionsDeltaXof: 0,
              quantity: si.quantity,
              lineTotalXof: si.lineTotalXof,
              notes: '',
              prepStatus: 'PENDING',
            })),
          } as Order,
          res.order.totalXof,
        );
      }
    } catch (err) {
      if (isConnectivityError(err)) {
        wasOnlineRef.current = false;
        setIsOnline(false);
        if (hasCombo) {
          notify('Les formules nécessitent une connexion active pour l’envoi hors-ligne.', 'error');
          return;
        }
        try {
          await persistOrderOffline(idempotencyKey, payImmediately);
        } catch (storageErr) {
          notify(
            storageErr instanceof Error
              ? storageErr.message
              : t('pos.orderCreateError'),
            'error',
          );
        }
      } else {
        notify(
          err instanceof Error ? err.message : t('pos.orderCreateError'),
          'error',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const persistPaymentOffline = async (
    targetOrder: Order,
    idempotencyKey: string,
  ) => {
    const offlineRef = `HL-${payMethod.slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;

    if (targetOrder.id.startsWith('offline-')) {
      await attachPaymentToOfflineOrder(targetOrder.id, {
        amountXof: payAmount,
        method: payMethod,
        idempotencyKey,
        reference: offlineRef,
        paidAt: new Date().toISOString(),
      }, vaultScope);
    } else {
      const entry: OfflinePayOrderEntry = {
        localId: `offline-pay-${idempotencyKey}`,
        restaurantId,
        kind: 'PAY_ORDER',
        targetOrderId: targetOrder.id,
        targetOrderNumber: targetOrder.orderNumber,
        payload: {
          amountXof: payAmount,
          method: payMethod,
          idempotencyKey,
        },
        reference: offlineRef,
        status: 'PENDING',
        attempts: 0,
        lastError: null,
        createdAt: new Date().toISOString(),
      };
      await putOfflineQueueEntry(entry, vaultScope);
    }

    await refreshQueue();
    notify(
      t('pos.toastPaidOffline', {
        amount: formatFcfa(payAmount),
        ref: offlineRef,
      }),
      'info',
    );
    setReceipt({
      orderNumber: targetOrder.orderNumber,
      totalXof: targetOrder.totalXof,
      paidAmount: payAmount,
      method: payMethod,
      reference: offlineRef,
      offlinePending: true,
      tableLabel: targetOrder.tableLabel,
      customerName: targetOrder.customerName,
      items: targetOrder.items?.map((it) => ({
        name: it.name,
        quantity: it.quantity,
        lineTotalXof: it.lineTotalXof,
      })),
    });
    setPayModalOrder(null);
  };

  const handlePayOrder = async () => {
    if (!payModalOrder) return;
    setBusy(true);
    const idempotencyKey = `pay-${payModalOrder.id}-${Date.now()}`;

    try {
      if (
        payModalOrder.id.startsWith('offline-') ||
        !isOnline ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        await persistPaymentOffline(payModalOrder, idempotencyKey);
        return;
      }

      const validMixedParts = mixedParts.filter((p) => p.amountXof > 0);
      const isMixed = payMode === 'MIXED' && validMixedParts.length > 0;

      const res = await apiFetch<{
        payment: {
          amountXof: number;
          method: PaymentMethod;
          reference: string;
          fullyPaid: boolean;
        };
        payments?: Array<{
          amountXof: number;
          method: PaymentMethod;
          reference: string;
          fullyPaid: boolean;
        }>;
        pointsEarned?: number;
      }>(`/api/restaurant/orders/${payModalOrder.id}/pay`, {
        method: 'POST',
        body: JSON.stringify(
          isMixed
            ? {
                payments: validMixedParts.map((p) => ({
                  method: p.method,
                  amountXof: Math.round(p.amountXof),
                })),
                idempotencyKey,
              }
            : {
                amountXof: payAmount,
                method: payMethod,
                idempotencyKey,
              },
        ),
      });

      const paidTotal = res.payments
        ? res.payments.reduce((s, p) => s + p.amountXof, 0)
        : res.payment.amountXof;

      notify(
        t('pos.toastPaidOnline', {
          amount: formatFcfa(paidTotal),
          ref: res.payment.reference,
        }) + (res.pointsEarned ? ` (+${res.pointsEarned} pts fidélité)` : ''),
        'success',
      );
      setReceipt({
        orderId: payModalOrder.id,
        orderNumber: payModalOrder.orderNumber,
        totalXof: payModalOrder.totalXof,
        paidAmount: paidTotal,
        method: res.payment.method,
        reference:
          res.payments && res.payments.length > 1
            ? `${res.payment.reference} (+${res.payments.length - 1})`
            : res.payment.reference,
        tableLabel: payModalOrder.tableLabel,
        customerName: payModalOrder.customerName,
        items: payModalOrder.items?.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          lineTotalXof: it.lineTotalXof,
        })),
      });
      setWaPhone('');
      setWaLink(null);
      setPayModalOrder(null);
      void loadData();
    } catch (err) {
      if (isConnectivityError(err)) {
        wasOnlineRef.current = false;
        setIsOnline(false);
        try {
          await persistPaymentOffline(payModalOrder, idempotencyKey);
        } catch (storageErr) {
          notify(
            storageErr instanceof Error
              ? storageErr.message
              : t('pos.paymentError'),
            'error',
          );
        }
      } else {
        notify(
          err instanceof Error ? err.message : t('pos.paymentError'),
          'error',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOfflineEntry = async (localId: string) => {
    await removeOfflineQueueEntry(localId, vaultScope);
    await refreshQueue();
    notify(t('pos.toastRemovedOffline'), 'info');
  };

  const handleRetryOfflineEntry = async (localId: string) => {
    await resetOfflineQueueEntryToPending(localId, vaultScope);
    await refreshQueue();
    await runSync(false);
  };

  const handleAckBillCall = async (callId: string) => {
    try {
      await apiFetch(`/api/restaurant/table-calls/${callId}/ack`, {
        method: 'POST',
      });
      setBillCalls((prev) => prev.filter((c) => c.id !== callId));
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors de l’acquittement.',
        'error',
      );
    }
  };

  const pendingPayTotalsByOrderId = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of offlineQueue) {
      if (entry.kind === 'PAY_ORDER') {
        map.set(
          entry.targetOrderId,
          (map.get(entry.targetOrderId) || 0) + entry.payload.amountXof,
        );
      }
    }
    return map;
  }, [offlineQueue]);

  const offlineOrders = useMemo(
    () =>
      offlineQueue.filter(
        (e): e is OfflineCreateOrderEntry => e.kind === 'CREATE_ORDER',
      ),
    [offlineQueue],
  );

  const offlinePayments = useMemo(
    () =>
      offlineQueue.filter(
        (e): e is OfflinePayOrderEntry => e.kind === 'PAY_ORDER',
      ),
    [offlineQueue],
  );

  const filteredItems = items.filter((it) => {
    const matchCat = selectedCat === 'ALL' || it.categoryId === selectedCat;
    const matchSearch = it.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  const handleNewCustomerShortcut = useCallback(() => {
    setPayModalOrder(null);
    setReceipt(null);
    setOptionPickerItem(null);
    setCart([]);
    setDiscountXof(0);
    setTableId('');
    setCustomerName('');
    setOrderType('DINE_IN');
    notify(t('pos.toastNewCustomerReady'), 'info');
    window.setTimeout(() => {
      customerInputRef.current?.focus();
    }, 0);
  }, [notify, t]);

  const handleCancelShortcut = useCallback(() => {
    if (optionPickerItem) {
      setOptionPickerItem(null);
      return;
    }
    if (payModalOrder) {
      setPayModalOrder(null);
      return;
    }
    if (receipt) {
      setReceipt(null);
      return;
    }
    if (cart.length > 0 || customerName || discountXof > 0 || tableId) {
      setCart([]);
      setDiscountXof(0);
      setCustomerName('');
      setTableId('');
      notify(t('pos.toastTicketCancelled'), 'info');
    }
  }, [
    cart.length,
    customerName,
    discountXof,
    notify,
    optionPickerItem,
    payModalOrder,
    receipt,
    t,
    tableId,
  ]);

  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (e: KeyboardEvent) => {
    if (pinModalOpen) return;
    const key = e.key;
    const target = e.target as HTMLElement | null;
    const isTypingInField =
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (key === 'F1') {
      e.preventDefault();
      handleNewCustomerShortcut();
      return;
    }

    if (key === 'F2') {
      e.preventDefault();
      if (busy) return;
      if (payModalOrder) {
        if (payAmount > 0) {
          void handlePayOrder();
        }
        return;
      }
      if (cart.length > 0) {
        void submitOrder(true);
      }
      return;
    }

    if (key === 'F3') {
      e.preventDefault();
      handleCancelShortcut();
      return;
    }

    if (key === 'F4') {
      e.preventDefault();
      if (!busy && !payModalOrder && cart.length > 0) {
        void submitOrder(false);
      }
      return;
    }

    if (key === 'Escape') {
      if (optionPickerItem || payModalOrder || receipt) {
        e.preventDefault();
        setOptionPickerItem(null);
        setPayModalOrder(null);
        setReceipt(null);
      }
      return;
    }

    if (key === '/' && !isTypingInField && !payModalOrder && !receipt && !optionPickerItem) {
      e.preventDefault();
      searchInputRef.current?.focus();
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  if (!user?.id || !user.restaurantId) return <RestaurantLayout title={t('pos.title')}>Chargement du profil POS…</RestaurantLayout>;
  if (!vaultUnlocked) return <RestaurantLayout title={t('pos.title')}><PosOfflineVaultGate scope={vaultScope} restaurantId={restaurantId} onUnlocked={() => setUnlockedScope(vaultScope)} /></RestaurantLayout>;
  return (
    <RestaurantLayout title={t('pos.title')} onRealtimeEvent={loadData}>
      <div className="flex flex-wrap justify-end gap-2 -mb-3">
        <button type="button" data-testid="pos-vault-backup" disabled={backupBusy} onClick={() => void handleVaultBackup()} className="rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{backupBusy ? 'Sauvegarde…' : 'Sauvegarder le coffre en ligne'}</button>
        <button type="button" data-testid="pos-vault-lock" onClick={() => { lockPosOfflineVault(); setUnlockedScope(null); }} className="rounded-lg border border-[var(--rm-border)] px-3 py-1.5 text-xs font-semibold text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]">Verrouiller le coffre</button>
      </div>
      <PosRegisterPanel
        user={user}
        registerOpen={registerOpen}
        isOnline={isOnline}
        cachedAt={cachedAt}
        offlineQueue={offlineQueue}
        pendingCount={pendingCount}
        failedCount={failedCount}
        syncing={syncing}
        onNewCustomerShortcut={handleNewCustomerShortcut}
        onCancelShortcut={handleCancelShortcut}
        onOpenRegisterModal={(tab) => {
          setRegisterModalTab(tab);
          setRegisterModalOpen(true);
        }}
        onOpenPinModal={() => setPinModalOpen(true)}
        onRunSync={(includeFailed) => void runSync(includeFailed)}
      />

      <PosOpenBillsSection
        openBillsRef={openBillsRef}
        openOrders={openOrders}
        billCalls={billCalls}
        focusCheckout={focusCheckout}
        pendingPayTotalsByOrderId={pendingPayTotalsByOrderId}
        onOpenPayModal={openPayModalForOrder}
        onAckBillCall={(id) => void handleAckBillCall(id)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-5">
          {/* Search & Category Tabs */}
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 space-y-3">
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('pos.searchPlaceholder')}
                  className="w-full pl-9 pr-4 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                />
              </div>
              {cachedAt && (
                <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[var(--rm-ink-muted)] px-2.5 py-1.5 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] shrink-0">
                  <Database className="w-3.5 h-3.5 text-[#14B8A6]" />
                  <span>
                    {t('pos.cacheChip', { time: formatCacheTime(cachedAt) })}
                  </span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCat('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selectedCat === 'ALL'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {t('pos.allMenu')}
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCat(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    selectedCat === c.id
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {/* Combos / Formules */}
          {combos.length > 0 && selectedCat === 'ALL' && !search.trim() && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)] flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-[#FF8738]" />
                <span>Formules & Menus du jour</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {combos.map((cmb) => {
                  const hasDiscount =
                    Number(cmb.basePriceXof ?? 0) > cmb.priceXof &&
                    Number(cmb.discountPercent ?? 0) > 0;
                  return (
                    <button
                      key={cmb.id}
                      type="button"
                      data-testid={`pos-combo-${cmb.id}`}
                      onClick={() => addComboToCart(cmb)}
                      className="bg-[var(--rm-surface)] rounded-xl border border-[#FF8738]/40 hover:border-[#FF8738] p-3.5 text-left transition-colors cursor-pointer flex flex-col justify-between"
                    >
                      <div>
                        <span className="text-[10px] font-bold uppercase text-[#FF8738]">
                          {cmb.isDailySpecial ? 'Menu du jour' : 'Combo'}
                          {hasDiscount ? ` · -${cmb.discountPercent} %` : ''}
                        </span>
                        <p className="font-bold text-sm text-[var(--rm-ink)] mt-0.5">
                          {cmb.name}
                        </p>
                        <p className="text-[11px] text-[var(--rm-ink-muted)] line-clamp-1 mt-0.5">
                          {cmb.items.map((i) => `${i.quantity}× ${i.label}`).join(' + ')}
                        </p>
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="text-sm font-extrabold text-[#FF8738] tabular-nums">
                          {formatFcfa(cmb.priceXof)}
                        </span>
                        {hasDiscount && (
                          <span className="text-xs text-[var(--rm-ink-muted)] line-through tabular-nums">
                            {formatFcfa(Number(cmb.basePriceXof))}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Product Grid */}
          {filteredItems.length === 0 ? (
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-8 text-center text-xs text-[var(--rm-ink-muted)]">
              {items.length === 0 && !isOnline
                ? t('pos.emptyOfflineCatalog')
                : t('pos.emptySearchCatalog')}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredItems.map((it) => {
                const activePortions = (it.portions || []).filter(
                  (p) => p.active !== false,
                );
                const portionPrices = activePortions.map((p) =>
                  Number(p.effectivePriceXof ?? p.priceXof),
                );
                const effPrice =
                  portionPrices.length > 0
                    ? Math.min(...portionPrices)
                    : Number(it.effectivePriceXof ?? it.priceXof);
                const maxPortionPrice =
                  portionPrices.length > 0 ? Math.max(...portionPrices) : effPrice;
                const hasPromo =
                  activePortions.length > 0
                    ? activePortions.some(
                        (p) => Number(p.effectivePriceXof ?? p.priceXof) < p.priceXof,
                      )
                    : effPrice < it.priceXof;
                const hasOptions =
                  (it.optionGroups?.length || 0) > 0 || (it.options?.length || 0) > 0;
                return (
                  <button
                    key={it.id}
                    type="button"
                    data-testid={`pos-menu-item-${it.id}`}
                    onClick={() => addToCart(it)}
                    className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] hover:border-[#FF8738] p-4 text-left transition-colors cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1 text-xs text-[var(--rm-ink-muted)]">
                        <span className="truncate">{it.categoryName}</span>
                        {activePortions.length > 0 ? (
                          <span className="text-[10px] font-semibold text-[#14B8A6] shrink-0">
                            {activePortions.length} portions
                          </span>
                        ) : hasOptions ? (
                          <span className="text-[10px] font-semibold text-[#14B8A6] shrink-0">
                            Options
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 font-bold text-sm text-[var(--rm-ink)] line-clamp-2">
                        {it.name}
                      </p>
                      {activePortions.length > 0 && (
                        <p className="mt-0.5 text-[11px] text-[var(--rm-ink-muted)] truncate">
                          {activePortions.map((p) => p.label).join(' · ')}
                        </p>
                      )}
                    </div>
                    <div className="mt-3 flex items-baseline gap-2 tabular-nums">
                      <p className="text-sm font-extrabold text-[#FF8738]">
                        {activePortions.length > 0 && effPrice !== maxPortionPrice
                          ? `${formatFcfa(effPrice)} – ${formatFcfa(maxPortionPrice)}`
                          : formatFcfa(effPrice)}
                      </p>
                      {hasPromo && activePortions.length === 0 && (
                        <p className="text-[11px] line-through text-[var(--rm-ink-muted)]">
                          {formatFcfa(it.priceXof)}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <PosOfflineQueueSection
            restaurantId={restaurantId}
            offlineQueue={offlineQueue}
            offlineOrders={offlineOrders}
            offlinePayments={offlinePayments}
            isOnline={isOnline}
            syncing={syncing}
            onOpenPayModal={openPayModalForOrder}
            onRetryOfflineEntry={(id) => void handleRetryOfflineEntry(id)}
            onDeleteOfflineEntry={(id) => void handleDeleteOfflineEntry(id)}
          />
        </div>

        <PosCartAndCheckout
          orderType={orderType}
          setOrderType={setOrderType}
          tableId={tableId}
          setTableId={setTableId}
          tables={tables}
          customerInputRef={customerInputRef}
          customerName={customerName}
          setCustomerName={setCustomerName}
          customerPhone={customerPhone}
          onChangeCustomerPhone={(val) => {
            setCustomerPhone(val);
            setUseLoyaltyPoints(false);
          }}
          promoCode={promoCode}
          setPromoCode={setPromoCode}
          matchedLoyaltyCustomer={matchedLoyaltyCustomer}
          useLoyaltyPoints={useLoyaltyPoints}
          setUseLoyaltyPoints={setUseLoyaltyPoints}
          cart={cart}
          onClearCart={() => setCart([])}
          onUpdateQty={updateQty}
          discountXof={discountXof}
          setDiscountXof={setDiscountXof}
          netTotal={netTotal}
          busy={busy}
          isOnline={isOnline}
          onSubmitOrder={(payImmediately) => void submitOrder(payImmediately)}
        />
      </div>

      <PosRevenueSummarySection
        registerDaily={registerDaily}
        registerGlobal={registerGlobal}
        onOpenCalendar={() => {
          setRegisterModalTab('calendar');
          setRegisterModalOpen(true);
        }}
      />

      <PosModals
        payModalOrder={payModalOrder}
        onClosePayModal={() => setPayModalOrder(null)}
        isOnline={isOnline}
        payMode={payMode}
        setPayMode={setPayMode}
        payMethod={payMethod}
        setPayMethod={setPayMethod}
        payAmount={payAmount}
        setPayAmount={setPayAmount}
        mixedParts={mixedParts}
        setMixedParts={setMixedParts}
        splitCount={splitCount}
        setSplitCount={setSplitCount}
        splitItemIds={splitItemIds}
        setSplitItemIds={setSplitItemIds}
        busy={busy}
        onPayOrder={() => void handlePayOrder()}
        receipt={receipt}
        onCloseReceipt={() => {
          setReceipt(null);
          setWaLink(null);
          setWaPhone('');
        }}
        waPhone={waPhone}
        setWaPhone={setWaPhone}
        waLink={waLink}
        setWaLink={setWaLink}
        sendingWa={sendingWa}
        setSendingWa={setSendingWa}
        printingThermal={printingThermal}
        setPrintingThermal={setPrintingThermal}
      />

      <PosPinEntryModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSwitched={() => void loadData()}
      />

      <CashRegisterModal
        open={registerModalOpen}
        initialTab={registerModalTab}
        onClose={() => setRegisterModalOpen(false)}
        onChanged={() => void loadData()}
      />

      <PosOptionModal
        item={optionPickerItem}
        onClose={() => setOptionPickerItem(null)}
        onConfirm={(item, optionIds, note, portion) => {
          commitItemWithOptions(item, optionIds, note, portion);
          setOptionPickerItem(null);
        }}
      />
    </RestaurantLayout>
  );
}
