import { Router } from 'express';
import { createHash } from 'node:crypto';
import { requireAuth, requirePermission } from '../auth.ts';
import { authController } from '../controllers/authController.ts';
import { validateBody, validateQuery } from '../validation/validate.ts';
import { consumeRateLimit } from '../rateLimit.ts';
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
  async (req, _res, next) => {
    try {
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 100);
      const email = typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase().slice(0, 254)
        : 'unknown';
      await consumeRateLimit(`restaurant-register:ip:${ip}`, 5, 60 * 60_000,
        'Trop de créations de comptes depuis cette adresse. Réessayez plus tard.');
      const emailFingerprint = createHash('sha256').update(email).digest('hex');
      await consumeRateLimit(`restaurant-register:email:${emailFingerprint}`, 3, 24 * 60 * 60_000,
        'Trop de tentatives pour cette adresse e-mail. Réessayez plus tard.');
      next();
    } catch (error) {
      next(error);
    }
  },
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
