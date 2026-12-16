import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { haveResetKeysChanged } from '../components/ErrorBoundary.tsx';
import { SKELETON_PRESET_DEFAULTS } from '../components/LoadingSkeletons.tsx';

test('1. ErrorBoundary resetKeys comparison detects route changes accurately', () => {
  assert.equal(haveResetKeysChanged(undefined, undefined), false);
  assert.equal(haveResetKeysChanged(['/app/orders'], ['/app/orders']), false);
  assert.equal(haveResetKeysChanged(['/app/orders'], ['/app/kitchen']), true);
  assert.equal(haveResetKeysChanged(['/app'], ['/app', 'tab2']), true);
  assert.equal(haveResetKeysChanged(undefined, ['/app']), true);
});

test('2. LoadingSkeletons exposes global preset defaults matching data-rich pages', () => {
  assert.equal(SKELETON_PRESET_DEFAULTS.tableRows >= 5, true);
  assert.equal(SKELETON_PRESET_DEFAULTS.kdsColumns, 3);
  assert.equal(SKELETON_PRESET_DEFAULTS.dashboardSummaryCards, 3);
});

test('3. App.tsx wraps application & routes in ErrorBoundary and RouteErrorBoundary', () => {
  const appPath = path.resolve(process.cwd(), 'src/App.tsx');
  const appSrc = fs.readFileSync(appPath, 'utf8');
  assert.equal(appSrc.includes('<ErrorBoundary>'), true);
  assert.equal(appSrc.includes('<RouteErrorBoundary>'), true);
  assert.equal(appSrc.includes('</RouteErrorBoundary>'), true);
  assert.equal(appSrc.includes('</ErrorBoundary>'), true);
});

test('4. Data-rich pages integrate global loading skeletons on initial fetch', () => {
  const files = [
    {
      rel: 'src/restaurant/orders/OrdersPage.tsx',
      token: 'TableSkeleton',
    },
    {
      rel: 'src/restaurant/kitchen/KitchenKdsPage.tsx',
      token: 'KdsBoardSkeleton',
    },
    {
      rel: 'src/restaurant/dashboard/OwnerDashboardPage.tsx',
      token: 'DashboardSkeleton',
    },
    {
      rel: 'src/restaurant/stocks/StocksPage.tsx',
      token: 'TableSkeleton',
    },
    {
      rel: 'src/restaurant/finance/FinanceReportsPage.tsx',
      token: 'CardsGridSkeleton',
    },
  ];

  for (const item of files) {
    const content = fs.readFileSync(path.resolve(process.cwd(), item.rel), 'utf8');
    assert.equal(
      content.includes(item.token),
      true,
      `Expected ${item.token} in ${item.rel}`,
    );
  }
});

test('5. Restaurant & SuperAdmin data pages display LoadErrorBanner on load failure and avoid silent catches', () => {
  const errorBannerPages = [
    'src/restaurant/orders/OrdersPage.tsx',
    'src/restaurant/kitchen/KitchenKdsPage.tsx',
    'src/restaurant/dashboard/OwnerDashboardPage.tsx',
    'src/restaurant/stocks/StocksPage.tsx',
    'src/restaurant/finance/FinanceReportsPage.tsx',
    'src/restaurant/menu/MenuCatalogPage.tsx',
    'src/restaurant/staff/StaffPage.tsx',
    'src/restaurant/floor/FloorTablesPage.tsx',
    'src/restaurant/customers/CustomersPage.tsx',
    'src/restaurant/customers/ReviewsPage.tsx',
    'src/restaurant/reservations/ReservationsPage.tsx',
    'src/restaurant/subscription/SubscriptionPage.tsx',
    'src/restaurant/settings/SettingsPage.tsx',
    'src/restaurant/mobile/WaiterMobilePage.tsx',
    'src/restaurant/mobile/KitchenTabletPage.tsx',
    'src/superadmin/users/PlatformUsersPage.tsx',
    'src/superadmin/support/SupportAdminPage.tsx',
    'src/superadmin/settings/PlatformSettingsPage.tsx',
    'src/superadmin/billing/PlatformBillingPage.tsx',
    'src/superadmin/audit/AuditLogPage.tsx',
    'src/superadmin/observability/ObservabilityPage.tsx',
    'src/superadmin/subscriptions/PlansSubscriptionsPage.tsx',
  ];

  for (const rel of errorBannerPages) {
    const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.equal(
      content.includes('LoadErrorBanner'),
      true,
      `Expected LoadErrorBanner in ${rel}`,
    );
    assert.equal(
      /\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(content),
      false,
      `Unexpected silent .catch(() => {}) in ${rel}`,
    );
  }

  const bannerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LoadErrorBanner.tsx'),
    'utf8',
  );
  assert.equal(bannerSrc.includes('role="alert"'), true);
  assert.equal(bannerSrc.includes('onRetry'), true);
});

