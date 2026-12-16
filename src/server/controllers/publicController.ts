import type { Request, Response } from 'express';
import { publicService } from '../services/publicService.ts';
import { handleControllerError } from '../services/errors.ts';
import { resolveSafeBaseUrl } from './authController.ts';

export const publicController = {
  async getPlans(_req: Request, res: Response) {
    try {
      const plans = await publicService.getActivePlans();
      res.json({ plans });
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors du chargement des offres.');
    }
  },

  async getSettings(_req: Request, res: Response) {
    try {
      const settings = await publicService.getPlatformSettings();
      res.json({ settings });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paramètres.');
    }
  },

  async submitContact(req: Request, res: Response) {
    try {
      const clientIp = req.ip || 'unknown';
      const result = await publicService.submitContactLead(req.body || {}, clientIp);
      if (result.honeypot) {
        res.status(200).json({ ok: true });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de l’envoi du message.');
    }
  },

  async submitDemoRequest(req: Request, res: Response) {
    try {
      const clientIp = req.ip || 'unknown';
      const result = await publicService.submitDemoRequest(req.body || {}, clientIp);
      if (result.honeypot) {
        res.status(200).json({ ok: true });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’enregistrement de la demande.',
      );
    }
  },

  async getReservationRestaurants(_req: Request, res: Response) {
    try {
      const restaurants = await publicService.listReservationRestaurants();
      res.json({ restaurants });
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors du chargement des restaurants.',
      );
    }
  },

  async submitPublicReservation(req: Request, res: Response) {
    try {
      const clientIp = req.ip || 'unknown';
      const result = await publicService.submitPublicReservation(
        req.body || {},
        clientIp,
      );
      if ('honeypot' in result && result.honeypot) {
        res.status(200).json({ ok: true });
        return;
      }
      const status = 'deduplicated' in result && result.deduplicated ? 200 : 201;
      res.status(status).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la validation de votre réservation.',
      );
    }
  },

  async initiatePublicReservationCheckout(req: Request, res: Response) {
    try {
      const clientIp = req.ip || 'unknown';
      const result = await publicService.initiatePublicReservationDepositCheckout(
        req.body || {},
        clientIp,
        resolveSafeBaseUrl(req),
      );
      if ('honeypot' in result && result.honeypot) {
        res.status(200).json({ ok: true });
        return;
      }
      const status = 'deduplicated' in result && result.deduplicated ? 200 : 201;
      res.status(status).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’initialisation du paiement de l’acompte.',
      );
    }
  },

  async confirmPublicReservationDeposit(req: Request, res: Response) {
    try {
      const token = String(
        req.get('x-reservation-tracking-token') ||
          req.body?.reservationToken ||
          req.body?.token ||
          '',
      ).trim();
      const result = await publicService.confirmPublicReservationDeposit(
        String(req.params.id),
        token,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la confirmation de l’acompte de réservation.',
      );
    }
  },

  async getPublicReservationStatus(req: Request, res: Response) {
    try {
      const token = String(
        req.get('x-reservation-tracking-token') ||
          req.query.token ||
          '',
      ).trim();
      const result = await publicService.getPublicReservationDepositStatus(
        String(req.params.id),
        token,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du statut de la réservation.',
      );
    }
  },

  async getQrImage(req: Request, res: Response) {
    try {
      const token = String(req.params.token);
      const baseUrl = resolveSafeBaseUrl(req);
      const svg = await publicService.generateQrSvg(token, baseUrl);
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      res.send(svg);
    } catch (err) {
      handleControllerError(res, err, 'Impossible de générer le QR code.');
    }
  },

  async getQrMenuContext(req: Request, res: Response) {
    try {
      const context = await publicService.getQrMenuContext(String(req.params.token));
      res.setHeader('Cache-Control', 'no-store');
      res.json(context);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement menu QR.');
    }
  },

  async lookupQrLoyalty(req: Request, res: Response) {
    try {
      const info = await publicService.lookupPublicLoyaltyByQr(
        String(req.params.token),
        String(req.query.phone || ''),
        req.ip || 'unknown',
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(info);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification fidélité.');
    }
  },

  async submitQrOrder(req: Request, res: Response) {
    try {
      const result = await publicService.submitQrOrder(
        String(req.params.token),
        req.body || {},
        req.ip || 'unknown',
      );
      res.setHeader('Cache-Control', 'no-store');
      if (result.deduplicated) {
        res.status(200).json({ order: result.order, deduplicated: true });
        return;
      }
      res.status(201).json({ order: result.order });
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de l’envoi de la commande.');
    }
  },

  async trackQrOrder(req: Request, res: Response) {
    try {
      const trackingToken = String(
        req.get('x-order-tracking-token') || req.query.token || '',
      ).trim();
      const order = await publicService.trackQrOrder(
        String(req.params.token),
        String(req.params.orderId),
        trackingToken,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ order });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suivi de commande.');
    }
  },

  async payQrOrder(req: Request, res: Response) {
    try {
      const trackingToken = String(
        req.get('x-order-tracking-token') || req.query.token || '',
      ).trim();
      const result = await publicService.payQrOrder(
        String(req.params.token),
        String(req.params.orderId),
        req.body || {},
        resolveSafeBaseUrl(req),
        trackingToken,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors du paiement en ligne.');
    }
  },

  async callWaiterOrBill(req: Request, res: Response) {
    try {
      const result = await publicService.callWaiterOrBill(
        String(req.params.token),
        req.body || {},
        req.ip || 'unknown',
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur appel serveur.');
    }
  },

  async submitQrReview(req: Request, res: Response) {
    try {
      const trackingToken = String(
        req.get('x-order-tracking-token') || req.query.token || '',
      ).trim();
      const result = await publicService.submitQrReview(
        String(req.params.token),
        String(req.params.orderId),
        req.body || {},
        trackingToken,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement avis.');
    }
  },

  async submitQrServiceRating(req: Request, res: Response) {
    try {
      const result = await publicService.submitQrServiceRating(
        String(req.params.token),
        req.body || {},
        req.ip || 'unknown',
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement note de service.');
    }
  },

  // ── Storefront (Click & Collect & Livraison) ────────────────────────────
  async getStorefronts(_req: Request, res: Response) {
    try {
      const restaurants = await publicService.listPublicStorefronts();
      res.json({ restaurants });
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors du chargement des restaurants Click & Collect.',
      );
    }
  },

  async reverseGeocode(req: Request, res: Response) {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      const result = await publicService.reverseGeocodeCoordinates(lat, lng, clientIp);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Impossible de convertir cette position GPS en adresse.',
      );
    }
  },

  async getStorefrontContext(req: Request, res: Response) {
    try {
      const ctx = await publicService.getStorefrontContext(String(req.params.slug));
      res.json(ctx);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement boutique en ligne.');
    }
  },

  async lookupStorefrontLoyalty(req: Request, res: Response) {
    try {
      const info = await publicService.lookupPublicLoyaltyBySlug(
        String(req.params.slug),
        String(req.query.phone || ''),
        req.ip || 'unknown',
      );
      res.json(info);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification fidélité.');
    }
  },

  async quoteStorefrontDelivery(req: Request, res: Response) {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const quote = await publicService.quoteStorefrontDelivery(
        String(req.params.slug),
        req.body || {},
        clientIp,
      );
      res.json(quote);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors du calcul des frais de livraison.',
      );
    }
  },

  async submitStorefrontOrder(req: Request, res: Response) {
    try {
      const result = await publicService.submitStorefrontOrder(
        String(req.params.slug),
        req.body || {},
        resolveSafeBaseUrl(req),
      );
      if (result.deduplicated) {
        res.status(200).json(result);
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’envoi de votre commande en ligne.',
      );
    }
  },

  async trackStorefrontOrder(req: Request, res: Response) {
    try {
      const order = await publicService.trackStorefrontOrder(
        String(req.params.slug),
        String(req.params.orderId),
        String(req.get('x-order-tracking-token') || ''),
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ order });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suivi commande.');
    }
  },

  async payStorefrontOrder(req: Request, res: Response) {
    try {
      const result = await publicService.payStorefrontOrder(
        String(req.params.slug),
        String(req.params.orderId),
        req.body || {},
        resolveSafeBaseUrl(req),
      );
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur paiement commande en ligne.');
    }
  },

  async submitStorefrontReview(req: Request, res: Response) {
    try {
      const result = await publicService.submitStorefrontReview(
        String(req.params.slug),
        String(req.params.orderId),
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement avis.');
    }
  },

  async submitStorefrontServiceRating(req: Request, res: Response) {
    try {
      const result = await publicService.submitStorefrontServiceRating(
        String(req.params.slug),
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement note de service.');
    }
  },

  async getPublicReviewsContext(req: Request, res: Response) {
    try {
      const ctx = await publicService.getPublicReviewsContext(String(req.params.slug));
      res.json(ctx);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement des avis clients.');
    }
  },

  async submitPublicServiceRating(req: Request, res: Response) {
    try {
      const result = await publicService.submitPublicServiceRatingBySlug(
        String(req.params.slug),
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement note de service.');
    }
  },

  async handlePaymentWebhook(req: Request, res: Response) {
    try {
      const sigHeader =
        req.get('x-payment-signature') ||
        req.get('x-webhook-signature') ||
        undefined;
      const rawBody = (req as Request & { rawBody?: string }).rawBody;
      const result = await publicService.handleUniversalPaymentWebhook(
        (req.body || {}) as Record<string, unknown>,
        sigHeader,
        rawBody,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur webhook paiement.');
    }
  },
};
