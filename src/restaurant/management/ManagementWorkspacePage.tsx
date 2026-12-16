import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  Calendar,
  LayoutDashboard,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  TrendingDown,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { CardsGridSkeleton, TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { FinanceZReportsTab } from '../finance/FinanceZReportsTab';
import { RevenueCalendar } from '../pos/RevenueCalendar';
import { StocksPage } from '../stocks/StocksPage';
import { ManagementFinanceSwitchBar } from './ManagementFinanceSwitchBar';
import {
  MANAGEMENT_SECTIONS,
  PERIOD_SCOPED_SECTIONS,
  VALID_MANAGEMENT_SECTIONS,
  formatDateIso,
  type FinanceSummaryExpenseResponse,
  type ManagementSectionKey,
  type TreasuryPagination,
} from './managementTypes';
import {
  ManagementDashboardSection,
  ManagementExpensesSection,
  ManagementTreasurySection,
} from './ManagementDashboardAndTreasury';
import {
  ManagementCustomersCreditsSection,
  ManagementPayrollSection,
  ManagementSuppliersSection,
  type StaffCompensationRow,
  type UnpaidPoRow,
} from './ManagementSuppliersPayrollCredits';
import {
  ManagementAccountingProfitabilitySection,
  ManagementControlsSection,
  ManagementFinancialSettingsSection,
  ManagementReportsSection,
} from './ManagementInsightsControlsSettings';
import type {
  CashRegisterSession,
  CustomerCreditTransaction,
  CustomerProfile,
  FinancialSettings,
  ManagementOverview,
  PayrollEntry,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
  TreasuryMovement,
} from '../../types';

const SECTION_ICON: Record<ManagementSectionKey, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  treasury: Wallet,
  register: Receipt,
  expenses: TrendingDown,
  suppliers: Truck,
  stocks: Package,
  payroll: Users,
  customers: UserCheck,
  accounting: BookOpen,
  reports: BarChart3,
  controls: ShieldCheck,
  settings: Settings,
};

type DatePreset = 'ALL' | 'TODAY' | '7D' | '30D' | 'MONTH' | 'CUSTOM';

export function ManagementWorkspacePage() {
  const { t } = useTranslation();
  const { section: sectionParam } = useParams<{ section?: string }>();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canReadFinance = can('finance:read');
  const canWriteFinance = can('finance:write');
  const canWriteStocks = can('stocks:write');
  const canManageStaff = can('staff:manage');
  const canReadStaff = can('staff:read');
  const canReadCustomers = can('customers:read');
  const canReadSettings = can('settings:read');
  const canUsePos = can('pos:use');
  const canExportReports = can('reports:read');

  const activeSection: ManagementSectionKey =
    sectionParam && VALID_MANAGEMENT_SECTIONS.has(sectionParam as ManagementSectionKey)
      ? (sectionParam as ManagementSectionKey)
      : 'dashboard';

  const setActiveSection = useCallback(
    (next: ManagementSectionKey) => {
      navigate(next === 'dashboard' ? '/app/gestion' : `/app/gestion/${next}`);
    },
    [navigate],
  );

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [activeDatePreset, setActiveDatePreset] = useState<DatePreset>('ALL');
  const [payrollMonth, setPayrollMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const [loading, setLoading] = useState(true);
  const [loadingMoreTreasury, setLoadingMoreTreasury] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [overview, setOverview] = useState<ManagementOverview | null>(null);
  const [treasuryAccounts, setTreasuryAccounts] = useState<TreasuryAccount[]>([]);
  const [treasuryMovements, setTreasuryMovements] = useState<TreasuryMovement[]>([]);
  const [treasuryPagination, setTreasuryPagination] = useState<TreasuryPagination>({
    limit: 100,
    offset: 0,
    totalCount: 0,
    hasMore: false,
  });
  const [treasurySummary, setTreasurySummary] = useState<{
    totalInflowXof: number;
    totalOutflowXof: number;
  }>({ totalInflowXof: 0, totalOutflowXof: 0 });
  const [financeData, setFinanceData] = useState<FinanceSummaryExpenseResponse | null>(null);
  const [registerState, setRegisterState] = useState<{
    activeSession: CashRegisterSession | null;
    zReports: CashRegisterSession[];
  } | null>(null);
  const [suppliersData, setSuppliersData] = useState<{
    suppliers: Supplier[];
    supplierPayments: SupplierPayment[];
    unpaidPurchaseOrders: UnpaidPoRow[];
    totalPayablesXof: number;
  }>({
    suppliers: [],
    supplierPayments: [],
    unpaidPurchaseOrders: [],
    totalPayablesXof: 0,
  });
  const [payrollData, setPayrollData] = useState<{
    entries: PayrollEntry[];
    staffCompensation: StaffCompensationRow[];
  }>({ entries: [], staffCompensation: [] });
  const [creditsData, setCreditsData] = useState<{
    customers: CustomerProfile[];
    transactions: CustomerCreditTransaction[];
    totalReceivablesXof: number;
  }>({ customers: [], transactions: [], totalReceivablesXof: 0 });
  const [financialSettings, setFinancialSettings] = useState<FinancialSettings | null>(null);

  const payrollMonthRef = useRef(payrollMonth);
  payrollMonthRef.current = payrollMonth;
  const didMountPayrollEffect = useRef(false);

  const applyDatePreset = (preset: Exclude<DatePreset, 'CUSTOM'>) => {
    const today = new Date();
    const todayStr = formatDateIso(today);
    setActiveDatePreset(preset);
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'TODAY') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 6);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else if (preset === '30D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 29);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    }
  };

  const loadPayrollOnly = useCallback(async (month: string) => {
    if (!canReadFinance && !canReadStaff) return;
    try {
      const pay = await apiFetch<{
        entries: PayrollEntry[];
        staffCompensation: StaffCompensationRow[];
      }>(`/api/restaurant/management/payroll?periodMonth=${encodeURIComponent(month)}`);
      setPayrollData(pay);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur chargement de la paie.');
    }
  }, [canReadFinance, canReadStaff]);

  const loadAll = useCallback(async () => {
    setLoadError(null);
    const qs = new URLSearchParams();
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const treasQs = new URLSearchParams(qs);
    treasQs.set('limit', '100');
    treasQs.set('offset', '0');

    const [ovRes, trRes, finRes, regRes, supRes, payRes, credRes, settRes] =
      await Promise.allSettled([
        canReadFinance
          ? apiFetch<ManagementOverview>(`/api/restaurant/management/overview${suffix}`)
          : Promise.resolve(null),
        canReadFinance
          ? apiFetch<{
              accounts: TreasuryAccount[];
              movements: TreasuryMovement[];
              pagination?: TreasuryPagination;
              summary?: { totalInflowXof: number; totalOutflowXof: number };
            }>(`/api/restaurant/management/treasury?${treasQs.toString()}`)
          : Promise.resolve(null),
        canReadFinance
          ? apiFetch<FinanceSummaryExpenseResponse>(`/api/restaurant/finance${suffix}`)
          : Promise.resolve(null),
        canUsePos
          ? apiFetch<{ activeSession: CashRegisterSession | null; zReports: CashRegisterSession[] }>(
              '/api/restaurant/pos/register',
            )
          : Promise.resolve({ activeSession: null, zReports: [] }),
        canReadFinance || canWriteStocks
          ? apiFetch<{
              suppliers: Supplier[];
              supplierPayments: SupplierPayment[];
              unpaidPurchaseOrders: UnpaidPoRow[];
              totalPayablesXof: number;
            }>('/api/restaurant/management/suppliers')
          : Promise.resolve(null),
        canReadFinance || canReadStaff
          ? apiFetch<{
              entries: PayrollEntry[];
              staffCompensation: StaffCompensationRow[];
            }>(
              `/api/restaurant/management/payroll?periodMonth=${encodeURIComponent(
                payrollMonthRef.current,
              )}`,
            )
          : Promise.resolve(null),
        canReadFinance || canReadCustomers
          ? apiFetch<{
              customers: CustomerProfile[];
              transactions: CustomerCreditTransaction[];
              totalReceivablesXof: number;
            }>('/api/restaurant/management/customer-credits')
          : Promise.resolve(null),
        canReadFinance || canReadSettings
          ? apiFetch<{ settings: FinancialSettings }>('/api/restaurant/management/settings')
          : Promise.resolve(null),
      ]);

    const errors: string[] = [];

    if (ovRes.status === 'fulfilled') {
      if (ovRes.value) setOverview(ovRes.value);
    } else {
      errors.push(ovRes.reason instanceof Error ? ovRes.reason.message : 'Erreur vue générale.');
    }

    if (trRes.status === 'fulfilled') {
      if (trRes.value) {
        const movements = trRes.value.movements || [];
        setTreasuryAccounts(trRes.value.accounts || []);
        setTreasuryMovements(movements);
        setTreasuryPagination(
          trRes.value.pagination || {
            limit: 100,
            offset: 0,
            totalCount: movements.length,
            hasMore: false,
          },
        );
        if (trRes.value.summary) {
          setTreasurySummary({
            totalInflowXof: trRes.value.summary.totalInflowXof || 0,
            totalOutflowXof: trRes.value.summary.totalOutflowXof || 0,
          });
        }
      }
    } else {
      errors.push(trRes.reason instanceof Error ? trRes.reason.message : 'Erreur trésorerie.');
    }

    if (finRes.status === 'fulfilled') {
      if (finRes.value) setFinanceData(finRes.value);
    } else {
      errors.push(finRes.reason instanceof Error ? finRes.reason.message : 'Erreur finances.');
    }

    if (regRes.status === 'fulfilled') {
      setRegisterState(regRes.value);
    }

    if (supRes.status === 'fulfilled' && supRes.value) {
      setSuppliersData(supRes.value);
    }

    if (payRes.status === 'fulfilled' && payRes.value) {
      setPayrollData(payRes.value);
    }

    if (credRes.status === 'fulfilled' && credRes.value) {
      setCreditsData(credRes.value);
    }

    if (settRes.status === 'fulfilled' && settRes.value) {
      setFinancialSettings(settRes.value.settings);
    }

    if (errors.length > 0) {
      setLoadError(errors[0]);
    }
    setLoading(false);
  }, [
    canReadCustomers,
    canReadFinance,
    canReadSettings,
    canReadStaff,
    canUsePos,
    canWriteStocks,
    endDate,
    startDate,
  ]);

  const handleLoadMoreTreasury = async () => {
    if (loadingMoreTreasury || !treasuryPagination.hasMore) return;
    setLoadingMoreTreasury(true);
    try {
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      qs.set('limit', String(treasuryPagination.limit || 100));
      qs.set('offset', String(treasuryMovements.length));
      const res = await apiFetch<{
        accounts: TreasuryAccount[];
        movements: TreasuryMovement[];
        pagination?: TreasuryPagination;
        summary?: { totalInflowXof: number; totalOutflowXof: number };
      }>(`/api/restaurant/management/treasury?${qs.toString()}`);

      setTreasuryAccounts(res.accounts || []);
      setTreasuryMovements((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const next = [...prev];
        for (const m of res.movements || []) {
          if (!seen.has(m.id)) next.push(m);
        }
        return next;
      });
      if (res.pagination) {
        setTreasuryPagination(res.pagination);
      }
      if (res.summary) {
        setTreasurySummary({
          totalInflowXof: res.summary.totalInflowXof || 0,
          totalOutflowXof: res.summary.totalOutflowXof || 0,
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur chargement mouvements.');
    } finally {
      setLoadingMoreTreasury(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!didMountPayrollEffect.current) {
      didMountPayrollEffect.current = true;
      return;
    }
    void loadPayrollOnly(payrollMonth);
  }, [loadPayrollOnly, payrollMonth]);

  const activeMeta = MANAGEMENT_SECTIONS.find((s) => s.id === activeSection) || MANAGEMENT_SECTIONS[0];
  const isPeriodScoped = PERIOD_SCOPED_SECTIONS.has(activeSection);
  const activeLabel = t(`uiMenus.management.sections.${activeMeta.id}.label`);
  const activeShortDesc = t(`uiMenus.management.sections.${activeMeta.id}.shortDesc`);

  return (
    <RestaurantLayout
      title={`${t('uiMenus.management.titlePrefix')} · ${activeLabel}`}
      onRealtimeEvent={() => void loadAll()}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('uiMenus.management.syncBtn')}</span>
          </button>
        </div>
      }
    >
      <ManagementFinanceSwitchBar active="management" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 12-Section Persistent Navigation Rail */}
        <aside
          aria-label={t('uiMenus.management.railAria')}
          className="lg:col-span-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-2.5 lg:sticky lg:top-4 space-y-1"
        >
          <div className="px-2.5 py-2 border-b border-[var(--rm-border-subtle)] mb-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
              {t('uiMenus.management.railHeader')}
            </p>
          </div>
          <nav className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
            {MANAGEMENT_SECTIONS.map((sec) => {
              const Icon = SECTION_ICON[sec.id];
              const isActive = activeSection === sec.id;
              const badgeCount =
                sec.id === 'controls' && overview && overview.anomaliesCount > 0
                  ? overview.anomaliesCount
                  : null;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`mgmt-nav-${sec.id}`}
                  onClick={() => setActiveSection(sec.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left text-xs font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:bg-[var(--rm-surface-hover)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {t(`uiMenus.management.sections.${sec.id}.label`)}
                    </span>
                  </span>
                  {badgeCount !== null && (
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#D93F31]/15 text-[#D93F31]'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Module Workspace */}
        <div className="lg:col-span-9 space-y-5 min-w-0">
          {/* Header + Period Filter Bar (shown on period-scoped modules) */}
          <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[var(--rm-ink)]">{activeLabel}</h1>
              <p className="text-xs text-[var(--rm-ink-muted)]">{activeShortDesc}</p>
            </div>
            {isPeriodScoped && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                {(
                  [
                    { id: 'ALL', label: t('uiMenus.management.periods.all') },
                    { id: 'TODAY', label: t('uiMenus.management.periods.today') },
                    { id: '7D', label: t('uiMenus.management.periods.d7') },
                    { id: '30D', label: t('uiMenus.management.periods.d30') },
                    { id: 'MONTH', label: t('uiMenus.management.periods.month') },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyDatePreset(preset.id)}
                    className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                      activeDatePreset === preset.id
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                        : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                <input
                  type="date"
                  aria-label={t('uiMenus.management.periods.startDate')}
                  value={startDate}
                  onChange={(e) => {
                    setActiveDatePreset('CUSTOM');
                    setStartDate(e.target.value);
                  }}
                  className="px-2 py-1 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                />
                <input
                  type="date"
                  aria-label={t('uiMenus.management.periods.endDate')}
                  value={endDate}
                  onChange={(e) => {
                    setActiveDatePreset('CUSTOM');
                    setEndDate(e.target.value);
                  }}
                  className="px-2 py-1 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                />
              </div>
            )}
          </div>

          {loadError && !overview && loading ? (
            <LoadErrorBanner message={loadError} onRetry={() => void loadAll()} />
          ) : loading && !overview ? (
            <div className="space-y-4">
              <CardsGridSkeleton cards={4} />
              <TableSkeleton rows={5} columns={5} />
            </div>
          ) : (
            <>
              {loadError && <LoadErrorBanner message={loadError} onRetry={() => void loadAll()} />}

              {activeSection === 'dashboard' && overview && (
                <ManagementDashboardSection
                  overview={overview}
                  onNavigate={setActiveSection}
                />
              )}

              {activeSection === 'treasury' && (
                <ManagementTreasurySection
                  accounts={treasuryAccounts}
                  movements={treasuryMovements}
                  pagination={treasuryPagination}
                  summaryTotals={treasurySummary}
                  loadingMore={loadingMoreTreasury}
                  onLoadMore={() => void handleLoadMoreTreasury()}
                  canWriteFinance={canWriteFinance}
                  onReload={() => void loadAll()}
                />
              )}

              {activeSection === 'register' && (
                <div className="space-y-6" data-testid="mgmt-section-register">
                  <FinanceZReportsTab registerState={registerState} />
                  <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5">
                    <RevenueCalendar />
                  </div>
                </div>
              )}

              {activeSection === 'expenses' && financeData && (
                <ManagementExpensesSection
                  expenses={financeData.expenses}
                  accounts={treasuryAccounts}
                  suppliers={suppliersData.suppliers}
                  canWriteFinance={canWriteFinance}
                  onReload={() => void loadAll()}
                />
              )}

              {activeSection === 'suppliers' && (
                <ManagementSuppliersSection
                  suppliers={suppliersData.suppliers}
                  supplierPayments={suppliersData.supplierPayments}
                  unpaidPurchaseOrders={suppliersData.unpaidPurchaseOrders}
                  totalPayablesXof={suppliersData.totalPayablesXof}
                  accounts={treasuryAccounts}
                  canWriteFinance={canWriteFinance}
                  canWriteStocks={canWriteStocks}
                  onReload={() => void loadAll()}
                  onNavigate={setActiveSection}
                />
              )}

              {activeSection === 'stocks' && (
                <div data-testid="mgmt-section-stocks">
                  <StocksPage embedded />
                </div>
              )}

              {activeSection === 'payroll' && (
                <ManagementPayrollSection
                  periodMonth={payrollMonth}
                  onChangePeriodMonth={setPayrollMonth}
                  entries={payrollData.entries}
                  staffCompensation={payrollData.staffCompensation}
                  accounts={treasuryAccounts}
                  canManageStaff={canManageStaff}
                  canWriteFinance={canWriteFinance}
                  onReload={() => void loadAll()}
                />
              )}

              {activeSection === 'customers' && (
                <ManagementCustomersCreditsSection
                  customers={creditsData.customers}
                  transactions={creditsData.transactions}
                  totalReceivablesXof={creditsData.totalReceivablesXof}
                  accounts={treasuryAccounts}
                  canWriteFinance={canWriteFinance}
                  onReload={() => void loadAll()}
                />
              )}

              {activeSection === 'accounting' && overview && (
                <ManagementAccountingProfitabilitySection
                  profitability={overview.profitability}
                  canWriteFinance={canWriteFinance}
                  startDate={startDate}
                  endDate={endDate}
                />
              )}

              {activeSection === 'reports' && overview && (
                <ManagementReportsSection
                  profitability={overview.profitability}
                  byMethod={financeData?.byMethod || []}
                  startDate={startDate}
                  endDate={endDate}
                  canExportReports={canExportReports}
                />
              )}

              {activeSection === 'controls' && overview && (
                <ManagementControlsSection
                  anomalies={overview.anomalies}
                  onNavigate={setActiveSection}
                  onRefresh={() => void loadAll()}
                />
              )}

              {activeSection === 'settings' && financialSettings && (
                <ManagementFinancialSettingsSection
                  settings={financialSettings}
                  canWriteFinance={canWriteFinance}
                  onUpdated={(next) => setFinancialSettings(next)}
                />
              )}
            </>
          )}
        </div>
      </div>
    </RestaurantLayout>
  );
}
