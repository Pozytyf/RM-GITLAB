import { Router } from 'express';
import { bindPublicRlsScope } from '../auth.ts';
import { publicRateLimit } from '../rateLimit.ts';
import { publicController } from '../controllers/publicController.ts';
import { validateBody, validateQuery } from '../validation/validate.ts';
import {
  callWaiterSchema,
  confirmPublicReservationDepositSchema,
  contactLeadSchema,
  deliveryQuoteSchema,
  demoRequestSchema,
  paymentWebhookSchema,
  publicOrderPaymentSchema,
  publicReservationCheckoutSchema,
  publicReservationSchema,
  publicReviewSchema,
  publicServiceRatingSchema,
  reverseGeocodeQuerySchema,
  submitPublicOrderSchema,
} from '../validation/publicSchemas.ts';

export const publicRouter = Router();

publicRouter.use(bindPublicRlsScope);

publicRouter.get('/plans', publicController.getPlans);
publicRouter.get('/settings', publicController.getSettings);
publicRouter.post(
  '/contact',
  validateBody(contactLeadSchema),
  publicController.submitContact,
);
publicRouter.post(
  '/demo-requests',
  validateBody(demoRequestSchema),
  publicController.submitDemoRequest,
);
publicRouter.get(
  '/reservations/restaurants',
  publicController.getReservationRestaurants,
);
publicRouter.post(
  '/reservations',
  validateBody(publicReservationSchema),
  publicController.submitPublicReservation,
);
publicRouter.post(
  '/reservations/checkout',
  publicRateLimit({
    scope: 'reservation-checkout',
    maxAttempts: 12,
    windowMs: 10 * 60_000,
    message: 'Trop de tentatives de paiement. Réessayez plus tard.',
  }),
  validateBody(publicReservationCheckoutSchema),
  publicController.initiatePublicReservationCheckout,
);
publicRouter.post(
  '/reservations/:id/confirm-deposit',
  publicRateLimit({
    scope: 'reservation-confirm',
    maxAttempts: 20,
    windowMs: 10 * 60_000,
    message: 'Trop de tentatives de confirmation. Réessayez plus tard.',
  }),
  validateBody(confirmPublicReservationDepositSchema),
  publicController.confirmPublicReservationDeposit,
);
publicRouter.get(
  '/reservations/:id/status',
  publicController.getPublicReservationStatus,
);

// QR Table endpoints
publicRouter.get('/qr-image/:token', publicController.getQrImage);
publicRouter.get('/qr/:token', publicController.getQrMenuContext);
publicRouter.get('/qr/:token/loyalty', publicController.lookupQrLoyalty);
publicRouter.post(
  '/qr/:token/call',
  validateBody(callWaiterSchema),
  publicController.callWaiterOrBill,
);
publicRouter.post(
  '/qr/:token/orders',
  validateBody(submitPublicOrderSchema),
  publicController.submitQrOrder,
);
publicRouter.get('/qr/:token/orders/:orderId', publicController.trackQrOrder);
publicRouter.post(
  '/qr/:token/orders/:orderId/pay',
  publicRateLimit({ scope: 'qr-payment', maxAttempts: 8, windowMs: 10 * 60_000, message: 'Trop de tentatives de paiement. Réessayez plus tard.' }),
  validateBody(publicOrderPaymentSchema),
  publicController.payQrOrder,
);
publicRouter.post(
  '/qr/:token/orders/:orderId/review',
  publicRateLimit({ scope: 'qr-review', maxAttempts: 5, windowMs: 60 * 60_000, message: 'Trop d’avis envoyés. Réessayez plus tard.' }),
  validateBody(publicReviewSchema),
  publicController.submitQrReview,
);
publicRouter.post(
  '/qr/:token/service-rating',
  validateBody(publicServiceRatingSchema),
  publicController.submitQrServiceRating,
);

// Storefront (Click & Collect & Delivery) endpoints
publicRouter.get('/storefronts', publicController.getStorefronts);
publicRouter.get(
  '/maps/reverse-geocode',
  validateQuery(reverseGeocodeQuerySchema),
  publicController.reverseGeocode,
);
publicRouter.get('/store/:slug', publicController.getStorefrontContext);
publicRouter.get('/store/:slug/loyalty', publicController.lookupStorefrontLoyalty);
publicRouter.post(
  '/store/:slug/delivery-quote',
  validateBody(deliveryQuoteSchema),
  publicController.quoteStorefrontDelivery,
);
publicRouter.post(
  '/store/:slug/orders',
  publicRateLimit({ scope: 'store-order', maxAttempts: 12, windowMs: 10 * 60_000, message: 'Trop de commandes envoyées. Réessayez dans quelques minutes.' }),
  validateBody(submitPublicOrderSchema),
  publicController.submitStorefrontOrder,
);
publicRouter.get('/store/:slug/orders/:orderId', publicController.trackStorefrontOrder);
publicRouter.post(
  '/store/:slug/orders/:orderId/pay',
  publicRateLimit({ scope: 'store-payment', maxAttempts: 8, windowMs: 10 * 60_000, message: 'Trop de tentatives de paiement. Réessayez plus tard.' }),
  validateBody(publicOrderPaymentSchema),
  publicController.payStorefrontOrder,
);
publicRouter.post(
  '/store/:slug/orders/:orderId/review',
  publicRateLimit({ scope: 'store-review', maxAttempts: 5, windowMs: 60 * 60_000, message: 'Trop d’avis envoyés. Réessayez plus tard.' }),
  validateBody(publicReviewSchema),
  publicController.submitStorefrontReview,
);
publicRouter.post(
  '/store/:slug/service-rating',
  publicRateLimit({ scope: 'store-service-rating', maxAttempts: 10, windowMs: 60 * 60_000, message: 'Trop de notes de service envoyées. Réessayez plus tard.' }),
  validateBody(publicServiceRatingSchema),
  publicController.submitStorefrontServiceRating,
);

// Public standalone customer reviews & service rating endpoints
publicRouter.get('/reviews/:slug', publicController.getPublicReviewsContext);
publicRouter.post(
  '/reviews/:slug',
  publicRateLimit({ scope: 'public-service-rating', maxAttempts: 10, windowMs: 60 * 60_000, message: 'Trop de notes de service envoyées. Réessayez plus tard.' }),
  validateBody(publicServiceRatingSchema),
  publicController.submitPublicServiceRating,
);

publicRouter.post(
  '/webhooks/payments',
  publicRateLimit({ scope: 'payment-webhook', maxAttempts: 300, windowMs: 60_000, message: 'Trop de notifications de paiement reçues.' }),
  validateBody(paymentWebhookSchema),
  publicController.handlePaymentWebhook,
);
