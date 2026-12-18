import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import type { Knex } from 'knex';
import { getKnex } from '../db.ts';
import { isProductionLikeRuntime } from '../runtime.ts';
import { decryptSecret } from '../secrets.ts';
import {
  extractEmbeddedIpv4,
  isDisallowedInternalHost,
  isPrivateOrReservedIpv4,
  normalizeNetworkHost,
} from './printerRelay.ts';

const ORIGINAL_GLOBAL_FETCH = globalThis.fetch;
const MAX_GATEWAY_RESPONSE_BYTES = 1_048_576;

export type WebhookSignatureOrigin = 'PLATFORM' | 'RESTAURANT';
export type WebhookTargetType =
  | 'ORDER_PAYMENT'
  | 'RESERVATION_DEPOSIT'
  | 'SUBSCRIPTION_INVOICE';

export type PaymentGatewayProvider =
  | 'UNIVERSAL_API'
  | 'STRIPE'
  | 'CINETPAY'
  | 'FEDAPAY'
  | 'CUSTOM_HOSTED';

export interface PaymentPlatformCredentials {
  mode: 'TEST' | 'LIVE';
  provider: PaymentGatewayProvider;
  apiUrl: string;
  publicKey: string;
  secretKey: string;
  webhookSecret: string;
  configured: boolean;
}

export interface RestaurantPaymentCredentials {
  provider?: string;
  gatewayUrl?: string;
  publicKey?: string;
  secretKey?: string;
  webhookSecret?: string;
}

export interface SubscriptionCheckoutInput {
  invoiceId: string;
  invoiceNumber: string;
  restaurantId: string;
  restaurantName: string;
  planId: string;
  planName: string;
  billingCycle: 'MONTHLY' | 'YEARLY';
  amountXof: number;
  paymentMethod: string;
  baseUrl: string;
  isRenewal: boolean;
}

export interface OrderCheckoutInput {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  restaurantId: string;
  restaurantName: string;
  amountXof: number;
  paymentMethod: string;
  channel: 'QR_TABLE' | 'STOREFRONT';
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  preferredMode?: 'TEST' | 'LIVE';
  restaurantCredentials?: RestaurantPaymentCredentials;
}

export interface ReservationCheckoutInput {
  reservationId: string;
  restaurantId: string;
  restaurantName: string;
  customerName: string;
  partySize: number;
  amountXof: number;
  paymentMethod: string;
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  preferredMode?: 'TEST' | 'LIVE';
  restaurantCredentials?: RestaurantPaymentCredentials;
}

export interface UniversalCheckoutResult {
  providerMode: 'GATEWAY_API' | 'SANDBOX_SIMULATION';
  provider: PaymentGatewayProvider;
  mode: 'TEST' | 'LIVE';
  paymentToken: string;
  checkoutUrl: string | null;
  simulated: boolean;
}

export interface PaymentConfirmResult {
  completed: boolean;
  status: 'completed' | 'pending' | 'cancelled' | 'failed';
  amountXof?: number;
  currency?: string;
  receiptUrl?: string;
  providerMessage?: string;
}

const SUPPORTED_PROVIDERS = new Set<PaymentGatewayProvider>([
  'UNIVERSAL_API',
  'STRIPE',
  'CINETPAY',
  'FEDAPAY',
  'CUSTOM_HOSTED',
]);

export function normalizePaymentProvider(raw?: string | null): PaymentGatewayProvider {
  const upper = String(raw || '').trim().toUpperCase() as PaymentGatewayProvider;
  return SUPPORTED_PROVIDERS.has(upper) ? upper : 'UNIVERSAL_API';
}

export function isPaymentSimulationAllowed(): boolean {
  // Production and hosted deployments must never accept synthetic payment tokens,
  // even when an operator accidentally sets ALLOW_SIMULATED_PAYMENTS=true.
  return !isProductionLikeRuntime();
}

function isDisallowedGatewayHost(hostname: string): boolean {
  const host = normalizeNetworkHost(hostname);
  if (!host) return true;
  if (isDisallowedInternalHost(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host.endsWith('.home')
  ) {
    return true;
  }
  const v4 = extractEmbeddedIpv4(host);
  if (v4) {
    return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

export function validateGatewayApiUrlSyntax(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL de passerelle vide.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL de passerelle de paiement invalide.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Le protocole HTTPS est obligatoire pour la passerelle de paiement.',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'Identifiants intégrés dans l’URL de passerelle refusés.',
    };
  }
  if (isDisallowedGatewayHost(parsed.hostname)) {
    return {
      ok: false,
      reason: 'Hôte interne ou réservé refusé pour la passerelle de paiement (SSRF).',
    };
  }
  return { ok: true, url: parsed };
}

export async function validateGatewayApiUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const syntax = validateGatewayApiUrlSyntax(rawUrl);
  if (!syntax.ok) {
    return syntax;
  }
  const host = normalizeNetworkHost(syntax.url.hostname);
  if (net.isIP(host) === 0) {
    try {
      const resolved = await dns.lookup(host, { all: true });
      if (
        !resolved.length ||
        resolved.some((entry) => isDisallowedGatewayHost(entry.address))
      ) {
        return {
          ok: false,
          reason: 'Résolution DNS interne ou privée refusée pour la passerelle.',
        };
      }
    } catch {
      return {
        ok: false,
        reason: 'Résolution DNS impossible pour l’URL de passerelle.',
      };
    }
  }
  return { ok: true, url: syntax.url };
}

function getDefaultGatewayEndpoint(
  provider: PaymentGatewayProvider,
  mode: 'TEST' | 'LIVE',
): string {
  switch (provider) {
    case 'STRIPE':
      return 'https://api.stripe.com/v1';
    case 'CINETPAY':
      return 'https://api-checkout.cinetpay.com/v2';
    case 'FEDAPAY':
      return mode === 'LIVE'
        ? 'https://api.fedapay.com/v1'
        : 'https://sandbox-api.fedapay.com/v1';
    case 'UNIVERSAL_API':
    case 'CUSTOM_HOSTED':
    default:
      return mode === 'LIVE'
        ? 'https://api.restomax-pay.com/v1'
        : 'https://sandbox.restomax-pay.com/v1';
  }
}

async function readPlatformPaymentSettings(
  kx?: Knex | Knex.Transaction,
): Promise<Record<string, string>> {
  try {
    const conn = kx || getKnex();
    const rows = (await conn('platform_settings')
      .select('key', 'value')
      .whereIn('key', [
        'payment_mode',
        'payment_gateway_provider',
        'payment_gateway_api_url',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
      ])) as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    const secretKeys = new Set([
      'payment_secret_key',
      'payment_webhook_secret',
    ]);
    for (const r of rows) {
      map[r.key] = secretKeys.has(r.key) ? decryptSecret(r.value) : r.value;
    }
    return map;
  } catch (err) {
    console.error('[PaymentGateway] Impossible de lire platform_settings:', err);
    return {};
  }
}

export async function resolvePaymentPlatformCredentials(
  kx?: Knex | Knex.Transaction,
): Promise<PaymentPlatformCredentials> {
  const dbSettings = await readPlatformPaymentSettings(kx);
  const rawMode = (
    process.env.PAYMENT_MODE ||
    dbSettings.payment_mode ||
    'TEST'
  )
    .trim()
    .toUpperCase();
  const envMode = (process.env.PAYMENT_MODE || '').trim().toUpperCase();
  const isProductionRuntime = isProductionLikeRuntime();
  const prodSecretKey = (
    process.env.PAYMENT_SECRET_KEY ||
    dbSettings.payment_secret_key ||
    ''
  ).trim();
  const prodWebhookSecret = (
    process.env.PAYMENT_WEBHOOK_SECRET ||
    dbSettings.payment_webhook_secret ||
    ''
  ).trim();
  const liveUnlockedInProd =
    process.env.ALLOW_LIVE_PAYMENTS_IN_PROD === 'true' &&
    envMode === 'LIVE' &&
    Boolean(prodSecretKey && prodWebhookSecret);
  // Production remains in TEST mode unless explicitly unlocked in server env
  // with configured gateway + webhook secrets, blocking accidental DB switches.
  const mode: 'TEST' | 'LIVE' =
    (!isProductionRuntime && rawMode === 'LIVE') || liveUnlockedInProd
      ? 'LIVE'
      : 'TEST';

  const provider = normalizePaymentProvider(
    process.env.PAYMENT_GATEWAY_PROVIDER || dbSettings.payment_gateway_provider,
  );
  const customUrl = (
    process.env.PAYMENT_GATEWAY_API_URL ||
    dbSettings.payment_gateway_api_url ||
    ''
  ).trim();
  const apiUrl = customUrl || getDefaultGatewayEndpoint(provider, mode);

  const publicKey = (
    process.env.PAYMENT_PUBLIC_KEY ||
    dbSettings.payment_public_key ||
    ''
  ).trim();
  const secretKey = (
    process.env.PAYMENT_SECRET_KEY ||
    dbSettings.payment_secret_key ||
    ''
  ).trim();
  const webhookSecret = (
    process.env.PAYMENT_WEBHOOK_SECRET ||
    dbSettings.payment_webhook_secret ||
    ''
  ).trim();

  const configured = Boolean(secretKey && webhookSecret);
  return {
    mode,
    provider,
    apiUrl,
    publicKey,
    secretKey,
    webhookSecret,
    configured,
  };
}

function buildGatewayHeaders(params: {
  secretKey: string;
  publicKey?: string;
  provider: PaymentGatewayProvider;
  mode: 'TEST' | 'LIVE';
}): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.secretKey}`,
    ...(params.publicKey ? { 'X-Public-Key': params.publicKey } : {}),
    'X-Payment-Provider': params.provider,
    'X-Payment-Mode': params.mode,
  };
}

function resolveEndpointOrThrow(rawUrl: string): string {
  const validated = validateGatewayApiUrlSyntax(rawUrl);
  if (!validated.ok) {
    throw new Error('reason' in validated ? validated.reason : 'URL de passerelle de paiement invalide.');
  }
  return validated.url.toString().replace(/\/+$/, '');
}

export async function resolvePinnedGatewayAddress(
  hostname: string,
): Promise<{ address: string; family: 4 | 6 }> {
  const cleanHost = normalizeNetworkHost(hostname);
  if (!cleanHost || isDisallowedGatewayHost(cleanHost)) {
    throw new Error('Hôte interne ou réservé refusé pour la passerelle de paiement (SSRF).');
  }
  const literalFamily = net.isIP(cleanHost);
  if (literalFamily === 4 || literalFamily === 6) {
    return { address: cleanHost, family: literalFamily };
  }
  const resolved = await dns.lookup(cleanHost, { all: true });
  if (!resolved.length || resolved.some((entry) => isDisallowedGatewayHost(entry.address))) {
    throw new Error('Résolution DNS interne ou privée refusée pour la passerelle de paiement.');
  }
  const picked = resolved[0];
  return {
    address: picked.address,
    family: picked.family === 6 ? 6 : 4,
  };
}

export async function requestPinnedGateway(params: {
  url: URL;
  method: 'GET' | 'POST' | 'HEAD';
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number; bodyText: string }> {
  const timeoutMs = params.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const settleErr = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = https.request(
      {
        protocol: 'https:',
        hostname: params.url.hostname,
        port: params.url.port ? Number(params.url.port) : 443,
        path: `${params.url.pathname}${params.url.search}`,
        method: params.method,
        headers: params.headers,
        servername: params.url.hostname,
        rejectUnauthorized: true,
        lookup: (_host, opts, cb) => {
          const all = typeof opts === 'object' && opts !== null && Boolean(opts.all);
          if (all) {
            (cb as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: params.pinnedAddress, family: params.pinnedFamily }],
            );
            return;
          }
          cb(null, params.pinnedAddress, params.pinnedFamily);
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          req.destroy();
          settleErr(new Error(`Redirection HTTP refusée (${status}) sur la passerelle de paiement.`));
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > MAX_GATEWAY_RESPONSE_BYTES) {
            req.destroy();
            settleErr(new Error('Réponse passerelle trop volumineuse (> 1 Mo).'));
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => {
          settleErr(err instanceof Error ? err : new Error(String(err)));
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      settleErr(new Error('Délai dépassé lors de la communication avec la passerelle de paiement.'));
    });
    req.on('error', (err) => {
      settleErr(err instanceof Error ? err : new Error(String(err)));
    });
    if (params.body) {
      req.write(params.body);
    }
    req.end();
  });
}

async function callGatewayJson(params: {
  endpointUrl: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const parsed = new URL(params.endpointUrl);
  if (globalThis.fetch !== ORIGINAL_GLOBAL_FETCH) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(params.endpointUrl, {
        method: params.method,
        headers: params.headers,
        body: params.body,
        redirect: 'error',
        signal: controller.signal,
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: resp.ok, status: resp.status, data };
    } finally {
      clearTimeout(timeout);
    }
  }

  const pinned = await resolvePinnedGatewayAddress(parsed.hostname);
  const resp = await requestPinnedGateway({
    url: parsed,
    method: params.method,
    pinnedAddress: pinned.address,
    pinnedFamily: pinned.family,
    headers: params.headers,
    body: params.body,
  });
  let data: Record<string, unknown> = {};
  try {
    const parsedJson = JSON.parse(resp.bodyText || '{}');
    if (parsedJson && typeof parsedJson === 'object') {
      data = parsedJson as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  return { ok: resp.ok, status: resp.status, data };
}

async function createHostedCheckoutSession(params: {
  apiUrl: string;
  mode: 'TEST' | 'LIVE';
  provider: PaymentGatewayProvider;
  publicKey: string;
  secretKey: string;
  amountXof: number;
  description: string;
  paymentMethod: string;
  channel: string;
  restaurantName: string;
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}): Promise<{ paymentToken: string; checkoutUrl: string }> {
  const cleanEndpoint = resolveEndpointOrThrow(params.apiUrl);
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanEndpoint}/checkout/sessions`;

  const payload = {
    amount_xof: Math.round(params.amountXof),
    currency: 'XOF',
    description: params.description,
    payment_method: params.paymentMethod,
    channel: params.channel,
    merchant: {
      name: params.restaurantName,
      website_url: cleanBase,
    },
    metadata: params.metadata,
    urls: {
      webhook_url: `${cleanBase}/api/public/webhooks/payments`,
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
    },
  };

  const resp = await callGatewayJson({
    endpointUrl: endpoint,
    method: 'POST',
    headers: buildGatewayHeaders({
      secretKey: params.secretKey,
      publicKey: params.publicKey,
      provider: params.provider,
      mode: params.mode,
    }),
    body: JSON.stringify(payload),
  });
  const data = resp.data as {
    token?: string;
    session_id?: string;
    id?: string;
    checkout_url?: string;
    payment_url?: string;
    url?: string;
    error?: string;
    message?: string;
  };
  const token = String(data.token || data.session_id || data.id || '').trim();
  const rawCheckoutUrl = String(
    data.checkout_url || data.payment_url || data.url || '',
  ).trim();
  const checkoutUrl = rawCheckoutUrl.startsWith('https://')
    ? rawCheckoutUrl
    : '';

  if (!resp.ok || !token || !checkoutUrl) {
    throw new Error(
      data.message ||
        data.error ||
        'La passerelle de paiement a refusé la création de la session.',
    );
  }

  return { paymentToken: token, checkoutUrl };
}

export async function createUniversalSubscriptionCheckout(
  input: SubscriptionCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const creds = await resolvePaymentPlatformCredentials();

  if (!creds.configured) {
    if (!isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée : paiement simulé interdit en production.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider: creds.provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const cleanBase = input.baseUrl.replace(/\/+$/, '');
  const session = await createHostedCheckoutSession({
    apiUrl: creds.apiUrl,
    mode: creds.mode,
    provider: creds.provider,
    publicKey: creds.publicKey,
    secretKey: creds.secretKey,
    amountXof: input.amountXof,
    description: `${input.isRenewal ? 'Renouvellement' : 'Abonnement'} Resto'MAX ${input.planName} (${input.billingCycle === 'YEARLY' ? 'Annuel' : 'Mensuel'}) — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: 'SAAS_SUBSCRIPTION',
    restaurantName: "Resto'MAX SaaS",
    baseUrl: cleanBase,
    returnUrl: `${cleanBase}/app/subscription?payment_status=return&invoice=${encodeURIComponent(input.invoiceId)}`,
    cancelUrl: `${cleanBase}/app/subscription?payment_status=cancel&invoice=${encodeURIComponent(input.invoiceId)}`,
    metadata: {
      invoice_id: input.invoiceId,
      invoice_number: input.invoiceNumber,
      restaurant_id: input.restaurantId,
      plan_id: input.planId,
      billing_cycle: input.billingCycle,
      payment_method: input.paymentMethod,
      is_renewal: input.isRenewal ? '1' : '0',
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider: creds.provider,
    mode: creds.mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function createUniversalOrderCheckout(
  input: OrderCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const platformCreds = await resolvePaymentPlatformCredentials();
  const restSecret = input.restaurantCredentials?.secretKey?.trim() || '';
  const restPublic = input.restaurantCredentials?.publicKey?.trim() || '';
  const restWebhook = input.restaurantCredentials?.webhookSecret?.trim() || '';
  const restUrl = input.restaurantCredentials?.gatewayUrl?.trim() || '';

  const mode: 'TEST' | 'LIVE' = platformCreds.mode;
  const provider = normalizePaymentProvider(
    input.restaurantCredentials?.provider || platformCreds.provider,
  );
  const publicKey = restPublic || platformCreds.publicKey;
  const secretKey = restSecret || platformCreds.secretKey;
  const webhookSecret = restWebhook || platformCreds.webhookSecret;
  const apiUrl = restUrl || platformCreds.apiUrl;

  const configured = Boolean(secretKey && (webhookSecret || publicKey));
  if (!configured) {
    if (mode === 'LIVE' || !isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée pour le paiement en ligne.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const session = await createHostedCheckoutSession({
    apiUrl,
    mode,
    provider,
    publicKey,
    secretKey,
    amountXof: input.amountXof,
    description: `Commande ${input.orderNumber} — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: input.channel,
    restaurantName: input.restaurantName,
    baseUrl: input.baseUrl,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    metadata: {
      payment_id: input.paymentId,
      order_id: input.orderId,
      order_number: input.orderNumber,
      restaurant_id: input.restaurantId,
      payment_method: input.paymentMethod,
      channel: input.channel,
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider,
    mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function createUniversalReservationCheckout(
  input: ReservationCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const platformCreds = await resolvePaymentPlatformCredentials();
  const restSecret = input.restaurantCredentials?.secretKey?.trim() || '';
  const restPublic = input.restaurantCredentials?.publicKey?.trim() || '';
  const restWebhook = input.restaurantCredentials?.webhookSecret?.trim() || '';
  const restUrl = input.restaurantCredentials?.gatewayUrl?.trim() || '';

  const mode: 'TEST' | 'LIVE' = platformCreds.mode;
  const provider = normalizePaymentProvider(
    input.restaurantCredentials?.provider || platformCreds.provider,
  );
  const publicKey = restPublic || platformCreds.publicKey;
  const secretKey = restSecret || platformCreds.secretKey;
  const webhookSecret = restWebhook || platformCreds.webhookSecret;
  const apiUrl = restUrl || platformCreds.apiUrl;

  const configured = Boolean(secretKey && (webhookSecret || publicKey));
  if (!configured) {
    if (mode === 'LIVE' || !isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée pour l’encaissement de l’acompte de réservation.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const session = await createHostedCheckoutSession({
    apiUrl,
    mode,
    provider,
    publicKey,
    secretKey,
    amountXof: input.amountXof,
    description: `Acompte réservation (${input.partySize} pers.) · ${input.customerName} — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: 'PUBLIC_RESERVATION',
    restaurantName: input.restaurantName,
    baseUrl: input.baseUrl,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    metadata: {
      reservation_id: input.reservationId,
      restaurant_id: input.restaurantId,
      payment_method: input.paymentMethod,
      channel: 'PUBLIC_RESERVATION',
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider,
    mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function confirmUniversalPaymentSession(
  paymentToken: string,
  restaurantCreds?: RestaurantPaymentCredentials,
): Promise<PaymentConfirmResult> {
  const cleanToken = paymentToken.trim();
  if (!cleanToken || !/^[a-zA-Z0-9_-]{6,128}$/.test(cleanToken)) {
    return {
      completed: false,
      status: 'failed',
      providerMessage: 'Jeton de paiement invalide.',
    };
  }

  if (cleanToken.startsWith('pay_sim_')) {
    if (!isPaymentSimulationAllowed()) {
      return {
        completed: false,
        status: 'failed',
        providerMessage: 'Jeton simulé rejeté en environnement de production.',
      };
    }
    return { completed: true, status: 'completed' };
  }

  const platformCreds = await resolvePaymentPlatformCredentials();
  const secretKey = restaurantCreds?.secretKey?.trim() || platformCreds.secretKey;
  const publicKey = restaurantCreds?.publicKey?.trim() || platformCreds.publicKey;
  const apiUrl = restaurantCreds?.gatewayUrl?.trim() || platformCreds.apiUrl;
  const provider = normalizePaymentProvider(
    restaurantCreds?.provider || platformCreds.provider,
  );

  if (!secretKey) {
    return {
      completed: false,
      status: 'pending',
      providerMessage: 'Clés API de la passerelle non configurées.',
    };
  }

  const cleanEndpoint = resolveEndpointOrThrow(apiUrl);
  const endpoint = `${cleanEndpoint}/checkout/sessions/${encodeURIComponent(cleanToken)}`;
  const resp = await callGatewayJson({
    endpointUrl: endpoint,
    method: 'GET',
    headers: buildGatewayHeaders({
      secretKey,
      publicKey,
      provider,
      mode: platformCreds.mode,
    }),
  });
  const data = resp.data as {
    status?: string;
    amount_xof?: number | string;
    amountXof?: number | string;
    total_amount?: number | string;
    currency?: string;
    receipt_url?: string;
    receiptUrl?: string;
    message?: string;
    provider_message?: string;
  };
  const st = String(data.status || '').toLowerCase().trim();
  const rawAmt = data.amount_xof ?? data.amountXof ?? data.total_amount;
  const parsedAmount = rawAmt !== undefined ? Number(rawAmt) : undefined;
  const currency =
    typeof data.currency === 'string'
      ? data.currency.trim().toUpperCase()
      : undefined;

  if (resp.ok && (st === 'completed' || st === 'paid' || st === 'succeeded')) {
    return {
      completed: true,
      status: 'completed',
      amountXof:
        parsedAmount !== undefined && Number.isFinite(parsedAmount)
          ? parsedAmount
          : undefined,
      currency,
      receiptUrl:
        typeof (data.receipt_url || data.receiptUrl) === 'string'
          ? String(data.receipt_url || data.receiptUrl)
          : undefined,
    };
  }
  if (st === 'cancelled' || st === 'canceled') {
    return {
      completed: false,
      status: 'cancelled',
      providerMessage:
        data.provider_message || data.message || 'Paiement annulé.',
    };
  }
  if (st === 'failed') {
    return {
      completed: false,
      status: 'failed',
      providerMessage:
        data.provider_message || data.message || 'Paiement refusé.',
    };
  }
  return {
    completed: false,
    status: 'pending',
    providerMessage:
      data.provider_message ||
      data.message ||
      'Paiement en attente de confirmation.',
  };
}

export function signUniversalWebhookPayload(
  payload: unknown,
  secret: string,
): string {
  const serialized =
    typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  return crypto
    .createHmac('sha256', secret)
    .update(serialized)
    .digest('hex');
}

export interface WebhookVerificationResult {
  valid: boolean;
  origin: WebhookSignatureOrigin | null;
}

export function isWebhookSignatureAllowedForTarget(
  origin: WebhookSignatureOrigin | null | undefined,
  targetType: WebhookTargetType,
): boolean {
  if (targetType === 'SUBSCRIPTION_INVOICE') {
    return origin === 'PLATFORM';
  }
  return origin === 'PLATFORM' || origin === 'RESTAURANT';
}

/**
 * Verifies universal payment webhook authenticity using constant-time HMAC-SHA256
 * against configured platform/restaurant webhook secrets, tracking signature origin.
 */
export async function verifyUniversalWebhookSignature(
  params: {
    payload: Record<string, unknown>;
    rawBody?: string;
    signatureHeader?: string;
    restaurantWebhookSecret?: string;
  },
  kx?: Knex | Knex.Transaction,
): Promise<WebhookVerificationResult> {
  const creds = await resolvePaymentPlatformCredentials(kx);
  const platformSecret = creds.webhookSecret.trim();
  const restaurantSecret = params.restaurantWebhookSecret?.trim() || '';

  const candidateSecrets: Array<{ secret: string; origin: WebhookSignatureOrigin }> = [];
  if (platformSecret) {
    candidateSecrets.push({ secret: platformSecret, origin: 'PLATFORM' });
  }
  if (restaurantSecret && restaurantSecret !== platformSecret) {
    candidateSecrets.push({ secret: restaurantSecret, origin: 'RESTAURANT' });
  }

  if (candidateSecrets.length === 0) {
    return { valid: false, origin: null };
  }

  const dataObj =
    params.payload.data && typeof params.payload.data === 'object'
      ? (params.payload.data as Record<string, unknown>)
      : params.payload;

  const rawSig = String(
    params.signatureHeader ||
      params.payload.signature ||
      dataObj.signature ||
      '',
  )
    .trim()
    .replace(/^sha256=/i, '')
    .toLowerCase();

  if (!rawSig || !/^[a-f0-9]{64,128}$/.test(rawSig)) {
    return { valid: false, origin: null };
  }

  const receivedBuf = Buffer.from(rawSig, 'utf8');
  const candidateMessages: string[] = [];
  if (typeof params.rawBody === 'string' && params.rawBody.length > 0) {
    candidateMessages.push(params.rawBody);
  }
  candidateMessages.push(JSON.stringify(dataObj));
  candidateMessages.push(JSON.stringify(params.payload));

  for (const entry of candidateSecrets) {
    for (const msg of candidateMessages) {
      const expectedHex = crypto
        .createHmac('sha256', entry.secret)
        .update(msg)
        .digest('hex')
        .toLowerCase();
      const expectedBuf = Buffer.from(expectedHex, 'utf8');
      if (
        receivedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(receivedBuf, expectedBuf)
      ) {
        return { valid: true, origin: entry.origin };
      }
    }
  }

  return { valid: false, origin: null };
}
