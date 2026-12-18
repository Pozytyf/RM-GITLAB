export type Role =
  | 'SUPER_ADMIN'
  | 'OWNER'
  | 'MANAGER'
  | 'CASHIER'
  | 'WAITER'
  | 'KITCHEN_BAR';

export type Permission =
  | 'dashboard:read'
  | 'orders:read'
  | 'orders:write'
  | 'pos:use'
  | 'pos:pay'
  | 'pos:refund'
  | 'floor:read'
  | 'floor:write'
  | 'floor:manage'
  | 'kitchen:read'
  | 'kitchen:write'
  | 'kitchen:write:KITCHEN'
  | 'kitchen:write:BAR'
  | 'menu:read'
  | 'menu:write'
  | 'stocks:read'
  | 'stocks:write'
  | 'stocks:report-decrease'
  | 'staff:read'
  | 'staff:manage'
  | 'customers:read'
  | 'customers:write'
  | 'reservations:read'
  | 'reservations:write'
  | 'qr:read'
  | 'qr:manage'
  | 'finance:read'
  | 'finance:write'
  | 'reports:read'
  | 'settings:read'
  | 'settings:write'
  | 'audit:read'
  | 'superadmin:all';

export type RestaurantStatus = 'ACTIVE' | 'TRIAL' | 'SUSPENDED' | 'DELETED';
export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type OrderType =
  | 'DINE_IN'
  | 'TAKEAWAY'
  | 'QR_TABLE'
  | 'DELIVERY'
  | 'CLICK_COLLECT';
export type OrderStatus =
  | 'PENDING'
  | 'IN_PREPARATION'
  | 'READY'
  | 'SERVED'
  | 'PAID'
  | 'CANCELLED';
export type StationType = 'KITCHEN' | 'BAR';
export type PaymentMethod =
  | 'CASH'
  | 'ORANGE_MONEY'
  | 'MTN_MOMO'
  | 'WAVE'
  | 'CARD';

export interface UserVenueSummary {
  restaurantId: string;
  name: string;
  slug: string;
  city: string;
  logoUrl?: string | null;
  status: RestaurantStatus;
  role: Role;
}

export interface AuthUser {
  id: string;
  email: string | null;
  username?: string | null;
  fullName: string;
  phone: string | null;
  role: Role;
  status: UserStatus;
  emailVerified?: boolean;
  hasPin?: boolean;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantSlug: string | null;
  restaurantLogoUrl?: string | null;
  restaurantStatus: RestaurantStatus | null;
  permissions: Permission[];
  venues?: UserVenueSummary[];
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  tagline: string;
  priceMonthlyXof: number;
  priceYearlyXof: number;
  trialDays: number;
  maxTables: number;
  maxStaff: number;
  maxMenuItems: number;
  isDemoPricing: boolean;
  isFeatured: boolean;
  features: string[];
  active: boolean;
}

export interface DeliveryZone {
  id: string;
  name: string;
  feeXof: number;
  minOrderXof: number;
}

export interface Restaurant {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  currency: string;
  timezone: string;
  taxRatePercent: number;
  serviceFeePercent: number;
  openingHours: string;
  paymentMode: 'TEST' | 'LIVE';
  paymentProvider?: 'UNIVERSAL_API' | 'STRIPE' | 'CINETPAY' | 'FEDAPAY' | 'CUSTOM_HOSTED';
  paymentGatewayUrl?: string;
  paymentPublicKey?: string;
  paymentGatewayConfigured?: boolean;
  whatsappEnabled?: boolean;
  whatsappPhoneNumberId?: string;
  whatsappConfigured?: boolean;
  printerSettings?: PrinterSettings;
  storefrontEnabled?: boolean;
  deliveryEnabled?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  deliveryBaseFeeXof?: number;
  deliveryPerKmXof?: number;
  deliveryMaxKm?: number;
  deliveryZones?: DeliveryZone[];
  pickupSlots?: string[];
  loyaltyEnabled?: boolean;
  loyaltyPointsPer1000Xof?: number;
  loyaltyXofPerPoint?: number;
  reservationEnabled?: boolean;
  reservationDepositXof?: number;
  reservationConditions?: string;
  stockOutPolicy?: 'ALLOW_NEGATIVE' | 'BLOCK_ON_INSUFFICIENT';
  autoAccountingSync?: boolean;
  cashVarianceToleranceXof?: number;
  defaultCustomerCreditLimitXof?: number;
  defaultSupplierTermsDays?: number;
  payrollOvertimeMultiplier?: number;
  fiscalYearStartMonth?: number;
  status: RestaurantStatus;
  createdAt: string;
  planId?: string;
  planCode?: string;
  planName?: string;
  subscriptionId?: string;
  subscriptionStatus?: string;
  currentPeriodEnd?: string | null;
  trialEndsAt?: string | null;
  ownerName?: string;
  ownerEmail?: string;
  ordersCount?: number;
  staffCount?: number;
  tablesCount?: number;
  monthlyVolumeXof?: number;
}

export interface MenuCategory {
  id: string;
  restaurantId: string;
  name: string;
  station: StationType;
  sortOrder: number;
  active: boolean;
}

export interface MenuOption {
  id: string;
  label: string;
  priceDeltaXof: number;
}

export interface MenuOptionGroup {
  id: string;
  name: string;
  required: boolean;
  multiple: boolean;
  choices: MenuOption[];
}

export interface MenuPortion {
  id: string;
  label: string;
  priceXof: number;
  costPriceXof?: number | null;
  stockMultiplier: number;
  isDefault: boolean;
  active?: boolean;
  effectivePriceXof?: number;
  promoLabel?: string | null;
}

export interface MenuItemRecipeLine {
  id: string;
  menuItemId: string;
  stockId: string;
  stockName: string;
  unit: string;
  recipeUnit?: string;
  quantityPerUnit: number;
  isOptional?: boolean;
  manualTracking?: boolean;
  unitCostXof: number;
  currentStockQty: number;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  categoryId: string;
  categoryName?: string;
  station?: StationType;
  name: string;
  description: string;
  priceXof: number;
  effectivePriceXof?: number;
  promoLabel?: string | null;
  costPriceXof: number;
  imageUrl: string | null;
  available: boolean;
  sortOrder: number;
  stockTrackingEnabled?: boolean;
  stockQuantity?: number | null;
  stockMinQuantity?: number;
  stockId?: string | null;
  stockAdjustments?: Array<{
    id: string;
    quantityDelta: number;
    reason: string;
    createdByUserId?: string | null;
    createdAt: string;
  }>;
  options: MenuOption[];
  optionGroups?: MenuOptionGroup[];
  portions?: MenuPortion[];
  recipeLines?: MenuItemRecipeLine[];
}

export interface MenuCombo {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  basePriceXof?: number;
  discountPercent?: number;
  priceXof: number;
  imageUrl: string | null;
  isDailySpecial: boolean;
  active: boolean;
  items: Array<{
    label: string;
    quantity: number;
    menuItemId?: string;
    unitPriceXof?: number;
  }>;
  createdAt: string;
}

export interface Promotion {
  id: string;
  restaurantId: string;
  name: string;
  code: string | null;
  promoType: 'HAPPY_HOUR' | 'PROMO_CODE';
  discountType: 'PERCENT' | 'FIXED_XOF';
  discountValue: number;
  minOrderXof: number;
  days: number[];
  startTime: string;
  endTime: string;
  categoryId: string | null;
  maxUses: number | null;
  usesCount: number;
  active: boolean;
  createdAt: string;
}

export interface PrinterSettings {
  paperWidth: '80mm' | '58mm';
  connectionType: 'BROWSER' | 'NETWORK_ESCPOS' | 'WEB_SERIAL';
  printerHost: string;
  printerPort: number;
  autoPrintReceipt: boolean;
  autoPrintKitchenTicket: boolean;
}

export interface RestaurantSpace {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DiningTable {
  id: string;
  restaurantId: string;
  spaceId?: string | null;
  zone: string;
  label: string;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
  posX?: number;
  posY?: number;
  shape?: 'ROUND' | 'SQUARE' | 'RECT';
  qrToken?: string;
  qrVersion?: number;
  qrStatus?: 'ACTIVE' | 'REVOKED';
  activeOrderId?: string | null;
  activeOrderTotalXof?: number;
  assignedWaiterUserId?: string | null;
  assignedWaiterName?: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  menuItemId: string;
  name: string;
  portionId?: string | null;
  portionLabel?: string | null;
  station: StationType;
  unitPriceXof: number;
  optionsSummary: string;
  optionsDeltaXof: number;
  quantity: number;
  lineTotalXof: number;
  costPriceXof?: number | null;
  notes: string;
  prepStatus: 'PENDING' | 'PREPARING' | 'READY' | 'SERVED';
}

export interface Order {
  id: string;
  restaurantId: string;
  orderNumber: string;
  orderType: OrderType;
  tableId: string | null;
  tableLabel?: string | null;
  tableZone?: string | null;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  deliveryAddress?: string;
  deliveryZone?: string;
  deliveryFeeXof?: number;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryPlaceId?: string;
  deliveryDistanceKm?: number | null;
  deliveryDurationMin?: number | null;
  scheduledSlot?: string;
  promoCode?: string;
  loyaltyPointsUsed?: number;
  loyaltyPointsEarned?: number;
  status: OrderStatus;
  serviceStatus?: 'OPEN' | 'CLOSED';
  subtotalXof: number;
  discountXof: number;
  taxXof: number;
  totalXof: number;
  paidXof: number;
  notes: string;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
}

export interface PaymentRecord {
  id: string;
  restaurantId: string;
  orderId: string;
  orderNumber?: string;
  amountXof: number;
  refundedAmountXof?: number;
  method: PaymentMethod;
  status: 'PAID' | 'PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'FAILED' | 'CANCELLED';
  mode: 'TEST' | 'LIVE';
  provider?: string;
  reference: string;
  createdAt: string;
}

export type StockSection = 'KITCHEN' | 'BEVERAGE';

export type KitchenStockType = 'RAW_BULK' | 'CONTROLLED';

export interface StockRawCategory {
  id: string;
  restaurantId: string;
  name: string;
  sortOrder: number;
  isDefault?: boolean;
}

export interface StockItem {
  id: string;
  restaurantId: string;
  name: string;
  unit: string;
  stockSection: StockSection;
  stockKind?: 'COMPONENT' | 'PRODUCT';
  kitchenStockType?: KitchenStockType | null;
  rawCategory?: string;
  sourceStockId?: string | null;
  sourceStockName?: string | null;
  manualTracking?: boolean;
  linkedMenuItemId?: string | null;
  quantity: number;
  minThreshold: number;
  unitCostXof: number;
  supplierName: string;
  updatedAt: string;
  usedInRecipesCount?: number;
}

export interface StockValuationSummary {
  rawMaterials: {
    controlledCount: number;
    controlledValueXof: number;
    preparationCount: number;
    preparationValueXof: number;
    totalCount: number;
    totalValueXof: number;
  };
  commercialProducts: {
    totalCount: number;
    totalValueXof: number;
  };
  kitchenRawBulk?: {
    totalCount: number;
    totalValueXof: number;
  };
  kitchenControlled?: {
    totalCount: number;
    totalValueXof: number;
  };
  beverage?: {
    totalCount: number;
    totalValueXof: number;
  };
  globalTotalValueXof: number;
}

export type StockControlSessionStatus = 'OPEN' | 'CLOSED';

export interface StockControlSessionLine {
  id: string;
  sessionId: string;
  rawStockId: string;
  rawStockName: string;
  rawStockUnit: string;
  controlledStockId: string;
  controlledStockName: string;
  controlledStockUnit: string;
  openingControlledQty: number;
  importedQty: number;
  consumedQty: number;
  soldConsumedQty: number;
  manualOrLossQty: number;
  currentRemainingQty: number;
  remainingAtCloseQty: number | null;
  returnedQty: number;
  unitCostXof: number;
  createdAt: string;
  updatedAt: string;
}

export interface StockControlSession {
  id: string;
  restaurantId: string;
  sessionNumber: string;
  status: StockControlSessionStatus;
  openedByUserId: string | null;
  openedByName: string;
  closedByUserId: string | null;
  closedByName: string;
  openedAt: string;
  closedAt: string | null;
  notes: string;
  prepEstimateXof: number;
  lines: StockControlSessionLine[];
}

export interface StockControlPrepSummaryItem {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  unitCostXof: number;
  estimatedValueXof: number;
  supplierName: string;
}

export interface StockControlPrepSummary {
  totalCount: number;
  totalEstimateXof: number;
  items: StockControlPrepSummaryItem[];
}

export interface StockControlOverview {
  activeSession: StockControlSession | null;
  sessions: StockControlSession[];
  prepSummary: StockControlPrepSummary;
}

export interface PurchaseOrderItem {
  id: string;
  purchaseOrderId: string;
  stockId: string;
  stockName: string;
  unit: string;
  quantity: number;
  unitCostXof: number;
  lineTotalXof: number;
}

export interface PurchaseOrder {
  id: string;
  restaurantId: string;
  poNumber: string;
  supplierId?: string | null;
  supplierName: string;
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  totalCostXof: number;
  paidAmountXof?: number;
  paymentStatus?: 'UNPAID' | 'PARTIAL' | 'PAID';
  dueDate?: string | null;
  notes: string;
  expectedDate: string | null;
  receivedAt: string | null;
  createdAt: string;
  items: PurchaseOrderItem[];
}

export interface StockAlertSettings {
  restaurantId: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  recipientEmails: string;
  resolvedRecipients: string[];
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpFrom?: string;
  smtpPassConfigured?: boolean;
  envSmtpConfigured?: boolean;
  updatedAt: string;
}

export interface NotificationOrderDetailsItem {
  name: string;
  quantity: number;
  unitPriceXof?: number;
  lineTotalXof?: number;
  optionsSummary?: string;
  notes?: string;
  station?: string;
}

export interface NotificationOrderDetails {
  orderId: string;
  orderNumber: string;
  orderType: string;
  status: string;
  tableId: string | null;
  tableLabel: string | null;
  tableZone?: string | null;
  waiterName?: string | null;
  customerName: string;
  totalXof: number;
  notes: string;
  items: NotificationOrderDetailsItem[];
}

export interface RestaurantNotification {
  id: string;
  restaurantId: string;
  type: string;
  title: string;
  message: string;
  stockId: string | null;
  targetUserId?: string | null;
  orderId?: string | null;
  tableId?: string | null;
  orderDetails?: NotificationOrderDetails | null;
  emailDispatched: boolean;
  emailRecipients: string;
  emailStatus: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED';
  isRead: boolean;
  createdAt: string;
}

export type EmploymentType = 'SALARIED' | 'HOURLY' | 'HYBRID';

export interface StaffMember {
  id: string;
  userId: string;
  fullName: string;
  email: string | null;
  username?: string | null;
  phone: string | null;
  role: Role;
  status: UserStatus;
  hasPin?: boolean;
  activationPending?: boolean;
  invitedAt?: string | null;
  activatedAt?: string | null;
  customPermissions: Permission[];
  employmentType?: EmploymentType;
  baseSalaryXof?: number;
  hourlyRateXof?: number;
  defaultBonusXof?: number;
  createdAt: string;
}

export interface CustomerProfile {
  id: string;
  restaurantId: string;
  fullName: string;
  phone: string;
  email: string;
  loyaltyPoints: number;
  totalSpentXof: number;
  visitsCount: number;
  creditLimitXof?: number;
  creditBalanceXof?: number;
  preferences: string;
  createdAt: string;
}

export interface Reservation {
  id: string;
  restaurantId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  partySize: number;
  durationMinutes?: number;
  reservedAt: string;
  tableId: string | null;
  tableLabel?: string | null;
  tableCapacity?: number | null;
  status: 'PENDING' | 'CONFIRMED' | 'SEATED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
  notes: string;
  depositRequiredXof?: number;
  depositPaidXof?: number;
  depositPaymentMethod?: string;
  depositPaymentRef?: string;
  acceptedConditions?: boolean;
  source?: string;
  whatsappLastStatus?: string;
  whatsappConfirmedAt?: string | null;
  whatsappLastMessageId?: string | null;
  createdAt?: string;
}

export interface PublicReservationRestaurant {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  city: string;
  address: string;
  phone: string;
  openingHours: string;
  currency: string;
  reservationDepositXof: number;
  reservationConditions: string;
  tablesCount: number;
  avgRating: number;
  reviewsCount: number;
}

export interface PublicStorefrontRestaurant {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  city: string;
  address: string;
  phone: string;
  openingHours: string;
  currency: string;
  storefrontEnabled: boolean;
  deliveryEnabled: boolean;
  latitude?: number | null;
  longitude?: number | null;
  deliveryBaseFeeXof?: number;
  deliveryPerKmXof?: number;
  deliveryMaxKm?: number;
  deliveryZones: DeliveryZone[];
  pickupSlots: string[];
  itemsCount: number;
  avgRating: number;
  reviewsCount: number;
}

export interface SupportTicket {
  id: string;
  restaurantId: string | null;
  restaurantName?: string;
  createdByEmail: string;
  subject: string;
  category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  messages: Array<{
    id: string;
    author: string;
    role: string;
    body: string;
    createdAt: string;
  }>;
  createdAt: string;
}

export interface ContactLead {
  id: string;
  leadType: string;
  fullName: string;
  email: string;
  phone: string;
  restaurantName: string;
  city: string;
  message: string;
  status: 'NEW' | 'CONTACTED' | 'CONVERTED' | 'ARCHIVED';
  adminNotes: string;
  convertedRestaurantId: string | null;
  createdAt: string;
}

export interface PlatformInvoice {
  id: string;
  invoiceNumber: string;
  restaurantId: string;
  restaurantName?: string;
  amountXof: number;
  status: string;
  paymentMethod: string;
  mode: string;
  paidAt: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorUserId: string | null;
  actorEmail: string;
  actorRole: string;
  restaurantId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
  chainScope?: string | null;
  chainSeq?: number | null;
  prevHash?: string | null;
  entryHash?: string | null;
  signatureHmac?: string | null;
}

export interface AuditChainBrokenLink {
  id: string;
  chainScope: string;
  chainSeq: number | null;
  reason: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  legacyCount: number;
  scopesChecked: string[];
  brokenLinks: AuditChainBrokenLink[];
  headHashes: Record<string, { lastSeq: number; lastHash: string }>;
  verifiedAt: string;
}

export interface CashRegisterSession {
  id: string;
  restaurantId: string;
  zNumber: string;
  openedByUserId: string | null;
  openedByName: string;
  openingFloatXof: number;
  openedAt: string;
  closedByUserId: string | null;
  closedByName: string | null;
  closedAt: string | null;
  status: 'OPEN' | 'CLOSED';
  expectedCashXof: number;
  expectedMobileXof: number;
  expectedCardXof: number;
  countedCashXof: number;
  countedMobileXof: number;
  countedCardXof: number;
  varianceXof: number;
  totalSalesXof: number;
  refundsXof: number;
  ordersCount: number;
  notes: string;
}

export interface RegisterDailySummary {
  date: string;
  collectedXof: number;
  refundsXof: number;
  netCollectedXof: number;
  cashXof: number;
  mobileXof: number;
  cardXof: number;
  salesXof: number;
  ordersCount: number;
  paymentsCount: number;
}

export interface RegisterGlobalSummary {
  collectedXof: number;
  refundsXof: number;
  netCollectedXof: number;
  salesXof: number;
  ordersCount: number;
  paymentsCount: number;
}

export interface RevenueCalendarDay {
  date: string;
  collectedXof: number;
  refundsXof: number;
  netXof: number;
  cashXof: number;
  mobileXof: number;
  cardXof: number;
  ordersSalesXof: number;
  ordersCount: number;
  paymentsCount: number;
}

export interface RevenueCalendarDayPayment {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  tableLabel: string | null;
  amountXof: number;
  method: PaymentMethod;
  status: 'PAID' | 'REFUNDED' | 'FAILED';
  reference: string;
  createdAt: string;
}

export interface RevenueCalendarResponse {
  month: string;
  monthTotalCollectedXof: number;
  monthTotalRefundsXof: number;
  monthNetXof: number;
  monthOrdersCount: number;
  monthPaymentsCount: number;
  days: RevenueCalendarDay[];
  selectedDay: string | null;
  dayPayments: RevenueCalendarDayPayment[];
}

export interface TableCall {
  id: string;
  restaurantId: string;
  tableId: string;
  tableLabel: string;
  callType: 'WAITER' | 'BILL';
  note: string;
  status: 'PENDING' | 'ACKNOWLEDGED';
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface LoyaltyTransaction {
  id: string;
  restaurantId: string;
  customerId: string;
  orderId: string | null;
  pointsDelta: number;
  reason: string;
  createdAt: string;
}

export interface CustomerReview {
  id: string;
  restaurantId: string;
  orderId: string | null;
  orderNumber: string;
  tableLabel: string;
  customerName: string;
  rating: number;
  serviceRating: number;
  foodRating: number;
  speedRating: number;
  waiterName: string;
  channel: string;
  comment: string;
  reply: string;
  createdAt: string;
}

export interface ReviewSummary {
  total: number;
  avgRating: number;
  avgServiceRating: number;
  avgFoodRating: number;
  avgSpeedRating: number;
  breakdown: Record<number, number>;
  waiterStats: Array<{
    waiterName: string;
    count: number;
    avgServiceRating: number;
    avgRating: number;
  }>;
}

export interface InventoryCountLine {
  id: string;
  inventoryCountId: string;
  stockId: string;
  stockName: string;
  stockSection?: StockSection;
  unit: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number;
  unitCostXof: number;
  varianceXof: number;
}

export interface InventoryCount {
  id: string;
  restaurantId: string;
  title: string;
  stockSection: 'ALL' | StockSection;
  status: 'PENDING_VALIDATION' | 'VALIDATED';
  notes: string;
  totalVarianceXof: number;
  createdByName: string;
  validatedAt: string | null;
  createdAt: string;
  lines: InventoryCountLine[];
}

export interface StaffShift {
  id: string;
  restaurantId: string;
  userId: string;
  staffName: string;
  role: Role;
  shiftDate: string;
  startTime: string;
  endTime: string;
  notes: string;
  createdAt: string;
}

export interface StaffTimeClock {
  id: string;
  restaurantId: string;
  userId: string;
  staffName: string;
  role: Role;
  clockInAt: string;
  clockOutAt: string | null;
  durationMinutes: number;
  notes: string;
}

export interface B2bInvoiceLine {
  description: string;
  quantity: number;
  unitPriceXof: number;
  lineTotalXof: number;
}

export interface B2bInvoice {
  id: string;
  restaurantId: string;
  invoiceNumber: string;
  docType: 'PROFORMA' | 'INVOICE';
  clientName: string;
  clientCompany: string;
  clientTaxId: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  items: B2bInvoiceLine[];
  subtotalHtXof: number;
  taxRatePercent: number;
  taxXof: number;
  totalTtcXof: number;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'PAID' | 'CANCELLED';
  dueDate: string | null;
  notes: string;
  convertedInvoiceId?: string | null;
  sourceProformaId?: string | null;
  createdAt: string;
}

export interface DeliveryQuoteResult {
  distanceKm: number | null;
  durationMinutes: number | null;
  deliveryFeeXof: number;
  baseFeeXof: number;
  perKmFeeXof: number;
  maxKm: number;
  outOfRange: boolean;
  provider: 'GOOGLE_ROUTES' | 'HAVERSINE_FALLBACK' | 'ZONE_FALLBACK';
  resolvedAddress: string;
  resolvedLat: number | null;
  resolvedLng: number | null;
  restaurantLat: number | null;
  restaurantLng: number | null;
  quotaExceeded: boolean;
}

export type FneClientType = 'B2C' | 'B2B' | 'B2G' | 'B2F';
export type FneInvoiceType = 'SALE' | 'CREDIT_NOTE';

export interface FneSettings {
  fneEnabled: boolean;
  fneMode: 'SANDBOX' | 'PRODUCTION';
  fneNcc: string;
  fneTaxRegime: string;
  fneEstablishment: string;
  fnePointOfSale: string;
  fneApiUrl: string;
  hasFneApiKey: boolean;
}

export interface FneInvoiceLine {
  description: string;
  quantity: number;
  unitPriceHtXof: number;
  taxRatePercent: number;
  lineHtXof: number;
  lineTaxXof: number;
  lineTtcXof: number;
}

export interface FneInvoice {
  id: string;
  restaurantId: string;
  fneReference: string;
  fneToken: string;
  verificationUrl: string;
  qrPayload: string;
  invoiceType: FneInvoiceType;
  sourceType: 'ORDER' | 'B2B_INVOICE' | 'MANUAL';
  sourceId: string | null;
  parentFneId: string | null;
  clientType: FneClientType;
  clientName: string;
  clientCompany: string;
  clientNcc: string;
  clientPhone: string;
  clientEmail: string;
  paymentMethod: string;
  currency: string;
  items: FneInvoiceLine[];
  subtotalHtXof: number;
  taxRatePercent: number;
  taxXof: number;
  otherTaxesXof: number;
  totalTtcXof: number;
  mode: 'SANDBOX' | 'PRODUCTION';
  status: 'CERTIFIED' | 'PENDING_SYNC' | 'FAILED';
  retryCount?: number;
  maxRetries?: number;
  nextRetryAt?: string | null;
  lastRetryAt?: string | null;
  lastError?: string;
  certifiedAt: string;
  createdAt: string;
}

export type AccountingCategory =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'EXPENSE'
  | 'REVENUE';
export type AccountingJournalCode = 'VE' | 'AC' | 'TR' | 'OD' | 'AN';

export interface AccountingAccount {
  id: string;
  restaurantId: string;
  code: string;
  label: string;
  accountClass: number;
  category: AccountingCategory;
  normalSide: 'DEBIT' | 'CREDIT';
  isSystem: boolean;
  active: boolean;
  createdAt: string;
}

export interface AccountingEntryLine {
  id: string;
  entryId: string;
  accountId: string;
  accountCode: string;
  accountLabel: string;
  label: string;
  debitXof: number;
  creditXof: number;
  lineOrder: number;
}

export interface AccountingEntry {
  id: string;
  restaurantId: string;
  entryNumber: string;
  entryDate: string;
  journalCode: AccountingJournalCode;
  reference: string;
  description: string;
  sourceType: string;
  sourceId: string | null;
  status: 'POSTED' | 'REVERSED';
  reversedEntryId: string | null;
  totalDebitXof: number;
  totalCreditXof: number;
  createdAt: string;
  lines: AccountingEntryLine[];
}

export interface AccountingLedgerMovement {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  journalCode: AccountingJournalCode;
  reference: string;
  description: string;
  lineLabel: string;
  debitXof: number;
  creditXof: number;
  runningBalanceXof: number;
  status: string;
}

export interface AccountingTrialBalanceRow {
  accountId: string;
  code: string;
  label: string;
  accountClass: number;
  category: AccountingCategory;
  normalSide: 'DEBIT' | 'CREDIT';
  debitTotalXof: number;
  creditTotalXof: number;
  debitBalanceXof: number;
  creditBalanceXof: number;
}

export interface AccountingIncomeStatement {
  period: { startDate: string | null; endDate: string | null };
  revenues: Array<{ code: string; label: string; amountXof: number }>;
  expenses: Array<{ code: string; label: string; amountXof: number }>;
  totalRevenueXof: number;
  totalExpenseXof: number;
  netResultXof: number;
  vatCollectedXof: number;
  vatDeductibleXof: number;
  vatPayableXof: number;
  treasuryBalances: Array<{ code: string; label: string; balanceXof: number }>;
}

export interface AccountingArchive {
  id: string;
  restaurantId: string;
  periodMonth: string;
  periodStart: string;
  periodEnd: string;
  entryCount: number;
  fneCount: number;
  totalDebitXof: number;
  totalCreditXof: number;
  totalFneTtcXof: number;
  prevArchiveHash: string;
  payloadHash: string;
  archiveHash: string;
  signatureHmac: string;
  triggerMode: 'MANUAL' | 'CRON';
  createdByUserId: string | null;
  createdAt: string;
}

// ── MANAGEMENT WORKSPACE (12 PILLARS INTEGRATION) ────────────────────────────
export type TreasuryAccountType = 'CASH' | 'SAFE' | 'BANK' | 'MOBILE_MONEY';

export interface TreasuryAccount {
  id: string;
  restaurantId: string;
  code: string;
  label: string;
  accountType: TreasuryAccountType;
  syscohadaCode: string;
  balanceXof: number;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TreasuryMovement {
  id: string;
  restaurantId: string;
  treasuryAccountId: string;
  accountCode?: string;
  accountLabel?: string;
  direction: 'IN' | 'OUT';
  amountXof: number;
  category: string;
  label: string;
  reference: string;
  sourceType: string;
  sourceId: string | null;
  transferPairId: string | null;
  createdByUserId: string | null;
  movementDate: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  restaurantId: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  taxId: string;
  category: string;
  paymentTermsDays: number;
  notes: string;
  active: boolean;
  totalBilledXof: number;
  totalPaidXof: number;
  balanceDueXof: number;
  poCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPayment {
  id: string;
  restaurantId: string;
  supplierId: string | null;
  purchaseOrderId: string | null;
  poNumber?: string | null;
  supplierName: string;
  treasuryAccountId: string | null;
  accountLabel?: string | null;
  paymentMethod: string;
  amountXof: number;
  reference: string;
  notes: string;
  paidAt: string;
  createdAt: string;
}

export interface StructuredExpense {
  id: string;
  category: string;
  description: string;
  amountXof: number;
  expenseDate: string;
  treasuryAccountId?: string | null;
  accountLabel?: string | null;
  paymentMethod?: string;
  supplierId?: string | null;
  supplierName?: string | null;
  chargeType?: 'FIXED' | 'VARIABLE';
  status?: 'PAID' | 'PENDING';
  reference?: string;
  notes?: string;
  purchaseOrderId?: string | null;
}

export interface PayrollEntry {
  id: string;
  restaurantId: string;
  memberId: string | null;
  userId: string;
  staffName: string;
  role: Role;
  periodMonth: string;
  workedHours: number;
  baseAmountXof: number;
  hoursAmountXof: number;
  bonusXof: number;
  advanceDeductionXof: number;
  otherDeductionXof: number;
  netAmountXof: number;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  treasuryAccountId: string | null;
  paymentMethod: string;
  paidAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerCreditTransaction {
  id: string;
  restaurantId: string;
  customerId: string;
  customerName?: string;
  orderId: string | null;
  txType: 'CHARGE' | 'REPAYMENT' | 'ADJUSTMENT';
  amountXof: number;
  balanceAfterXof: number;
  treasuryAccountId: string | null;
  paymentMethod: string;
  reference: string;
  notes: string;
  createdByUserId: string | null;
  createdAt: string;
}

export interface ControlAnomaly {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  category:
    | 'CASH_VARIANCE'
    | 'REFUND_RATE'
    | 'STOCK_SHRINKAGE'
    | 'SUPPLIER_OVERDUE'
    | 'CUSTOMER_CREDIT'
    | 'ACCOUNTING_SYNC';
  title: string;
  description: string;
  amountXof?: number;
  targetSection: string;
  detectedAt: string;
}

export interface ProfitabilityMetrics {
  grossSalesXof: number;
  refundsXof: number;
  netSalesXof: number;
  cogsXof: number;
  grossMarginXof: number;
  grossMarginPercent: number;
  foodCostPercent: number;
  payrollCostXof: number;
  laborCostPercent: number;
  primeCostXof: number;
  primeCostPercent: number;
  operatingExpensesXof: number;
  fixedExpensesXof: number;
  variableExpensesXof: number;
  netOperatingProfitXof: number;
  netMarginPercent: number;
  avgTicketXof: number;
  ordersCount: number;
  byChannel: Array<{
    orderType: string;
    ordersCount: number;
    revenueXof: number;
    sharePercent: number;
  }>;
  topMarginItems: Array<{
    name: string;
    qty: number;
    revenueXof: number;
    costXof: number;
    marginXof: number;
    marginPercent: number;
  }>;
}

export interface FinancialSettings {
  autoAccountingSync: boolean;
  cashVarianceToleranceXof: number;
  defaultCustomerCreditLimitXof: number;
  defaultSupplierTermsDays: number;
  payrollOvertimeMultiplier: number;
  fiscalYearStartMonth: number;
  taxRatePercent: number;
  serviceFeePercent: number;
  paymentMode: 'TEST' | 'LIVE';
  paymentProvider: string;
  fneEnabled: boolean;
  fneMode: 'SANDBOX' | 'PRODUCTION';
}

export interface ManagementOverview {
  period: { startDate: string | null; endDate: string | null };
  treasuryTotalXof: number;
  treasuryAccounts: TreasuryAccount[];
  profitability: ProfitabilityMetrics;
  receivablesXof: number;
  payablesXof: number;
  stockValuationXof: number;
  lowStockCount: number;
  pendingExpensesXof: number;
  payrollPendingXof: number;
  unsyncedOperationsEstimate: number;
  anomaliesCount: number;
  anomalies: ControlAnomaly[];
  recentMovements: TreasuryMovement[];
}


