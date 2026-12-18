import type { Knex } from 'knex';
import type { Permission, Role } from '../../types/index.ts';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';
import { AnalyticsReportsRepository } from './restaurant/analyticsReportsRepository.ts';
import { MenuStocksRepository } from './restaurant/menuStocksRepository.ts';
import { OrdersPaymentsRepository } from './restaurant/ordersPaymentsRepository.ts';
import { SettingsBillingRepository } from './restaurant/settingsBillingRepository.ts';
import { StaffCrmReservationsRepository } from './restaurant/staffCrmReservationsRepository.ts';
import { SuppliersAlertsRepository } from './restaurant/suppliersAlertsRepository.ts';
import { TablesQrSpacesRepository } from './restaurant/tablesQrSpacesRepository.ts';

export class RestaurantRepository extends BaseRepository {
  readonly tablesQr = new TablesQrSpacesRepository();
  readonly suppliersAlerts = new SuppliersAlertsRepository();
  readonly menuStocks = new MenuStocksRepository(this.suppliersAlerts);
  readonly ordersPayments = new OrdersPaymentsRepository(this.tablesQr);
  readonly staffCrm = new StaffCrmReservationsRepository(this.tablesQr);
  readonly settingsBilling = new SettingsBillingRepository();
  readonly analytics = new AnalyticsReportsRepository();

  constructor() {
    super({ tableName: 'restaurants', tenantColumn: 'restaurant_id' });
  }

  // ── Analytics, Finance Summary, Expenses & Paginated Reports ──────────────
  getDashboardMetrics(rid: string, trx?: Knex | Knex.Transaction) {
    return this.analytics.getDashboardMetrics(rid, trx);
  }
  findFinanceSummary(rid: string, startDate?: string, endDate?: string, trx?: Knex | Knex.Transaction) {
    return this.analytics.findFinanceSummary(rid, startDate, endDate, trx);
  }
  findExpenseById(expenseId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.analytics.findExpenseById(expenseId, rid, trx);
  }
  createExpense(params: Parameters<AnalyticsReportsRepository['createExpense']>[0], trx?: Knex | Knex.Transaction) {
    return this.analytics.createExpense(params, trx);
  }
  updateExpense(expenseId: string, rid: string, updates: Parameters<AnalyticsReportsRepository['updateExpense']>[2], trx?: Knex | Knex.Transaction) {
    return this.analytics.updateExpense(expenseId, rid, updates, trx);
  }
  deleteExpense(expenseId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.analytics.deleteExpense(expenseId, rid, trx);
  }
  findOrdersForCsvExport(rid: string, startDate?: string, endDate?: string, trx?: Knex | Knex.Transaction) {
    return this.analytics.findOrdersForCsvExport(rid, startDate, endDate, trx);
  }
  findOrdersWithItemsPaginated(rid: string, filters: Parameters<AnalyticsReportsRepository['findOrdersWithItemsPaginated']>[1] = {}, trx?: Knex | Knex.Transaction) {
    return this.analytics.findOrdersWithItemsPaginated(rid, filters, trx);
  }
  findPaymentsPaginated(rid: string, filters: Parameters<AnalyticsReportsRepository['findPaymentsPaginated']>[1] = {}, trx?: Knex | Knex.Transaction) {
    return this.analytics.findPaymentsPaginated(rid, filters, trx);
  }
  findAuditLogsPaginated(rid: string, filters: Parameters<AnalyticsReportsRepository['findAuditLogsPaginated']>[1] = {}, trx?: Knex | Knex.Transaction) {
    return this.analytics.findAuditLogsPaginated(rid, filters, trx);
  }

  // ── Menu Categories, Menu Items, Recipes & Commercial Stock ───────────────
  findMenuCategories(rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findMenuCategories(rid, trx);
  }
  findMenuItems(rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findMenuItems(rid, trx);
  }
  countCategories(rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.countCategories(rid, trx);
  }
  createCategory(rid: string, name: string, station: string, sortOrder: number, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.createCategory(rid, name, station, sortOrder, trx);
  }
  findCategory(categoryId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findCategory(categoryId, rid, trx);
  }
  updateCategory(categoryId: string, rid: string, updates: Parameters<MenuStocksRepository['updateCategory']>[2], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.updateCategory(categoryId, rid, updates, trx);
  }
  countItemsInCategory(categoryId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.countItemsInCategory(categoryId, rid, trx);
  }
  deleteCategory(categoryId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.deleteCategory(categoryId, rid, trx);
  }
  createMenuItem(params: Parameters<MenuStocksRepository['createMenuItem']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.createMenuItem(params, trx);
  }
  findMenuItemById(itemId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findMenuItemById(itemId, rid, trx);
  }
  countOrderReferencesForMenuItem(itemId: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.countOrderReferencesForMenuItem(itemId, trx);
  }
  deleteMenuItem(itemId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.deleteMenuItem(itemId, rid, trx);
  }
  updateMenuItem(itemId: string, rid: string, updates: Parameters<MenuStocksRepository['updateMenuItem']>[2], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.updateMenuItem(itemId, rid, updates, trx);
  }
  findMenuItemStockAdjustments(rid: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findMenuItemStockAdjustments(rid, trx);
  }
  insertMenuItemStockAdjustment(params: Parameters<MenuStocksRepository['insertMenuItemStockAdjustment']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.insertMenuItemStockAdjustment(params, trx);
  }
  createProductStockForMenuItem(params: Parameters<MenuStocksRepository['createProductStockForMenuItem']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.createProductStockForMenuItem(params, trx);
  }
  upsertOrIncrementProductStockForMenuItem(params: Parameters<MenuStocksRepository['upsertOrIncrementProductStockForMenuItem']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.upsertOrIncrementProductStockForMenuItem(params, trx);
  }
  syncProductStockMetadata(stockId: string, rid: string, updates: Parameters<MenuStocksRepository['syncProductStockMetadata']>[2], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.syncProductStockMetadata(stockId, rid, updates, trx);
  }
  adjustMenuItemCommercialStock(params: Parameters<MenuStocksRepository['adjustMenuItemCommercialStock']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.adjustMenuItemCommercialStock(params, trx);
  }
  findMenuRecipes(rid: string, menuItemId?: string, trx?: Knex | Knex.Transaction) {
    return this.menuStocks.findMenuRecipes(rid, menuItemId, trx);
  }
  replaceMenuItemRecipe(rid: string, menuItemId: string, lines: Parameters<MenuStocksRepository['replaceMenuItemRecipe']>[2], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.replaceMenuItemRecipe(rid, menuItemId, lines, trx);
  }
  deductStocksForOrderItems(params: Parameters<MenuStocksRepository['deductStocksForOrderItems']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.deductStocksForOrderItems(params, trx);
  }
  deductSellableMenuStocks(params: Parameters<MenuStocksRepository['deductSellableMenuStocks']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.deductSellableMenuStocks(params, trx);
  }
  restoreStocksForCancelledOrder(params: Parameters<MenuStocksRepository['restoreStocksForCancelledOrder']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.restoreStocksForCancelledOrder(params, trx);
  }
  restoreSellableMenuStocksForCancelledOrder(params: Parameters<MenuStocksRepository['restoreSellableMenuStocksForCancelledOrder']>[0], trx?: Knex | Knex.Transaction) {
    return this.menuStocks.restoreSellableMenuStocksForCancelledOrder(params, trx);
  }

  // ── Orders, Sequences, Prep, Payments, Refunds & Receipts ─────────────────
  findOrdersWithItems(rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findOrdersWithItems(rid, trx);
  }
  findOrderByIdempotencyKey(rid: string, key: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findOrderByIdempotencyKey(rid, key, trx);
  }
  findRestaurantTaxAndMode(rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findRestaurantTaxAndMode(rid, trx);
  }
  countOrders(rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.countOrders(rid, trx);
  }
  allocateNextSequence(rid: string, kind: 'order' | 'b2b' | 'z' | 'purchaseOrder' | 'fne' | 'acc', trx: Knex | Knex.Transaction) {
    return this.ordersPayments.allocateNextSequence(rid, kind, trx);
  }
  findMenuItemWithStation(menuItemId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findMenuItemWithStation(menuItemId, rid, trx);
  }
  insertPosOrder(params: Parameters<OrdersPaymentsRepository['insertPosOrder']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.insertPosOrder(params, trx);
  }
  findOrderForUpdate(orderId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findOrderForUpdate(orderId, rid, trx);
  }
  findOrderItemsForPrep(orderId: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findOrderItemsForPrep(orderId, trx);
  }
  updateOrderItemsPrepStatusByIds(orderId: string, itemIds: string[], prepStatus: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.updateOrderItemsPrepStatusByIds(orderId, itemIds, prepStatus, trx);
  }
  updateOrderStatusOnly(orderId: string, rid: string, status: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.updateOrderStatusOnly(orderId, rid, status, trx);
  }
  updateOrderAndPrepStatus(orderId: string, rid: string, status: string, tableId: string | null, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.updateOrderAndPrepStatus(orderId, rid, status, tableId, trx);
  }
  findPayments(rid: string, startDate?: string, endDate?: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findPayments(rid, startDate, endDate, trx);
  }
  hasPendingOrderPayments(orderId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.hasPendingOrderPayments(orderId, rid, trx);
  }
  findPaymentByIdempotencyKey(rid: string, key: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findPaymentByIdempotencyKey(rid, key, trx);
  }
  findPaymentsByIdempotencyKeyGroup(rid: string, key: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findPaymentsByIdempotencyKeyGroup(rid, key, trx);
  }
  insertPaymentAndSettleOrder(params: Parameters<OrdersPaymentsRepository['insertPaymentAndSettleOrder']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.insertPaymentAndSettleOrder(params, trx);
  }
  findPaymentRefundByIdempotencyKey(rid: string, paymentId: string, idempotencyKey: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findPaymentRefundByIdempotencyKey(rid, paymentId, idempotencyKey, trx);
  }
  findPaymentForRefund(paymentId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findPaymentForRefund(paymentId, rid, trx);
  }
  markPaymentRefunded(params: Parameters<OrdersPaymentsRepository['markPaymentRefunded']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.markPaymentRefunded(params, trx);
  }
  findOrderForReceipt(orderId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.ordersPayments.findOrderForReceipt(orderId, rid, trx);
  }

  // ── Tables, QR Codes & Spaces ─────────────────────────────────────────────
  findTableById(tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findTableById(tableId, rid, trx);
  }
  findTablesForUpdate(tableIds: string[], rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findTablesForUpdate(tableIds, rid, trx);
  }
  releaseTableIfIdle(tableId: string | null | undefined, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.releaseTableIfIdle(tableId, rid, trx);
  }
  findTablesWithQrAndActiveOrder(rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findTablesWithQrAndActiveOrder(rid, trx);
  }
  findUnassignedQrCodes(rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findUnassignedQrCodes(rid, trx);
  }
  createUnassignedQrCode(rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.createUnassignedQrCode(rid, trx);
  }
  assignQrCodeToTable(qrId: string, tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.assignQrCodeToTable(qrId, tableId, rid, trx);
  }
  findSpaces(rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findSpaces(rid, trx);
  }
  findSpaceById(spaceId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findSpaceById(spaceId, rid, trx);
  }
  findSpaceByName(rid: string, name: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findSpaceByName(rid, name, trx);
  }
  createSpace(params: Parameters<TablesQrSpacesRepository['createSpace']>[0], trx?: Knex | Knex.Transaction) {
    return this.tablesQr.createSpace(params, trx);
  }
  updateSpace(spaceId: string, rid: string, updates: Parameters<TablesQrSpacesRepository['updateSpace']>[2], trx?: Knex | Knex.Transaction) {
    return this.tablesQr.updateSpace(spaceId, rid, updates, trx);
  }
  countTablesInSpace(spaceId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.countTablesInSpace(spaceId, rid, trx);
  }
  deleteSpace(spaceId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.deleteSpace(spaceId, rid, trx);
  }
  createTableWithQr(
    rid: string,
    zone: string,
    label: string,
    capacity: number,
    posX?: number,
    posY?: number,
    shape: 'ROUND' | 'RECT' | 'SQUARE' = 'ROUND',
    assignedWaiterUserId?: string | null,
    assignedWaiterName?: string,
    trx?: Knex | Knex.Transaction,
    spaceId?: string | null,
  ) {
    return this.tablesQr.createTableWithQr(
      rid,
      zone,
      label,
      capacity,
      posX,
      posY,
      shape,
      assignedWaiterUserId,
      assignedWaiterName,
      trx,
      spaceId,
    );
  }
  updateTable(tableId: string, rid: string, updates: Parameters<TablesQrSpacesRepository['updateTable']>[2], trx?: Knex | Knex.Transaction) {
    return this.tablesQr.updateTable(tableId, rid, updates, trx);
  }
  findActiveOrdersForTable(tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.findActiveOrdersForTable(tableId, rid, trx);
  }
  deleteTable(tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.deleteTable(tableId, rid, trx);
  }
  transferTableOrders(rid: string, sourceTableId: string, targetTableId: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.transferTableOrders(rid, sourceTableId, targetTableId, trx);
  }
  mergeTablesOrders(
    rid: string,
    sourceTableId: string,
    targetTableId: string,
    sourceOrders: Parameters<TablesQrSpacesRepository['mergeTablesOrders']>[3],
    targetActiveOrderId: string | null,
    trx?: Knex | Knex.Transaction,
  ) {
    return this.tablesQr.mergeTablesOrders(rid, sourceTableId, targetTableId, sourceOrders, targetActiveOrderId, trx);
  }
  updateTableStatus(tableId: string, rid: string, status: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.updateTableStatus(tableId, rid, status, trx);
  }
  regenerateTableQr(tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.tablesQr.regenerateTableQr(tableId, rid, trx);
  }

  // ── Stocks, Purchase Orders, Alert Settings & Notifications ───────────────
  findStocksAndMovements(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findStocksAndMovements(rid, trx);
  }
  createStockItem(params: Parameters<SuppliersAlertsRepository['createStockItem']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.createStockItem(params, trx);
  }
  getRestaurantStockOutPolicy(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.getRestaurantStockOutPolicy(rid, trx);
  }
  findStocksForUpdate(stockIds: string[], rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findStocksForUpdate(stockIds, rid, trx);
  }
  findStockById(stockId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findStockById(stockId, rid, trx);
  }
  findLinkedControlledStockForBulk(bulkStockId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findLinkedControlledStockForBulk(bulkStockId, rid, trx);
  }
  updateStockItem(stockId: string, rid: string, updates: Parameters<SuppliersAlertsRepository['updateStockItem']>[2], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.updateStockItem(stockId, rid, updates, trx);
  }
  countRecipeReferencesForStock(stockId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.countRecipeReferencesForStock(stockId, rid, trx);
  }
  countStockDependencies(stockId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.countStockDependencies(stockId, rid, trx);
  }
  deleteStockItem(stockId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.deleteStockItem(stockId, rid, trx);
  }
  listRawStockCategories(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.listRawStockCategories(rid, trx);
  }
  ensureRawStockCategory(rid: string, rawName: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.ensureRawStockCategory(rid, rawName, trx);
  }
  deleteRawStockCategory(categoryId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.deleteRawStockCategory(categoryId, rid, trx);
  }
  findCriticalStocks(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findCriticalStocks(rid, trx);
  }
  findPurchaseOrders(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findPurchaseOrders(rid, trx);
  }
  countPurchaseOrders(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.countPurchaseOrders(rid, trx);
  }
  insertPurchaseOrder(params: Parameters<SuppliersAlertsRepository['insertPurchaseOrder']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.insertPurchaseOrder(params, trx);
  }
  findPurchaseOrderById(poId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findPurchaseOrderById(poId, rid, trx);
  }
  updatePurchaseOrderStatus(poId: string, rid: string, status: string, receivedAt?: string | null, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.updatePurchaseOrderStatus(poId, rid, status, receivedAt, trx);
  }
  applyStockMovement(params: Parameters<SuppliersAlertsRepository['applyStockMovement']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.applyStockMovement(params, trx);
  }
  createPurchaseOrderExpenseIfMissing(params: Parameters<SuppliersAlertsRepository['createPurchaseOrderExpenseIfMissing']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.createPurchaseOrderExpenseIfMissing(params, trx);
  }
  findRestaurantNameById(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findRestaurantNameById(rid, trx);
  }
  findStockAlertSettings(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findStockAlertSettings(rid, trx);
  }
  upsertStockAlertSettings(params: Parameters<SuppliersAlertsRepository['upsertStockAlertSettings']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.upsertStockAlertSettings(params, trx);
  }
  findManagerEmailsForRestaurant(rid: string, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findManagerEmailsForRestaurant(rid, trx);
  }
  createNotification(params: Parameters<SuppliersAlertsRepository['createNotification']>[0], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.createNotification(params, trx);
  }
  updateNotificationEmailStatus(notificationId: string, emailDispatched: boolean, emailStatus: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED', trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.updateNotificationEmailStatus(notificationId, emailDispatched, emailStatus, trx);
  }
  findNotificationOrderDetailsMap(rid: string, orderIds: string[], trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findNotificationOrderDetailsMap(rid, orderIds, trx);
  }
  findNotificationsForRestaurant(rid: string, limit = 40, viewer?: { userId: string; role: string }, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findNotificationsForRestaurant(rid, limit, viewer, trx);
  }
  markNotificationsRead(rid: string, notificationId?: string, viewer?: { userId: string; role: string; allowStockAlertDismiss?: boolean }, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.markNotificationsRead(rid, notificationId, viewer, trx);
  }
  findRecentStockAlerts(rid: string, limit = 15, trx?: Knex | Knex.Transaction) {
    return this.suppliersAlerts.findRecentStockAlerts(rid, limit, trx);
  }

  // ── Staff, PINs, CRM Customers & Reservations ─────────────────────────────
  findStaffMembers(rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findStaffMembers(rid, trx);
  }
  findPinDirectory(rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findPinDirectory(rid, trx);
  }
  findPosPinOperators(rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findPosPinOperators(rid, trx);
  }
  findUserByEmail(email: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findUserByEmail(email, trx);
  }
  findUserByUsername(username: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findUserByUsername(username, trx);
  }
  createStaffUserAndMember(params: Parameters<StaffCrmReservationsRepository['createStaffUserAndMember']>[0], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.createStaffUserAndMember(params, trx);
  }
  findMemberById(memberId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findMemberById(memberId, rid, trx);
  }
  updateStaffMember(memberId: string, rid: string, userId: string, updates: Parameters<StaffCrmReservationsRepository['updateStaffMember']>[3], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.updateStaffMember(memberId, rid, userId, updates, trx);
  }
  deleteStaffMember(memberId: string, rid: string, userId: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.deleteStaffMember(memberId, rid, userId, trx);
  }
  findCustomers(rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findCustomers(rid, trx);
  }
  findCustomerById(customerId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findCustomerById(customerId, rid, trx);
  }
  createCustomer(params: Parameters<StaffCrmReservationsRepository['createCustomer']>[0], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.createCustomer(params, trx);
  }
  updateCustomer(customerId: string, rid: string, updates: Parameters<StaffCrmReservationsRepository['updateCustomer']>[2], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.updateCustomer(customerId, rid, updates, trx);
  }
  deleteCustomer(customerId: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.deleteCustomer(customerId, rid, trx);
  }
  findReservations(rid: string, filters?: { date?: string; status?: string }, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findReservations(rid, filters, trx);
  }
  assertTableReservationSlotAvailable(params: Parameters<StaffCrmReservationsRepository['assertTableReservationSlotAvailable']>[0], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.assertTableReservationSlotAvailable(params, trx);
  }
  createReservation(params: Parameters<StaffCrmReservationsRepository['createReservation']>[0], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.createReservation(params, trx);
  }
  findReservationById(id: string, rid: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.findReservationById(id, rid, trx);
  }
  updateReservationStatus(id: string, rid: string, status: string, trx?: Knex | Knex.Transaction) {
    return this.staffCrm.updateReservationStatus(id, rid, status, trx);
  }
  updateReservation(id: string, rid: string, updates: Parameters<StaffCrmReservationsRepository['updateReservation']>[2], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.updateReservation(id, rid, updates, trx);
  }
  updateReservationWhatsappDispatch(id: string, rid: string, updates: Parameters<StaffCrmReservationsRepository['updateReservationWhatsappDispatch']>[2], trx?: Knex | Knex.Transaction) {
    return this.staffCrm.updateReservationWhatsappDispatch(id, rid, updates, trx);
  }

  // ── Settings, SaaS Billing, WhatsApp Logs & Support Tickets ───────────────
  findRestaurantSettings(rid: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findRestaurantSettings(rid, trx);
  }
  findSubscriptionPortal(rid: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findSubscriptionPortal(rid, trx);
  }
  findPlanById(planId: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findPlanById(planId, trx);
  }
  findCurrentSubscriptionRow(rid: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findCurrentSubscriptionRow(rid, trx);
  }
  updateSubscriptionAutoRenew(rid: string, autoRenew: boolean, preferredPaymentMethod?: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.updateSubscriptionAutoRenew(rid, autoRenew, preferredPaymentMethod, trx);
  }
  createPendingSubscriptionInvoice(params: Parameters<SettingsBillingRepository['createPendingSubscriptionInvoice']>[0], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.createPendingSubscriptionInvoice(params, trx);
  }
  findSubscriptionInvoiceByIdOrToken(params: Parameters<SettingsBillingRepository['findSubscriptionInvoiceByIdOrToken']>[0], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findSubscriptionInvoiceByIdOrToken(params, trx);
  }
  markPendingSubscriptionInvoiceTerminalStatus(invoiceId: string, status: 'CANCELLED' | 'FAILED', trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.markPendingSubscriptionInvoiceTerminalStatus(invoiceId, status, trx);
  }
  completePendingSubscriptionInvoice(params: Parameters<SettingsBillingRepository['completePendingSubscriptionInvoice']>[0], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.completePendingSubscriptionInvoice(params, trx);
  }
  activateRestaurantSubscriptionCheckout(params: Parameters<SettingsBillingRepository['activateRestaurantSubscriptionCheckout']>[0], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.activateRestaurantSubscriptionCheckout(params, trx);
  }
  findWhatsappLogs(rid: string, limit = 30, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findWhatsappLogs(rid, limit, trx);
  }
  updateRestaurantSettings(rid: string, params: Parameters<SettingsBillingRepository['updateRestaurantSettings']>[1], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.updateRestaurantSettings(rid, params, trx);
  }
  findTicketsForRestaurant(rid: string, trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.findTicketsForRestaurant(rid, trx);
  }
  createSupportTicket(params: Parameters<SettingsBillingRepository['createSupportTicket']>[0], trx?: Knex | Knex.Transaction) {
    return this.settingsBilling.createSupportTicket(params, trx);
  }
}

export const restaurantRepository = createScopedRepositoryProxy(
  new RestaurantRepository(),
);
