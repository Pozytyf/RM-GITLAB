import type { Request, Response } from 'express';
import { clearAuthCookies, extractToken, setAuthCookie } from '../auth.ts';
import { authService } from '../services/authService.ts';
import { handleControllerError } from '../services/errors.ts';

export function resolveSafeBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  const isProductionRuntime = process.env.NODE_ENV === 'production';
  if (configured) {
    let parsed: URL;
    try {
      parsed = new URL(configured);
    } catch {
      throw new Error('APP_URL doit être une URL absolue valide.');
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error('APP_URL doit être une URL HTTPS canonique.');
    }
    return parsed.origin;
  }
  if (process.env.VERCEL) {
    const vercelHost = String(
      process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '',
    )
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(vercelHost)) {
      return `https://${vercelHost}`;
    }
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    const railwayHost = String(process.env.RAILWAY_PUBLIC_DOMAIN)
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(railwayHost)) {
      return `https://${railwayHost}`;
    }
  }
  if (isProductionRuntime) {
    throw new Error('APP_URL HTTPS doit être configurée en production.');
  }
  const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)
    ? rawHost
    : 'localhost:3000';
  const proto =
    req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
  return `${proto}://${safeHost}`;
}

export const authController = {
  async login(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.login(req.body || {}, userAgent, req.ip || req.socket.remoteAddress || 'unknown');

      setAuthCookie(req, res, result.token);

      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de la connexion.');
    }
  },

  async registerRestaurant(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await authService.registerRestaurant(
        req.body || {},
        userAgent,
        baseUrl,
      );

      setAuthCookie(req, res, result.token);

      res.status(201).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la création du restaurant.',
      );
    }
  },

  async me(req: Request, res: Response) {
    try {
      const token = extractToken(req);
      const user = await authService.getMe(token);
      res.json({ user });
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification session.');
    }
  },

  async logout(req: Request, res: Response) {
    try {
      await authService.logout(req.auth);
      clearAuthCookies(req, res);
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur déconnexion.');
    }
  },

  async changePassword(req: Request, res: Response) {
    try {
      const result = await authService.changePassword(req.auth!, req.body || {});
      setAuthCookie(req, res, result.token);
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur changement de mot de passe.');
    }
  },

  async forgotPassword(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await authService.forgotPassword(req.body || {}, baseUrl, req.ip || req.socket.remoteAddress || 'unknown');
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la demande de réinitialisation.',
      );
    }
  },

  async validateResetToken(req: Request, res: Response) {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await authService.validateResetToken(token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du jeton.',
      );
    }
  },

  async resetPassword(req: Request, res: Response) {
    try {
      await authService.resetPassword(req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la réinitialisation du mot de passe.',
      );
    }
  },

  async sendVerification(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await authService.sendVerificationEmail(
        req.auth!,
        baseUrl,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur envoi lien de vérification e-mail.',
      );
    }
  },

  async verifyEmail(req: Request, res: Response) {
    try {
      const result = await authService.verifyEmail(req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification e-mail.');
    }
  },

  async setPin(req: Request, res: Response) {
    try {
      await authService.setPin(req.auth!, req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur configuration code PIN.');
    }
  },

  async pinLogin(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.pinLogin(
        req.body || {},
        userAgent,
        req.auth?.restaurantId || null,
        { allowedRoles: ['WAITER', 'CASHIER'] },
      );

      setAuthCookie(req, res, result.token);

      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur connexion par code PIN.');
    }
  },

  async getVenues(req: Request, res: Response) {
    try {
      const venues = await authService.getUserVenues(req.auth!);
      res.json({ venues });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement établissements.');
    }
  },

  async switchVenue(req: Request, res: Response) {
    try {
      const result = await authService.switchVenue(
        req.auth!,
        String(req.body?.restaurantId || ''),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur changement d’établissement.');
    }
  },

  async validateStaffInvite(req: Request, res: Response) {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await authService.validateStaffInviteToken(token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du lien d’invitation.',
      );
    }
  },

  async activateStaff(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.activateStaffAccount(
        req.body || {},
        userAgent,
      );
      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du compte employé.',
      );
    }
  },

  async validateOwnerActivation(req: Request, res: Response) {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await authService.validateOwnerActivationToken(token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du lien d’activation propriétaire.',
      );
    }
  },

  async activateOwner(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.activateOwnerAccount(
        req.body || {},
        userAgent,
      );
      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du compte propriétaire.',
      );
    }
  },

  async getSuperAdminActivationStatus(_req: Request, res: Response) {
    try {
      const result = await authService.getSuperAdminActivationStatus();
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du statut Super-Admin.',
      );
    }
  },

  async validateSuperAdminActivation(req: Request, res: Response) {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await authService.validateSuperAdminActivationToken(token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du lien d’activation Super-Admin.',
      );
    }
  },

  async bootstrapFirstSuperAdmin(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const result = await authService.bootstrapFirstSuperAdmin(
        req.body || {},
        userAgent,
        clientIp,
      );
      setAuthCookie(req, res, result.token);
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du premier Super-Admin.',
      );
    }
  },

  async activateSuperAdminByToken(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.activateSuperAdminByToken(
        req.body || {},
        userAgent,
      );
      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du compte Super-Admin.',
      );
    }
  },
};
