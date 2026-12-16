import crypto from 'node:crypto';
import { generateId } from '../../db.ts';
import {
  runWithBypassRls,
  runWithTenantContext,
  withTransaction,
} from '../../knex.ts';
import { recordAudit } from '../../auth.ts';
import { decryptSecret } from '../../secrets.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { broadcastOrderTrackerEvent, broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import { awardLoyaltyPointsOnPaidOrder } from '../pricingEngine.ts';
import {
  isWebhookSignatureAllowedForTarget,
  normalizePaymentProvider,
  verifyUniversalWebhookSignature,
} from '../paymentGatewayService.ts';
import { recordDomainFailure, recordDomainSuccess } from '../observabilityService.ts';

function pickString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

function pickNumber(obj: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const k of keys) {
    const val = obj[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

export async function handleUniversalPaymentWebhook(
  body: Record<string, unknown>,
  signatureHeader?: string,
  rawBody?: string,
) {
  const dataObj =
    body?.data && typeof body.data === 'object'
      ? (body.data as Record<string, unknown>)
      : body || {};
  const metaObj =
    (dataObj.metadata && typeof dataObj.metadata === 'object'
      ? (dataObj.metadata as Record<string, unknown>)
      : dataObj.custom_data && typeof dataObj.custom_data === 'object'
        ? (dataObj.custom_data as Record<string, unknown>)
        : {}) || {};
  const invoiceObj =
    dataObj.invoice && typeof dataObj.invoice === 'object'
      ? (dataObj.invoice as Record<string, unknown>)
      : {};

  const hintedRestaurantId = pickString(
    metaObj,
    'restaurant_id',
    'restaurantId',
  );
  const signatureCheck = await runWithBypassRls(async () => {
    let restaurantWebhookSecret = '';
    if (hintedRestaurantId) {
      const restRow = await publicRepository.findRestaurantPaymentConfigById(
        hintedRestaurantId,
      );
      if (restRow?.payment_webhook_secret) {
        restaurantWebhookSecret = decryptSecret(String(restRow.payment_webhook_secret));
      }
    }

    return verifyUniversalWebhookSignature({
      payload: body || {},
      rawBody,
      signatureHeader,
      restaurantWebhookSecret,
    });
  });
  if (!signatureCheck.valid || !signatureCheck.origin) {
    recordDomainFailure('payment_webhook', 'Signature webhook paiement invalide.');
    throw new AppError(401, 'Signature webhook paiement invalide.');
  }

  const providerName = normalizePaymentProvider(
    pickString(body, 'provider') || pickString(dataObj, 'provider') || 'UNIVERSAL_API',
  );
  const rawStatus = pickString(dataObj, 'status', 'event_status', 'state')
    .toLowerCase();
  const normalizedStatus =
    rawStatus === 'paid' || rawStatus === 'succeeded' ? 'completed' : rawStatus;

  const invoiceId = pickString(metaObj, 'invoice_id', 'invoiceId');
  const paymentId = pickString(metaObj, 'payment_id', 'paymentId');
  const reservationId = pickString(metaObj, 'reservation_id', 'reservationId');
  const paymentToken =
    pickString(dataObj, 'payment_token', 'token', 'session_id', 'id') ||
    pickString(invoiceObj, 'token');

  const reportedTotalRaw =
    pickNumber(dataObj, 'amount_xof', 'amountXof', 'amount', 'total_amount') ??
    pickNumber(invoiceObj, 'total_amount', 'amount_xof');
  const reportedCurrency = (
    pickString(dataObj, 'currency') ||
    pickString(invoiceObj, 'currency') ||
    pickString(metaObj, 'currency') ||
    'XOF'
  ).toUpperCase();

  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(body || {}))
    .digest('hex');
  const eventKey = crypto
    .createHash('sha256')
    .update(
      `${providerName}|${paymentToken}|${paymentId || invoiceId || reservationId}|${normalizedStatus}|${reportedTotalRaw ?? ''}|${reportedCurrency}`,
    )
    .digest('hex');
  const nowIso = new Date().toISOString();

  const resolvedLookup = await runWithBypassRls(async () => {
    const priorEvent = await publicRepository.findWebhookEventByKey(eventKey);
    if (priorEvent && String(priorEvent.status) === 'PROCESSED') {
      return {
        priorEvent,
        orderPaymentRow: undefined,
        invoiceRow: undefined,
        reservationRow: undefined,
      };
    }

    if (reportedCurrency && reportedCurrency !== 'XOF') {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: paymentId
          ? 'ORDER_PAYMENT'
          : reservationId
            ? 'RESERVATION_DEPOSIT'
            : 'SUBSCRIPTION_INVOICE',
        targetId: paymentId || reservationId || invoiceId || null,
        restaurantId: hintedRestaurantId || null,
        status: 'REJECTED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: `Invalid currency ${reportedCurrency}`,
        now: nowIso,
      });
      recordDomainFailure('payment_webhook', `Devise webhook invalide (${reportedCurrency})`, {
        targetId: paymentId || reservationId || invoiceId || null,
      });
      throw new AppError(400, 'Devise webhook invalide (attendu XOF).');
    }

    const orderPaymentRow =
      paymentId || paymentToken
        ? await publicRepository.findPaymentByIdOrToken({
            paymentId: paymentId || undefined,
            providerToken: !invoiceId && !reservationId ? paymentToken || undefined : undefined,
          })
        : undefined;

    const invoiceRow =
      !orderPaymentRow && !reservationId && (invoiceId || paymentToken)
        ? await restaurantRepository.findSubscriptionInvoiceByIdOrToken({
            invoiceId: invoiceId || undefined,
            paymentToken: paymentToken || undefined,
          })
        : undefined;

    const reservationRow =
      !orderPaymentRow && !invoiceRow && (reservationId || paymentToken)
        ? await publicRepository.findReservationByIdOrToken({
            reservationId: reservationId || undefined,
            paymentToken: paymentToken || undefined,
          })
        : undefined;

    return {
      priorEvent: undefined,
      orderPaymentRow,
      invoiceRow,
      reservationRow,
    };
  });

  if (resolvedLookup.priorEvent) {
    return {
      ok: true,
      deduplicated: true,
      status: normalizedStatus,
      targetId: resolvedLookup.priorEvent.target_id
        ? String(resolvedLookup.priorEvent.target_id)
        : undefined,
    };
  }

  const { orderPaymentRow, invoiceRow, reservationRow } = resolvedLookup;

  if (orderPaymentRow) {
    const targetPaymentId = String(orderPaymentRow.id);
    const rid = String(orderPaymentRow.restaurant_id);
    const orderId = String(orderPaymentRow.order_id);
    const expectedAmount = Number(orderPaymentRow.amount_xof);

    if (!isWebhookSignatureAllowedForTarget(signatureCheck.origin, 'ORDER_PAYMENT')) {
      recordDomainFailure('payment_webhook', 'Origine signature webhook non autorisée.', {
        paymentId: targetPaymentId,
        rid,
      });
      throw new AppError(403, 'Signature webhook non autorisée pour ce règlement.');
    }

    return runWithTenantContext(rid, async () => {

    if (
      normalizedStatus === 'cancelled' ||
      normalizedStatus === 'canceled' ||
      normalizedStatus === 'failed'
    ) {
      const terminalStatus: 'CANCELLED' | 'FAILED' =
        normalizedStatus === 'failed' ? 'FAILED' : 'CANCELLED';
      await withTransaction(async (trx) => {
        const lockedPay = await publicRepository.findPaymentByIdOrToken(
          { paymentId: targetPaymentId },
          trx,
        );
        if (lockedPay && String(lockedPay.status) === 'PENDING') {
          await publicRepository.markPendingPaymentTerminalStatus(
            targetPaymentId,
            rid,
            terminalStatus,
            trx,
          );
        }
        await publicRepository.recordWebhookEvent(
          {
            id: generateId('whev'),
            provider: providerName,
            eventKey,
            providerToken: paymentToken || null,
            targetType: 'ORDER_PAYMENT',
            targetId: targetPaymentId,
            restaurantId: rid,
            status: 'PROCESSED',
            amountXof:
              reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
                ? Math.round(reportedTotalRaw)
                : null,
            currency: reportedCurrency,
            payloadHash,
            now: nowIso,
          },
          trx,
        );
      });
      return {
        ok: true,
        paymentId: targetPaymentId,
        orderId,
        status: terminalStatus,
      };
    }

    if (normalizedStatus !== 'completed') {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'ORDER_PAYMENT',
        targetId: targetPaymentId,
        restaurantId: rid,
        status: 'IGNORED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        now: nowIso,
      });
      return { ok: true, ignored: true, status: normalizedStatus };
    }

    const metaOrderId = pickString(metaObj, 'order_id', 'orderId');
    if (
      (hintedRestaurantId && hintedRestaurantId !== rid) ||
      (metaOrderId && metaOrderId !== orderId)
    ) {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'ORDER_PAYMENT',
        targetId: targetPaymentId,
        restaurantId: rid,
        status: 'REJECTED',
        amountXof: reportedTotalRaw ?? null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: 'Merchant/order mismatch',
        now: nowIso,
      });
      throw new AppError(400, 'Référence établissement ou commande webhook incohérente.');
    }

    if (
      reportedTotalRaw === undefined ||
      !Number.isFinite(reportedTotalRaw) ||
      Math.round(reportedTotalRaw) !== expectedAmount
    ) {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'ORDER_PAYMENT',
        targetId: targetPaymentId,
        restaurantId: rid,
        status: 'REJECTED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: `Amount mismatch or missing: expected ${expectedAmount}, got ${reportedTotalRaw ?? 'missing'}`,
        now: nowIso,
      });
      recordDomainFailure(
        'payment_webhook',
        `Montant webhook commande manquant ou incohérent (attendu ${expectedAmount}, reçu ${reportedTotalRaw ?? 'absent'})`,
        { paymentId: targetPaymentId, orderId, rid },
      );
      throw new AppError(400, 'Montant webhook paiement manquant ou incohérent.');
    }

    const txOutcome = await withTransaction(async (trx) => {
      const dupEvent = await publicRepository.findWebhookEventByKey(eventKey, trx);
      if (dupEvent && String(dupEvent.status) === 'PROCESSED') {
        return {
          alreadyPaid: true,
          fullyPaid: false,
          pointsEarned: 0,
          orderStatus: 'PAID',
        };
      }

      const lockedPay = await publicRepository.findPaymentByIdOrToken(
        { paymentId: targetPaymentId },
        trx,
      );
      if (!lockedPay) {
        throw new AppError(404, 'Paiement introuvable.');
      }
      if (String(lockedPay.status) !== 'PENDING') {
        await publicRepository.recordWebhookEvent(
          {
            id: generateId('whev'),
            provider: providerName,
            eventKey,
            providerToken: paymentToken || null,
            targetType: 'ORDER_PAYMENT',
            targetId: targetPaymentId,
            restaurantId: rid,
            status: String(lockedPay.status) === 'PAID' ? 'PROCESSED' : 'IGNORED',
            amountXof: expectedAmount,
            currency: reportedCurrency,
            payloadHash,
            errorMessage:
              String(lockedPay.status) === 'PAID'
                ? ''
                : `Payment is already terminal: ${String(lockedPay.status)}`,
            now: nowIso,
          },
          trx,
        );
        return {
          alreadyPaid: true,
          fullyPaid: false,
          pointsEarned: 0,
          orderStatus: String(lockedPay.status) === 'PAID' ? 'PAID' : 'PENDING',
        };
      }

      const settled = await publicRepository.confirmPendingOrderPayment(
        {
          paymentId: targetPaymentId,
          restaurantId: rid,
          orderId,
          amountXof: expectedAmount,
          now: nowIso,
        },
        trx,
      );
      if (!settled) {
        throw new AppError(
          409,
          'Paiement non appliqué : commande annulée, paiement non en attente ou solde restant insuffisant.',
        );
      }

      let pointsEarned = 0;
      if (settled.fullyPaid) {
        pointsEarned = await awardLoyaltyPointsOnPaidOrder(trx, rid, orderId);
      }

      await publicRepository.recordWebhookEvent(
        {
          id: generateId('whev'),
          provider: providerName,
          eventKey,
          providerToken: paymentToken || null,
          targetType: 'ORDER_PAYMENT',
          targetId: targetPaymentId,
          restaurantId: rid,
          status: 'PROCESSED',
          amountXof: expectedAmount,
          currency: reportedCurrency,
          payloadHash,
          now: nowIso,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: 'webhook@payment-gateway',
        actorRole: 'SYSTEM',
        restaurantId: rid,
        action: 'ORDER_PAYMENT_WEBHOOK_CONFIRMED',
        targetType: 'PAYMENT',
        targetId: targetPaymentId,
        details: `Webhook paiement (${providerName}) confirmé · Commande ${settled.order.order_number} · ${expectedAmount} FCFA`,
      });

      return {
        alreadyPaid: false,
        fullyPaid: settled.fullyPaid,
        pointsEarned,
        orderStatus: settled.fullyPaid ? 'PAID' : settled.order.status,
      };
    });

    if (!txOutcome.alreadyPaid) {
      broadcastRestaurantEvent(rid, 'payment:created', {
        orderId,
        paymentId: targetPaymentId,
        amountXof: expectedAmount,
        fullyPaid: txOutcome.fullyPaid,
        channel: 'PAYMENT_WEBHOOK',
      });
      broadcastOrderTrackerEvent(orderId, 'order:updated', {
        orderId,
        status: txOutcome.orderStatus,
      });
    }

    recordDomainSuccess('payment_webhook');
    return {
      ok: true,
      alreadyPaid: txOutcome.alreadyPaid,
      paymentId: targetPaymentId,
      orderId,
      fullyPaid: txOutcome.fullyPaid,
      pointsEarned: txOutcome.pointsEarned,
    };
    });
  }

  if (reservationRow) {
    const targetResId = String(reservationRow.id);
    const rid = String(reservationRow.restaurant_id);
    const expectedAmount = Math.max(
      0,
      Math.round(Number(reservationRow.deposit_required_xof || 0)),
    );

    if (!isWebhookSignatureAllowedForTarget(signatureCheck.origin, 'RESERVATION_DEPOSIT')) {
      recordDomainFailure('payment_webhook', 'Origine signature webhook non autorisée.', {
        reservationId: targetResId,
        rid,
      });
      throw new AppError(403, 'Signature webhook non autorisée pour cet acompte.');
    }

    return runWithTenantContext(rid, async () => {

    if (
      normalizedStatus === 'cancelled' ||
      normalizedStatus === 'canceled' ||
      normalizedStatus === 'failed'
    ) {
      const terminalStatus: 'CANCELLED' | 'FAILED' =
        normalizedStatus === 'failed' ? 'FAILED' : 'CANCELLED';
      await withTransaction(async (trx) => {
        const lockedRes = await publicRepository.findReservationByIdOrToken(
          { reservationId: targetResId },
          trx,
        );
        if (lockedRes && String(lockedRes.deposit_status) === 'PENDING') {
          await publicRepository.markPendingReservationDepositTerminalStatus(
            targetResId,
            rid,
            terminalStatus,
            trx,
          );
        }
        await publicRepository.recordWebhookEvent(
          {
            id: generateId('whev'),
            provider: providerName,
            eventKey,
            providerToken: paymentToken || null,
            targetType: 'RESERVATION_DEPOSIT',
            targetId: targetResId,
            restaurantId: rid,
            status: 'PROCESSED',
            amountXof:
              reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
                ? Math.round(reportedTotalRaw)
                : null,
            currency: reportedCurrency,
            payloadHash,
            now: nowIso,
          },
          trx,
        );
      });
      return {
        ok: true,
        reservationId: targetResId,
        status: terminalStatus,
      };
    }

    if (normalizedStatus !== 'completed') {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'RESERVATION_DEPOSIT',
        targetId: targetResId,
        restaurantId: rid,
        status: 'IGNORED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        now: nowIso,
      });
      return { ok: true, ignored: true, status: normalizedStatus };
    }

    if (hintedRestaurantId && hintedRestaurantId !== rid) {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'RESERVATION_DEPOSIT',
        targetId: targetResId,
        restaurantId: rid,
        status: 'REJECTED',
        amountXof: reportedTotalRaw ?? null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: 'Merchant mismatch for reservation deposit',
        now: nowIso,
      });
      throw new AppError(400, 'Référence établissement webhook incohérente.');
    }

    if (
      reportedTotalRaw === undefined ||
      !Number.isFinite(reportedTotalRaw) ||
      Math.round(reportedTotalRaw) !== expectedAmount
    ) {
      await publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'RESERVATION_DEPOSIT',
        targetId: targetResId,
        restaurantId: rid,
        status: 'REJECTED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: `Amount mismatch or missing: expected ${expectedAmount}, got ${reportedTotalRaw ?? 'missing'}`,
        now: nowIso,
      });
      recordDomainFailure(
        'payment_webhook',
        `Montant webhook acompte réservation manquant ou incohérent (attendu ${expectedAmount}, reçu ${reportedTotalRaw ?? 'absent'})`,
        { reservationId: targetResId, rid },
      );
      throw new AppError(400, 'Montant webhook acompte manquant ou incohérent.');
    }

    const txOutcome = await withTransaction(async (trx) => {
      const dupEvent = await publicRepository.findWebhookEventByKey(eventKey, trx);
      if (dupEvent && String(dupEvent.status) === 'PROCESSED') {
        return { alreadyPaid: true, updatedRow: null };
      }

      const lockedRes = await publicRepository.findReservationByIdOrToken(
        { reservationId: targetResId },
        trx,
      );
      if (!lockedRes) {
        throw new AppError(404, 'Réservation introuvable.');
      }
      if (String(lockedRes.deposit_status) === 'PAID') {
        await publicRepository.recordWebhookEvent(
          {
            id: generateId('whev'),
            provider: providerName,
            eventKey,
            providerToken: paymentToken || null,
            targetType: 'RESERVATION_DEPOSIT',
            targetId: targetResId,
            restaurantId: rid,
            status: 'PROCESSED',
            amountXof: expectedAmount,
            currency: reportedCurrency,
            payloadHash,
            now: nowIso,
          },
          trx,
        );
        return { alreadyPaid: true, updatedRow: lockedRes };
      }

      const updatedRow = await publicRepository.confirmPendingReservationDeposit(
        {
          reservationId: targetResId,
          restaurantId: rid,
          amountXof: expectedAmount,
          paymentRef: paymentToken || String(lockedRes.deposit_payment_token || ''),
          now: nowIso,
        },
        trx,
      );
      if (!updatedRow) {
        throw new AppError(409, 'Acompte réservation non applicable.');
      }

      await publicRepository.recordWebhookEvent(
        {
          id: generateId('whev'),
          provider: providerName,
          eventKey,
          providerToken: paymentToken || null,
          targetType: 'RESERVATION_DEPOSIT',
          targetId: targetResId,
          restaurantId: rid,
          status: 'PROCESSED',
          amountXof: expectedAmount,
          currency: reportedCurrency,
          payloadHash,
          now: nowIso,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: 'webhook@payment-gateway',
        actorRole: 'SYSTEM',
        restaurantId: rid,
        action: 'PUBLIC_RESERVATION_WEBHOOK_CONFIRMED',
        targetType: 'RESERVATION',
        targetId: targetResId,
        details: `Webhook paiement (${providerName}) acompte confirmé · ${expectedAmount} FCFA`,
      });

      return { alreadyPaid: false, updatedRow };
    });

    if (!txOutcome.alreadyPaid && txOutcome.updatedRow) {
      broadcastRestaurantEvent(rid, 'reservation:created', {
        reservation: {
          id: targetResId,
          restaurantId: rid,
          customerName: txOutcome.updatedRow.customer_name,
          partySize: Number(txOutcome.updatedRow.party_size || 1),
          reservedAt: txOutcome.updatedRow.reserved_at,
          status: 'CONFIRMED',
          depositPaidXof: expectedAmount,
        },
      });
    }

    recordDomainSuccess('payment_webhook');
    return {
      ok: true,
      alreadyPaid: txOutcome.alreadyPaid,
      reservationId: targetResId,
      status: 'CONFIRMED',
    };
    });
  }

  if (!invoiceRow) {
    recordDomainFailure('payment_webhook', 'Transaction de paiement introuvable.', {
      invoiceId: invoiceId || null,
      paymentId: paymentId || null,
      reservationId: reservationId || null,
    });
    throw new AppError(404, 'Transaction de paiement introuvable.');
  }

  const rid = String(invoiceRow.restaurant_id);
  const targetInvoiceId = String(invoiceRow.id);

  if (!isWebhookSignatureAllowedForTarget(signatureCheck.origin, 'SUBSCRIPTION_INVOICE')) {
    await runWithTenantContext(rid, () =>
      publicRepository.recordWebhookEvent({
        id: generateId('whev'),
        provider: providerName,
        eventKey,
        providerToken: paymentToken || null,
        targetType: 'SUBSCRIPTION_INVOICE',
        targetId: targetInvoiceId,
        restaurantId: rid,
        status: 'REJECTED',
        amountXof:
          reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
            ? Math.round(reportedTotalRaw)
            : null,
        currency: reportedCurrency,
        payloadHash,
        errorMessage: 'Restaurant webhook secret cannot authorize SaaS subscription invoice',
        now: nowIso,
      }),
    );
    recordDomainFailure(
      'payment_webhook',
      'Tentative de validation de facture SaaS avec une clé webhook restaurant.',
      { invoiceId: targetInvoiceId, rid },
    );
    throw new AppError(403, 'Signature webhook plateforme requise pour les factures d’abonnement.');
  }

  return runWithTenantContext(rid, async () => {

  if (
    normalizedStatus === 'cancelled' ||
    normalizedStatus === 'canceled' ||
    normalizedStatus === 'failed'
  ) {
    const terminalStatus: 'CANCELLED' | 'FAILED' =
      normalizedStatus === 'failed' ? 'FAILED' : 'CANCELLED';
    await withTransaction(async (trx) => {
      const lockedInv = await restaurantRepository.findSubscriptionInvoiceByIdOrToken(
        { invoiceId: targetInvoiceId },
        trx,
      );
      if (lockedInv && String(lockedInv.status) === 'PENDING') {
        await restaurantRepository.markPendingSubscriptionInvoiceTerminalStatus(
          targetInvoiceId,
          terminalStatus,
          trx,
        );
      }
      await publicRepository.recordWebhookEvent(
        {
          id: generateId('whev'),
          provider: providerName,
          eventKey,
          providerToken: paymentToken || null,
          targetType: 'SUBSCRIPTION_INVOICE',
          targetId: targetInvoiceId,
          restaurantId: rid,
          status: 'PROCESSED',
          amountXof:
            reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
              ? Math.round(reportedTotalRaw)
              : null,
          currency: reportedCurrency,
          payloadHash,
          now: nowIso,
        },
        trx,
      );
    });
    return { ok: true, invoiceId: targetInvoiceId, status: terminalStatus };
  }

  if (normalizedStatus !== 'completed') {
    await publicRepository.recordWebhookEvent({
      id: generateId('whev'),
      provider: providerName,
      eventKey,
      providerToken: paymentToken || null,
      targetType: 'SUBSCRIPTION_INVOICE',
      targetId: targetInvoiceId,
      restaurantId: rid,
      status: 'IGNORED',
      amountXof:
        reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
          ? Math.round(reportedTotalRaw)
          : null,
      currency: reportedCurrency,
      payloadHash,
      now: nowIso,
    });
    return { ok: true, ignored: true, status: normalizedStatus };
  }

  if (String(invoiceRow.status) === 'PAID') {
    await publicRepository.recordWebhookEvent({
      id: generateId('whev'),
      provider: providerName,
      eventKey,
      providerToken: paymentToken || null,
      targetType: 'SUBSCRIPTION_INVOICE',
      targetId: targetInvoiceId,
      restaurantId: rid,
      status: 'PROCESSED',
      amountXof: Number(invoiceRow.amount_xof),
      currency: reportedCurrency,
      payloadHash,
      now: nowIso,
    });
    return { ok: true, alreadyPaid: true, invoiceId: targetInvoiceId };
  }

  const expectedSubAmount = Math.max(
    0,
    Math.round(Number(invoiceRow.amount_xof || 0)),
  );
  if (
    reportedTotalRaw === undefined ||
    !Number.isFinite(reportedTotalRaw) ||
    Math.round(reportedTotalRaw) !== expectedSubAmount
  ) {
    await publicRepository.recordWebhookEvent({
      id: generateId('whev'),
      provider: providerName,
      eventKey,
      providerToken: paymentToken || null,
      targetType: 'SUBSCRIPTION_INVOICE',
      targetId: targetInvoiceId,
      restaurantId: rid,
      status: 'REJECTED',
      amountXof:
        reportedTotalRaw !== undefined && Number.isFinite(reportedTotalRaw)
          ? Math.round(reportedTotalRaw)
          : null,
      currency: reportedCurrency,
      payloadHash,
      errorMessage: `Amount mismatch or missing: expected ${expectedSubAmount}, got ${reportedTotalRaw ?? 'missing'}`,
      now: nowIso,
    });
    recordDomainFailure(
      'payment_webhook',
      `Montant webhook facture SaaS manquant ou incohérent (attendu ${expectedSubAmount}, reçu ${reportedTotalRaw ?? 'absent'})`,
      { invoiceId: targetInvoiceId, rid },
    );
    throw new AppError(400, 'Montant webhook facture manquant ou incohérent.');
  }

  const now = new Date();
  let txOutcome: { alreadyPaid: boolean; subscriptionId: string };
  try {
    txOutcome = await withTransaction(async (trx) => {
      const dupEvent = await publicRepository.findWebhookEventByKey(eventKey, trx);
      if (dupEvent && String(dupEvent.status) === 'PROCESSED') {
        return {
          alreadyPaid: true,
          subscriptionId: String(invoiceRow.subscription_id || ''),
        };
      }

      const lockedInvoice =
        await restaurantRepository.findSubscriptionInvoiceByIdOrToken(
          { invoiceId: targetInvoiceId },
          trx,
        );
      if (!lockedInvoice) {
        throw new AppError(404, 'Facture introuvable.');
      }
      if (String(lockedInvoice.status) === 'PAID') {
        await publicRepository.recordWebhookEvent(
          {
            id: generateId('whev'),
            provider: providerName,
            eventKey,
            providerToken: paymentToken || null,
            targetType: 'SUBSCRIPTION_INVOICE',
            targetId: targetInvoiceId,
            restaurantId: rid,
            status: 'PROCESSED',
            amountXof: Number(lockedInvoice.amount_xof),
            currency: reportedCurrency,
            payloadHash,
            now: nowIso,
          },
          trx,
        );
        return {
          alreadyPaid: true,
          subscriptionId: String(lockedInvoice.subscription_id || ''),
        };
      }

      const cycle: 'MONTHLY' | 'YEARLY' =
        lockedInvoice.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const days = cycle === 'YEARLY' ? 365 : 30;
      const existingSub = await restaurantRepository.findCurrentSubscriptionRow(rid, trx);
      const isRenewal = Boolean(lockedInvoice.is_renewal);
      const baseStartMs =
        isRenewal && existingSub?.current_period_end
          ? Math.max(now.getTime(), new Date(existingSub.current_period_end).getTime())
          : now.getTime();
      const periodEnd = new Date(baseStartMs + days * 86_400_000).toISOString();
      const planId = String(
        lockedInvoice.plan_id || existingSub?.plan_id || 'plan_essentiel',
      );

      const subId = await restaurantRepository.completePendingSubscriptionInvoice(
        {
          invoiceId: targetInvoiceId,
          rid,
          planId,
          billingCycle: cycle,
          paymentMethod: String(lockedInvoice.payment_method || 'WAVE'),
          paymentToken: paymentToken || String(lockedInvoice.payment_token || ''),
          periodStart: now.toISOString(),
          periodEnd,
          now: now.toISOString(),
        },
        trx,
      );

      await publicRepository.recordWebhookEvent(
        {
          id: generateId('whev'),
          provider: providerName,
          eventKey,
          providerToken: paymentToken || null,
          targetType: 'SUBSCRIPTION_INVOICE',
          targetId: targetInvoiceId,
          restaurantId: rid,
          status: 'PROCESSED',
          amountXof: Number(lockedInvoice.amount_xof),
          currency: reportedCurrency,
          payloadHash,
          now: nowIso,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: 'webhook@payment-gateway',
        actorRole: 'SYSTEM',
        restaurantId: rid,
        action: 'SAAS_PAYMENT_WEBHOOK_PAID',
        targetType: 'INVOICE',
        targetId: targetInvoiceId,
        details: `Webhook paiement (${providerName}) confirmé · ${lockedInvoice.invoice_number}`,
      });
      return { alreadyPaid: false, subscriptionId: subId };
    });
  } catch (err) {
    if (err instanceof AppError) {
      recordDomainFailure('payment_webhook', err.message, { invoiceId: targetInvoiceId, rid });
      throw err;
    }
    recordDomainFailure(
      'payment_webhook',
      err instanceof Error ? err.message : 'Erreur traitement webhook paiement.',
      { invoiceId: targetInvoiceId, rid },
    );
    throw new AppError(500, 'Erreur traitement webhook paiement.');
  }

  if (!txOutcome.alreadyPaid) {
    broadcastRestaurantEvent(rid, 'subscription:updated', {
      subscriptionId: txOutcome.subscriptionId,
      invoiceId: targetInvoiceId,
      status: 'ACTIVE',
    });
  }

  recordDomainSuccess('payment_webhook');
  return {
    ok: true,
    alreadyPaid: txOutcome.alreadyPaid,
    subscriptionId: txOutcome.subscriptionId,
    invoiceId: targetInvoiceId,
  };
  });
}
