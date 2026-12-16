import type { Knex } from 'knex';
import { generateId, getKnex } from '../db.ts';
import { decryptSecret } from '../secrets.ts';
import { computeExponentialBackoffIso } from './emailQueueService.ts';
import { recordDomainFailure, recordDomainSuccess } from './observabilityService.ts';

export interface WhatsappConfig {
  enabled: boolean;
  phoneNumberId?: string;
  accessToken?: string;
}

export interface WhatsappSendResult {
  dispatched: boolean;
  status: 'SENT' | 'QUEUED_NO_WHATSAPP' | 'FAILED';
  recipientPhone: string;
  externalMessageId: string | null;
  waMeLink: string;
  errorMessage?: string;
}

/**
 * Normalise un numéro de téléphone vers le format international sans `+` (E.164 digits).
 * Si numéro local ivoirien (10 chiffres commençant par 0), préfixe `225`.
 */
export function normalizeWhatsappPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.length === 10 && digits.startsWith('0')) {
    return `225${digits}`;
  }
  return digits;
}

export function buildWaMeLink(phone: string, body: string): string {
  const normalized = normalizeWhatsappPhone(phone);
  const encodedText = encodeURIComponent(body);
  return normalized
    ? `https://wa.me/${normalized}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

async function dispatchWhatsappGraphApi(params: {
  phoneNumberId: string;
  accessToken: string;
  normalizedPhone: string;
  body: string;
}): Promise<{ ok: boolean; externalId: string | null; errorMessage?: string }> {
  const cleanId = params.phoneNumberId.replace(/[^\d]/g, '');
  if (!cleanId) {
    return {
      ok: false,
      externalId: null,
      errorMessage: 'Identifiant Phone Number ID WhatsApp invalide.',
    };
  }

  try {
    const endpoint = `https://graph.facebook.com/v20.0/${cleanId}/messages`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.normalizedPhone,
        type: 'text',
        text: {
          preview_url: false,
          body: params.body.slice(0, 4096),
        },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        ok: false,
        externalId: null,
        errorMessage: data?.error?.message || `HTTP ${response.status}`,
      };
    }

    return {
      ok: true,
      externalId: data?.messages?.[0]?.id || null,
    };
  } catch (err) {
    return {
      ok: false,
      externalId: null,
      errorMessage: err instanceof Error ? err.message : 'Erreur réseau WhatsApp',
    };
  }
}

export async function sendWhatsappMessage(params: {
  restaurantId: string;
  reservationId?: string | null;
  recipientPhone: string;
  messageType: 'RESERVATION_CONFIRM' | 'RECEIPT' | 'CUSTOM';
  body: string;
  config?: WhatsappConfig;
  kx?: Knex | Knex.Transaction;
}): Promise<WhatsappSendResult> {
  const normalizedPhone = normalizeWhatsappPhone(params.recipientPhone);
  const waMeLink = buildWaMeLink(params.recipientPhone, params.body);
  const restoPhoneId = (params.config?.phoneNumberId || '').trim();
  const restoToken = (params.config?.accessToken || '').trim();
  const hasRestoCreds =
    Boolean(params.config?.enabled) && Boolean(restoPhoneId) && Boolean(restoToken);

  const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const envToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const hasEnvCreds = Boolean(envPhoneId) && Boolean(envToken);

  const phoneNumberId = hasRestoCreds ? restoPhoneId : envPhoneId;
  const accessToken = hasRestoCreds ? restoToken : envToken;
  const enabled = hasRestoCreds || hasEnvCreds;

  const kx = params.kx || getKnex();
  const logId = generateId('walog');
  const now = new Date().toISOString();

  if (!normalizedPhone || !enabled || !phoneNumberId || !accessToken) {
    await kx('whatsapp_logs').insert({
      id: logId,
      restaurant_id: params.restaurantId,
      reservation_id: params.reservationId ?? null,
      recipient_phone: normalizedPhone || params.recipientPhone,
      message_type: params.messageType,
      body: params.body,
      status: 'QUEUED_NO_WHATSAPP',
      external_message_id: null,
      error_message: !normalizedPhone
        ? 'Numéro destinataire manquant'
        : 'Connecteur WhatsApp Cloud API non configuré',
      retry_count: 0,
      max_retries: 5,
      next_retry_at: null,
      last_retry_at: null,
      created_at: now,
    });

    return {
      dispatched: false,
      status: 'QUEUED_NO_WHATSAPP',
      recipientPhone: normalizedPhone || params.recipientPhone,
      externalMessageId: null,
      waMeLink,
    };
  }

  const dispatch = await dispatchWhatsappGraphApi({
    phoneNumberId,
    accessToken,
    normalizedPhone,
    body: params.body,
  });

  if (!dispatch.ok) {
    const errMsg = dispatch.errorMessage || 'Erreur WhatsApp';
    await kx('whatsapp_logs').insert({
      id: logId,
      restaurant_id: params.restaurantId,
      reservation_id: params.reservationId ?? null,
      recipient_phone: normalizedPhone,
      message_type: params.messageType,
      body: params.body,
      status: 'FAILED',
      external_message_id: null,
      error_message: errMsg,
      retry_count: 0,
      max_retries: 5,
      next_retry_at: computeExponentialBackoffIso(0),
      last_retry_at: null,
      created_at: now,
    });
    return {
      dispatched: false,
      status: 'FAILED',
      recipientPhone: normalizedPhone,
      externalMessageId: null,
      waMeLink,
      errorMessage: errMsg,
    };
  }

  await kx('whatsapp_logs').insert({
    id: logId,
    restaurant_id: params.restaurantId,
    reservation_id: params.reservationId ?? null,
    recipient_phone: normalizedPhone,
    message_type: params.messageType,
    body: params.body,
    status: 'SENT',
    external_message_id: dispatch.externalId,
    error_message: null,
    retry_count: 0,
    max_retries: 5,
    next_retry_at: null,
    last_retry_at: null,
    created_at: now,
  });

  return {
    dispatched: true,
    status: 'SENT',
    recipientPhone: normalizedPhone,
    externalMessageId: dispatch.externalId,
    waMeLink,
  };
}

export async function retryFailedWhatsappMessages(
  options: {
    limit?: number;
    restaurantId?: string;
    forceDue?: boolean;
    kx?: Knex | Knex.Transaction;
  } = {},
) {
  const conn = options.kx || getKnex();
  const limit = Math.max(1, Math.min(200, Number(options.limit || 50)));
  const nowIso = new Date().toISOString();

  const query = conn('whatsapp_logs')
    .select('*')
    .where('status', 'FAILED')
    .whereRaw('retry_count < max_retries');

  if (options.restaurantId) {
    query.where('restaurant_id', options.restaurantId);
  }
  if (!options.forceDue) {
    query.where((qb) => {
      qb.whereNull('next_retry_at').orWhere('next_retry_at', '<=', nowIso);
    });
  }

  const dueRows = (await query
    .orderBy('created_at', 'asc')
    .limit(limit)) as Array<Record<string, unknown>>;

  const restoConfigCache = new Map<
    string,
    {
      whatsappEnabled: boolean;
      phoneNumberId: string;
      accessToken: string;
    }
  >();

  let processed = 0;
  let sent = 0;
  let rescheduled = 0;
  let failedPermanently = 0;

  for (const row of dueRows) {
    processed += 1;
    const id = String(row.id);
    const rid = String(row.restaurant_id);
    const reservationId = row.reservation_id ? String(row.reservation_id) : null;
    const retryCount = Number(row.retry_count || 0);
    const maxRetries = Math.max(1, Number(row.max_retries || 5));
    const normalizedPhone = normalizeWhatsappPhone(String(row.recipient_phone || ''));
    const body = String(row.body || '');

    let restoCfg = restoConfigCache.get(rid);
    if (!restoCfg) {
      const restoRow = (await conn('restaurants')
        .select(
          'whatsapp_enabled',
          'whatsapp_phone_number_id',
          'whatsapp_access_token',
        )
        .where('id', rid)
        .first()) as
        | {
            whatsapp_enabled?: number | string;
            whatsapp_phone_number_id?: string;
            whatsapp_access_token?: string;
          }
        | undefined;
      const encToken = String(restoRow?.whatsapp_access_token || '').trim();
      restoCfg = {
        whatsappEnabled: Boolean(Number(restoRow?.whatsapp_enabled || 0)),
        phoneNumberId: String(restoRow?.whatsapp_phone_number_id || '').trim(),
        accessToken: encToken ? decryptSecret(encToken) : '',
      };
      restoConfigCache.set(rid, restoCfg);
    }

    const hasRestoCreds =
      restoCfg.whatsappEnabled &&
      Boolean(restoCfg.phoneNumberId) &&
      Boolean(restoCfg.accessToken);
    const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const envToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const hasEnvCreds = Boolean(envPhoneId) && Boolean(envToken);

    const phoneNumberId = hasRestoCreds ? restoCfg.phoneNumberId : envPhoneId;
    const accessToken = hasRestoCreds ? restoCfg.accessToken : envToken;
    const enabled = hasRestoCreds || hasEnvCreds;

    const attemptNow = new Date().toISOString();
    const nextCount = retryCount + 1;

    if (!normalizedPhone || !enabled || !phoneNumberId || !accessToken) {
      const errMsg = !normalizedPhone
        ? 'Numéro destinataire manquant'
        : 'Connecteur WhatsApp Cloud API non configuré';
      if (nextCount >= maxRetries) {
        failedPermanently += 1;
        await conn('whatsapp_logs')
          .where('id', id)
          .update({
            status: 'FAILED',
            retry_count: nextCount,
            next_retry_at: null,
            last_retry_at: attemptNow,
            error_message: errMsg,
          });
        recordDomainFailure('whatsapp_retry', errMsg, { logId: id, rid });
      } else {
        rescheduled += 1;
        await conn('whatsapp_logs')
          .where('id', id)
          .update({
            retry_count: nextCount,
            next_retry_at: computeExponentialBackoffIso(nextCount),
            last_retry_at: attemptNow,
            error_message: errMsg,
          });
      }
      continue;
    }

    const res = await dispatchWhatsappGraphApi({
      phoneNumberId,
      accessToken,
      normalizedPhone,
      body,
    });

    if (res.ok) {
      sent += 1;
      await conn('whatsapp_logs')
        .where('id', id)
        .update({
          status: 'SENT',
          external_message_id: res.externalId,
          error_message: null,
          retry_count: nextCount,
          next_retry_at: null,
          last_retry_at: attemptNow,
        });

      if (reservationId) {
        await conn('reservations')
          .where({ id: reservationId, restaurant_id: rid })
          .update({
            whatsapp_last_status: 'SENT',
            whatsapp_confirmed_at: attemptNow,
            whatsapp_last_message_id: res.externalId,
          });
      }
      recordDomainSuccess('whatsapp_retry');
      continue;
    }

    const errMsg = (res.errorMessage || 'Erreur réseau WhatsApp').slice(0, 1000);
    if (nextCount >= maxRetries) {
      failedPermanently += 1;
      await conn('whatsapp_logs')
        .where('id', id)
        .update({
          status: 'FAILED',
          retry_count: nextCount,
          next_retry_at: null,
          last_retry_at: attemptNow,
          error_message: errMsg,
        });
      if (reservationId) {
        await conn('reservations')
          .where({ id: reservationId, restaurant_id: rid })
          .update({
            whatsapp_last_status: 'FAILED',
          });
      }
      recordDomainFailure(
        'whatsapp_retry',
        `Échec définitif WhatsApp après ${nextCount} tentatives: ${errMsg}`,
        { logId: id, rid, reservationId },
      );
    } else {
      rescheduled += 1;
      await conn('whatsapp_logs')
        .where('id', id)
        .update({
          retry_count: nextCount,
          next_retry_at: computeExponentialBackoffIso(nextCount),
          last_retry_at: attemptNow,
          error_message: errMsg,
        });
    }
  }

  return {
    processed,
    sent,
    rescheduled,
    failedPermanently,
  };
}
