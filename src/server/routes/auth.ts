import { Router } from 'express';
import { requireAuth, requirePermission } from '../auth.ts';
import { authController } from '../controllers/authController.ts';
import { validateBody, validateQuery } from '../validation/validate.ts';
import {
  activateOwnerSchema,
  activateStaffSchema,
  activateSuperAdminTokenSchema,
  bootstrapSuperAdminSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  pinLoginSchema,
  registerRestaurantSchema,
  resetPasswordSchema,
  setPinSchema,
  switchVenueSchema,
  tokenQuerySchema,
  verifyEmailSchema,
} from '../validation/authSchemas.ts';

export const authRouter = Router();


authRouter.post('/login', validateBody(loginSchema), authController.login);
authRouter.post(
  '/register-restaurant',
  validateBody(registerRestaurantSchema),
  authController.registerRestaurant,
);
authRouter.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
  authController.forgotPassword,
);
authRouter.get(
  '/reset-password/validate',
  validateQuery(tokenQuerySchema),
  authController.validateResetToken,
);
authRouter.post(
  '/reset-password',
  validateBody(resetPasswordSchema),
  authController.resetPassword,
);
authRouter.post(
  '/verify-email',
  validateBody(verifyEmailSchema),
  authController.verifyEmail,
);
authRouter.get(
  '/staff-invite/validate',
  validateQuery(tokenQuerySchema),
  authController.validateStaffInvite,
);
authRouter.post(
  '/staff-invite/activate',
  validateBody(activateStaffSchema),
  authController.activateStaff,
);
authRouter.get(
  '/owner-activation/validate',
  validateQuery(tokenQuerySchema),
  authController.validateOwnerActivation,
);
authRouter.post(
  '/owner-activation/activate',
  validateBody(activateOwnerSchema),
  authController.activateOwner,
);
authRouter.get(
  '/superadmin-activation/status',
  authController.getSuperAdminActivationStatus,
);
authRouter.get(
  '/superadmin-activation/validate',
  validateQuery(tokenQuerySchema),
  authController.validateSuperAdminActivation,
);
authRouter.post(
  '/superadmin-activation/bootstrap',
  validateBody(bootstrapSuperAdminSchema),
  authController.bootstrapFirstSuperAdmin,
);
authRouter.post(
  '/superadmin-activation/activate-token',
  validateBody(activateSuperAdminTokenSchema),
  authController.activateSuperAdminByToken,
);
authRouter.post('/send-verification', requireAuth, authController.sendVerification);
authRouter.get('/me', requireAuth, authController.me);
authRouter.post('/logout', requireAuth, authController.logout);
authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  authController.changePassword,
);
authRouter.post('/pin', requireAuth, validateBody(setPinSchema), authController.setPin);
authRouter.post(
  '/pin-login',
  requireAuth,
  requirePermission('pos:use'),
  validateBody(pinLoginSchema),
  authController.pinLogin,
);
authRouter.get('/venues', requireAuth, authController.getVenues);
authRouter.post(
  '/switch-venue',
  requireAuth,
  validateBody(switchVenueSchema),
  authController.switchVenue,
);
