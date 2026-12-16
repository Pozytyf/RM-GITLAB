import {
  PublicRepository,
  publicRepository,
} from '../repositories/publicRepository.ts';
import { BaseService } from './BaseService.ts';
import * as marketingLeads from './public/marketingLeadsService.ts';
import * as qrOrdering from './public/qrOrderingService.ts';
import * as storefrontOrdering from './public/storefrontOrderingService.ts';
import * as publicReviews from './public/publicReviewsService.ts';
import * as paymentWebhook from './public/paymentWebhookService.ts';

export class PublicService extends BaseService<PublicRepository> {
  constructor(repo = publicRepository) {
    super(repo);
  }

  getActivePlans = marketingLeads.getActivePlans;
  getPlatformSettings = marketingLeads.getPlatformSettings;
  submitContactLead = marketingLeads.submitContactLead;
  submitDemoRequest = marketingLeads.submitDemoRequest;
  listReservationRestaurants = marketingLeads.listReservationRestaurants;
  listPublicStorefronts = marketingLeads.listPublicStorefronts;
  reverseGeocodeCoordinates = marketingLeads.reverseGeocodeCoordinates;
  quoteStorefrontDelivery = marketingLeads.quoteStorefrontDelivery;
  submitPublicReservation = marketingLeads.submitPublicReservation;
  initiatePublicReservationDepositCheckout =
    marketingLeads.initiatePublicReservationDepositCheckout;
  confirmPublicReservationDeposit =
    marketingLeads.confirmPublicReservationDeposit;
  getPublicReservationDepositStatus =
    marketingLeads.getPublicReservationDepositStatus;

  generateQrSvg = qrOrdering.generateQrSvg;
  getQrMenuContext = qrOrdering.getQrMenuContext;
  lookupPublicLoyaltyByQr = qrOrdering.lookupPublicLoyaltyByQr;
  submitQrOrder = qrOrdering.submitQrOrder;
  trackQrOrder = qrOrdering.trackQrOrder;
  payQrOrder = qrOrdering.payQrOrder;
  callWaiterOrBill = qrOrdering.callWaiterOrBill;

  getStorefrontContext = storefrontOrdering.getStorefrontContext;
  lookupPublicLoyaltyBySlug = storefrontOrdering.lookupPublicLoyaltyBySlug;
  submitStorefrontOrder = storefrontOrdering.submitStorefrontOrder;
  trackStorefrontOrder = storefrontOrdering.trackStorefrontOrder;
  payStorefrontOrder = storefrontOrdering.payStorefrontOrder;

  submitQrReview = publicReviews.submitQrReview;
  submitStorefrontReview = publicReviews.submitStorefrontReview;
  submitQrServiceRating = publicReviews.submitQrServiceRating;
  submitStorefrontServiceRating = publicReviews.submitStorefrontServiceRating;
  getPublicReviewsContext = publicReviews.getPublicReviewsContext;
  submitPublicServiceRatingBySlug = publicReviews.submitPublicServiceRatingBySlug;

  handleUniversalPaymentWebhook =
    paymentWebhook.handleUniversalPaymentWebhook;
}

export const publicService = new PublicService();
