import type { AuthContext } from '../auth.ts';
import {
  operationsRepository,
  OperationsRepository,
} from '../repositories/operationsRepository.ts';
import { BaseService } from './BaseService.ts';
import { CombosPromotionsService } from './operations/combosPromotionsService.ts';
import { CashRegisterService } from './operations/cashRegisterService.ts';
import { TableCallsLoyaltyReviewsService } from './operations/tableCallsLoyaltyReviewsService.ts';
import { InventoryCountsService } from './operations/inventoryCountsService.ts';
import { StaffSchedulesService } from './operations/staffSchedulesService.ts';
import { B2bInvoicesService } from './operations/b2bInvoicesService.ts';
import { BranchVenuesService } from './operations/branchVenuesService.ts';

export class OperationsService extends BaseService<OperationsRepository> {
  readonly combosPromotions: CombosPromotionsService;
  readonly cashRegister: CashRegisterService;
  readonly engagement: TableCallsLoyaltyReviewsService;
  readonly inventory: InventoryCountsService;
  readonly staffSchedules: StaffSchedulesService;
  readonly b2bInvoices: B2bInvoicesService;
  readonly branchVenues: BranchVenuesService;

  constructor(repo = operationsRepository) {
    super(repo);
    this.combosPromotions = new CombosPromotionsService(repo);
    this.cashRegister = new CashRegisterService(repo);
    this.engagement = new TableCallsLoyaltyReviewsService(repo);
    this.inventory = new InventoryCountsService(repo);
    this.staffSchedules = new StaffSchedulesService(repo);
    this.b2bInvoices = new B2bInvoicesService(repo);
    this.branchVenues = new BranchVenuesService(repo);
  }

  // ── 1 & 2. Combos & Promotions ───────────────────────────────────────────
  listCombos(rid: string) {
    return this.combosPromotions.listCombos(rid);
  }
  createCombo(auth: AuthContext, body: Record<string, unknown>) {
    return this.combosPromotions.createCombo(auth, body);
  }
  updateCombo(auth: AuthContext, id: string, body: Record<string, unknown>) {
    return this.combosPromotions.updateCombo(auth, id, body);
  }
  deleteCombo(auth: AuthContext, id: string) {
    return this.combosPromotions.deleteCombo(auth, id);
  }
  listPromotions(rid: string) {
    return this.combosPromotions.listPromotions(rid);
  }
  createPromotion(auth: AuthContext, body: Record<string, unknown>) {
    return this.combosPromotions.createPromotion(auth, body);
  }
  updatePromotion(auth: AuthContext, id: string, body: Record<string, unknown>) {
    return this.combosPromotions.updatePromotion(auth, id, body);
  }
  deletePromotion(auth: AuthContext, id: string) {
    return this.combosPromotions.deletePromotion(auth, id);
  }

  // ── 3. Cash Register & Z-Reports ─────────────────────────────────────────
  getRegisterState(rid: string, query?: { month?: unknown; day?: unknown }) {
    return this.cashRegister.getRegisterState(rid, query);
  }
  getRevenueCalendar(rid: string, query?: { month?: unknown; day?: unknown }) {
    return this.cashRegister.getRevenueCalendar(rid, query);
  }
  openRegister(auth: AuthContext, body: Record<string, unknown>) {
    return this.cashRegister.openRegister(auth, body);
  }
  closeRegister(auth: AuthContext, body: Record<string, unknown>) {
    return this.cashRegister.closeRegister(auth, body);
  }

  // ── 4, 5, 6. Table Calls, Loyalty & Customer Reviews ─────────────────────
  listTableCalls(rid: string) {
    return this.engagement.listTableCalls(rid);
  }
  acknowledgeTableCall(auth: AuthContext, callId: string) {
    return this.engagement.acknowledgeTableCall(auth, callId);
  }
  getCustomerLoyaltyHistory(rid: string, customerId: string) {
    return this.engagement.getCustomerLoyaltyHistory(rid, customerId);
  }
  adjustCustomerLoyalty(auth: AuthContext, customerId: string, body: Record<string, unknown>) {
    return this.engagement.adjustCustomerLoyalty(auth, customerId, body);
  }
  listReviews(rid: string) {
    return this.engagement.listReviews(rid);
  }
  replyReview(auth: AuthContext, reviewId: string, body: Record<string, unknown>) {
    return this.engagement.replyReview(auth, reviewId, body);
  }

  // ── 7. Inventory Counts & Typed Waste ────────────────────────────────────
  listInventoryCounts(rid: string) {
    return this.inventory.listInventoryCounts(rid);
  }
  createInventoryCount(auth: AuthContext, body: Record<string, unknown>) {
    return this.inventory.createInventoryCount(auth, body);
  }
  validateInventoryCount(auth: AuthContext, countId: string) {
    return this.inventory.validateInventoryCount(auth, countId);
  }
  recordTypedWaste(auth: AuthContext, stockId: string, body: Record<string, unknown>) {
    return this.inventory.recordTypedWaste(auth, stockId, body);
  }

  // ── 8. Staff Shifts & PIN Time Clock ─────────────────────────────────────
  listShiftsAndClocks(rid: string) {
    return this.staffSchedules.listShiftsAndClocks(rid);
  }
  createShift(auth: AuthContext, body: Record<string, unknown>) {
    return this.staffSchedules.createShift(auth, body);
  }
  deleteShift(auth: AuthContext, shiftId: string) {
    return this.staffSchedules.deleteShift(auth, shiftId);
  }
  clockWithPin(auth: AuthContext, body: Record<string, unknown>) {
    return this.staffSchedules.clockWithPin(auth, body);
  }

  // ── 9. B2B Proforma & Invoices ───────────────────────────────────────────
  listB2bInvoices(rid: string) {
    return this.b2bInvoices.listB2bInvoices(rid);
  }
  createB2bInvoice(auth: AuthContext, body: Record<string, unknown>) {
    return this.b2bInvoices.createB2bInvoice(auth, body);
  }
  updateB2bInvoiceStatus(auth: AuthContext, id: string, status: unknown) {
    return this.b2bInvoices.updateB2bInvoiceStatus(auth, id, status);
  }
  updateB2bInvoice(auth: AuthContext, id: string, body: Record<string, unknown>) {
    return this.b2bInvoices.updateB2bInvoice(auth, id, body);
  }
  deleteB2bInvoice(auth: AuthContext, id: string) {
    return this.b2bInvoices.deleteB2bInvoice(auth, id);
  }
  sendB2bInvoice(auth: AuthContext, id: string, body: Record<string, unknown>) {
    return this.b2bInvoices.sendB2bInvoice(auth, id, body);
  }
  convertProformaToInvoice(auth: AuthContext, proformaId: string) {
    return this.b2bInvoices.convertProformaToInvoice(auth, proformaId);
  }

  // ── 10. Multi-Venue Branch Creation & Consolidated KPIs ──────────────────
  createBranchVenue(auth: AuthContext, body: Record<string, unknown>) {
    return this.branchVenues.createBranchVenue(auth, body);
  }
  getConsolidatedOverview(auth: AuthContext) {
    return this.branchVenues.getConsolidatedOverview(auth);
  }
}

export const operationsService = new OperationsService();
