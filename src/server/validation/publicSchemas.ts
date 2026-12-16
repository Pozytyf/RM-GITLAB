import { z } from 'zod';

const paymentMethodEnum = z.enum([
  'CASH',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'WAVE',
  'CARD',
]);

export const contactLeadSchema = z
  .object({
    website: z.string().max(200).optional(),
    fullName: z.string().trim().max(120).optional(),
    email: z.string().trim().max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    restaurantName: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    message: z.string().trim().max(2000).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (data.website && data.website.trim().length > 0) return;
    if (!data.fullName || data.fullName.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fullName'],
        message: 'Veuillez renseigner votre nom complet.',
      });
    }
    if (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Veuillez renseigner une adresse e-mail valide.',
      });
    }
    if (!data.message || data.message.length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'Veuillez saisir un message d’au moins 5 caractères.',
      });
    }
  });

export const demoRequestSchema = z
  .object({
    website: z.string().max(200).optional(),
    fullName: z.string().trim().max(120).optional(),
    email: z.string().trim().max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    restaurantName: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    message: z.string().trim().max(2000).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (data.website && data.website.trim().length > 0) return;
    if (!data.fullName || data.fullName.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fullName'],
        message: 'Veuillez renseigner votre nom complet.',
      });
    }
    if (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Veuillez renseigner une adresse e-mail valide.',
      });
    }
    if (!data.restaurantName || data.restaurantName.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['restaurantName'],
        message: 'Veuillez indiquer le nom de votre restaurant.',
      });
    }
  });

export const publicReservationSchema = z
  .object({
    website: z.string().max(200).optional(),
    restaurantId: z.string().trim().max(80).optional(),
    slug: z.string().trim().max(120).optional(),
    idempotencyKey: z.string().trim().max(80).optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(30).optional(),
    customerEmail: z.string().trim().max(150).optional(),
    partySize: z.coerce.number().int().min(1).max(50).optional(),
    reservedAt: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
    acceptedConditions: z.boolean().optional(),
    paymentMethod: z.string().trim().max(40).optional(),
    paymentPhone: z.string().trim().max(40).optional(),
    depositPaidXof: z.coerce.number().int('L’acompte en FCFA doit être un nombre entier.').nonnegative().optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (data.website && data.website.trim().length > 0) return;
    if (!data.restaurantId && !data.slug) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['restaurantId'],
        message: 'Veuillez sélectionner un restaurant.',
      });
    }
  });

export const publicReservationCheckoutSchema = z
  .object({
    website: z.string().max(200).optional(),
    restaurantId: z.string().trim().max(80).optional(),
    slug: z.string().trim().max(120).optional(),
    idempotencyKey: z.string().trim().max(80).optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(30).optional(),
    customerEmail: z.string().trim().max(150).optional(),
    partySize: z.coerce.number().int().min(1).max(50).optional(),
    reservedAt: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
    acceptedConditions: z.boolean().optional(),
    paymentMethod: z
      .enum(['WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'CARD'])
      .optional(),
    paymentPhone: z.string().trim().max(40).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (data.website && data.website.trim().length > 0) return;
    if (!data.restaurantId && !data.slug) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['restaurantId'],
        message: 'Veuillez sélectionner un restaurant.',
      });
    }
  });

export const confirmPublicReservationDepositSchema = z
  .object({
    reservationToken: z.string().trim().max(512).optional(),
    token: z.string().trim().max(512).optional(),
  })
  .strip();

export const callWaiterSchema = z
  .object({
    callType: z.enum(['WAITER', 'BILL']).optional(),
    sessionId: z.string().trim().max(120).optional(),
    customerName: z.string().trim().max(80).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strip();

export const publicOrderItemSchema = z
  .object({
    menuItemId: z.string().trim().min(1, 'Article requis.').max(80).optional(),
    comboId: z.string().trim().min(1).max(80).optional(),
    portionId: z.string().trim().max(80).nullable().optional(),
    quantity: z.coerce
      .number({ message: 'Quantité invalide.' })
      .int('Quantité entière requise.')
      .min(1, 'La quantité doit être d’au moins 1.')
      .max(99, 'Quantité maximale dépassée (99).'),
    optionIds: z.array(z.string().trim().max(120)).max(30).optional(),
    notes: z.string().trim().max(300).optional(),
  })
  .strip()
  .superRefine((item, ctx) => {
    if (!item.menuItemId && !item.comboId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['menuItemId'],
        message: 'Article ou formule requis.',
      });
    }
  });

export const submitPublicOrderSchema = z
  .object({
    sessionId: z.string().trim().max(120).optional(),
    orderType: z
      .enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY', 'CLICK_COLLECT'])
      .optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(40).optional(),
    customerEmail: z.string().trim().max(150).optional(),
    deliveryAddress: z.string().trim().max(300).optional(),
    deliveryZone: z.string().trim().max(100).optional(),
    deliveryZoneId: z.string().trim().max(80).optional(),
    deliveryLat: z.coerce
      .number({ message: 'Latitude invalide.' })
      .min(-90, 'Latitude hors limites (-90 à 90).')
      .max(90, 'Latitude hors limites (-90 à 90).')
      .nullable()
      .optional(),
    deliveryLng: z.coerce
      .number({ message: 'Longitude invalide.' })
      .min(-180, 'Longitude hors limites (-180 à 180).')
      .max(180, 'Longitude hors limites (-180 à 180).')
      .nullable()
      .optional(),
    deliveryPlaceId: z.string().trim().max(200).optional(),
    pricingMode: z.enum(['DISTANCE', 'ZONE']).optional(),
    scheduledSlot: z.string().trim().max(100).optional(),
    promoCode: z.string().trim().max(60).optional(),
    redeemPoints: z.coerce.number().int().min(0).max(1_000_000).optional(),
    loyaltyPointsToUse: z.coerce.number().int().min(0).max(1_000_000).optional(),
    notes: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    items: z.array(publicOrderItemSchema).max(100).optional(),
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
      .max(50)
      .optional(),
    payNow: z.boolean().optional(),
    paymentMethod: paymentMethodEnum.optional(),
    paymentPhone: z.string().trim().max(40).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const itemsLen = Array.isArray(data.items) ? data.items.length : 0;
    const combosLen = Array.isArray(data.combos) ? data.combos.length : 0;
    if (itemsLen === 0 && combosLen === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items'],
        message: 'Ajoutez au moins un article ou une formule à votre commande.',
      });
    }
    if (
      data.customerEmail &&
      data.customerEmail.length > 0 &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.customerEmail)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customerEmail'],
        message: 'Veuillez renseigner une adresse e-mail valide.',
      });
    }
    const hasLat = typeof data.deliveryLat === 'number' && Number.isFinite(data.deliveryLat);
    const hasLng = typeof data.deliveryLng === 'number' && Number.isFinite(data.deliveryLng);
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliveryLat'],
        message: 'Coordonnées GPS Google Maps incomplètes (latitude et longitude requises ensemble).',
      });
    }
  });

export const reverseGeocodeQuerySchema = z
  .object({
    lat: z.coerce
      .number({ message: 'Latitude invalide.' })
      .min(-90, 'Latitude hors limites.')
      .max(90, 'Latitude hors limites.'),
    lng: z.coerce
      .number({ message: 'Longitude invalide.' })
      .min(-180, 'Longitude hors limites.')
      .max(180, 'Longitude hors limites.'),
  })
  .strip();

export const deliveryQuoteSchema = z
  .object({
    deliveryAddress: z.string().trim().max(300).optional(),
    deliveryLat: z.coerce
      .number({ message: 'Latitude invalide.' })
      .min(-90, 'Latitude hors limites (-90 à 90).')
      .max(90, 'Latitude hors limites (-90 à 90).')
      .nullable()
      .optional(),
    deliveryLng: z.coerce
      .number({ message: 'Longitude invalide.' })
      .min(-180, 'Longitude hors limites (-180 à 180).')
      .max(180, 'Longitude hors limites (-180 à 180).')
      .nullable()
      .optional(),
    deliveryPlaceId: z.string().trim().max(200).optional(),
    deliveryZoneId: z.string().trim().max(80).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const hasLat = typeof data.deliveryLat === 'number' && Number.isFinite(data.deliveryLat);
    const hasLng = typeof data.deliveryLng === 'number' && Number.isFinite(data.deliveryLng);
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliveryLat'],
        message: 'Coordonnées GPS incomplètes (latitude et longitude requises ensemble).',
      });
    }
    const hasAddress = Boolean(data.deliveryAddress && data.deliveryAddress.length >= 3);
    const hasPlaceId = Boolean(data.deliveryPlaceId && data.deliveryPlaceId.length >= 3);
    if (!(hasLat && hasLng) && !hasAddress && !hasPlaceId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliveryAddress'],
        message: 'Indiquez une adresse de livraison ou des coordonnées GPS Google Maps.',
      });
    }
  });

export const publicOrderPaymentSchema = z
  .object({
    method: paymentMethodEnum.optional(),
    phone: z.string().trim().max(40).optional(),
    phoneNumber: z.string().trim().max(40).optional(),
    amountXof: z.coerce.number().int('Le montant en FCFA doit être un nombre entier.').positive('Montant invalide.').optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    token: z.string().trim().max(512).optional(),
    trackingToken: z.string().trim().max(512).optional(),
  })
  .strip();

export const publicReviewSchema = z
  .object({
    token: z.string().trim().max(512).optional(),
    trackingToken: z.string().trim().max(512).optional(),
    rating: z.coerce
      .number({ message: 'Note requise (1 à 5).' })
      .int()
      .min(1, 'La note doit être comprise entre 1 et 5.')
      .max(5, 'La note doit être comprise entre 1 et 5.'),
    comment: z.string().trim().max(1000).optional(),
    customerName: z.string().trim().max(100).optional(),
  })
  .strip();

export const publicServiceRatingSchema = z
  .object({
    rating: z.coerce.number().int().min(1).max(5).optional(),
    serviceRating: z.coerce.number().int().min(1).max(5).optional(),
    foodRating: z.coerce.number().int().min(1).max(5).optional(),
    speedRating: z.coerce.number().int().min(1).max(5).optional(),
    waiterName: z.string().trim().max(100).optional(),
    tableLabel: z.string().trim().max(80).optional(),
    comment: z.string().trim().max(1000).optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(40).optional(),
    category: z.string().trim().max(80).optional(),
    sessionId: z.string().trim().max(120).optional(),
  })
  .strip();

export const paymentWebhookSchema = z
  .object({
    event: z.string().optional(),
    provider: z.string().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
