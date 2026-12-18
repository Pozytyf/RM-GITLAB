import { type AuthContext } from '../auth.ts';
import {
  RestaurantRepository,
  restaurantRepository,
} from '../repositories/restaurantRepository.ts';
import { BaseService } from './BaseService.ts';
import * as menuCatalog from './restaurant/menuCatalogService.ts';
import * as ordersPos from './restaurant/ordersPosService.ts';
import * as tables from './restaurant/tablesService.ts';
import * as stocks from './restaurant/stocksService.ts';
import * as stockControlSessions from './restaurant/stockControlSessionsService.ts';
import * as staffCrm from './restaurant/staffCrmService.ts';
import * as finance from './restaurant/financeService.ts';
import * as fne from './restaurant/fneService.ts';
import * as accounting from './restaurant/accountingService.ts';
import * as accountingArchives from './restaurant/accountingArchiveService.ts';
import * as settingsSubscription from './restaurant/settingsSubscriptionService.ts';
import * as management from './restaurant/managementService.ts';
import { runRestaurantDiagnostic } from './diagnosticsService.ts';
import { runIntegrityTestSuite } from './integrityTestService.ts';

export class RestaurantService extends BaseService<RestaurantRepository> {
  constructor(repo = restaurantRepository) {
    super(repo);
  }

  async getDashboard(auth: AuthContext) {
    const rid = auth.restaurantId!;
    this.ensureTenantId(rid);
    const {
      revenueRow,
      pendingRow,
      tablesStats,
      revenueSeries,
      topItems,
      lowStocks,
      paymentBreakdown,
      recentOrders,
      staffActivity,
      expensesRow,
      collectedRow,
      reviewStatsRow,
      recentReviews,
    } = await restaurantRepository.getDashboardMetrics(rid);

    const canReadFinance =
      auth.permissions.includes('finance:read') ||
      auth.permissions.includes('superadmin:all');
    const canReadStocks =
      auth.permissions.includes('stocks:read') ||
      auth.permissions.includes('superadmin:all');
    const canReadAudit =
      auth.permissions.includes('audit:read') ||
      auth.permissions.includes('superadmin:all');

    return {
      kpis: {
        totalRevenueXof: canReadFinance ? Number(revenueRow.total_revenue) : 0,
        collectedXof: canReadFinance ? Number(collectedRow.total_paid) : 0,
        expensesXof: canReadFinance ? Number(expensesRow.total_expenses) : 0,
        ordersCount: Number(revenueRow.orders_count),
        avgBasketXof: canReadFinance ? Math.round(Number(revenueRow.avg_basket)) : 0,
        pendingOrdersCount: Number(pendingRow.c),
        tablesTotal: Number(tablesStats.total),
        tablesOccupied: Number(tablesStats.occupied || 0),
        tablesReserved: Number(tablesStats.reserved || 0),
      },
      revenueSeries: canReadFinance ? revenueSeries : [],
      topItems: canReadFinance ? topItems : [],
      lowStocks: canReadStocks ? lowStocks : [],
      paymentBreakdown: canReadFinance ? paymentBreakdown : [],
      recentOrders,
      staffActivity: canReadAudit ? staffActivity : [],
      reviewSummary: {
        total: Number(reviewStatsRow?.total || 0),
        avgRating: Number(reviewStatsRow?.avg_rating || 0),
        avgServiceRating: Number(reviewStatsRow?.avg_service_rating || 0),
        avgFoodRating: Number(reviewStatsRow?.avg_food_rating || 0),
        avgSpeedRating: Number(reviewStatsRow?.avg_speed_rating || 0),
        recentReviews,
      },
    };
  }

  getMenu = menuCatalog.getMenu;
  getRecipes = menuCatalog.getRecipes;
  updateMenuItemRecipe = menuCatalog.updateMenuItemRecipe;
  createCategory = menuCatalog.createCategory;
  updateCategory = menuCatalog.updateCategory;
  deleteCategory = menuCatalog.deleteCategory;
  createMenuItem = menuCatalog.createMenuItem;
  addMenuItemStock = menuCatalog.addMenuItemStock;
  adjustMenuItemStock = menuCatalog.adjustMenuItemStock;
  updateMenuItem = menuCatalog.updateMenuItem;
  deleteMenuItem = menuCatalog.deleteMenuItem;

  getOrders = ordersPos.getOrders;
  createPosOrder = ordersPos.createPosOrder;
  updateOrderPrepStatus = ordersPos.updateOrderPrepStatus;
  updateOrderItemPrepStatus = ordersPos.updateOrderItemPrepStatus;
  updateOrderStatus = ordersPos.updateOrderStatus;
  getPayments = ordersPos.getPayments;
  payOrder = ordersPos.payOrder;
  refundPayment = ordersPos.refundPayment;

  notifyTableAssignedWaiter = tables.notifyTableAssignedWaiter;
  getTables = tables.getTables;
  getUnassignedQrCodes = tables.getUnassignedQrCodes;
  createUnassignedQrCode = tables.createUnassignedQrCode;
  assignQrToTable = tables.assignQrToTable;
  getSpaces = tables.getSpaces;
  createSpace = tables.createSpace;
  updateSpace = tables.updateSpace;
  deleteSpace = tables.deleteSpace;
  createTable = tables.createTable;
  updateTable = tables.updateTable;
  deleteTable = tables.deleteTable;
  transferTable = tables.transferTable;
  mergeTables = tables.mergeTables;
  updateTableStatus = tables.updateTableStatus;
  regenerateTableQr = tables.regenerateTableQr;

  getStocks = stocks.getStocks;
  listRawStockCategories = stocks.listRawStockCategories;
  createRawStockCategory = stocks.createRawStockCategory;
  deleteRawStockCategory = stocks.deleteRawStockCategory;
  dispatchCriticalStockAlert = stocks.dispatchCriticalStockAlert;
  createStockItem = stocks.createStockItem;
  moveStock = stocks.moveStock;
  transferKitchenStock = stocks.transferKitchenStock;
  reportManualStockDecrease = stocks.reportManualStockDecrease;
  updateStockItem = stocks.updateStockItem;
  deleteStockItem = stocks.deleteStockItem;
  getPurchaseOrders = stocks.getPurchaseOrders;
  createPurchaseOrder = stocks.createPurchaseOrder;
  updatePurchaseOrderStatus = stocks.updatePurchaseOrderStatus;
  getStockAlertConfig = stocks.getStockAlertConfig;
  updateStockAlertConfig = stocks.updateStockAlertConfig;
  testStockAlertEmail = stocks.testStockAlertEmail;
  triggerManualStockAlert = stocks.triggerManualStockAlert;
  dispatchCriticalStocksSummary = stocks.dispatchCriticalStocksSummary;
  getNotifications = stocks.getNotifications;
  markNotificationsRead = stocks.markNotificationsRead;

  listStockControlSessions = stockControlSessions.listStockControlSessions;
  openStockControlSession = stockControlSessions.openStockControlSession;
  importToStockControlSession = stockControlSessions.importToStockControlSession;
  closeStockControlSession = stockControlSessions.closeStockControlSession;

  getStaff = staffCrm.getStaff;
  getPinDirectory = staffCrm.getPinDirectory;
  getPosPinOperators = staffCrm.getPosPinOperators;
  createStaff = staffCrm.createStaff;
  resendStaffInvite = staffCrm.resendStaffInvite;
  updateStaff = staffCrm.updateStaff;
  deleteStaff = staffCrm.deleteStaff;
  getCustomers = staffCrm.getCustomers;
  createCustomer = staffCrm.createCustomer;
  updateCustomer = staffCrm.updateCustomer;
  deleteCustomer = staffCrm.deleteCustomer;
  getReservations = staffCrm.getReservations;
  createReservation = staffCrm.createReservation;
  updateReservationStatus = staffCrm.updateReservationStatus;
  updateReservation = staffCrm.updateReservation;
  sendReservationWhatsapp = staffCrm.sendReservationWhatsapp;
  sendOrderWhatsappReceipt = staffCrm.sendOrderWhatsappReceipt;
  getWhatsappLogs = staffCrm.getWhatsappLogs;

  getFinanceSummary = finance.getFinanceSummary;
  createExpense = finance.createExpense;
  updateExpense = finance.updateExpense;
  deleteExpense = finance.deleteExpense;
  exportOrdersCsv = finance.exportOrdersCsv;

  getFneOverview = fne.getFneOverview;
  updateFneSettings = fne.updateFneSettings;
  certifyFneInvoice = fne.certifyFneInvoice;
  issueFneCreditNote = fne.issueFneCreditNote;
  retryFneInvoiceNow = fne.retryFneInvoiceNow;

  getAccountingWorkspace = accounting.getAccountingWorkspace;
  syncOperationsToAccounting = accounting.syncOperationsToAccounting;
  createAccountingAccount = accounting.createAccountingAccount;
  toggleAccountingAccountActive = accounting.toggleAccountingAccountActive;
  createAccountingEntry = accounting.createAccountingEntry;
  reverseAccountingEntry = accounting.reverseAccountingEntry;
  exportAccountingCsv = accounting.exportAccountingCsv;
  listAccountingArchives = accountingArchives.listAccountingArchives;
  createAccountingArchive = accountingArchives.createAccountingArchive;
  verifyAccountingArchive = accountingArchives.verifyAccountingArchive;
  exportAccountingArchiveJson = accountingArchives.exportAccountingArchiveJson;

  getSettings = settingsSubscription.getSettings;
  getSubscriptionPortal = settingsSubscription.getSubscriptionPortal;
  checkoutSubscription = settingsSubscription.checkoutSubscription;
  verifySubscriptionPayment = settingsSubscription.verifySubscriptionPayment;
  updateSubscriptionAutoRenew = settingsSubscription.updateSubscriptionAutoRenew;
  renewSubscriptionNow = settingsSubscription.renewSubscriptionNow;
  updateSettings = settingsSubscription.updateSettings;
  printEscposTicket = settingsSubscription.printEscposTicket;
  getTickets = settingsSubscription.getTickets;
  createTicket = settingsSubscription.createTicket;
  getAuditLogs = settingsSubscription.getAuditLogs;
  verifyAuditLogsChain = settingsSubscription.verifyAuditLogsChain;

  getManagementOverview = management.getManagementOverview;
  listTreasury = management.listTreasury;
  createTreasuryAccount = management.createTreasuryAccount;
  updateTreasuryAccount = management.updateTreasuryAccount;
  recordManualTreasuryMovement = management.recordManualTreasuryMovement;
  transferTreasuryBetweenAccounts = management.transferTreasuryBetweenAccounts;
  listSuppliersAndPayments = management.listSuppliersAndPayments;
  createSupplier = management.createSupplier;
  updateSupplier = management.updateSupplier;
  recordSupplierPayment = management.recordSupplierPayment;
  listPayroll = management.listPayroll;
  generatePayrollForMonth = management.generatePayrollForMonth;
  updatePayrollEntry = management.updatePayrollEntry;
  payPayrollEntry = management.payPayrollEntry;
  listCustomerCredits = management.listCustomerCredits;
  updateCustomerCreditLimit = management.updateCustomerCreditLimit;
  recordCustomerCreditTx = management.recordCustomerCreditTx;
  getControlsAndAnomalies = management.getControlsAndAnomalies;
  getFinancialSettings = management.getFinancialSettings;
  updateFinancialSettings = management.updateFinancialSettings;

  runSystemDiagnostic(auth: AuthContext, options?: { probeNetwork?: boolean }) {
    return runRestaurantDiagnostic(auth, options);
  }

  runIntegrityTests(auth: AuthContext) {
    return runIntegrityTestSuite(auth, { scope: 'RESTAURANT' });
  }
}

export const restaurantService = new RestaurantService();
