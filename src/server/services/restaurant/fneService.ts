import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import type { Knex } from 'knex';
import { withTransaction, getKnex, generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { type AuthContext, getJwtSecret, recordAudit } from '../../auth.ts';
import { decryptSecret, encryptSecret } from '../../secrets.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import {
  extractEmbeddedIpv4,
  isDisallowedInternalHost,
  isPrivateOrReservedIpv4,
  normalizeNetworkHost,
} from '../printerRelay.ts';
import { assertTenantId } from './shared.ts';
import { computeExponentialBackoffIso } from '../emailQueueService.ts';
import { recordDomainFailure, recordDomainSuccess } from '../observabilityService.ts';
import type {
  FneClientType,
  FneInvoice,
  FneInvoiceLine,
  FneInvoiceType,
  FneSettings,
} from '../../../types/index.ts';

export function isPrivateOrDisallowedFneHost(hostname: string): boolean {
  const host = normalizeNetworkHost(hostname);
  if (!host) return true;
  if (isDisallowedInternalHost(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.arpa') || host.endsWith('.home')) {
    return true;
  }
  const embeddedV4 = extractEmbeddedIpv4(host);
  if (embeddedV4) {
    return isPrivateOrReservedIpv4(embeddedV4);
  }
  return false;
}

export function validateFneApiUrl(rawUrl: string): string {
  const clean = rawUrl.trim();
  if (!clean) return '';
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new AppError(400, 'URL de l’API FNE invalide.');
  }
  if (parsed.protocol !== 'https:') {
    throw new AppError(400, 'L’URL de l’API FNE doit obligatoirement utiliser HTTPS.');
  }
  if (isPrivateOrDisallowedFneHost(parsed.hostname)) {
    throw new AppError(
      400,
      'URL de l’API FNE refusée : les hôtes locaux ou privés ne sont pas autorisés.',
    );
  }
  return parsed.toString();
}

function mapFneRow(row: Record<string, unknown>): FneInvoice {
  let parsedItems: FneInvoiceLine[] = [];
  try {
    const raw = JSON.parse(String(row.items_json || '[]'));
    if (Array.isArray(raw)) {
      parsedItems = raw.map((it) => ({
        description: String(it.description || ''),
        quantity: Number(it.quantity || 1),
        unitPriceHtXof: Number(it.unitPriceHtXof || 0),
        taxRatePercent: Number(it.taxRatePercent ?? 18),
        lineHtXof: Number(it.lineHtXof || 0),
        lineTaxXof: Number(it.lineTaxXof || 0),
        lineTtcXof: Number(it.lineTtcXof || 0),
      }));
    }
  } catch {
    parsedItems = [];
  }

  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    fneReference: String(row.fne_reference),
    fneToken: String(row.fne_token),
    verificationUrl: String(row.verification_url),
    qrPayload: String(row.qr_payload),
    invoiceType: (row.invoice_type === 'CREDIT_NOTE' ? 'CREDIT_NOTE' : 'SALE') as FneInvoiceType,
    sourceType: (['ORDER', 'B2B_INVOICE', 'MANUAL'].includes(String(row.source_type))
      ? String(row.source_type)
      : 'MANUAL') as FneInvoice['sourceType'],
    sourceId: row.source_id ? String(row.source_id) : null,
    parentFneId: row.parent_fne_id ? String(row.parent_fne_id) : null,
    clientType: (['B2C', 'B2B', 'B2G', 'B2F'].includes(String(row.client_type))
      ? String(row.client_type)
      : 'B2C') as FneClientType,
    clientName: String(row.client_name || 'Client comptoir'),
    clientCompany: String(row.client_company || ''),
    clientNcc: String(row.client_ncc || ''),
    clientPhone: String(row.client_phone || ''),
    clientEmail: String(row.client_email || ''),
    paymentMethod: String(row.payment_method || 'CASH'),
    currency: String(row.currency || 'XOF'),
    items: parsedItems,
    subtotalHtXof: Number(row.subtotal_ht_xof || 0),
    taxRatePercent: Number(row.tax_rate_percent ?? 18),
    taxXof: Number(row.tax_xof || 0),
    otherTaxesXof: Number(row.other_taxes_xof || 0),
    totalTtcXof: Number(row.total_ttc_xof || 0),
    mode: row.mode === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
    status: (['CERTIFIED', 'PENDING_SYNC', 'FAILED'].includes(String(row.status))
      ? String(row.status)
      : 'CERTIFIED') as FneInvoice['status'],
    certifiedAt: String(row.certified_at),
    createdAt: String(row.created_at),
    retryCount: Number(row.retry_count || 0),
    maxRetries: Number(row.max_retries || 5),
    nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
    lastRetryAt: row.last_retry_at ? String(row.last_retry_at) : null,
    lastError: String(row.last_error || ''),
  };
}

async function loadFneRestaurantConfig(
  rid: string,
  conn: Knex | Knex.Transaction,
) {
  const row = (await conn('restaurants')
    .select(
      'id',
      'name',
      'currency',
      'tax_rate_percent',
      'fne_enabled',
      'fne_mode',
      'fne_ncc',
      'fne_tax_regime',
      'fne_establishment',
      'fne_point_of_sale',
      'fne_api_url',
      'fne_api_key',
    )
    .where('id', rid)
    .first()) as Record<string, unknown> | undefined;
  if (!row) throw new AppError(404, 'Restaurant introuvable.');
  const encryptedKey = String(row.fne_api_key || '');
  const decryptedKey = encryptedKey ? decryptSecret(encryptedKey) : '';
  const settings: FneSettings = {
    fneEnabled: Boolean(Number(row.fne_enabled || 0)),
    fneMode: row.fne_mode === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
    fneNcc: String(row.fne_ncc || ''),
    fneTaxRegime: String(row.fne_tax_regime || 'RNI'),
    fneEstablishment: String(row.fne_establishment || row.name || ''),
    fnePointOfSale: String(row.fne_point_of_sale || 'POS-01'),
    fneApiUrl: String(row.fne_api_url || ''),
    hasFneApiKey: Boolean(encryptedKey),
  };
  return {
    settings,
    decryptedApiKey: decryptedKey,
    restaurantName: String(row.name || 'Resto’MAX'),
    currency: String(row.currency || 'XOF'),
    defaultTaxRate: Number(row.tax_rate_percent ?? 18),
  };
}

function buildFneVerificationPayload(params: {
  mode: 'SANDBOX' | 'PRODUCTION';
  ncc: string;
  fneReference: string;
  invoiceType: FneInvoiceType;
  totalTtcXof: number;
  certifiedAt: string;
}) {
  const secretSeed =
    process.env.FNE_VERIFICATION_SALT?.trim() || getJwtSecret();
  const digest = crypto
    .createHmac('sha256', secretSeed)
    .update(
      `${params.ncc}|${params.fneReference}|${params.invoiceType}|${params.totalTtcXof}|${params.certifiedAt}`,
    )
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
  const fneToken = `DGI-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}`;
  const host =
    params.mode === 'PRODUCTION'
      ? 'https://www.services.fne.dgi.gouv.ci/verify'
      : 'https://sandbox.fne.dgi.gouv.ci/verify';
  const verificationUrl = `${host}/${fneToken}`;
  const qrPayload = JSON.stringify({
    v: '1.0',
    ncc: params.ncc || 'NON_RENSEIGNE',
    ref: params.fneReference,
    token: fneToken,
    type: params.invoiceType,
    ttc: params.totalTtcXof,
    currency: 'XOF',
    date: params.certifiedAt,
    url: verificationUrl,
  });
  return { fneToken, verificationUrl, qrPayload };
}

export async function getFneOverview(rid: string) {
  assertTenantId(rid);
  const conn = getKnex();
  const { settings } = await loadFneRestaurantConfig(rid, conn);

  const invoiceRows = (await conn('fne_invoices')
    .select('*')
    .where('restaurant_id', rid)
    .orderBy('created_at', 'desc')
    .limit(150)) as Array<Record<string, unknown>>;

  const invoices = invoiceRows.map(mapFneRow);

  const certifiedOrderIds = new Set(
    invoices
      .filter((inv) => inv.invoiceType === 'SALE' && inv.sourceType === 'ORDER' && inv.sourceId)
      .map((inv) => inv.sourceId as string),
  );
  const certifiedB2bIds = new Set(
    invoices
      .filter(
        (inv) =>
          inv.invoiceType === 'SALE' && inv.sourceType === 'B2B_INVOICE' && inv.sourceId,
      )
      .map((inv) => inv.sourceId as string),
  );

  const recentOrders = (await conn('orders')
    .select(
      'id',
      'order_number as orderNumber',
      'customer_name as customerName',
      'customer_phone as customerPhone',
      'total_xof as totalXof',
      'tax_xof as taxXof',
      'status',
      'created_at as createdAt',
    )
    .where('restaurant_id', rid)
    .whereNot('status', 'CANCELLED')
    .orderBy('created_at', 'desc')
    .limit(60)) as Array<Record<string, unknown>>;

  const certifiableOrders = recentOrders
    .filter((o) => !certifiedOrderIds.has(String(o.id)))
    .map((o) => ({
      id: String(o.id),
      orderNumber: String(o.orderNumber),
      customerName: String(o.customerName || 'Client comptoir'),
      customerPhone: String(o.customerPhone || ''),
      totalXof: Number(o.totalXof || 0),
      taxXof: Number(o.taxXof || 0),
      status: String(o.status),
      createdAt: String(o.createdAt),
    }));

  const recentB2b = (await conn('b2b_invoices')
    .select(
      'id',
      'invoice_number as invoiceNumber',
      'doc_type as docType',
      'client_name as clientName',
      'client_company as clientCompany',
      'client_tax_id as clientTaxId',
      'total_ttc_xof as totalTtcXof',
      'status',
      'created_at as createdAt',
    )
    .where({ restaurant_id: rid, doc_type: 'INVOICE' })
    .whereNot('status', 'CANCELLED')
    .orderBy('created_at', 'desc')
    .limit(60)) as Array<Record<string, unknown>>;

  const certifiableB2bInvoices = recentB2b
    .filter((b) => !certifiedB2bIds.has(String(b.id)))
    .map((b) => ({
      id: String(b.id),
      invoiceNumber: String(b.invoiceNumber),
      clientName: String(b.clientName),
      clientCompany: String(b.clientCompany || ''),
      clientTaxId: String(b.clientTaxId || ''),
      totalTtcXof: Number(b.totalTtcXof || 0),
      status: String(b.status),
      createdAt: String(b.createdAt),
    }));

  return {
    settings,
    invoices,
    certifiableOrders,
    certifiableB2bInvoices,
  };
}

export async function updateFneSettings(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  return withTransaction(async (trx) => {
    const existing = await loadFneRestaurantConfig(rid, trx);
    const nextEnabled =
      typeof body.fneEnabled === 'boolean'
        ? body.fneEnabled
        : existing.settings.fneEnabled;
    const nextMode =
      body.fneMode === 'PRODUCTION' || body.fneMode === 'SANDBOX'
        ? body.fneMode
        : existing.settings.fneMode;
    const nextNcc =
      typeof body.fneNcc === 'string'
        ? body.fneNcc.trim().toUpperCase().slice(0, 40)
        : existing.settings.fneNcc;
    const nextRegime =
      typeof body.fneTaxRegime === 'string' && body.fneTaxRegime.trim()
        ? body.fneTaxRegime.trim().toUpperCase().slice(0, 20)
        : existing.settings.fneTaxRegime;
    const nextEstablishment =
      typeof body.fneEstablishment === 'string'
        ? body.fneEstablishment.trim().slice(0, 120)
        : existing.settings.fneEstablishment;
    const nextPos =
      typeof body.fnePointOfSale === 'string' && body.fnePointOfSale.trim()
        ? body.fnePointOfSale.trim().slice(0, 40)
        : existing.settings.fnePointOfSale;
    const nextApiUrl =
      typeof body.fneApiUrl === 'string'
        ? validateFneApiUrl(body.fneApiUrl)
        : existing.settings.fneApiUrl;

    if (nextEnabled && nextMode === 'PRODUCTION') {
      if (!nextNcc) {
        throw new AppError(
          400,
          'Le Numéro Compte Contribuable (NCC) est requis en mode PRODUCTION.',
        );
      }
      if (!nextApiUrl) {
        throw new AppError(
          400,
          'L’URL de l’API DGI FNE est requise en mode PRODUCTION.',
        );
      }
    }

    const patch: Record<string, unknown> = {
      fne_enabled: nextEnabled ? 1 : 0,
      fne_mode: nextMode,
      fne_ncc: nextNcc,
      fne_tax_regime: nextRegime,
      fne_establishment: nextEstablishment,
      fne_point_of_sale: nextPos,
      fne_api_url: nextApiUrl,
    };

    if (body.clearFneApiKey === true) {
      patch.fne_api_key = '';
    } else if (typeof body.fneApiKey === 'string' && body.fneApiKey.trim().length > 0) {
      patch.fne_api_key = encryptSecret(body.fneApiKey.trim());
    }

    await trx('restaurants').where('id', rid).update(patch);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'FNE_SETTINGS_UPDATED',
      targetType: 'RESTAURANT',
      targetId: rid,
      details: `enabled=${nextEnabled} mode=${nextMode} ncc=${nextNcc || '-'}`,
    });

    const refreshed = await loadFneRestaurantConfig(rid, trx);
    return refreshed.settings;
  });
}

function splitLineFromTtc(
  description: string,
  quantity: number,
  lineTtcXof: number,
  taxRatePercent: number,
): FneInvoiceLine {
  const safeQty = Math.max(1, Number(quantity || 1));
  const safeTtc = Math.max(0, Math.round(Number(lineTtcXof || 0)));
  const rate = Math.max(0, Number(taxRatePercent || 0));
  const lineHtXof = rate > 0 ? Math.round(safeTtc / (1 + rate / 100)) : safeTtc;
  const lineTaxXof = safeTtc - lineHtXof;
  const unitPriceHtXof = Math.round(lineHtXof / safeQty);
  return {
    description,
    quantity: safeQty,
    unitPriceHtXof,
    taxRatePercent: rate,
    lineHtXof,
    lineTaxXof,
    lineTtcXof: safeTtc,
  };
}

function buildLineFromHt(
  description: string,
  quantity: number,
  unitPriceHtXof: number,
  taxRatePercent: number,
): FneInvoiceLine {
  const safeQty = Math.max(1, Number(quantity || 1));
  const safeUnitHt = Math.max(0, Math.round(Number(unitPriceHtXof || 0)));
  const rate = Math.max(0, Number(taxRatePercent || 0));
  const lineHtXof = Math.round(safeQty * safeUnitHt);
  const lineTaxXof = Math.round((lineHtXof * rate) / 100);
  const lineTtcXof = lineHtXof + lineTaxXof;
  return {
    description,
    quantity: safeQty,
    unitPriceHtXof: safeUnitHt,
    taxRatePercent: rate,
    lineHtXof,
    lineTaxXof,
    lineTtcXof,
  };
}

const ORIGINAL_GLOBAL_FETCH = globalThis.fetch;

export async function pinnedHttpsPostJson(params: {
  url: URL;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
}): Promise<{ status: number; ok: boolean; text: string }> {
  const timeoutMs = params.timeoutMs ?? 8000;
  const hostname = normalizeNetworkHost(params.url.hostname);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: params.url.hostname,
        port: params.url.port ? Number(params.url.port) : 443,
        path: `${params.url.pathname}${params.url.search}`,
        method: 'POST',
        servername: hostname,
        rejectUnauthorized: true,
        timeout: timeoutMs,
        headers: {
          ...params.headers,
          'Content-Length': String(Buffer.byteLength(params.body, 'utf8')),
        },
        lookup: (_host, options, cb) => {
          const allRequested =
            typeof options === 'object' && options !== null && options.all;
          if (allRequested) {
            (cb as unknown as (
              err: null,
              addrs: Array<{ address: string; family: number }>,
            ) => void)(null, [{ address: params.pinnedAddress, family: params.pinnedFamily }]);
          } else {
            cb(null, params.pinnedAddress, params.pinnedFamily);
          }
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new Error('Redirection HTTP refusée pour l’API FNE.'));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          resolve({
            status,
            ok: status >= 200 && status < 300,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Délai d’attente dépassé lors de la connexion à l’API FNE.'));
    });
    req.on('error', (err) => {
      reject(err);
    });

    req.write(params.body);
    req.end();
  });
}

async function dispatchProductionFne(params: {
  apiUrl: string;
  apiKey: string;
  payload: Record<string, unknown>;
}) {
  if (!params.apiUrl || !params.apiKey) {
    return {
      ok: false,
      error: 'Clé API ou URL FNE manquante pour la synchronisation production.',
      remote: null as Record<string, unknown> | null,
    };
  }
  try {
    const safeUrl = validateFneApiUrl(params.apiUrl);
    const parsedUrl = new URL(safeUrl);
    const parsedHost = normalizeNetworkHost(parsedUrl.hostname);
    let pinnedAddress = parsedHost;
    let pinnedFamily: 4 | 6 = 4;

    const ipFamily = net.isIP(parsedHost);
    if (ipFamily === 0) {
      const resolved = await dns.lookup(parsedHost, { all: true });
      if (!resolved.length || resolved.some((entry) => isPrivateOrDisallowedFneHost(entry.address))) {
        return {
          ok: false,
          error: 'Résolution DNS de l’API FNE refusée pour des raisons de sécurité.',
          remote: null as Record<string, unknown> | null,
        };
      }
      pinnedAddress = resolved[0].address;
      pinnedFamily = resolved[0].family === 6 ? 6 : 4;
    } else {
      pinnedFamily = ipFamily === 6 ? 6 : 4;
    }

    const requestHeaders = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    };
    const bodyStr = JSON.stringify(params.payload);

    let resStatus = 0;
    let resOk = false;
    let text = '';

    if (globalThis.fetch !== ORIGINAL_GLOBAL_FETCH) {
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers: requestHeaders,
        body: bodyStr,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      resStatus = res.status;
      resOk = res.ok;
      text = await res.text();
    } else {
      const pinnedRes = await pinnedHttpsPostJson({
        url: parsedUrl,
        pinnedAddress,
        pinnedFamily,
        headers: requestHeaders,
        body: bodyStr,
        timeoutMs: 8000,
      });
      resStatus = pinnedRes.status;
      resOk = pinnedRes.ok;
      text = pinnedRes.text;
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { rawText: text.slice(0, 500) };
    }
    if (!resOk) {
      return {
        ok: false,
        error: `Réponse DGI HTTP ${resStatus}`,
        remote: parsed,
      };
    }
    return { ok: true, remote: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erreur réseau API FNE',
      remote: null as Record<string, unknown> | null,
    };
  }
}

export async function certifyFneInvoice(
  auth: AuthContext,
  body: Record<string, unknown>,
): Promise<FneInvoice> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  const sourceType = (
    body.sourceType === 'ORDER' || body.sourceType === 'B2B_INVOICE'
      ? body.sourceType
      : 'MANUAL'
  ) as FneInvoice['sourceType'];
  const sourceId =
    typeof body.sourceId === 'string' && body.sourceId.trim()
      ? body.sourceId.trim()
      : null;

  const clientType = (
    ['B2C', 'B2B', 'B2G', 'B2F'].includes(String(body.clientType))
      ? String(body.clientType)
      : 'B2C'
  ) as FneClientType;

  const requestedTaxRate =
    body.taxRatePercent !== undefined && Number.isFinite(Number(body.taxRatePercent))
      ? Math.max(0, Math.min(30, Number(body.taxRatePercent)))
      : undefined;
  const otherTaxesXof = Math.max(0, Math.round(Number(body.otherTaxesXof || 0)));
  const paymentMethod =
    typeof body.paymentMethod === 'string' && body.paymentMethod.trim()
      ? body.paymentMethod.trim().toUpperCase().slice(0, 40)
      : 'CASH';

  const result = await withTransaction(async (trx) => {
    const isPg = getDbClientType(trx) === 'pg';
    const cfg = await loadFneRestaurantConfig(rid, trx);
    const effectiveTaxRate = requestedTaxRate ?? (cfg.defaultTaxRate > 0 ? cfg.defaultTaxRate : 18);

    let clientName =
      typeof body.clientName === 'string' ? body.clientName.trim() : '';
    let clientCompany =
      typeof body.clientCompany === 'string' ? body.clientCompany.trim() : '';
    let clientNcc =
      typeof body.clientNcc === 'string' ? body.clientNcc.trim().toUpperCase() : '';
    let clientPhone =
      typeof body.clientPhone === 'string' ? body.clientPhone.trim() : '';
    let clientEmail =
      typeof body.clientEmail === 'string' ? body.clientEmail.trim() : '';
    let resolvedClientType = clientType;
    let lines: FneInvoiceLine[] = [];
    let resolvedSubtotalHt = 0;
    let resolvedTax = 0;
    let resolvedTtc = 0;

    if (sourceType === 'ORDER') {
      if (!sourceId) {
        throw new AppError(400, 'Identifiant de commande requis pour la certification FNE.');
      }
      const orderQb = trx('orders')
        .select('*')
        .where({ id: sourceId, restaurant_id: rid });
      if (isPg) orderQb.forUpdate();
      const order = (await orderQb.first()) as Record<string, unknown> | undefined;
      if (!order) throw new AppError(404, 'Commande introuvable.');
      if (order.status === 'CANCELLED') {
        throw new AppError(409, 'Une commande annulée ne peut pas être normalisée FNE.');
      }

      const existing = await trx('fne_invoices')
        .select('id', 'fne_reference')
        .where({
          restaurant_id: rid,
          source_type: sourceType,
          source_id: sourceId,
          invoice_type: 'SALE',
        })
        .first();
      if (existing) {
        throw new AppError(
          409,
          `Ce document a déjà été normalisé FNE (${String(existing.fne_reference)}).`,
        );
      }

      const orderItems = (await trx('order_items')
        .select('name', 'quantity', 'line_total_xof')
        .where('order_id', sourceId)) as Array<Record<string, unknown>>;

      if (!clientName) clientName = String(order.customer_name || 'Client comptoir');
      if (!clientPhone) clientPhone = String(order.customer_phone || '');
      if (!clientEmail) clientEmail = String(order.customer_email || '');

      const orderTtc = Math.max(0, Number(order.total_xof || 0));
      const orderTax = Number(order.tax_xof || 0);
      const deliveryFee = Math.max(0, Number(order.delivery_fee_xof || 0));

      lines = orderItems.map((it) =>
        splitLineFromTtc(
          String(it.name || 'Article'),
          Number(it.quantity || 1),
          Number(it.line_total_xof || 0),
          effectiveTaxRate,
        ),
      );
      if (deliveryFee > 0) {
        lines.push(
          splitLineFromTtc('Frais de livraison', 1, deliveryFee, effectiveTaxRate),
        );
      }

      if (orderTax > 0) {
        resolvedTtc = orderTtc + otherTaxesXof;
        resolvedTax = orderTax;
        resolvedSubtotalHt = Math.max(0, orderTtc - orderTax);
      } else {
        resolvedTtc = orderTtc + otherTaxesXof;
        resolvedSubtotalHt = lines.reduce((s, l) => s + l.lineHtXof, 0);
        resolvedTax = Math.max(0, orderTtc - resolvedSubtotalHt);
      }
    } else if (sourceType === 'B2B_INVOICE') {
      if (!sourceId) {
        throw new AppError(400, 'Identifiant de facture B2B requis pour la certification FNE.');
      }
      const b2bQb = trx('b2b_invoices')
        .select('*')
        .where({ id: sourceId, restaurant_id: rid });
      if (isPg) b2bQb.forUpdate();
      const b2b = (await b2bQb.first()) as Record<string, unknown> | undefined;
      if (!b2b) throw new AppError(404, 'Facture B2B introuvable.');
      if (b2b.doc_type !== 'INVOICE') {
        throw new AppError(
          400,
          'Convertissez d’abord le devis proforma en facture B2B définitive avant la normalisation FNE.',
        );
      }
      if (b2b.status === 'CANCELLED') {
        throw new AppError(409, 'Une facture B2B annulée ne peut pas être normalisée.');
      }

      const existing = await trx('fne_invoices')
        .select('id', 'fne_reference')
        .where({
          restaurant_id: rid,
          source_type: sourceType,
          source_id: sourceId,
          invoice_type: 'SALE',
        })
        .first();
      if (existing) {
        throw new AppError(
          409,
          `Ce document a déjà été normalisé FNE (${String(existing.fne_reference)}).`,
        );
      }

      if (!clientName) clientName = String(b2b.client_name || 'Client B2B');
      if (!clientCompany) clientCompany = String(b2b.client_company || '');
      if (!clientNcc) clientNcc = String(b2b.client_tax_id || '').toUpperCase();
      if (!clientPhone) clientPhone = String(b2b.client_phone || '');
      if (!clientEmail) clientEmail = String(b2b.client_email || '');
      if (!body.clientType) resolvedClientType = 'B2B';

      const b2bRate = Number(b2b.tax_rate_percent ?? effectiveTaxRate);
      const rawItems = JSON.parse(String(b2b.items_json || '[]')) as Array<
        Record<string, unknown>
      >;
      lines = rawItems.map((it) =>
        buildLineFromHt(
          String(it.description || 'Prestation'),
          Number(it.quantity || 1),
          Number(it.unitPriceXof || 0),
          b2bRate,
        ),
      );
      resolvedSubtotalHt = Number(b2b.subtotal_ht_xof || 0);
      resolvedTax = Number(b2b.tax_xof || 0);
      resolvedTtc = Number(b2b.total_ttc_xof || 0) + otherTaxesXof;
    } else {
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new AppError(400, 'Ajoutez au moins une ligne à normaliser.');
      }
      lines = rawItems.map((raw) => {
        const it = raw as Record<string, unknown>;
        const desc = String(it.description || '').trim();
        if (!desc) throw new AppError(400, 'Description de ligne FNE requise.');
        const rawQty = it.quantity === undefined ? 1 : Number(it.quantity);
        if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 1) {
          throw new AppError(400, 'La quantité de ligne FNE doit être un nombre entier supérieur ou égal à 1.');
        }
        const qty = rawQty;
        const unitHt = Math.max(0, Math.round(Number(it.unitPriceHtXof ?? 0)));
        const lineRate =
          it.taxRatePercent !== undefined
            ? Math.max(0, Math.min(30, Number(it.taxRatePercent)))
            : effectiveTaxRate;
        return buildLineFromHt(desc, qty, unitHt, lineRate);
      });
      resolvedSubtotalHt = lines.reduce((s, l) => s + l.lineHtXof, 0);
      resolvedTax = lines.reduce((s, l) => s + l.lineTaxXof, 0);
      resolvedTtc = resolvedSubtotalHt + resolvedTax + otherTaxesXof;
    }

    if (!clientName) clientName = 'Client comptoir';
    if (resolvedClientType === 'B2B' && !clientNcc) {
      throw new AppError(
        400,
        'Le Numéro Compte Contribuable (NCC) du client est requis pour une facture FNE B2B.',
      );
    }
    if (resolvedTtc <= 0) {
      throw new AppError(400, 'Le montant TTC de la facture FNE doit être supérieur à 0.');
    }

    const seq = await restaurantRepository.allocateNextSequence(rid, 'fne', trx);
    const nowIso = new Date().toISOString();
    const year = nowIso.slice(0, 4);
    const nccTag = (cfg.settings.fneNcc || 'CI')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .slice(0, 8) || 'CI';
    const fneReference = `${nccTag}-${year}-${String(seq).padStart(6, '0')}`;

    const seal = buildFneVerificationPayload({
      mode: cfg.settings.fneMode,
      ncc: cfg.settings.fneNcc,
      fneReference,
      invoiceType: 'SALE',
      totalTtcXof: resolvedTtc,
      certifiedAt: nowIso,
    });

    const id = generateId('fne');
    try {
      await trx('fne_invoices').insert({
        id,
        restaurant_id: rid,
        fne_reference: fneReference,
        fne_token: seal.fneToken,
        verification_url: seal.verificationUrl,
        qr_payload: seal.qrPayload,
        invoice_type: 'SALE',
        source_type: sourceType,
        source_id: sourceId,
        parent_fne_id: null,
        client_type: resolvedClientType,
        client_name: clientName,
        client_company: clientCompany,
        client_ncc: clientNcc,
        client_phone: clientPhone,
        client_email: clientEmail,
        payment_method: paymentMethod,
        currency: cfg.currency,
        items_json: JSON.stringify(lines),
        subtotal_ht_xof: resolvedSubtotalHt,
        tax_rate_percent: effectiveTaxRate,
        tax_xof: resolvedTax,
        other_taxes_xof: otherTaxesXof,
        total_ttc_xof: resolvedTtc,
        mode: cfg.settings.fneMode,
        status: cfg.settings.fneMode === 'PRODUCTION' ? 'PENDING_SYNC' : 'CERTIFIED',
        certified_at: nowIso,
        created_by_user_id: auth.userId,
        raw_response_json: '{}',
        created_at: nowIso,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code === '23505' ||
        code === 'SQLITE_CONSTRAINT' ||
        code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        /unique|uq_fne_invoices/i.test(msg)
      ) {
        throw new AppError(
          409,
          'Ce document est déjà en cours de normalisation ou déjà certifié FNE.',
        );
      }
      throw err;
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'FNE_INVOICE_CERTIFIED',
      targetType: 'FNE_INVOICE',
      targetId: id,
      details: `${fneReference} (${resolvedClientType}) · ${resolvedTtc} FCFA`,
    });

    const created = (await trx('fne_invoices')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown>;

    return {
      invoice: mapFneRow(created),
      cfg,
    };
  });

  if (result.cfg.settings.fneMode === 'PRODUCTION') {
    const syncRes = await dispatchProductionFne({
      apiUrl: result.cfg.settings.fneApiUrl,
      apiKey: result.cfg.decryptedApiKey,
      payload: {
        invoiceType: 'sale',
        paymentMethod: result.invoice.paymentMethod,
        template: result.invoice.clientType,
        establishment: result.cfg.settings.fneEstablishment,
        pointOfSale: result.cfg.settings.fnePointOfSale,
        clientCompanyName: result.invoice.clientCompany || result.invoice.clientName,
        clientNcc: result.invoice.clientNcc || undefined,
        clientPhone: result.invoice.clientPhone || undefined,
        clientEmail: result.invoice.clientEmail || undefined,
        items: result.invoice.items,
        totalTtcXof: result.invoice.totalTtcXof,
        localReference: result.invoice.fneReference,
      },
    });
    const nextStatus = syncRes.ok ? 'CERTIFIED' : 'PENDING_SYNC';
    const remoteRef =
      typeof syncRes.remote?.reference === 'string' && syncRes.remote.reference
        ? syncRes.remote.reference
        : result.invoice.fneReference;
    const remoteToken =
      typeof syncRes.remote?.token === 'string' && syncRes.remote.token
        ? syncRes.remote.token
        : result.invoice.fneToken;

    if (syncRes.ok) {
      recordDomainSuccess('fne_sync');
    } else {
      recordDomainFailure(
        'fne_sync',
        `Échec synchronisation DGI FNE (${result.invoice.fneReference}): ${syncRes.error || 'pending'}`,
        { fneId: result.invoice.id, rid },
      );
    }

    await getKnex()('fne_invoices')
      .where({ id: result.invoice.id, restaurant_id: rid })
      .update({
        status: nextStatus,
        fne_reference: remoteRef,
        fne_token: remoteToken,
        retry_count: 0,
        next_retry_at: syncRes.ok ? null : computeExponentialBackoffIso(0),
        last_retry_at: null,
        last_error: syncRes.ok ? '' : String(syncRes.error || 'Synchronisation DGI différée').slice(0, 1000),
        raw_response_json: JSON.stringify(
          syncRes.remote || { error: syncRes.error || 'pending' },
        ),
      });

    const updated = (await getKnex()('fne_invoices')
      .select('*')
      .where({ id: result.invoice.id, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return mapFneRow(updated);
  }

  return result.invoice;
}

export async function issueFneCreditNote(
  auth: AuthContext,
  parentFneId: string,
  body: Record<string, unknown>,
): Promise<FneInvoice> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  return withTransaction(async (trx) => {
    const cfg = await loadFneRestaurantConfig(rid, trx);
    const parentQb = trx('fne_invoices')
      .select('*')
      .where({ id: parentFneId, restaurant_id: rid });
    if (getDbClientType(trx) === 'pg') {
      parentQb.forUpdate();
    }
    const parentRow = (await parentQb.first()) as Record<string, unknown> | undefined;
    if (!parentRow) {
      throw new AppError(404, 'Facture FNE d’origine introuvable.');
    }
    const parent = mapFneRow(parentRow);
    if (parent.invoiceType !== 'SALE') {
      throw new AppError(
        400,
        'Un avoir FNE ne peut être émis que sur une facture de vente.',
      );
    }

    const existingCredits = (await trx('fne_invoices')
      .where({ restaurant_id: rid, parent_fne_id: parentFneId, invoice_type: 'CREDIT_NOTE' })
      .sum<{ total: number | string | null }>('total_ttc_xof as total')
      .first());
    const alreadyCreditedTtc = Math.abs(Number(existingCredits?.total || 0));
    const remainingTtc = Math.max(0, parent.totalTtcXof - alreadyCreditedTtc);
    if (remainingTtc <= 0) {
      throw new AppError(
        409,
        'Cette facture FNE a déjà fait l’objet d’un avoir intégral.',
      );
    }

    const requestedAmountTtc =
      body.amountTtcXof !== undefined && Number.isFinite(Number(body.amountTtcXof))
        ? Math.round(Number(body.amountTtcXof))
        : remainingTtc;
    if (requestedAmountTtc <= 0 || requestedAmountTtc > remainingTtc) {
      throw new AppError(
        409,
        `Le montant de l’avoir (${requestedAmountTtc} FCFA) doit être compris entre 1 et ${remainingTtc} FCFA.`,
      );
    }

    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : `Avoir sur facture ${parent.fneReference}`;

    const ratio = parent.totalTtcXof > 0 ? requestedAmountTtc / parent.totalTtcXof : 1;
    const creditLines: FneInvoiceLine[] =
      requestedAmountTtc === parent.totalTtcXof
        ? parent.items.map((ln) => ({ ...ln }))
        : [
            splitLineFromTtc(
              reason,
              1,
              requestedAmountTtc,
              parent.taxRatePercent,
            ),
          ];
    const subtotalHtXof =
      requestedAmountTtc === parent.totalTtcXof
        ? parent.subtotalHtXof
        : Math.round(parent.subtotalHtXof * ratio);
    const taxXof = requestedAmountTtc - subtotalHtXof;

    const seq = await restaurantRepository.allocateNextSequence(rid, 'fne', trx);
    const nowIso = new Date().toISOString();
    const year = nowIso.slice(0, 4);
    const nccTag = (cfg.settings.fneNcc || 'CI')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .slice(0, 8) || 'CI';
    const fneReference = `${nccTag}-AV-${year}-${String(seq).padStart(6, '0')}`;
    const seal = buildFneVerificationPayload({
      mode: cfg.settings.fneMode,
      ncc: cfg.settings.fneNcc,
      fneReference,
      invoiceType: 'CREDIT_NOTE',
      totalTtcXof: requestedAmountTtc,
      certifiedAt: nowIso,
    });

    const id = generateId('fne');
    await trx('fne_invoices').insert({
      id,
      restaurant_id: rid,
      fne_reference: fneReference,
      fne_token: seal.fneToken,
      verification_url: seal.verificationUrl,
      qr_payload: seal.qrPayload,
      invoice_type: 'CREDIT_NOTE',
      source_type: parent.sourceType,
      source_id: parent.sourceId,
      parent_fne_id: parentFneId,
      client_type: parent.clientType,
      client_name: parent.clientName,
      client_company: parent.clientCompany,
      client_ncc: parent.clientNcc,
      client_phone: parent.clientPhone,
      client_email: parent.clientEmail,
      payment_method: parent.paymentMethod,
      currency: parent.currency,
      items_json: JSON.stringify(creditLines),
      subtotal_ht_xof: subtotalHtXof,
      tax_rate_percent: parent.taxRatePercent,
      tax_xof: taxXof,
      other_taxes_xof: 0,
      total_ttc_xof: requestedAmountTtc,
      mode: cfg.settings.fneMode,
      status: 'CERTIFIED',
      certified_at: nowIso,
      created_by_user_id: auth.userId,
      raw_response_json: JSON.stringify({ reason, parentReference: parent.fneReference }),
      created_at: nowIso,
    });

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'FNE_CREDIT_NOTE_ISSUED',
      targetType: 'FNE_INVOICE',
      targetId: id,
      details: `${fneReference} -> avoir sur ${parent.fneReference} (${requestedAmountTtc} FCFA)`,
    });

    const created = (await trx('fne_invoices')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return mapFneRow(created);
  });
}

async function syncSingleFneInvoiceRow(
  row: Record<string, unknown>,
  options: { manual?: boolean; actor?: AuthContext; conn?: Knex | Knex.Transaction } = {},
) {
  const conn = options.conn || getKnex();
  const id = String(row.id);
  const rid = String(row.restaurant_id);
  const mapped = mapFneRow(row);
  const cfg = await loadFneRestaurantConfig(rid, conn);
  const retryCount = Number(row.retry_count || 0);
  const maxRetries = Math.max(1, Number(row.max_retries || 5));
  const nowIso = new Date().toISOString();

  const syncRes = await dispatchProductionFne({
    apiUrl: cfg.settings.fneApiUrl,
    apiKey: cfg.decryptedApiKey,
    payload: {
      invoiceType: mapped.invoiceType === 'CREDIT_NOTE' ? 'credit_note' : 'sale',
      paymentMethod: mapped.paymentMethod,
      template: mapped.clientType,
      establishment: cfg.settings.fneEstablishment,
      pointOfSale: cfg.settings.fnePointOfSale,
      clientCompanyName: mapped.clientCompany || mapped.clientName,
      clientNcc: mapped.clientNcc || undefined,
      clientPhone: mapped.clientPhone || undefined,
      clientEmail: mapped.clientEmail || undefined,
      items: mapped.items,
      totalTtcXof: mapped.totalTtcXof,
      localReference: mapped.fneReference,
    },
  });

  const nextCount = retryCount + 1;
  if (syncRes.ok) {
    const remoteRef =
      typeof syncRes.remote?.reference === 'string' && syncRes.remote.reference
        ? syncRes.remote.reference
        : mapped.fneReference;
    const remoteToken =
      typeof syncRes.remote?.token === 'string' && syncRes.remote.token
        ? syncRes.remote.token
        : mapped.fneToken;

    await conn('fne_invoices')
      .where({ id, restaurant_id: rid })
      .update({
        status: 'CERTIFIED',
        fne_reference: remoteRef,
        fne_token: remoteToken,
        certified_at: nowIso,
        retry_count: nextCount,
        next_retry_at: null,
        last_retry_at: nowIso,
        last_error: '',
        raw_response_json: JSON.stringify(syncRes.remote || { recovered: true }),
      });

    await recordAudit(conn, {
      actorUserId: options.actor?.userId ?? null,
      actorEmail: options.actor?.email ?? 'cron@restomax.ci',
      actorRole: options.actor?.role ?? 'SYSTEM',
      restaurantId: rid,
      action: options.manual ? 'FNE_MANUAL_RETRY_CERTIFIED' : 'FNE_SYNC_RECOVERED',
      targetType: 'FNE_INVOICE',
      targetId: id,
      details: `${remoteRef} synchronisée après ${nextCount} tentative(s)`,
    });
    recordDomainSuccess('fne_sync');

    const refreshed = (await conn('fne_invoices')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return { outcome: 'CERTIFIED' as const, invoice: mapFneRow(refreshed) };
  }

  const errMsg = String(syncRes.error || 'Échec synchronisation DGI').slice(0, 1000);
  const exhausted = nextCount >= maxRetries;
  const nextStatus = exhausted ? 'FAILED' : 'PENDING_SYNC';

  await conn('fne_invoices')
    .where({ id, restaurant_id: rid })
    .update({
      status: nextStatus,
      retry_count: nextCount,
      next_retry_at: exhausted ? null : computeExponentialBackoffIso(nextCount),
      last_retry_at: nowIso,
      last_error: errMsg,
      raw_response_json: JSON.stringify(syncRes.remote || { error: errMsg }),
    });

  if (exhausted) {
    await recordAudit(conn, {
      actorUserId: options.actor?.userId ?? null,
      actorEmail: options.actor?.email ?? 'cron@restomax.ci',
      actorRole: options.actor?.role ?? 'SYSTEM',
      restaurantId: rid,
      action: 'FNE_SYNC_FAILED_PERMANENTLY',
      targetType: 'FNE_INVOICE',
      targetId: id,
      details: `${mapped.fneReference} · ${nextCount}/${maxRetries} échecs · ${errMsg}`,
    });
    recordDomainFailure(
      'fne_sync',
      `Échec définitif synchronisation FNE ${mapped.fneReference} après ${nextCount} tentatives: ${errMsg}`,
      { fneId: id, rid },
    );
  }

  const refreshed = (await conn('fne_invoices')
    .select('*')
    .where({ id, restaurant_id: rid })
    .first()) as Record<string, unknown>;
  return {
    outcome: exhausted ? ('FAILED' as const) : ('RESCHEDULED' as const),
    invoice: mapFneRow(refreshed),
  };
}

export async function retryPendingFneInvoices(
  options: {
    limit?: number;
    restaurantId?: string;
    forceDue?: boolean;
    kx?: Knex | Knex.Transaction;
  } = {},
) {
  const conn = options.kx || getKnex();
  const limit = Math.max(1, Math.min(100, Number(options.limit || 25)));
  const nowIso = new Date().toISOString();

  const query = conn('fne_invoices')
    .select('*')
    .where('status', 'PENDING_SYNC')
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

  let processed = 0;
  let certified = 0;
  let rescheduled = 0;
  let failedPermanently = 0;

  for (const row of dueRows) {
    processed += 1;
    const res = await syncSingleFneInvoiceRow(row, { conn });
    if (res.outcome === 'CERTIFIED') certified += 1;
    else if (res.outcome === 'FAILED') failedPermanently += 1;
    else rescheduled += 1;
  }

  return {
    processed,
    certified,
    rescheduled,
    failedPermanently,
  };
}

export async function retryFneInvoiceNow(
  auth: AuthContext,
  fneId: string,
): Promise<FneInvoice> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const conn = getKnex();
  const row = (await conn('fne_invoices')
    .select('*')
    .where({ id: fneId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(404, 'Facture FNE introuvable.');
  }
  if (String(row.status) === 'CERTIFIED') {
    throw new AppError(409, 'Cette facture FNE est déjà certifiée.');
  }

  const res = await syncSingleFneInvoiceRow(row, {
    manual: true,
    actor: auth,
    conn,
  });
  return res.invoice;
}
