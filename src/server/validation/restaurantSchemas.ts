import { z } from 'zod';

const optionalDateStr = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format de date invalide (attendu YYYY-MM-DD).')
  .or(z.literal(''))
  .optional();

function isValidCalendarDateStr(datePart: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return false;
  const [y, m, d] = datePart.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const strictExpenseDateStr = z
  .string()
  .trim()
  .refine((val) => {
    if (isValidCalendarDateStr(val)) return true;
    const match = val.match(
      /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
    );
    if (!match) return false;
    const [, datePart, hhStr, mmStr, ssStr] = match;
    if (!isValidCalendarDateStr(datePart)) return false;
    const hh = Number(hhStr);
    const mm = Number(mmStr);
    const ss = Number(ssStr);
    return (
      hh >= 0 &&
      hh <= 23 &&
      mm >= 0 &&
      mm <= 59 &&
      ss >= 0 &&
      ss <= 59 &&
      !Number.isNaN(Date.parse(val))
    );
  }, 'Format de date invalide (attendu YYYY-MM-DD ou horodatage ISO avec fuseau).');

const paymentMethodEnum = z.enum([
  'CASH',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'WAVE',
  'CARD',
]);

// ── MENU & RECIPES ──────────────────────────────────────────────────────────
export const createCategorySchema = z
  .object({
    name: z
      .string({ message: 'Nom de catégorie requis.' })
      .trim()
      .min(2, 'Nom de catégorie requis (min. 2 caractères).')
      .max(80),
    station: z.enum(['KITCHEN', 'BAR']).optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  })
  .strip();

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    station: z.enum(['KITCHEN', 'BAR']).optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
    active: z.boolean().optional(),
  })
  .strip();

export const createMenuItemSchema = z
  .object({
    categoryId: z
      .string({ message: 'Catégorie requise.' })
      .trim()
      .min(1, 'Catégorie requise.')
      .max(80),
    name: z
      .string({ message: 'Nom du plat requis.' })
      .trim()
      .min(2, 'Nom du plat requis (min. 2 caractères).')
      .max(120),
    description: z.string().trim().max(800).optional(),
    priceXof: z.coerce
      .number({ message: 'Prix invalide.' })
      .int('Le prix en FCFA doit être un nombre entier.')
      .min(0, 'Le prix doit être positif ou nul.'),
    costPriceXof: z.coerce.number().int('Le coût doit être un entier en FCFA.').min(0).optional(),
    costXof: z.coerce.number().int('Le coût doit être un entier en FCFA.').min(0).optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    prepMinutes: z.coerce.number().int().min(0).max(240).optional(),
    imageUrl: z.string().max(1_500_000).nullable().optional(),
    available: z.boolean().optional(),
    stockTrackingEnabled: z.boolean().optional(),
    stockQuantity: z.coerce.number().finite('Quantité en stock invalide.').min(0).nullable().optional(),
    stockMinQuantity: z.coerce.number().finite('Seuil d’alerte stock invalide.').min(0).optional(),
    stockId: z.string().trim().max(80).nullable().optional(),
    options: z.array(z.record(z.string(), z.unknown())).optional(),
    optionGroups: z.array(z.record(z.string(), z.unknown())).optional(),
    portions: z
      .array(
        z
          .object({
            id: z.string().trim().max(80).optional(),
            label: z.string().trim().min(1, 'Libellé de portion requis.').max(80),
            priceXof: z.coerce.number().int('Le prix de portion doit être un entier en FCFA.').min(0, 'Le prix de portion doit être positif ou nul.'),
            costPriceXof: z.coerce.number().int('Le coût de portion doit être un entier en FCFA.').min(0).nullable().optional(),
            stockMultiplier: z.coerce
              .number()
              .gt(0, 'Le facteur de stock doit être positif.')
              .max(100)
              .optional(),
            isDefault: z.boolean().optional(),
            active: z.boolean().optional(),
          })
          .strip(),
      )
      .max(30)
      .optional(),
    recipeLines: z
      .array(
        z
          .object({
            stockId: z.string().trim().min(1).max(80),
            quantityPerUnit: z.coerce.number().min(0).optional().default(0),
            recipeUnit: z.string().trim().max(24).nullable().optional(),
            isOptional: z.boolean().optional(),
          })
          .strip(),
      )
      .optional(),
  })
  .strip();

export const updateMenuItemSchema = createMenuItemSchema.partial();

export const menuItemStockRestockSchema = z
  .object({
    quantity: z.coerce
      .number({ message: 'Quantité invalide.' })
      .finite('Quantité invalide.')
      .positive('La quantité à ajouter doit être positive.'),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const menuItemStockAdjustmentSchema = z
  .object({
    direction: z.enum(['IN', 'OUT']).optional(),
    quantity: z.coerce
      .number()
      .finite('Quantité invalide.')
      .positive('Quantité positive requise.')
      .optional(),
    quantityDelta: z.coerce
      .number()
      .finite('Variation de stock invalide.')
      .refine((v) => v !== 0, 'Variation de stock non nulle requise.')
      .optional(),
    reason: z
      .string({ message: 'Motif d’ajustement requis.' })
      .trim()
      .min(2, 'Motif d’ajustement requis.')
      .max(240),
  })
  .strip()
  .superRefine((val, ctx) => {
    if (val.quantityDelta === undefined && val.quantity === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'Quantité d’ajustement requise.',
      });
    }
  });

export const updateRecipeSchema = z
  .object({
    lines: z.array(
      z
        .object({
          stockId: z.string().trim().min(1, 'Ingrédient requis.').max(80),
          quantityPerUnit: z.coerce
            .number({ message: 'Quantité invalide.' })
            .min(0, 'La quantité par portion doit être positive ou nulle.')
            .optional()
            .default(0),
          recipeUnit: z.string().trim().max(24).nullable().optional(),
          isOptional: z.boolean().optional(),
        })
        .strip(),
    ),
  })
  .strip();

// ── ORDERS, POS & PAYMENTS ──────────────────────────────────────────────────
export const ordersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    status: z.string().trim().max(40).optional(),
    orderType: z.string().trim().max(40).optional(),
    tableId: z.string().trim().max(80).optional(),
    search: z.string().trim().max(120).optional(),
    q: z.string().trim().max(120).optional(),
    startDate: optionalDateStr,
    endDate: optionalDateStr,
    sortBy: z.string().trim().max(40).optional(),
    sortDir: z.enum(['asc', 'desc']).optional(),
  })
  .strip();

export const createPosOrderSchema = z
  .object({
    orderType: z
      .enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY', 'CLICK_COLLECT'])
      .optional(),
    tableId: z.string().trim().max(80).nullable().optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(40).optional(),
    discountXof: z.coerce.number().int('La remise en FCFA doit être un nombre entier.').min(0).optional(),
    promoCode: z.string().trim().max(60).optional(),
    loyaltyPointsToUse: z.coerce.number().int().min(0).optional(),
    redeemPoints: z.coerce.number().int().min(0).optional(),
    notes: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    items: z
      .array(
        z
          .object({
            menuItemId: z.string().trim().min(1).max(80).optional(),
            comboId: z.string().trim().min(1).max(80).optional(),
            portionId: z.string().trim().max(80).nullable().optional(),
            quantity: z.coerce.number().int().min(1).max(200),
            optionIds: z.array(z.string().trim().max(120)).optional(),
            notes: z.string().trim().max(300).optional(),
          })
          .strip(),
      )
      .optional(),
    combos: z
      .array(
        z
          .object({
            comboId: z.string().trim().min(1).max(80),
            quantity: z.coerce.number().int().min(1).max(50).optional(),
            notes: z.string().trim().max(200).optional(),
          })
          .strip(),
      )
      .optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const itemsLen = Array.isArray(data.items) ? data.items.length : 0;
    const combosLen = Array.isArray(data.combos) ? data.combos.length : 0;
    if (itemsLen === 0 && combosLen === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items'],
        message: 'La commande doit contenir au moins un article ou une formule.',
      });
    }
  });

export const updateOrderStatusSchema = z
  .object({
    status: z.enum(
      ['PENDING', 'IN_PREPARATION', 'READY', 'SERVED', 'CANCELLED'],
      { message: 'Statut de commande invalide.' },
    ),
  })
  .strict();

export const updateOrderItemPrepStatusSchema = z
  .object({
    prepStatus: z.enum(['PREPARING', 'READY', 'SERVED'], {
      message: 'Statut de préparation invalide.',
    }),
    station: z.enum(['KITCHEN', 'BAR']).optional(),
  })
  .strip();

export const updateOrderPrepStatusSchema = updateOrderItemPrepStatusSchema;

export const whatsappReceiptSchema = z
  .object({
    phoneNumber: z.string().trim().max(40).optional(),
    phone: z.string().trim().max(40).optional(),
  })
  .strip();

export const paymentsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    status: z.string().trim().max(40).optional(),
    method: z.string().trim().max(40).optional(),
    search: z.string().trim().max(120).optional(),
    q: z.string().trim().max(120).optional(),
    startDate: optionalDateStr,
    endDate: optionalDateStr,
    sortBy: z.string().trim().max(40).optional(),
    sortDir: z.enum(['asc', 'desc']).optional(),
  })
  .strip();

export const payOrderSchema = z
  .object({
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant invalide.').optional(),
    method: paymentMethodEnum.optional(),
    payments: z
      .array(
        z
          .object({
            amountXof: z.coerce.number().int('Le montant de part en FCFA doit être un nombre entier.').positive('Montant de part invalide.'),
            method: paymentMethodEnum,
            label: z.string().trim().max(80).optional(),
          })
          .strip(),
      )
      .min(1)
      .optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (!data.payments && (!data.method || !data.amountXof)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Moyen de paiement et montant requis.',
      });
    }
  });

export const posPinSwitchSchema = z
  .object({
    userId: z.string().trim().min(1, 'Opérateur requis.').max(80),
    pin: z
      .string()
      .trim()
      .regex(/^\d{4,6}$/, 'Le code PIN doit contenir entre 4 et 6 chiffres.'),
    // Optional explicit tenant is retained only so the service can reject a
    // cross-tenant request with 403. It is never used to select the active
    // tenant, which always comes from the authenticated session.
    restaurantId: z.string().trim().min(1).max(80).optional(),
  })
  .strip();

export const refundPaymentSchema = z
  .object({
    amountXof: z.coerce.number().int('Le montant de remboursement en FCFA doit être un nombre entier.').positive('Montant de remboursement invalide.').optional(),
    reason: z.string().trim().max(300).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strip();

// ── TABLES & FLOOR ──────────────────────────────────────────────────────────
export const createSpaceSchema = z
  .object({
    name: z
      .string({ message: 'Nom d’espace requis.' })
      .trim()
      .min(2, 'Nom d’espace requis (min. 2 caractères).')
      .max(80),
    description: z.string().trim().max(400).optional(),
    sortOrder: z.coerce.number().int().min(0).optional(),
    active: z.boolean().optional(),
  })
  .strip();

export const updateSpaceSchema = createSpaceSchema.partial();

export const createTableSchema = z
  .object({
    spaceId: z.string().trim().max(80).nullable().optional(),
    zone: z.string().trim().min(1).max(60).optional(),
    label: z
      .string({ message: 'Libellé de table requis.' })
      .trim()
      .min(1, 'Libellé de table requis.')
      .max(60),
    capacity: z.coerce.number().int().min(1).max(50).optional(),
    posX: z.coerce.number().optional(),
    posY: z.coerce.number().optional(),
    shape: z.enum(['ROUND', 'SQUARE', 'RECT']).optional(),
    assignedWaiterUserId: z.string().trim().max(80).nullable().optional(),
  })
  .strip();

export const updateTableSchema = createTableSchema.partial();

export const assignQrToTableSchema = z
  .object({
    qrId: z
      .string({ message: 'Identifiant du QR code requis.' })
      .trim()
      .min(1, 'Identifiant du QR code requis.')
      .max(80),
  })
  .strip();

export const transferTableSchema = z
  .object({
    targetTableId: z
      .string({ message: 'Table de destination requise.' })
      .trim()
      .min(1, 'Table de destination requise.')
      .max(80),
  })
  .strip();

export const mergeTablesSchema = z
  .object({
    sourceTableId: z.string().trim().min(1).max(80).optional(),
    targetTableId: z.string().trim().min(1).max(80).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (!data.sourceTableId && !data.targetTableId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sourceTableId'],
        message: 'Table source à fusionner requise.',
      });
    }
  });

export const updateTableStatusSchema = z
  .object({
    status: z.enum(['AVAILABLE', 'OCCUPIED', 'RESERVED'], {
      message: 'Statut de table invalide.',
    }),
  })
  .strict();

// ── STOCKS, PURCHASE ORDERS & ALERTS ────────────────────────────────────────
export const createStockSchema = z
  .object({
    name: z
      .string({ message: 'Nom d’ingrédient requis.' })
      .trim()
      .min(2, 'Nom d’ingrédient requis.')
      .max(120),
    unit: z.string().trim().min(1).max(24).optional(),
    stockSection: z.enum(['KITCHEN', 'BEVERAGE']).optional(),
    stockKind: z.enum(['COMPONENT', 'PRODUCT']).optional(),
    kitchenStockType: z.enum(['RAW_BULK', 'CONTROLLED']).nullable().optional(),
    rawCategory: z.string().trim().max(80).optional(),
    sourceStockId: z.string().trim().max(80).nullable().optional(),
    manualTracking: z.boolean().optional(),
    initialPurchase: z.boolean().optional(),
    priceXof: z.coerce.number().int('Le prix en FCFA doit être un nombre entier.').min(0).optional(),
    categoryId: z.string().trim().max(80).optional(),
    quantity: z.coerce.number().finite('Quantité invalide.').min(0, 'La quantité doit être positive ou nulle.').optional(),
    minThreshold: z.coerce.number().finite('Seuil d’alerte invalide.').min(0, 'Le seuil d’alerte doit être positif ou nul.').optional(),
    unitCostXof: z.coerce.number().int('Le coût unitaire en FCFA doit être un nombre entier.').min(0).optional(),
    supplierName: z.string().trim().max(120).optional(),
  })
  .strip();

export const updateStockSchema = createStockSchema.partial();

export const createRawStockCategorySchema = z
  .object({
    name: z
      .string({ message: 'Nom de catégorie de stock brut requis.' })
      .trim()
      .min(2, 'Nom de catégorie requis (2 caractères min.).')
      .max(80),
  })
  .strip();

export const transferKitchenStockSchema = z
  .object({
    direction: z.enum(['RAW_TO_CONTROLLED', 'CONTROLLED_TO_RAW'], {
      message: 'Direction de transfert cuisine invalide.',
    }),
    sourceStockId: z.string().trim().min(1, 'Stock source requis.').max(80),
    targetStockId: z.string().trim().max(80).nullable().optional(),
    quantity: z.coerce
      .number({ message: 'Quantité invalide.' })
      .finite('Quantité invalide.')
      .positive('La quantité transférée doit être strictement positive.'),
    unit: z.string().trim().min(1).max(24).optional(),
    createControlledIfMissing: z.boolean().optional(),
    createRawIfMissing: z.boolean().optional(),
    sourceRawCategory: z.string().trim().max(80).optional(),
    targetRawCategory: z.string().trim().max(80).optional(),
    targetName: z.string().trim().min(2).max(120).optional(),
    targetUnit: z.string().trim().min(1).max(24).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const stockControlImportLineSchema = z
  .object({
    rawStockId: z.string().trim().min(1, 'Stock brut source requis.').max(80),
    targetControlledStockId: z.string().trim().max(80).nullable().optional(),
    quantity: z.coerce
      .number({ message: 'Quantité invalide.' })
      .finite('Quantité invalide.')
      .positive('La quantité importée doit être strictement positive.'),
    unit: z.string().trim().min(1).max(24).optional(),
    targetName: z.string().trim().min(2).max(120).optional(),
    targetUnit: z.string().trim().min(1).max(24).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const openStockControlSessionSchema = z
  .object({
    notes: z.string().trim().max(400).optional(),
    imports: z
      .array(stockControlImportLineSchema)
      .min(1, 'Importez au moins un élément du stock brut cuisine pour ouvrir la session.')
      .max(100),
  })
  .strip();

export const importToStockControlSessionSchema = z
  .object({
    imports: z
      .array(stockControlImportLineSchema)
      .min(1, 'Sélectionnez au moins un élément du stock brut cuisine à importer.')
      .max(100),
  })
  .strip();

export const closeStockControlSessionSchema = z
  .object({
    notes: z.string().trim().max(400).optional(),
  })
  .strip();

export const reportManualStockDecreaseSchema = z
  .object({
    quantity: z.coerce
      .number({ message: 'Quantité invalide.' })
      .finite('Quantité invalide.')
      .positive('Quantité de sortie positive requise.'),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const moveStockSchema = z
  .object({
    movementType: z.enum(['IN', 'OUT', 'LOSS', 'INVENTORY'], {
      message: 'Type de mouvement invalide.',
    }),
    quantity: z.coerce.number().finite('Quantité invalide.').min(0, 'Quantité invalide.'),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const createPurchaseOrderSchema = z
  .object({
    supplierId: z.string().trim().max(80).nullable().optional(),
    supplierName: z
      .string({ message: 'Nom du fournisseur requis.' })
      .trim()
      .min(2, 'Nom du fournisseur requis.')
      .max(120),
    notes: z.string().trim().max(500).optional(),
    expectedDate: z.string().trim().max(40).nullable().optional(),
    dueDate: z.string().trim().max(40).nullable().optional(),
    status: z.enum(['DRAFT', 'ORDERED']).optional(),
    items: z
      .array(
        z
          .object({
            stockId: z.string().trim().min(1).max(80),
            quantity: z.coerce.number().finite('Quantité invalide.').positive('Quantité positive requise.'),
            unitCostXof: z.coerce.number().int('Le coût unitaire en FCFA doit être un nombre entier.').min(0).optional(),
          })
          .strip(),
      )
      .min(1, 'Ajoutez au moins une ligne au bon de commande.'),
  })
  .strip();

export const updatePurchaseOrderStatusSchema = z
  .object({
    status: z.enum(['ORDERED', 'RECEIVED', 'CANCELLED'], {
      message: 'Statut de bon de commande invalide.',
    }),
  })
  .strict();

export const stockAlertConfigSchema = z
  .object({
    inAppEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    recipientEmails: z.string().trim().max(500).optional(),
    smtpHost: z.string().trim().max(160).optional(),
    smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().trim().max(160).optional(),
    smtpPass: z.string().max(200).optional(),
    smtpFrom: z.string().trim().max(160).optional(),
  })
  .strip();

export const markNotificationsReadSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
  })
  .strip();

// ── STAFF & SHIFT ───────────────────────────────────────────────────────────
const staffUsernameSchema = z
  .string()
  .trim()
  .min(3, 'L’identifiant doit contenir au moins 3 caractères.')
  .max(40, 'L’identifiant ne doit pas dépasser 40 caractères.')
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    'L’identifiant ne peut contenir que des lettres, chiffres, points (.), tirets (-) ou underscores (_).',
  );

export const createStaffSchema = z
  .object({
    fullName: z
      .string({ message: 'Nom complet requis.' })
      .trim()
      .min(2, 'Nom complet requis (min. 2 caractères).')
      .max(120),
    email: z
      .union([
        z.string().trim().email('Adresse e-mail invalide.').max(160),
        z.literal(''),
      ])
      .optional()
      .nullable(),
    username: z
      .union([staffUsernameSchema, z.literal('')])
      .optional()
      .nullable(),
    phone: z.string().trim().max(40).optional(),
    role: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_BAR'], {
      message: 'Rôle employé invalide.',
    }),
    password: z.string().max(200).optional(),
    pin: z
      .union([
        z.string().trim().regex(/^\d{4,6}$/, 'Le code PIN caisse doit contenir 4 à 6 chiffres.'),
        z.literal(''),
      ])
      .optional(),
    customPermissions: z.array(z.string().trim().max(60)).optional(),
    employmentType: z.enum(['MONTHLY', 'SALARIED', 'HOURLY', 'HYBRID']).optional(),
    baseSalaryXof: z.coerce.number().int().min(0).optional(),
    hourlyRateXof: z.coerce.number().int().min(0).optional(),
    defaultBonusXof: z.coerce.number().int().min(0).optional(),
  })
  .strip()
  .superRefine((val, ctx) => {
    const hasEmail = typeof val.email === 'string' && val.email.trim().length > 0;
    const hasUsername =
      typeof val.username === 'string' && val.username.trim().length > 0;
    const hasPassword =
      typeof val.password === 'string' && val.password.trim().length > 0;
    const hasPin = typeof val.pin === 'string' && val.pin.trim().length > 0;

    if (!hasEmail && !hasUsername && !hasPin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['username'],
        message: 'Fournissez un identifiant de connexion, une adresse e-mail ou un code PIN.',
      });
    }
    if ((hasUsername || (!hasEmail && !hasPin)) && !hasEmail && !hasPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message:
          'Un mot de passe (min. 8 caractères) est requis lorsque l’employé utilise un identifiant sans e-mail.',
      });
    }
  });

export const updateStaffSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']).optional(),
    role: z.enum(['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_BAR']).optional(),
    customPermissions: z.array(z.string().trim().max(60)).optional(),
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z
      .union([
        z.string().trim().email('Adresse e-mail invalide.').max(160),
        z.literal(''),
      ])
      .nullable()
      .optional(),
    username: z
      .union([staffUsernameSchema, z.literal('')])
      .nullable()
      .optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    newPassword: z.string().max(200).optional(),
    pin: z
      .union([
        z.string().trim().regex(/^\d{4,6}$/, 'Le code PIN caisse doit contenir 4 à 6 chiffres.'),
        z.literal(''),
      ])
      .nullable()
      .optional(),
    employmentType: z.enum(['MONTHLY', 'SALARIED', 'HOURLY', 'HYBRID']).optional(),
    baseSalaryXof: z.coerce.number().int().min(0).optional(),
    hourlyRateXof: z.coerce.number().int().min(0).optional(),
    defaultBonusXof: z.coerce.number().int().min(0).optional(),
  })
  .strip();

// ── CUSTOMERS & RESERVATIONS ────────────────────────────────────────────────
export const createCustomerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Nom requis.').max(120),
    phone: z.string().trim().min(4, 'Téléphone requis.').max(40),
    email: z.string().trim().max(160).optional(),
    preferences: z.string().trim().max(400).optional(),
    creditLimitXof: z.coerce.number().int().min(0).optional(),
  })
  .strip();

export const updateCustomerSchema = createCustomerSchema.partial();

export const createReservationSchema = z
  .object({
    customerName: z.string().trim().min(2, 'Nom requis.').max(120),
    customerPhone: z.string().trim().min(4, 'Téléphone requis.').max(40),
    customerEmail: z.string().trim().max(160).optional(),
    partySize: z.coerce.number().int().min(1).max(100).optional(),
    durationMinutes: z.coerce.number().int().min(15).max(720).optional(),
    reservedAt: z.string().trim().min(4, 'Date/heure requise.').max(60),
    tableId: z.string().trim().max(80).nullable().optional(),
    notes: z.string().trim().max(500).optional(),
    depositPaidXof: z.coerce.number().int().min(0).optional(),
    notifyWhatsapp: z.boolean().optional(),
  })
  .strip();

export const updateReservationSchema = createReservationSchema
  .extend({
    status: z
      .enum(['PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED'])
      .optional(),
  })
  .partial();

export const updateReservationStatusSchema = z
  .object({
    status: z.enum(
      ['PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED'],
      {
        message: 'Statut de réservation invalide.',
      },
    ),
  })
  .strict();

// ── FINANCE, SETTINGS, SUBSCRIPTIONS, TICKETS & AUDIT ───────────────────────
export const dateRangeQuerySchema = z
  .object({
    startDate: optionalDateStr,
    endDate: optionalDateStr,
  })
  .strip();

export const createExpenseSchema = z
  .object({
    category: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().min(1).max(200).optional(),
    label: z.string().trim().min(1).max(160).optional(),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant positif requis.'),
    expenseDate: strictExpenseDateStr.optional(),
    spentAt: strictExpenseDateStr.optional(),
    treasuryAccountId: z.string().trim().max(80).nullable().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    supplierId: z.string().trim().max(80).nullable().optional(),
    chargeType: z.enum(['FIXED', 'VARIABLE']).optional(),
    status: z.enum(['PAID', 'PENDING']).optional(),
    reference: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (!data.description && !data.label) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['description'],
        message: 'Libellé de dépense requis.',
      });
    }
  });

export const updateExpenseSchema = z
  .object({
    category: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().min(1).max(200).optional(),
    label: z.string().trim().min(1).max(160).optional(),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant positif requis.').optional(),
    expenseDate: strictExpenseDateStr.optional(),
    spentAt: strictExpenseDateStr.optional(),
    treasuryAccountId: z.string().trim().max(80).nullable().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    supplierId: z.string().trim().max(80).nullable().optional(),
    chargeType: z.enum(['FIXED', 'VARIABLE']).optional(),
    status: z.enum(['PAID', 'PENDING']).optional(),
    reference: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strip();

export const updateSettingsSchema = z
  .object({
    name: z.string().trim().max(140).nullable().optional(),
    logoUrl: z.string().max(1_500_000).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    address: z.string().trim().max(240).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    openingHours: z.string().trim().max(160).nullable().optional(),
    taxRatePercent: z.coerce.number().min(0).max(50).nullable().optional(),
    paymentMode: z.enum(['TEST', 'LIVE']).nullable().optional(),
    paymentProvider: z.string().trim().max(60).optional(),
    paymentGatewayUrl: z.string().trim().max(400).optional(),
    paymentPublicKey: z.string().trim().max(300).optional(),
    paymentSecretKey: z.string().max(300).optional(),
    paymentWebhookSecret: z.string().max(300).optional(),
    printerSettings: z
      .object({
        paperWidth: z.enum(['58mm', '80mm']).optional(),
        connectionType: z.enum(['BROWSER', 'NETWORK_ESCPOS', 'WEB_SERIAL']).optional(),
        printerHost: z.string().trim().max(253).optional(),
        printerPort: z.coerce.number().int().min(1).max(65535).optional(),
        autoPrintReceipt: z.boolean().optional(),
        autoPrintKitchenTicket: z.boolean().optional(),
      })
      .strip()
      .optional(),
    whatsappEnabled: z.boolean().optional(),
    whatsappPhoneNumberId: z.string().trim().max(60).optional(),
    whatsappAccessToken: z.string().max(400).optional(),
    storefrontEnabled: z.boolean().optional(),
    deliveryEnabled: z.boolean().optional(),
    latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
    longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
    deliveryBaseFeeXof: z.coerce.number().int('Les frais de livraison en FCFA doivent être un nombre entier.').min(0).max(100000).optional(),
    deliveryPerKmXof: z.coerce.number().int('Le tarif au kilomètre en FCFA doit être un nombre entier.').min(0).max(50000).optional(),
    deliveryMaxKm: z.coerce.number().min(1).max(200).optional(),
    deliveryZones: z
      .array(
        z
          .object({
            id: z.string().trim().max(80).optional(),
            name: z.string().trim().max(120),
            feeXof: z.coerce.number().int().min(0),
            minOrderXof: z.coerce.number().int().min(0).optional(),
          })
          .strip(),
      )
      .max(50)
      .optional(),
    pickupSlots: z.array(z.string().trim().max(80)).max(50).optional(),
    loyaltyEnabled: z.boolean().optional(),
    loyaltyPointsPer1000Xof: z.coerce.number().int().min(0).max(200).optional(),
    loyaltyXofPerPoint: z.coerce.number().int().min(1).max(1000).optional(),
    reservationEnabled: z.boolean().optional(),
    reservationDepositXof: z.coerce.number().int('L’acompte en FCFA doit être un nombre entier.').min(0).max(1000000).optional(),
    reservationConditions: z.string().trim().max(1500).optional(),
    stockOutPolicy: z.enum(['ALLOW_NEGATIVE', 'BLOCK_ON_INSUFFICIENT']).optional(),
  })
  .strip();

export const subscriptionCheckoutSchema = z
  .object({
    planId: z.string().trim().min(1).max(80).optional(),
    planCode: z.string().trim().min(2).max(40).optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    autoRenew: z.boolean().optional(),
    isRenewal: z.boolean().optional(),
    phone: z.string().trim().max(40).optional(),
  })
  .strip();

export const subscriptionVerifySchema = z
  .object({
    token: z.string().trim().min(2).max(200).optional(),
    paymentToken: z.string().trim().min(2).max(200).optional(),
    invoiceId: z.string().trim().max(80).optional(),
  })
  .strip();

export const autoRenewSchema = z
  .object({
    autoRenew: z.boolean(),
    preferredPaymentMethod: z.string().trim().max(40).optional(),
  })
  .strip();

export const renewSubscriptionSchema = z
  .object({
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
  })
  .strip();

export const printEscposSchema = z
  .object({
    orderId: z.string().trim().max(80).optional(),
    target: z.enum(['RECEIPT', 'KITCHEN', 'TEST']).optional(),
    kind: z.enum(['RECEIPT', 'KITCHEN']).optional(),
    orderNumber: z.string().trim().min(1).max(80).optional(),
    tableLabel: z.string().trim().max(80).nullable().optional(),
    customerName: z.string().trim().max(120).optional(),
    stationLabel: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(1000).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    paymentReference: z.string().trim().max(120).optional(),
    paidAmountXof: z.number().int().nonnegative().optional(),
    totalXof: z.number().int().nonnegative().optional(),
    items: z.array(z.object({
      name: z.string().trim().min(1).max(160),
      quantity: z.number().int().positive().max(10000),
      lineTotalXof: z.number().int().nonnegative().optional(),
      optionsSummary: z.string().trim().max(500).optional(),
      notes: z.string().trim().max(500).optional(),
    }).strip()).max(100).optional(),
    sendNetwork: z.boolean().optional(),
    printerHost: z.string().trim().max(253).optional(),
    printerPort: z.number().int().min(1).max(65535).optional(),
  })
  .strip();

export const createTicketSchema = z
  .object({
    subject: z.string().trim().min(3, 'Objet requis.').max(160),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    category: z.string().trim().max(60).optional(),
    message: z.string().trim().min(3, 'Message requis.').max(4000),
  })
  .strip();

export const auditLogsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    action: z.string().trim().max(80).optional(),
    targetType: z.string().trim().max(80).optional(),
    search: z.string().trim().max(120).optional(),
    q: z.string().trim().max(120).optional(),
    startDate: optionalDateStr,
    endDate: optionalDateStr,
    sortDir: z.enum(['asc', 'desc']).optional(),
  })
  .strip();

// ── OPERATIONS ROUTES (COMBOS, PROMOS, REGISTER, LOYALTY, SHIFTS, B2B) ──────
export const createComboSchema = z
  .object({
    name: z.string().trim().min(2, 'Nom de formule requis.').max(120),
    description: z.string().trim().max(400).optional(),
    priceXof: z.coerce.number().int('Le prix en FCFA doit être un nombre entier.').min(0).optional(),
    basePriceXof: z.coerce.number().int('Le prix de base en FCFA doit être un nombre entier.').min(0).optional(),
    discountPercent: z.coerce
      .number()
      .int('Le taux de réduction doit être un entier compris entre 0 % et 20 %.')
      .min(0, 'Le taux de réduction doit être compris entre 0 % et 20 %.')
      .max(20, 'Le taux de réduction d’un combo ne peut pas dépasser 20 %.')
      .optional(),
    imageUrl: z.string().trim().max(2_000_000).optional(),
    isDailySpecial: z.boolean().optional(),
    active: z.boolean().optional(),
    items: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .strip();

export const updateComboSchema = createComboSchema.partial();

export const createPromotionSchema = z
  .object({
    name: z
      .string({ message: 'Libellé de promotion requis.' })
      .trim()
      .min(2, 'Libellé de promotion requis (min. 2 caractères).')
      .max(120),
    promoType: z.enum(['HAPPY_HOUR', 'PROMO_CODE']).optional(),
    discountType: z.enum(['PERCENT', 'FIXED_XOF']).optional(),
    discountValue: z.coerce.number().int('La valeur de remise doit être un nombre entier.').positive('Valeur de remise positive requise.'),
    code: z.string().trim().max(40).optional(),
    minOrderXof: z.coerce.number().int('Le montant minimum en FCFA doit être un nombre entier.').min(0).optional(),
    days: z.array(z.coerce.number().int().min(0).max(6)).optional(),
    startTime: z.string().trim().max(10).optional(),
    endTime: z.string().trim().max(10).optional(),
    categoryId: z.string().trim().max(80).nullable().optional(),
    maxUses: z.union([z.coerce.number().int().min(1), z.literal(''), z.null()]).optional(),
  })
  .strip();

export const updatePromotionSchema = createPromotionSchema.partial();

export const registerQuerySchema = z
  .object({
    month: z.string().trim().max(12).optional(),
    day: optionalDateStr,
  })
  .strip();

export const openRegisterSchema = z
  .object({
    openingFloatXof: z.coerce.number().int().min(0).optional(),
    openingCashXof: z.coerce.number().int().min(0).optional(),
    notes: z.string().trim().max(300).optional(),
  })
  .strip();

export const closeRegisterSchema = z
  .object({
    countedCashXof: z.coerce.number().int().min(0).optional(),
    countedMobileXof: z.coerce.number().int().min(0).optional(),
    countedCardXof: z.coerce.number().int().min(0).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strip();

export const adjustLoyaltySchema = z
  .object({
    pointsDelta: z.coerce.number().int(),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

export const replyReviewSchema = z
  .object({
    reply: z.string().trim().min(2, 'Réponse requise.').max(1000),
  })
  .strip();

export const createInventoryCountSchema = z
  .object({
    title: z.string().trim().max(160).optional(),
    stockSection: z.enum(['ALL', 'KITCHEN', 'BEVERAGE']).optional(),
    notes: z.string().trim().max(400).optional(),
    validateImmediately: z.boolean().optional(),
    lines: z
      .array(
        z
          .object({
            stockId: z.string().trim().min(1).max(80),
            countedQty: z.coerce.number().finite('Quantité comptée invalide.').min(0, 'Quantité comptée invalide.'),
          })
          .strip(),
      )
      .min(1, 'Saisissez au moins une ligne de comptage.'),
  })
  .strip();

export const recordWasteSchema = z
  .object({
    quantity: z.coerce.number().finite('Quantité perdue invalide.').positive('Quantité perdue positive requise.'),
    wasteCategory: z.enum(['EXPIRED', 'BROKEN', 'COMPLIMENTARY']).optional(),
    wasteType: z.string().trim().max(40).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strip();

export const createShiftSchema = z
  .object({
    userId: z.string().trim().min(1, 'Employé requis.').max(80),
    shiftDate: z.string().trim().min(8).max(20),
    startTime: z.string().trim().min(4).max(10),
    endTime: z.string().trim().min(4).max(10),
    notes: z.string().trim().max(300).optional(),
  })
  .strip();

export const clockWithPinSchema = z
  .object({
    userId: z.string().trim().min(1, 'Collaborateur requis.').max(80),
    pin: z
      .string()
      .trim()
      .regex(/^\d{4,6}$/, 'Le code PIN doit contenir entre 4 et 6 chiffres.'),
    action: z.enum(['AUTO', 'IN', 'OUT']).optional(),
    notes: z.string().trim().max(300).optional(),
  })
  .strip();

export const createB2bInvoiceSchema = z
  .object({
    docType: z.enum(['PROFORMA', 'INVOICE']).optional(),
    clientName: z.string().trim().min(2, 'Nom client B2B requis.').max(160),
    clientEmail: z.string().trim().max(160).optional(),
    clientPhone: z.string().trim().max(40).optional(),
    clientCompany: z.string().trim().max(160).optional(),
    clientTaxId: z.string().trim().max(80).optional(),
    clientAddress: z.string().trim().max(240).optional(),
    taxRatePercent: z.coerce.number().min(0).max(100).optional(),
    items: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(240),
            quantity: z.coerce.number().int('La quantité doit être un nombre entier.').positive(),
            unitPriceXof: z.coerce.number().int('Le prix unitaire en FCFA doit être un nombre entier.').min(0),
          })
          .strip(),
      )
      .min(1, 'Ajoutez au moins une ligne au document B2B.'),
  })
  .strip();

export const updateB2bInvoiceSchema = createB2bInvoiceSchema.partial();

export const updateB2bStatusSchema = z
  .object({
    status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'PAID', 'CANCELLED'], {
      message: 'Statut B2B invalide.',
    }),
  })
  .strict();

export const sendB2bInvoiceSchema = z
  .object({
    channel: z.enum(['EMAIL', 'WHATSAPP', 'BOTH']).optional(),
    recipientEmail: z
      .string()
      .trim()
      .email('Adresse e-mail invalide.')
      .max(160)
      .or(z.literal(''))
      .optional(),
    recipientPhone: z.string().trim().max(40).optional(),
  })
  .strip();

export const createBranchVenueSchema = z
  .object({
    name: z.string().trim().min(2, 'Nom du site requis.').max(120),
    city: z.string().trim().max(80).optional(),
    address: z.string().trim().max(240).optional(),
    phone: z.string().trim().max(40).optional(),
  })
  .strip();

// ── RESERVATIONS CALENDAR & WHATSAPP ─────────────────────────────────────────
export const reservationsQuerySchema = z
  .object({
    date: optionalDateStr,
    status: z
      .enum(['ALL', 'PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED', 'EXPIRED'])
      .optional(),
  })
  .strip();

export const sendReservationWhatsappSchema = z
  .object({
    customMessage: z.string().trim().max(4096).optional(),
    confirmReservation: z.boolean().optional(),
  })
  .strip();

// ── FNE (FACTURE NORMALISEE ELECTRONIQUE) ────────────────────────────────────
export const updateFneSettingsSchema = z
  .object({
    fneEnabled: z.boolean().optional(),
    fneMode: z.enum(['SANDBOX', 'PRODUCTION']).optional(),
    fneNcc: z.string().trim().max(40).optional(),
    fneTaxRegime: z.string().trim().max(20).optional(),
    fneEstablishment: z.string().trim().max(120).optional(),
    fnePointOfSale: z.string().trim().max(40).optional(),
    fneApiUrl: z.string().trim().max(400).optional(),
    fneApiKey: z.string().max(400).optional(),
    clearFneApiKey: z.boolean().optional(),
  })
  .strip();

export const certifyFneInvoiceSchema = z
  .object({
    sourceType: z.enum(['ORDER', 'B2B_INVOICE', 'MANUAL']).optional(),
    sourceId: z.string().trim().max(80).nullable().optional(),
    clientType: z.enum(['B2C', 'B2B', 'B2G', 'B2F']).optional(),
    clientName: z.string().trim().max(160).optional(),
    clientCompany: z.string().trim().max(160).optional(),
    clientNcc: z.string().trim().max(40).optional(),
    clientPhone: z.string().trim().max(40).optional(),
    clientEmail: z.string().trim().max(160).optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    taxRatePercent: z.coerce.number().min(0).max(30).optional(),
    otherTaxesXof: z.coerce.number().int().min(0).optional(),
    items: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(240),
            quantity: z.coerce.number().int('La quantité doit être un nombre entier.').positive(),
            unitPriceHtXof: z.coerce.number().int('Le prix HT en FCFA doit être un nombre entier.').min(0),
            taxRatePercent: z.coerce.number().min(0).max(30).optional(),
          })
          .strip(),
      )
      .optional(),
  })
  .strip();

export const createFneCreditNoteSchema = z
  .object({
    amountTtcXof: z.coerce.number().int('Le montant TTC en FCFA doit être un nombre entier.').positive('Montant positif requis.').optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .strip();

// ── COMPTABILITE SYSCOHADA ───────────────────────────────────────────────────
export const accountingQuerySchema = z
  .object({
    startDate: optionalDateStr,
    endDate: optionalDateStr,
    journalCode: z.enum(['VE', 'AC', 'TR', 'OD', 'AN']).or(z.literal('')).optional(),
    accountId: z.string().trim().max(80).optional(),
  })
  .strip();

export const createAccountingAccountSchema = z
  .object({
    code: z
      .string({ message: 'Code compte SYSCOHADA requis.' })
      .trim()
      .regex(/^\d{3,8}$/, 'Le code compte doit comporter 3 à 8 chiffres.'),
    label: z
      .string({ message: 'Libellé du compte requis.' })
      .trim()
      .min(2, 'Libellé du compte requis.')
      .max(140),
    category: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'EXPENSE', 'REVENUE']).optional(),
    normalSide: z.enum(['DEBIT', 'CREDIT']).optional(),
  })
  .strip();

export const toggleAccountingAccountSchema = z
  .object({
    active: z.boolean(),
  })
  .strict();

export const createAccountingEntrySchema = z
  .object({
    entryDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date d’écriture invalide (YYYY-MM-DD).'),
    journalCode: z.enum(['VE', 'AC', 'TR', 'OD', 'AN']),
    reference: z.string().trim().max(80).optional(),
    description: z.string().trim().min(2, 'Libellé requis.').max(240),
    lines: z
      .array(
        z
          .object({
            accountId: z.string().trim().min(1).max(80),
            label: z.string().trim().max(200).optional(),
            debitXof: z.coerce.number().int().min(0),
            creditXof: z.coerce.number().int().min(0),
          })
          .strip(),
      )
      .min(2, 'Au moins 2 lignes comptables requises.'),
  })
  .strip();

export const createAccountingArchiveSchema = z
  .object({
    periodMonth: z
      .string({ message: 'Période comptable requise.' })
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'Format de période invalide (attendu YYYY-MM).'),
  })
  .strip();

// ── ESPACE DE GESTION INTÉGRÉ (TRÉSORERIE, FOURNISSEURS, PAIE, CRÉDITS, PARAMÈTRES) ──
export const treasuryQuerySchema = z
  .object({
    accountId: z.string().trim().max(80).optional(),
    startDate: optionalDateStr,
    endDate: optionalDateStr,
    direction: z.enum(['IN', 'OUT']).or(z.literal('')).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strip();

export const createTreasuryAccountSchema = z
  .object({
    label: z.string().trim().min(2, 'Libellé du compte requis.').max(120),
    accountType: z.enum(['CASH', 'SAFE', 'BANK', 'MOBILE_MONEY']),
    syscohadaCode: z
      .string()
      .trim()
      .regex(/^\d{3,8}$/, 'Le code SYSCOHADA doit comporter 3 à 8 chiffres.')
      .optional(),
    initialBalanceXof: z.coerce.number().int().min(0).optional(),
  })
  .strip();

export const updateTreasuryAccountSchema = z
  .object({
    label: z.string().trim().min(2, 'Libellé du compte requis.').max(120).optional(),
    active: z.boolean().optional(),
  })
  .strip();

export const manualTreasuryMovementSchema = z
  .object({
    treasuryAccountId: z.string().trim().min(1, 'Compte de trésorerie requis.').max(80),
    direction: z.enum(['IN', 'OUT']),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant positif requis.'),
    category: z.string().trim().max(40).optional(),
    label: z.string().trim().min(2, 'Libellé requis.').max(220),
    reference: z.string().trim().max(80).optional(),
    movementDate: optionalDateStr,
  })
  .strip();

export const transferTreasurySchema = z
  .object({
    fromAccountId: z.string().trim().min(1, 'Compte source requis.').max(80),
    toAccountId: z.string().trim().min(1, 'Compte destination requis.').max(80),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant de transfert positif requis.'),
    reference: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(300).optional(),
    movementDate: optionalDateStr,
  })
  .strip();

export const createSupplierSchema = z
  .object({
    name: z.string().trim().min(2, 'Nom du fournisseur requis.').max(140),
    contactName: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().max(160).optional(),
    address: z.string().trim().max(240).optional(),
    taxId: z.string().trim().max(80).optional(),
    category: z.string().trim().max(60).optional(),
    paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strip();

export const updateSupplierSchema = createSupplierSchema
  .extend({
    active: z.boolean().optional(),
  })
  .partial();

export const recordSupplierPaymentSchema = z
  .object({
    purchaseOrderId: z.string().trim().max(80).nullable().optional(),
    supplierId: z.string().trim().max(80).nullable().optional(),
    supplierName: z.string().trim().max(140).optional(),
    treasuryAccountId: z.string().trim().max(80).nullable().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant positif requis.'),
    reference: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
    paidAt: optionalDateStr,
  })
  .strip();

export const payrollQuerySchema = z
  .object({
    periodMonth: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'Format de période invalide (YYYY-MM).')
      .optional(),
  })
  .strip();

export const generatePayrollSchema = z
  .object({
    periodMonth: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'Format de période invalide (YYYY-MM).')
      .optional(),
  })
  .strip();

export const updatePayrollEntrySchema = z
  .object({
    baseAmountXof: z.coerce.number().int().min(0).optional(),
    hoursAmountXof: z.coerce.number().int().min(0).optional(),
    bonusXof: z.coerce.number().int().min(0).optional(),
    advanceDeductionXof: z.coerce.number().int().min(0).optional(),
    otherDeductionXof: z.coerce.number().int().min(0).optional(),
    status: z.enum(['DRAFT', 'APPROVED']).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strip();

export const payPayrollEntrySchema = z
  .object({
    treasuryAccountId: z.string().trim().max(80).nullable().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
  })
  .strip();

export const customerCreditTxSchema = z
  .object({
    txType: z.enum(['CHARGE', 'REPAYMENT', 'ADJUSTMENT']),
    amountXof: z.coerce
      .number()
      .int('Le montant en FCFA doit être un nombre entier.')
      .refine((v) => Number.isFinite(v) && v !== 0, 'Montant non nul requis.'),
    treasuryAccountId: z.string().trim().max(80).nullable().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    reference: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
    orderId: z.string().trim().max(80).nullable().optional(),
    allowOverLimit: z.boolean().optional(),
  })
  .strip();

export const updateCustomerCreditLimitSchema = z
  .object({
    creditLimitXof: z.coerce.number().int('Le plafond en FCFA doit être un nombre entier.').min(0, 'Plafond positif ou nul requis.'),
  })
  .strip();

export const updateFinancialSettingsSchema = z
  .object({
    autoAccountingSync: z.boolean().optional(),
    cashVarianceToleranceXof: z.coerce.number().int().min(0).optional(),
    defaultCustomerCreditLimitXof: z.coerce.number().int().min(0).optional(),
    defaultSupplierTermsDays: z.coerce.number().int().min(0).max(365).optional(),
    payrollOvertimeMultiplier: z.coerce.number().min(1).max(3).optional(),
    fiscalYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
    taxRatePercent: z.coerce.number().min(0).max(30).optional(),
    serviceFeePercent: z.coerce.number().min(0).max(25).optional(),
  })
  .strip();

export const runDiagnosticSchema = z
  .object({
    probeNetwork: z.boolean().optional(),
  })
  .strip();

export const runIntegrityTestsSchema = z.object({}).strip();
