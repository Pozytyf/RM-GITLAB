import type { Request, Response } from 'express';
import { resolveSafeBaseUrl } from './authController.ts';
import { superadminService } from '../services/superadminService.ts';
import { handleControllerError } from '../services/errors.ts';

export const superadminController = {
  async getDashboard(_req: Request, res: Response) {
    try {
      const data = await superadminService.getDashboard();
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement dashboard plateforme.');
    }
  },

  async listRestaurants(_req: Request, res: Response) {
    try {
      const restaurants = await superadminService.listRestaurants();
      res.json({ restaurants });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement restaurants.');
    }
  },

  async getRestaurantDetail(req: Request, res: Response) {
    try {
      const detail = await superadminService.getRestaurantDetail(
        String(req.params.id),
      );
      res.json(detail);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement fiche restaurant.');
    }
  },

  async createRestaurant(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await superadminService.createRestaurant(
        req.auth!,
        req.body || {},
        baseUrl,
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création restaurant.');
    }
  },

  async updateRestaurant(req: Request, res: Response) {
    try {
      await superadminService.updateRestaurant(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour restaurant.');
    }
  },

  async updateRestaurantStatus(req: Request, res: Response) {
    try {
      await superadminService.updateRestaurantStatus(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour statut restaurant.');
    }
  },

  async resendOwnerActivation(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await superadminService.resendOwnerActivation(
        req.auth!,
        String(req.params.id),
        baseUrl,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’envoi du lien d’activation propriétaire.',
      );
    }
  },

  async listPlans(_req: Request, res: Response) {
    try {
      const plans = await superadminService.listPlans();
      res.json({ plans });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement plans.');
    }
  },

  async createPlan(req: Request, res: Response) {
    try {
      const result = await superadminService.createPlan(req.auth!, req.body || {});
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création plan.');
    }
  },

  async updatePlan(req: Request, res: Response) {
    try {
      await superadminService.updatePlan(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour plan.');
    }
  },

  async listSubscriptions(_req: Request, res: Response) {
    try {
      const subscriptions = await superadminService.listSubscriptions();
      res.json({ subscriptions });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement abonnements.');
    }
  },

  async updateSubscription(req: Request, res: Response) {
    try {
      await superadminService.updateSubscription(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour abonnement.');
    }
  },

  async listInvoices(_req: Request, res: Response) {
    try {
      const invoices = await superadminService.listInvoices();
      res.json({ invoices });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement facturation.');
    }
  },

  async createManualInvoice(req: Request, res: Response) {
    try {
      const result = await superadminService.createManualInvoice(
        req.auth!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création facture manuelle.');
    }
  },

  async markInvoicePaid(req: Request, res: Response) {
    try {
      const result = await superadminService.markInvoicePaid(
        req.auth!,
        String(req.params.id),
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      handleControllerError(res, err, 'Erreur validation facture.');
    }
  },

  async updateInvoiceStatus(req: Request, res: Response) {
    try {
      await superadminService.updateInvoiceStatus(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour facture.');
    }
  },

  async listUsers(_req: Request, res: Response) {
    try {
      const users = await superadminService.listUsers();
      res.json({ users });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement utilisateurs.');
    }
  },

  async createSuperAdmin(req: Request, res: Response) {
    try {
      const result = await superadminService.createSuperAdmin(
        req.auth!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création administrateur.');
    }
  },

  async updateUserStatus(req: Request, res: Response) {
    try {
      await superadminService.updateUserStatus(
        req.auth!,
        String(req.params.id),
        req.body?.status,
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour utilisateur.');
    }
  },

  async revokeUserSessions(req: Request, res: Response) {
    try {
      await superadminService.revokeUserSessions(
        req.auth!,
        String(req.params.id),
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur révocation sessions.');
    }
  },

  async verifyUserEmail(req: Request, res: Response) {
    try {
      await superadminService.verifyUserEmail(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur validation e-mail utilisateur.');
    }
  },

  async triggerUserPasswordReset(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await superadminService.triggerUserPasswordReset(
        req.auth!,
        String(req.params.id),
        baseUrl,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur envoi lien de réinitialisation.');
    }
  },

  async listTickets(req: Request, res: Response) {
    try {
      const data = await superadminService.listTicketsAndLeads({
        page: Number(req.query.page || 1),
        pageSize: Number(req.query.pageSize || 50),
      });
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement support.');
    }
  },

  async createTicket(req: Request, res: Response) {
    try {
      const result = await superadminService.createTicket(
        req.auth!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création ticket support.');
    }
  },

  async replyToTicket(req: Request, res: Response) {
    try {
      await superadminService.replyToTicket(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur réponse ticket.');
    }
  },

  async updateLead(req: Request, res: Response) {
    try {
      await superadminService.updateLead(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour prospect.');
    }
  },

  async convertLead(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await superadminService.convertLeadToRestaurant(
        req.auth!,
        String(req.params.id),
        req.body || {},
        baseUrl,
      );
      res.status(result.alreadyConverted ? 200 : 201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur conversion prospect.');
    }
  },

  async listAuditLogs(req: Request, res: Response) {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const action =
        typeof req.query.action === 'string' ? req.query.action : undefined;
      const targetType =
        typeof req.query.targetType === 'string'
          ? req.query.targetType
          : undefined;
      const restaurantId =
        typeof req.query.restaurantId === 'string'
          ? req.query.restaurantId
          : undefined;
      const from =
        typeof req.query.from === 'string' ? req.query.from : undefined;
      const to = typeof req.query.to === 'string' ? req.query.to : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const offset = req.query.offset ? Number(req.query.offset) : undefined;

      const data = await superadminService.listAuditLogs({
        q,
        action,
        targetType,
        restaurantId,
        from,
        to,
        limit,
        offset,
      });
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement journal audit.');
    }
  },

  async getSettings(_req: Request, res: Response) {
    try {
      const settings = await superadminService.getPlatformSettings();
      res.json({ settings });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paramètres.');
    }
  },

  async updateSettings(req: Request, res: Response) {
    try {
      await superadminService.updatePlatformSettings(req.auth!, req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour paramètres.');
    }
  },

  async testSmtp(req: Request, res: Response) {
    try {
      const result = await superadminService.testPlatformSmtp(
        req.auth!,
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur test SMTP plateforme.');
    }
  },

  async verifyAuditChain(req: Request, res: Response) {
    try {
      const rawScope = typeof req.query.scope === 'string' ? req.query.scope.toUpperCase() : undefined;
      const scope =
        rawScope === 'PLATFORM' || rawScope === 'TENANT' || rawScope === 'ALL'
          ? rawScope
          : undefined;
      const restaurantId =
        typeof req.query.restaurantId === 'string' && req.query.restaurantId.trim()
          ? req.query.restaurantId.trim()
          : undefined;
      const verification = await superadminService.verifyAuditChain({
        scope,
        restaurantId,
      });
      res.json(verification);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification intégrité journal audit.');
    }
  },

  async getObservability(_req: Request, res: Response) {
    try {
      const snapshot = await superadminService.getObservabilitySnapshot();
      res.json(snapshot);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement métriques observabilité.');
    }
  },

  async flushObservability(req: Request, res: Response) {
    try {
      const result = await superadminService.flushObservabilityMetrics(req.auth!);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur export métriques observabilité.');
    }
  },

  async listCronRuns(req: Request, res: Response) {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 30;
      const runs = await superadminService.listCronRuns(limit);
      res.json({ runs });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement historique cron.');
    }
  },

  async runCronNow(req: Request, res: Response) {
    try {
      const forceRetryDue = Boolean(req.body?.forceRetryDue);
      const result = await superadminService.runCronNow(req.auth!, forceRetryDue);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur exécution manuelle cron.');
    }
  },

  async runDiagnostic(req: Request, res: Response) {
    try {
      const report = await superadminService.runDiagnostic({
        probeNetwork: req.body?.probeNetwork !== false,
      });
      res.json(report);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors du diagnostic plateforme.');
    }
  },

  async runIntegrityTests(req: Request, res: Response) {
    try {
      const restaurantId =
        typeof req.body?.restaurantId === 'string' && req.body.restaurantId.trim()
          ? req.body.restaurantId.trim()
          : undefined;
      const report = await superadminService.runIntegrityTests(req.auth!, {
        restaurantId,
      });
      res.json(report);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors des tests d’intégrité plateforme.');
    }
  },
};
