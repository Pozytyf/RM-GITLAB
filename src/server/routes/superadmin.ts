import { Router } from 'express';
import { bindSuperAdminRlsScope, requireAuth, requireSuperAdmin } from '../auth.ts';
import { superadminController } from '../controllers/superadminController.ts';
import { validateBody, validateQuery } from '../validation/validate.ts';
import {
  convertLeadSchema,
  createManualInvoiceSchema,
  createPlanSchema,
  createRestaurantAdminSchema,
  createSuperAdminSchema,
  createTicketAdminSchema,
  replyTicketAdminSchema,
  superadminAuditQuerySchema,
  superadminAuditVerifyQuerySchema,
  superadminCronRunSchema,
  superadminDiagnosticRunSchema,
  superadminIntegrityTestsSchema,
  superadminTicketQuerySchema,
  testSmtpSchema,
  updateInvoiceStatusSchema,
  updateLeadSchema,
  updatePlanSchema,
  updatePlatformSettingsSchema,
  updateRestaurantAdminSchema,
  updateRestaurantStatusAdminSchema,
  updateSubscriptionAdminSchema,
  updateUserStatusSchema,
} from '../validation/superadminSchemas.ts';

export const superAdminRouter = Router();

superAdminRouter.use(requireAuth, requireSuperAdmin, bindSuperAdminRlsScope);

// 1. PLATFORM SUPER-ADMIN DASHBOARD
superAdminRouter.get('/dashboard', superadminController.getDashboard);

// 2. RESTAURANTS MANAGEMENT
superAdminRouter.get('/restaurants', superadminController.listRestaurants);
superAdminRouter.get('/restaurants/:id', superadminController.getRestaurantDetail);
superAdminRouter.post(
  '/restaurants',
  validateBody(createRestaurantAdminSchema),
  superadminController.createRestaurant,
);
superAdminRouter.patch(
  '/restaurants/:id',
  validateBody(updateRestaurantAdminSchema),
  superadminController.updateRestaurant,
);
superAdminRouter.patch(
  '/restaurants/:id/status',
  validateBody(updateRestaurantStatusAdminSchema),
  superadminController.updateRestaurantStatus,
);
superAdminRouter.post(
  '/restaurants/:id/owner-invite',
  superadminController.resendOwnerActivation,
);

// 3. PLANS & SUBSCRIPTIONS
superAdminRouter.get('/plans', superadminController.listPlans);
superAdminRouter.post(
  '/plans',
  validateBody(createPlanSchema),
  superadminController.createPlan,
);
superAdminRouter.patch(
  '/plans/:id',
  validateBody(updatePlanSchema),
  superadminController.updatePlan,
);
superAdminRouter.get('/subscriptions', superadminController.listSubscriptions);
superAdminRouter.patch(
  '/subscriptions/:id',
  validateBody(updateSubscriptionAdminSchema),
  superadminController.updateSubscription,
);

// 4. PLATFORM BILLING (Circuit A)
superAdminRouter.get('/billing', superadminController.listInvoices);
superAdminRouter.post(
  '/billing',
  validateBody(createManualInvoiceSchema),
  superadminController.createManualInvoice,
);
superAdminRouter.post(
  '/billing/:id/mark-paid',
  superadminController.markInvoicePaid,
);
superAdminRouter.patch(
  '/billing/:id/status',
  validateBody(updateInvoiceStatusSchema),
  superadminController.updateInvoiceStatus,
);

// 5. USERS & SESSION REVOCATION
superAdminRouter.get('/users', superadminController.listUsers);
superAdminRouter.post(
  '/users/superadmin',
  validateBody(createSuperAdminSchema),
  superadminController.createSuperAdmin,
);
superAdminRouter.patch(
  '/users/:id/status',
  validateBody(updateUserStatusSchema),
  superadminController.updateUserStatus,
);
superAdminRouter.post(
  '/users/:id/revoke-sessions',
  superadminController.revokeUserSessions,
);
superAdminRouter.post(
  '/users/:id/verify-email',
  superadminController.verifyUserEmail,
);
superAdminRouter.post(
  '/users/:id/reset-password',
  superadminController.triggerUserPasswordReset,
);

// 6. SUPPORT TICKETS & LEADS
superAdminRouter.get(
  '/tickets',
  validateQuery(superadminTicketQuerySchema),
  superadminController.listTickets,
);
superAdminRouter.post(
  '/tickets',
  validateBody(createTicketAdminSchema),
  superadminController.createTicket,
);
superAdminRouter.post(
  '/tickets/:id/reply',
  validateBody(replyTicketAdminSchema),
  superadminController.replyToTicket,
);
superAdminRouter.patch(
  '/leads/:id',
  validateBody(updateLeadSchema),
  superadminController.updateLead,
);
superAdminRouter.post(
  '/leads/:id/convert',
  validateBody(convertLeadSchema),
  superadminController.convertLead,
);

// 7. AUDIT LOGS & PLATFORM SETTINGS
superAdminRouter.get(
  '/audit',
  validateQuery(superadminAuditQuerySchema),
  superadminController.listAuditLogs,
);
superAdminRouter.get(
  '/audit/verify',
  validateQuery(superadminAuditVerifyQuerySchema),
  superadminController.verifyAuditChain,
);
superAdminRouter.get('/observability', superadminController.getObservability);
superAdminRouter.post('/observability/flush', superadminController.flushObservability);
superAdminRouter.get('/cron/runs', superadminController.listCronRuns);
superAdminRouter.post(
  '/cron/run',
  validateBody(superadminCronRunSchema),
  superadminController.runCronNow,
);
superAdminRouter.get('/settings', superadminController.getSettings);
superAdminRouter.patch(
  '/settings',
  validateBody(updatePlatformSettingsSchema),
  superadminController.updateSettings,
);
superAdminRouter.post(
  '/settings/test-smtp',
  validateBody(testSmtpSchema),
  superadminController.testSmtp,
);
superAdminRouter.post(
  '/diagnostic/run',
  validateBody(superadminDiagnosticRunSchema),
  superadminController.runDiagnostic,
);
superAdminRouter.post(
  '/diagnostic/integrity-tests',
  validateBody(superadminIntegrityTestsSchema),
  superadminController.runIntegrityTests,
);
