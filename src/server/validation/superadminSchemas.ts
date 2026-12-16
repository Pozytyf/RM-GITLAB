import { z } from 'zod';

const optionalDateStr = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format de date invalide (attendu YYYY-MM-DD).')
  .or(z.literal(''))
  .optional();

export const createRestaurantAdminSchema = z
  .object({
    name: z
      .string({ message: 'Nom du restaurant requis.' })
      .trim()
      .min(2, 'Nom du restaurant requis (min. 2 caractères).')
      .max(120),
    city: z.string().trim().max(80).optional(),
    ownerEmail: z.string().trim().email('Adresse e-mail invalide.').max(160).optional(),
    email: z.string().trim().email('Adresse e-mail invalide.').max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    ownerName: z
      .string({ message: 'Nom propriétaire requis.' })
      .trim()
      .min(2, 'Nom propriétaire requis.')
      .max(120),
    planCode: z.string().trim().max(40).optional(),
    status: z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED']).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    if (!data.ownerEmail && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ownerEmail'],
        message: 'E-mail propriétaire requis.',
      });
    }
  });

export const updateRestaurantAdminSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    city: z.string().trim().max(80).optional(),
    email: z.string().trim().email().max(160).optional(),
    phone: z.string().trim().max(40).optional(),
    address: z.string().trim().max(240).optional(),
    status: z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED', 'DELETED']).optional(),
  })
  .strip();

export const updateRestaurantStatusAdminSchema = z
  .object({
    status: z.enum(['TRIAL', 'ACTIVE', 'SUSPENDED', 'DELETED'], {
      message: 'Statut d’établissement invalide.',
    }),
    reason: z.string().trim().max(300).optional(),
  })
  .strip();

export const createPlanSchema = z
  .object({
    code: z
      .string({ message: 'Code du plan requis.' })
      .trim()
      .min(2)
      .max(40),
    name: z
      .string({ message: 'Nom du plan requis.' })
      .trim()
      .min(2)
      .max(80),
    tagline: z.string().trim().max(200).optional(),
    priceMonthlyXof: z.coerce.number().int().min(0),
    priceYearlyXof: z.coerce.number().int().min(0).optional(),
    trialDays: z.coerce.number().int().min(0).max(365).optional(),
    maxTables: z.coerce.number().int().min(1).optional(),
    maxStaff: z.coerce.number().int().min(1).optional(),
    maxMenuItems: z.coerce.number().int().min(1).optional(),
    features: z.array(z.string().trim().max(200)).optional(),
    active: z.boolean().optional(),
  })
  .strip();

export const updatePlanSchema = createPlanSchema.partial();

export const updateSubscriptionAdminSchema = z
  .object({
    planId: z.string().trim().min(1).max(80).optional(),
    status: z
      .enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'SUSPENDED'])
      .optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    autoRenew: z.boolean().optional(),
    extendDays: z.coerce.number().int().min(1).max(3650).optional(),
  })
  .strip();

export const createManualInvoiceSchema = z
  .object({
    restaurantId: z
      .string({ message: 'Établissement requis.' })
      .trim()
      .min(1, 'Établissement requis.')
      .max(80),
    planId: z.string().trim().min(1).max(80).optional(),
    amountXof: z.coerce.number().int().positive('Montant positif requis.').optional(),
    billingCycle: z.enum(['MONTHLY', 'YEARLY']).optional(),
    paymentMethod: z.enum(['CASH', 'WIRE', 'ORANGE_MONEY', 'MTN_MOMO', 'WAVE', 'CARD']).optional(),
    status: z.enum(['PENDING', 'PAID']).optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .strip();

export const updateInvoiceStatusSchema = z
  .object({
    status: z.enum(['PENDING', 'FAILED', 'CANCELLED'], {
      message: 'Statut de facture invalide.',
    }),
  })
  .strip();

export const createSuperAdminSchema = z
  .object({
    fullName: z
      .string({ message: 'Nom complet requis.' })
      .trim()
      .min(2, 'Nom complet requis.')
      .max(120),
    email: z
      .string({ message: 'E-mail requis.' })
      .trim()
      .email('Adresse e-mail invalide.')
      .max(160),
    password: z
      .string({ message: 'Mot de passe requis.' })
      .min(8, 'Mot de passe de 8 caractères minimum requis.')
      .max(200),
    phone: z.string().trim().max(40).optional(),
  })
  .strip();

export const updateUserStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED'], {
      message: 'Statut utilisateur invalide.',
    }),
  })
  .strict();

export const createTicketAdminSchema = z
  .object({
    restaurantId: z.string().trim().max(80).nullable().optional(),
    subject: z
      .string({ message: 'Objet requis.' })
      .trim()
      .min(3, 'Objet trop court.')
      .max(160),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    category: z.string().trim().max(60).optional(),
    body: z.string().trim().max(4000).optional(),
    message: z.string().trim().max(4000).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const content = (data.body || data.message || '').trim();
    if (content.length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['body'],
        message: 'Message requis (min. 3 caractères).',
      });
    }
  });

export const replyTicketAdminSchema = z
  .object({
    body: z.string().trim().max(4000).optional(),
    message: z.string().trim().max(4000).optional(),
    status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']).optional(),
  })
  .strip()
  .superRefine((data, ctx) => {
    const text = (data.body || data.message || '').trim();
    if (!text && !data.status) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['body'],
        message: 'Réponse ou statut requis.',
      });
    }
  });

export const updateLeadSchema = z
  .object({
    // CONVERTED is written only by the atomic lead-conversion workflow.
    status: z
      .enum(['NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED'])
      .optional(),
    adminNotes: z.string().trim().max(2000).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strip();

export const convertLeadSchema = z
  .object({
    planCode: z.string().trim().max(40).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    restaurantName: z.string().trim().min(2).max(120).optional(),
    city: z.string().trim().max(80).optional(),
  })
  .strip();

export const superadminTicketQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strip();

export const superadminAuditQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    action: z.string().trim().max(80).optional(),
    targetType: z.string().trim().max(80).optional(),
    restaurantId: z.string().trim().max(80).optional(),
    from: optionalDateStr,
    to: optionalDateStr,
    limit: z.coerce.number().int().min(1).max(500).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strip();

export const updatePlatformSettingsSchema = z
  .object({
    contact_email: z.string().trim().max(160).optional(),
    contact_phone: z.string().trim().max(40).optional(),
    commercial_region: z.string().trim().max(120).optional(),
    default_trial_days: z.coerce.number().int().min(1).max(365).optional(),
    platform_currency: z.string().trim().max(16).optional(),
    smtp_host: z.string().trim().max(253).optional(),
    smtp_port: z.coerce.number().int().min(1).max(65535).optional(),
    smtp_secure: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    smtp_user: z.string().trim().max(160).optional(),
    smtp_pass: z.string().max(300).optional(),
    smtp_from: z.string().trim().max(200).optional(),
    payment_mode: z.enum(['TEST', 'LIVE']).optional(),
    payment_gateway_provider: z.string().trim().max(60).optional(),
    payment_gateway_api_url: z.string().trim().max(400).optional(),
    payment_public_key: z.string().trim().max(300).optional(),
    payment_secret_key: z.string().trim().max(300).optional(),
    payment_webhook_secret: z.string().trim().max(300).optional(),
    maintenance_mode: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    platform_announcement: z.string().trim().max(1000).optional(),
  })
  .strip();

export const testSmtpSchema = z
  .object({
    recipient: z.string().trim().email('Adresse e-mail de test invalide.').optional(),
  })
  .strip();

export const superadminAuditVerifyQuerySchema = z
  .object({
    scope: z.enum(['ALL', 'TENANT', 'PLATFORM']).optional(),
    restaurantId: z.string().trim().max(80).optional(),
  })
  .strip();

export const superadminCronRunSchema = z
  .object({
    forceRetryDue: z.boolean().optional(),
  })
  .strip();

export const superadminDiagnosticRunSchema = z
  .object({
    probeNetwork: z.boolean().optional(),
  })
  .strip();

export const superadminIntegrityTestsSchema = z
  .object({
    restaurantId: z.string().trim().min(1).max(80).optional(),
  })
  .strip();

