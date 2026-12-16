import test from 'node:test';
import assert from 'node:assert/strict';
import { DASHBOARD_WIDGET_REGISTRY } from '../restaurant/dashboard/widgets/widgetRegistry.ts';

test('financial dashboard widgets require finance access', () => {
  const financialWidgets = [
    'daily-revenue',
    'kpi-overview',
    'realtime-finance',
    'sales-chart',
    'financial-summary',
    'top-items',
  ];

  for (const id of financialWidgets) {
    const widget = DASHBOARD_WIDGET_REGISTRY.find((item) => item.id === id);
    assert.ok(widget, `Missing dashboard widget: ${id}`);
    assert.equal(widget.requiresFinance, true, `${id} must require finance:read`);
  }
});

test('stock and audit dashboard widgets require their respective permissions', () => {
  const stockWidget = DASHBOARD_WIDGET_REGISTRY.find((item) => item.id === 'stock-alerts');
  const auditWidget = DASHBOARD_WIDGET_REGISTRY.find((item) => item.id === 'staff-activity');
  assert.equal(stockWidget?.requiresStocks, true);
  assert.equal(auditWidget?.requiresAudit, true);
});

test('operational dashboard widgets remain available without finance access', () => {
  const operationalWidgets = ['quick-actions', 'active-orders', 'recent-orders', 'service-reviews'];

  for (const id of operationalWidgets) {
    const widget = DASHBOARD_WIDGET_REGISTRY.find((item) => item.id === id);
    assert.ok(widget, `Missing dashboard widget: ${id}`);
    assert.notEqual(widget.requiresFinance, true, `${id} should remain operational`);
  }
});
