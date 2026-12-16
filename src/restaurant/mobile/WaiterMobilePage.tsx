import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BellRing,
  CreditCard,
  KeyRound,
  LayoutGrid,
  Moon,
  RefreshCw,
  Sun,
  UtensilsCrossed,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/providers/AuthProvider';
import { useRestaurantTheme } from '../../app/hooks/useRestaurantTheme';
import { useWebSocketRoom } from '../../hooks/useWebSocket';
import { apiFetch } from '../../services/api';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useToast } from '../../components/Toast';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import {
  DownloadAppButton,
  MobilePwaContextMenu,
} from '../../components/MobilePwaInstallPrompt';
import { PosOptionModal } from '../pos/PosOptionModal';
import { PosPinEntryModal } from '../pos/PosPinEntryModal';
import { WaiterTablesTab } from './WaiterTablesTab';
import { WaiterOrderTab } from './WaiterOrderTab';
import {
  WaiterAlertsTab,
  WaiterPaySheet,
  WaiterPayTab,
} from './WaiterPayAndCallsTab';
import {
  playWaiterChime,
  SOUND_KEY,
  type LastReceiptState,
  type MobileCartLine,
  type MobileTab,
} from './waiterTypes';
import {
  formatFcfa,
  getPaymentMethodLabel,
  getRoleLabel,
} from '../../utils/format';
import { executeThermalPrint } from '../../utils/thermalPrint';
import type {
  DiningTable,
  MenuCategory,
  MenuCombo,
  MenuItem,
  MenuPortion,
  Order,
  PaymentMethod,
  RestaurantNotification,
  TableCall,
} from '../../types';

export function WaiterMobilePage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { theme, toggleTheme } = useRestaurantTheme();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<MobileTab>(() => {
    if (
      initialTabParam === 'tables' ||
      initialTabParam === 'order' ||
      initialTabParam === 'alerts' ||
      initialTabParam === 'pay'
    ) {
      return initialTabParam;
    }
    if (searchParams.get('orderId')) return 'pay';
    return 'tables';
  });

  const [tables, setTables] = useState<DiningTable[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [combos, setCombos] = useState<MenuCombo[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notifications, setNotifications] = useState<RestaurantNotification[]>([]);
  const [tableCalls, setTableCalls] = useState<TableCall[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(SOUND_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  });
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [selectedZone, setSelectedZone] = useState<string>('ALL');
  const [selectedTableSheet, setSelectedTableSheet] =
    useState<DiningTable | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [menuSearch, setMenuSearch] = useState<string>('');
  const [cart, setCart] = useState<MobileCartLine[]>([]);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [optionPickerItem, setOptionPickerItem] = useState<MenuItem | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  const [paySearch, setPaySearch] = useState<string>('');
  const [paySheetOrder, setPaySheetOrder] = useState<Order | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [paying, setPaying] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<LastReceiptState | null>(null);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const initialNotifsLoadedRef = useRef(false);

  const isServiceRole =
    user?.role === 'WAITER' ||
    user?.role === 'CASHIER' ||
    user?.role === 'OWNER' ||
    user?.role === 'MANAGER';
  const isSupervisor = user?.role === 'OWNER' || user?.role === 'MANAGER';

  const isRelevantAlert = useCallback(
    (n: RestaurantNotification) => {
      if (n.type !== 'WAITER_ORDER' || n.isRead) return false;
      if (n.targetUserId) {
        return n.targetUserId === user?.id || isSupervisor;
      }
      return isServiceRole;
    },
    [isServiceRole, isSupervisor, user?.id],
  );

  const loadAll = useCallback(
    async (quiet = false) => {
      if (!quiet) setRefreshing(true);
      setLoadError(null);
      try {
        const failedSections: string[] = [];
        const [tblRes, menuRes, ordRes, notifRes, callRes] = await Promise.all([
          can('floor:read')
            ? apiFetch<{ tables: DiningTable[] }>('/api/restaurant/tables').catch(
                (err) => {
                  failedSections.push('tables');
                  console.warn('[WaiterMobile] Tables indisponibles:', err);
                  return null;
                },
              )
            : Promise.resolve({ tables: [] as DiningTable[] }),
          apiFetch<{
            categories: MenuCategory[];
            items: MenuItem[];
            combos?: MenuCombo[];
          }>('/api/restaurant/menu').catch((err) => {
            failedSections.push('menu');
            console.warn('[WaiterMobile] Menu indisponible:', err);
            return null;
          }),
          apiFetch<{ orders: Order[] }>('/api/restaurant/orders').catch(
            (err) => {
              failedSections.push('commandes');
              console.warn('[WaiterMobile] Commandes indisponibles:', err);
              return null;
            },
          ),
          apiFetch<{ notifications: RestaurantNotification[] }>(
            '/api/restaurant/notifications',
          ).catch((err) => {
            failedSections.push('notifications');
            console.warn('[WaiterMobile] Notifications indisponibles:', err);
            return { notifications: [] as RestaurantNotification[] };
          }),
          can('orders:read')
            ? apiFetch<{ calls: TableCall[] }>(
                '/api/restaurant/table-calls',
              ).catch((err) => {
                failedSections.push('appels de table');
                console.warn('[WaiterMobile] Appels table indisponibles:', err);
                return { calls: [] as TableCall[] };
              })
            : Promise.resolve({ calls: [] as TableCall[] }),
        ]);

        if (tblRes) setTables(tblRes.tables || []);
        if (menuRes) {
          setCategories((menuRes.categories || []).filter((c) => c.active));
          setItems((menuRes.items || []).filter((i) => i.available));
          setCombos((menuRes.combos || []).filter((c) => c.active));
        }
        if (ordRes) setOrders(ordRes.orders || []);

        const notifs = notifRes.notifications || [];
        if (initialNotifsLoadedRef.current && soundEnabledRef.current) {
          const hasNew = notifs.some(
            (n) => isRelevantAlert(n) && !seenNotifIdsRef.current.has(n.id),
          );
          if (hasNew) {
            playWaiterChime('order');
          }
        }
        for (const n of notifs) seenNotifIdsRef.current.add(n.id);
        initialNotifsLoadedRef.current = true;
        setNotifications(notifs);
        setTableCalls(
          (callRes.calls || []).filter((c) => c.status === 'PENDING'),
        );

        if (failedSections.length > 0) {
          setLoadError(
            `Synchronisation partielle impossible (${failedSections.join(', ')}). Vérifiez votre connexion.`,
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [can, isRelevantAlert],
  );

  useEffect(() => {
    initialNotifsLoadedRef.current = false;
    seenNotifIdsRef.current.clear();
    void loadAll(true);
    const timer = window.setInterval(() => {
      void loadAll(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [loadAll, user?.id, user?.restaurantId]);

  const handleWsEvent = useCallback(
    (msg: { type: string; payload?: unknown }) => {
      if (msg.type === 'connection:ready') return;
      if (msg.type === 'table:call' && soundEnabledRef.current) {
        playWaiterChime('call');
      }
      if (
        msg.type === 'order:created' ||
        msg.type === 'order:updated' ||
        msg.type === 'payment:created' ||
        msg.type === 'table:updated' ||
        msg.type === 'table:call' ||
        msg.type === 'table:call_ack'
      ) {
        void loadAll(true);
      }
    },
    [loadAll],
  );

  const { connected: wsConnected } = useWebSocketRoom(
    user?.restaurantId ? `restaurant:${user.restaurantId}` : null,
    handleWsEvent,
    user?.id ?? null,
  );

  useEffect(() => {
    const qOrderId = searchParams.get('orderId');
    if (!qOrderId || orders.length === 0) return;
    const found = orders.find((o) => o.id === qOrderId);
    if (found && found.status !== 'CANCELLED' && found.totalXof > found.paidXof) {
      openPaySheet(found);
      setActiveTab('pay');
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('orderId');
          return next;
        },
        { replace: true },
      );
    }
  }, [orders, searchParams, setSearchParams]);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SOUND_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      if (next) playWaiterChime('order');
      return next;
    });
  };

  const zones = useMemo(
    () => Array.from(new Set(tables.map((t) => t.zone).filter(Boolean))),
    [tables],
  );

  const filteredTables = useMemo(
    () =>
      selectedZone === 'ALL'
        ? tables
        : tables.filter((t) => t.zone === selectedZone),
    [selectedZone, tables],
  );

  const tableStats = useMemo(() => {
    let free = 0;
    let occupied = 0;
    let reserved = 0;
    for (const t of tables) {
      if (t.status === 'AVAILABLE') free += 1;
      else if (t.status === 'OCCUPIED') occupied += 1;
      else reserved += 1;
    }
    return { free, occupied, reserved };
  }, [tables]);

  const unpaidOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status !== 'CANCELLED' &&
          o.status !== 'PAID' &&
          o.totalXof > o.paidXof,
      ),
    [orders],
  );

  const filteredUnpaidOrders = useMemo(() => {
    const q = paySearch.trim().toLowerCase();
    if (!q) return unpaidOrders;
    return unpaidOrders.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        (o.tableLabel || '').toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q),
    );
  }, [paySearch, unpaidOrders]);

  const waiterAlerts = useMemo(
    () => notifications.filter(isRelevantAlert),
    [isRelevantAlert, notifications],
  );

  const totalAlertsBadge = tableCalls.length + waiterAlerts.length;

  const filteredItems = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return items.filter((item) => {
      const catOk =
        selectedCategory === 'ALL' || item.categoryId === selectedCategory;
      const qOk = !q || item.name.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [items, menuSearch, selectedCategory]);

  const filteredCombos = useMemo(() => {
    if (selectedCategory !== 'ALL' && selectedCategory !== 'COMBOS') return [];
    const q = menuSearch.trim().toLowerCase();
    return combos.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [combos, menuSearch, selectedCategory]);

  const cartCount = useMemo(
    () => cart.reduce((sum, c) => sum + c.quantity, 0),
    [cart],
  );
  const cartTotalXof = useMemo(
    () =>
      cart.reduce(
        (sum, c) => sum + (c.unitPriceXof + c.optionsDeltaXof) * c.quantity,
        0,
      ),
    [cart],
  );

  const openPaySheet = (ord: Order) => {
    const remaining = Math.max(0, ord.totalXof - ord.paidXof);
    setLastReceipt(null);
    setPaySheetOrder(ord);
    setPayMethod('CASH');
    setPayAmount(remaining);
  };

  const handleUpdateTableStatus = async (
    table: DiningTable,
    status: DiningTable['status'],
  ) => {
    try {
      await apiFetch(`/api/restaurant/tables/${table.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`${table.label} mise à jour.`, 'success');
      setSelectedTableSheet(null);
      void loadAll(true);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur mise à jour table.',
        'error',
      );
    }
  };

  const addItemToCart = (
    item: MenuItem,
    optionIds: string[],
    note: string,
    portion: MenuPortion | null = null,
  ) => {
    const basePrice = portion
      ? Number(portion.effectivePriceXof ?? portion.priceXof)
      : Number(item.effectivePriceXof ?? item.priceXof);
    let delta = 0;
    const chosenLabels: string[] = [];
    const counted = new Set<string>();
    for (const grp of item.optionGroups || []) {
      for (const c of grp.choices) {
        if (optionIds.includes(c.id)) {
          counted.add(c.id);
          delta += Number(c.priceDeltaXof || 0);
          chosenLabels.push(c.label);
        }
      }
    }
    for (const leg of item.options || []) {
      if (optionIds.includes(leg.id) && !counted.has(leg.id)) {
        delta += Number(leg.priceDeltaXof || 0);
        chosenLabels.push(leg.label);
      }
    }
    const portionId = portion?.id ?? null;
    const portionLabel = portion?.label ?? null;
    const displayName = portionLabel ? `${item.name} · ${portionLabel}` : item.name;
    const key = `item:${item.id}:${portionId || ''}:${[...optionIds].sort().join(',')}:${note.trim()}`;
    setCart((prev) => {
      const idx = prev.findIndex((line) => line.key === key);
      if (idx >= 0) {
        return prev.map((line, i) =>
          i === idx ? { ...line, quantity: line.quantity + 1 } : line,
        );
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
          unitPriceXof: basePrice,
          optionIds,
          optionsLabel: chosenLabels.join(', '),
          optionsDeltaXof: delta,
          quantity: 1,
          notes: note.trim(),
        },
      ];
    });
    notify(`${displayName} ajouté au ticket`, 'info');
  };

  const handleTapMenuItem = (item: MenuItem) => {
    const activePortions = (item.portions || []).filter((p) => p.active !== false);
    const hasCustomizations =
      activePortions.length > 0 ||
      (item.optionGroups && item.optionGroups.length > 0) ||
      (item.options && item.options.length > 0);
    if (hasCustomizations) {
      setOptionPickerItem(item);
      return;
    }
    addItemToCart(item, [], '', null);
  };

  const addComboToCart = (combo: MenuCombo) => {
    const key = `combo:${combo.id}`;
    setCart((prev) => {
      const idx = prev.findIndex((line) => line.key === key);
      if (idx >= 0) {
        return prev.map((line, i) =>
          i === idx ? { ...line, quantity: line.quantity + 1 } : line,
        );
      }
      return [
        ...prev,
        {
          key,
          kind: 'COMBO',
          combo,
          displayName: combo.name,
          unitPriceXof: combo.priceXof,
          optionIds: [],
          optionsLabel: combo.items
            .map((i) => `${i.quantity}x ${i.label}`)
            .join(' + '),
          optionsDeltaXof: 0,
          quantity: 1,
          notes: '',
        },
      ];
    });
    notify(`${combo.name} ajouté au ticket`, 'info');
  };

  const handleSubmitOrder = async (payImmediately: boolean) => {
    if (cart.length === 0 || submittingOrder) return;
    if (orderType === 'DINE_IN' && !selectedTableId) {
      notify('Sélectionnez une table pour une commande sur place.', 'error');
      return;
    }
    setSubmittingOrder(true);
    try {
      const selectedTbl =
        orderType === 'DINE_IN'
          ? tables.find((t) => t.id === selectedTableId)
          : null;
      const resolvedCustomer =
        customerName.trim() ||
        (orderType === 'TAKEAWAY' ? 'Client à emporter' : 'Client sur place');

      const res = await apiFetch<{
        order: Order;
      }>('/api/restaurant/orders', {
        method: 'POST',
        body: JSON.stringify({
          orderType,
          tableId: orderType === 'DINE_IN' ? selectedTableId : null,
          customerName: resolvedCustomer,
          notes: orderNotes.trim() || undefined,
          idempotencyKey: `mob-ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

      setCart([]);
      setOrderNotes('');
      setCustomerName('');
      setCartSheetOpen(false);
      notify(
        `Commande ${res.order.orderNumber} envoyée en cuisine.`,
        'success',
      );
      await loadAll(true);

      if (payImmediately) {
        const orderObj: Order = {
          ...res.order,
          tableLabel: selectedTbl?.label || res.order.tableLabel || null,
        };
        setActiveTab('pay');
        openPaySheet(orderObj);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur création commande.',
        'error',
      );
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleAckCall = async (callId: string) => {
    try {
      await apiFetch(`/api/restaurant/table-calls/${callId}/ack`, {
        method: 'POST',
      });
      setTableCalls((prev) => prev.filter((c) => c.id !== callId));
      notify('Appel client acquitté.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible d’acquitter.',
        'error',
      );
    }
  };

  const handleAckNotification = async (notifId: string) => {
    try {
      await apiFetch('/api/restaurant/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ id: notifId }),
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notifId ? { ...n, isRead: true } : n)),
      );
      notify('Alerte commande acquittée.', 'success');
    } catch {
      notify('Erreur lors de l’acquittement.', 'error');
    }
  };

  const handleConfirmPayment = async () => {
    if (!paySheetOrder || payAmount <= 0 || paying) return;
    setPaying(true);
    try {
      const res = await apiFetch<{
        payment: {
          amountXof: number;
          method: PaymentMethod;
          reference: string;
          fullyPaid: boolean;
        };
        pointsEarned?: number;
      }>(`/api/restaurant/orders/${paySheetOrder.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amountXof: Math.round(payAmount),
          method: payMethod,
          idempotencyKey: `mob-pay-${paySheetOrder.id}-${Date.now()}`,
        }),
      });

      notify(
        `Encaissement ${formatFcfa(res.payment.amountXof)} validé (${res.payment.reference}).`,
        'success',
      );

      setLastReceipt({
        orderNumber: paySheetOrder.orderNumber,
        tableLabel: paySheetOrder.tableLabel,
        customerName: paySheetOrder.customerName,
        totalXof: paySheetOrder.totalXof,
        paidAmount: res.payment.amountXof,
        method: res.payment.method,
        reference: res.payment.reference,
        items: (paySheetOrder.items || []).map((i) => ({
          name: i.name,
          quantity: i.quantity,
          lineTotalXof: i.lineTotalXof,
        })),
      });
      setPaySheetOrder(null);
      void loadAll(true);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors de l’encaissement.',
        'error',
      );
    } finally {
      setPaying(false);
    }
  };

  const handlePrintReceipt = async () => {
    if (!lastReceipt) return;
    try {
      await executeThermalPrint({
        kind: 'RECEIPT',
        orderNumber: lastReceipt.orderNumber,
        tableLabel: lastReceipt.tableLabel,
        customerName: lastReceipt.customerName,
        paymentMethod: getPaymentMethodLabel(lastReceipt.method),
        paymentReference: lastReceipt.reference,
        paidAmountXof: lastReceipt.paidAmount,
        totalXof: lastReceipt.totalXof,
        items: lastReceipt.items,
      });
      notify('Ticket envoyé à l’impression.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur d’impression.',
        'error',
      );
    }
  };

  const startOrderForTable = (table: DiningTable) => {
    setOrderType('DINE_IN');
    setSelectedTableId(table.id);
    setSelectedTableSheet(null);
    setActiveTab('order');
  };

  const payTableActiveOrder = (table: DiningTable) => {
    const match = unpaidOrders.find(
      (o) => o.id === table.activeOrderId || o.tableId === table.id,
    );
    setSelectedTableSheet(null);
    if (match) {
      setActiveTab('pay');
      openPaySheet(match);
    } else {
      notify('Aucune addition ouverte sur cette table.', 'info');
    }
  };

  return (
    <div
      data-testid="waiter-mobile-page"
      className="min-h-[100dvh] bg-[var(--rm-canvas)] text-[var(--rm-ink)] flex flex-col"
    >
      <header className="sticky top-0 z-30 h-[52px] bg-[var(--rm-surface)]/95 backdrop-blur-md border-b border-[var(--rm-border)] px-3 sm:px-5 flex items-center justify-between gap-2 no-print">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setPinModalOpen(true)}
            data-testid="mobile-waiter-pin-btn"
            className="min-h-[44px] px-2 -ml-1 rounded-xl flex items-center gap-2 hover:bg-[var(--rm-surface-muted)] cursor-pointer text-left min-w-0"
            title="Changer d’opérateur (PIN)"
          >
            <RestaurantLogoAvatar
              logoUrl={user?.restaurantLogoUrl}
              name={user?.restaurantName || user?.fullName}
              sizeClass="w-8 h-8"
              roundedClass="rounded-lg"
              textClass="text-xs"
              fallbackClassName="bg-[#182333] dark:bg-[#FF8738] text-white"
              testId="waiter-header-logo"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-extrabold truncate">
                  {user?.fullName || t('uiMenus.mobileWaiter.waiterFallback')}
                </p>
                <KeyRound className="w-3 h-3 text-[#14B8A6] shrink-0" />
              </div>
              <p className="text-[10px] text-[var(--rm-ink-muted)] truncate">
                {user?.restaurantName || 'Resto’MAX'} ·{' '}
                {user
                  ? getRoleLabel(user.role)
                  : t('uiMenus.mobileWaiter.serviceFallback')}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span
            title={
              wsConnected
                ? t('uiMenus.mobileWaiter.wsConnected')
                : t('uiMenus.mobileWaiter.wsReconnecting')
            }
            className={`w-2 h-2 rounded-full mr-1 ${
              wsConnected ? 'bg-[#14B8A6]' : 'bg-[#E5A32A]'
            }`}
          />
          <LanguageSwitcher variant="app" />
          <button
            type="button"
            onClick={toggleSound}
            aria-label={
              soundEnabled
                ? t('uiMenus.mobileWaiter.muteSound')
                : t('uiMenus.mobileWaiter.unmuteSound')
            }
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer"
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-[#14B8A6]" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={t('uiMenus.mobileHub.toggleTheme')}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#FF8738]" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void loadAll(false)}
            aria-label={t('uiMenus.mobileWaiter.refresh')}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#FF8738]' : ''}`}
            />
          </button>
          <DownloadAppButton
            compact
            appLabel="Resto’MAX Serveur"
            testId="mobile-waiter-download-btn"
            className="!min-h-[44px]"
          />
          <Link
            to="/app/floor"
            data-testid="mobile-waiter-web-link"
            className="min-h-[44px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] hover:border-[#FF8738] text-[var(--rm-ink)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">
              {t('uiMenus.mobileWaiter.webMode')}
            </span>
          </Link>
          <MobilePwaContextMenu appLabel="Resto’MAX Serveur" />
        </div>
      </header>

      {loadError && (
        <div className="px-3 sm:px-5 pt-3">
          <LoadErrorBanner
            message={loadError}
            onRetry={() => void loadAll(false)}
          />
        </div>
      )}

      <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-5 pt-3 pb-24">
        {loading ? (
          <div className="py-16 text-center text-sm text-[var(--rm-ink-muted)]">
            {t('uiMenus.mobileWaiter.loading')}
          </div>
        ) : (
          <>
            {activeTab === 'tables' && (
              <WaiterTablesTab
                tables={tables}
                filteredTables={filteredTables}
                zones={zones}
                selectedZone={selectedZone}
                onSelectZone={setSelectedZone}
                tableStats={tableStats}
                totalAlertsBadge={totalAlertsBadge}
                currentUserId={user?.id}
                canWriteFloor={can('floor:write')}
                selectedTableSheet={selectedTableSheet}
                onOpenTableSheet={setSelectedTableSheet}
                onGoToAlerts={() => setActiveTab('alerts')}
                onStartOrderForTable={startOrderForTable}
                onPayTableActiveOrder={payTableActiveOrder}
                onUpdateTableStatus={(tbl, st) =>
                  void handleUpdateTableStatus(tbl, st)
                }
              />
            )}

            {activeTab === 'order' && (
              <WaiterOrderTab
                orderType={orderType}
                onChangeOrderType={setOrderType}
                selectedTableId={selectedTableId}
                onChangeSelectedTableId={setSelectedTableId}
                tables={tables}
                customerName={customerName}
                onChangeCustomerName={setCustomerName}
                menuSearch={menuSearch}
                onChangeMenuSearch={setMenuSearch}
                selectedCategory={selectedCategory}
                onChangeSelectedCategory={setSelectedCategory}
                categories={categories}
                combos={combos}
                filteredCombos={filteredCombos}
                filteredItems={filteredItems}
                onAddComboToCart={addComboToCart}
                onTapMenuItem={handleTapMenuItem}
                cart={cart}
                setCart={setCart}
                cartCount={cartCount}
                cartTotalXof={cartTotalXof}
                cartSheetOpen={cartSheetOpen}
                onOpenCartSheet={setCartSheetOpen}
                orderNotes={orderNotes}
                onChangeOrderNotes={setOrderNotes}
                submittingOrder={submittingOrder}
                onSubmitOrder={(payNow) => void handleSubmitOrder(payNow)}
              />
            )}

            {activeTab === 'alerts' && (
              <WaiterAlertsTab
                tableCalls={tableCalls}
                waiterAlerts={waiterAlerts}
                orders={orders}
                onAckCall={(id) => void handleAckCall(id)}
                onAckNotification={(id) => void handleAckNotification(id)}
                onPayOrder={(ord) => {
                  setActiveTab('pay');
                  openPaySheet(ord);
                }}
              />
            )}

            {activeTab === 'pay' && (
              <WaiterPayTab
                unpaidCount={unpaidOrders.length}
                filteredUnpaidOrders={filteredUnpaidOrders}
                paySearch={paySearch}
                onChangePaySearch={setPaySearch}
                lastReceipt={lastReceipt}
                restaurantName={user?.restaurantName}
                restaurantLogoUrl={user?.restaurantLogoUrl}
                onDismissReceipt={() => setLastReceipt(null)}
                onPrintReceipt={() => void handlePrintReceipt()}
                onOpenPaySheet={openPaySheet}
              />
            )}
          </>
        )}
      </main>

      <nav
        aria-label={t('uiMenus.mobileWaiter.navAria')}
        className="fixed bottom-0 left-0 right-0 z-40 h-[60px] bg-[var(--rm-surface)]/95 backdrop-blur-md border-t border-[var(--rm-border)] grid grid-cols-4 items-center px-1 no-print"
      >
        {(
          [
            {
              id: 'tables',
              label: t('uiMenus.mobileWaiter.tabTables'),
              Icon: LayoutGrid,
              badge: 0,
            },
            {
              id: 'order',
              label: t('uiMenus.mobileWaiter.tabOrder'),
              Icon: UtensilsCrossed,
              badge: cartCount,
            },
            {
              id: 'alerts',
              label: t('uiMenus.mobileWaiter.tabAlerts'),
              Icon: BellRing,
              badge: totalAlertsBadge,
            },
            {
              id: 'pay',
              label: t('uiMenus.mobileWaiter.tabPay'),
              Icon: CreditCard,
              badge: unpaidOrders.length,
            },
          ] as const
        ).map(({ id, label, Icon, badge }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`mobile-nav-${id}`}
              onClick={() => setActiveTab(id)}
              className={`min-h-[44px] flex flex-col items-center justify-center relative cursor-pointer transition-colors ${
                active
                  ? 'text-[#FF8738]'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              <div className="relative">
                <Icon className="w-5 h-5" />
                {badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-md bg-[#E05252] text-white text-[10px] font-extrabold flex items-center justify-center tabular-nums">
                    {badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-bold tracking-tight mt-0.5">
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      <WaiterPaySheet
        paySheetOrder={paySheetOrder}
        onClose={() => setPaySheetOrder(null)}
        payMethod={payMethod}
        onChangePayMethod={setPayMethod}
        payAmount={payAmount}
        onChangePayAmount={setPayAmount}
        paying={paying}
        onConfirmPayment={() => void handleConfirmPayment()}
      />

      <PosOptionModal
        item={optionPickerItem}
        onClose={() => setOptionPickerItem(null)}
        onConfirm={(item, optIds, note, portion) => {
          addItemToCart(item, optIds, note, portion);
          setOptionPickerItem(null);
        }}
      />

      <PosPinEntryModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSwitched={(nextUser) => {
          if (nextUser.role === 'KITCHEN_BAR') {
            navigate('/app/mobile/kitchen');
            return;
          }
          void loadAll(true);
        }}
      />
    </div>
  );
}
