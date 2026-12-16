import type { Knex } from 'knex';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';
import { CatalogPublicRepository } from './public/catalogPublicRepository.ts';
import { EngagementPublicRepository } from './public/engagementPublicRepository.ts';
import { OrderingPublicRepository } from './public/orderingPublicRepository.ts';
import { PaymentsWebhooksPublicRepository } from './public/paymentsWebhooksPublicRepository.ts';

export class PublicRepository extends BaseRepository {
  readonly catalog = new CatalogPublicRepository();
  readonly engagement = new EngagementPublicRepository();
  readonly ordering = new OrderingPublicRepository(this.engagement);
  readonly payments = new PaymentsWebhooksPublicRepository(this.ordering);

  constructor() {
    super({ tableName: 'qr_codes', tenantColumn: 'restaurant_id' });
  }

  // ── Catalog, Storefronts & Marketing Leads ────────────────────────────────
  findActivePlans(trx?: Knex | Knex.Transaction) {
    return this.catalog.findActivePlans(trx);
  }
  findAllPlatformSettings(trx?: Knex | Knex.Transaction) {
    return this.catalog.findAllPlatformSettings(trx);
  }
  createLead(params: Parameters<CatalogPublicRepository['createLead']>[0], trx?: Knex | Knex.Transaction) {
    return this.catalog.createLead(params, trx);
  }
  findQrContextByToken(token: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findQrContextByToken(token, trx);
  }
  findStorefrontBySlug(slug: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findStorefrontBySlug(slug, trx);
  }
  findActiveRestaurantBySlug(slug: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findActiveRestaurantBySlug(slug, trx);
  }
  findActiveCategories(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findActiveCategories(restaurantId, trx);
  }
  findAvailableMenuItems(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findAvailableMenuItems(restaurantId, trx);
  }
  findPublicReservationRestaurants(trx?: Knex | Knex.Transaction) {
    return this.catalog.findPublicReservationRestaurants(trx);
  }
  findPublicStorefronts(trx?: Knex | Knex.Transaction) {
    return this.catalog.findPublicStorefronts(trx);
  }
  findPublicRestaurantForReservation(idOrSlug: string, trx?: Knex | Knex.Transaction) {
    return this.catalog.findPublicRestaurantForReservation(idOrSlug, trx);
  }

  // ── QR Sessions, Public Ordering, Tracking & Table Calls ──────────────────
  createQrTableSession(params: Parameters<OrderingPublicRepository['createQrTableSession']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordering.createQrTableSession(params, trx);
  }
  findQrTableSession(sessionId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findQrTableSession(sessionId, trx);
  }
  findQrTableSessionForUpdate(sessionId: string, trx: Knex.Transaction) {
    return this.ordering.findQrTableSessionForUpdate(sessionId, trx);
  }
  findQrOrderForSession(orderId: string, restaurantId: string, trx: Knex.Transaction) {
    return this.ordering.findQrOrderForSession(orderId, restaurantId, trx);
  }
  updateQrTableSessionOrder(sessionId: string, restaurantId: string, tableId: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.updateQrTableSessionOrder(sessionId, restaurantId, tableId, orderId, trx);
  }
  findOpenQrOrderForTable(restaurantId: string, tableId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findOpenQrOrderForTable(restaurantId, tableId, trx);
  }
  findSessionOwningQrOrder(orderId: string, restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findSessionOwningQrOrder(orderId, restaurantId, trx);
  }
  appendQrOrderLinesAndUpdateInvoice(params: Parameters<OrderingPublicRepository['appendQrOrderLinesAndUpdateInvoice']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordering.appendQrOrderLinesAndUpdateInvoice(params, trx);
  }
  findQrOrderAdditionByIdempotencyKey(restaurantId: string, idempotencyKey: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findQrOrderAdditionByIdempotencyKey(restaurantId, idempotencyKey, trx);
  }
  insertQrOrderAddition(params: Parameters<OrderingPublicRepository['insertQrOrderAddition']>[0], trx: Knex.Transaction) {
    return this.ordering.insertQrOrderAddition(params, trx);
  }
  findOrderByIdempotencyKey(restaurantId: string, idempotencyKey: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findOrderByIdempotencyKey(restaurantId, idempotencyKey, trx);
  }
  countOrdersForRestaurant(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.countOrdersForRestaurant(restaurantId, trx);
  }
  findMenuItemWithStation(menuItemId: string, restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findMenuItemWithStation(menuItemId, restaurantId, trx);
  }
  insertPublicOrderTransaction(params: Parameters<OrderingPublicRepository['insertPublicOrderTransaction']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordering.insertPublicOrderTransaction(params, trx);
  }
  findTrackedQrOrder(token: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findTrackedQrOrder(token, orderId, trx);
  }
  findTrackedStorefrontOrder(slug: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findTrackedStorefrontOrder(slug, orderId, trx);
  }
  updateOrderCustomerPhone(orderId: string, restaurantId: string, phone: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.updateOrderCustomerPhone(orderId, restaurantId, phone, trx);
  }
  findQrCodeForUpdate(token: string, restaurantId: string, trx: Knex.Transaction) {
    return this.ordering.findQrCodeForUpdate(token, restaurantId, trx);
  }
  findOrderForUpdate(orderId: string, restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.ordering.findOrderForUpdate(orderId, restaurantId, trx);
  }
  createTableCall(params: Parameters<OrderingPublicRepository['createTableCall']>[0], trx?: Knex | Knex.Transaction) {
    return this.ordering.createTableCall(params, trx);
  }

  // ── Payments & Webhooks ───────────────────────────────────────────────────
  findOrderForQrPayment(token: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findOrderForQrPayment(token, orderId, trx);
  }
  findOrderForStorefrontPayment(slug: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findOrderForStorefrontPayment(slug, orderId, trx);
  }
  findRestaurantPaymentConfigById(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findRestaurantPaymentConfigById(restaurantId, trx);
  }
  findQrPaymentByIdempotencyKey(restaurantId: string, idempotencyKey: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findQrPaymentByIdempotencyKey(restaurantId, idempotencyKey, trx);
  }
  findPendingPaymentForOrder(restaurantId: string, orderId: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findPendingPaymentForOrder(restaurantId, orderId, trx);
  }
  insertPublicOrderPayment(params: Parameters<PaymentsWebhooksPublicRepository['insertPublicOrderPayment']>[0], trx?: Knex | Knex.Transaction) {
    return this.payments.insertPublicOrderPayment(params, trx);
  }
  findPaymentByIdOrToken(params: Parameters<PaymentsWebhooksPublicRepository['findPaymentByIdOrToken']>[0], trx?: Knex | Knex.Transaction) {
    return this.payments.findPaymentByIdOrToken(params, trx);
  }
  confirmPendingOrderPayment(params: Parameters<PaymentsWebhooksPublicRepository['confirmPendingOrderPayment']>[0], trx?: Knex | Knex.Transaction) {
    return this.payments.confirmPendingOrderPayment(params, trx);
  }
  markPendingPaymentTerminalStatus(paymentId: string, restaurantId: string, status: 'CANCELLED' | 'FAILED', trx?: Knex | Knex.Transaction) {
    return this.payments.markPendingPaymentTerminalStatus(paymentId, restaurantId, status, trx);
  }
  findWebhookEventByKey(eventKey: string, trx?: Knex | Knex.Transaction) {
    return this.payments.findWebhookEventByKey(eventKey, trx);
  }
  recordWebhookEvent(params: Parameters<PaymentsWebhooksPublicRepository['recordWebhookEvent']>[0], trx?: Knex | Knex.Transaction) {
    return this.payments.recordWebhookEvent(params, trx);
  }

  // ── Reviews & Online Reservations ─────────────────────────────────────────
  findReviewByOrderId(orderId: string, trx?: Knex | Knex.Transaction) {
    return this.engagement.findReviewByOrderId(orderId, trx);
  }
  findPublicRatingStats(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.engagement.findPublicRatingStats(restaurantId, trx);
  }
  findPublicRecentReviews(restaurantId: string, limit = 25, trx?: Knex | Knex.Transaction) {
    return this.engagement.findPublicRecentReviews(restaurantId, limit, trx);
  }
  findServiceWaiterNames(restaurantId: string, trx?: Knex | Knex.Transaction) {
    return this.engagement.findServiceWaiterNames(restaurantId, trx);
  }
  insertCustomerReview(params: Parameters<EngagementPublicRepository['insertCustomerReview']>[0], trx?: Knex | Knex.Transaction) {
    return this.engagement.insertCustomerReview(params, trx);
  }
  findReservationByIdempotencyKey(restaurantId: string, idempotencyKey: string, trx?: Knex | Knex.Transaction) {
    return this.engagement.findReservationByIdempotencyKey(restaurantId, idempotencyKey, trx);
  }
  findReservationByIdOrToken(params: Parameters<EngagementPublicRepository['findReservationByIdOrToken']>[0], trx?: Knex | Knex.Transaction) {
    return this.engagement.findReservationByIdOrToken(params, trx);
  }
  insertPublicReservation(params: Parameters<EngagementPublicRepository['insertPublicReservation']>[0], trx?: Knex | Knex.Transaction) {
    return this.engagement.insertPublicReservation(params, trx);
  }
  insertPendingDepositReservation(params: Parameters<EngagementPublicRepository['insertPendingDepositReservation']>[0], trx?: Knex | Knex.Transaction) {
    return this.engagement.insertPendingDepositReservation(params, trx);
  }
  confirmPendingReservationDeposit(params: Parameters<EngagementPublicRepository['confirmPendingReservationDeposit']>[0], trx?: Knex | Knex.Transaction) {
    return this.engagement.confirmPendingReservationDeposit(params, trx);
  }
  markPendingReservationDepositTerminalStatus(reservationId: string, restaurantId: string, terminalStatus: 'CANCELLED' | 'FAILED', trx?: Knex | Knex.Transaction) {
    return this.engagement.markPendingReservationDepositTerminalStatus(reservationId, restaurantId, terminalStatus, trx);
  }
}

export const publicRepository = createScopedRepositoryProxy(new PublicRepository());
