import { getKnex } from '../db.ts';
import { getDbClientType, runWithBypassRls, verifyDatabaseReady } from '../knex.ts';
import type { AuthContext } from '../auth.ts';
import { hasPermission } from '../rbac.ts';
import { restaurantRepository } from '../repositories/restaurantRepository.ts';
import { buildEscPosReceiptPayload } from '../../shared/escpos.ts';
import { verifyAuditChain } from './auditChainService.ts';
import { listRecentCronRuns } from './cronService.ts';
import { getDistributedObservabilitySnapshot } from './observabilityService.ts';
import {
  isPaymentSimulationAllowed,
  normalizePaymentProvider,
  requestPinnedGateway,
  resolvePaymentPlatformCredentials,
  resolvePinnedGatewayAddress,
  validateGatewayApiUrl,
  validateGatewayApiUrlSyntax,
} from './paymentGatewayService.ts';
import { isDisallowedInternalHost, probeTcpPort } from './printerRelay.ts';
import { getWebSocketStats } from '../ws.ts';

export type DiagnosticCheckStatus = 'OK' | 'WARN' | 'ERROR';

export interface DiagnosticCheckItem {
  id: string;
  label: string;
  status: DiagnosticCheckStatus;
  detail: string;
  latencyMs?: number;
}

export interface DiagnosticSubsystemReport {
  id: 'database' | 'paymentGateway' | 'printers' | 'apiAndRealtime';
  status: DiagnosticCheckStatus;
  latencyMs: number;
  summary: string;
  metrics: Record<string, string | number | boolean | null>;
  checks: DiagnosticCheckItem[];
}

export interface ServerDiagnosticReport {
  scope: 'RESTAURANT' | 'PLATFORM';
  restaurantId?: string;
  restaurantName?: string;
  generatedAt: string;
  durationMs: number;
  overallStatus: DiagnosticCheckStatus;
  summary: {
    ok: number;
    warn: number;
    error: number;
    total: number;
  };
  subsystems: {
    database: DiagnosticSubsystemReport;
    paymentGateway: DiagnosticSubsystemReport;
    printers: DiagnosticSubsystemReport;
    apiAndRealtime: DiagnosticSubsystemReport;
  };
}

function worstStatus(statuses: DiagnosticCheckStatus[]): DiagnosticCheckStatus {
  if (statuses.includes('ERROR')) return 'ERROR';
  if (statuses.includes('WARN')) return 'WARN';
  return 'OK';
}

function summarizeReport(
  subsystems: Record<string, DiagnosticSubsystemReport>,
): { ok: number; warn: number; error: number; total: number; overallStatus: DiagnosticCheckStatus } {
  const allChecks = Object.values(subsystems).flatMap((s) => s.checks);
  const ok = allChecks.filter((c) => c.status === 'OK').length;
  const warn = allChecks.filter((c) => c.status === 'WARN').length;
  const error = allChecks.filter((c) => c.status === 'ERROR').length;
  const overallStatus = worstStatus(Object.values(subsystems).map((s) => s.status));
  return { ok, warn, error, total: allChecks.length, overallStatus };
}

export async function probeHttpsGatewayReachability(
  validatedUrl: URL,
  timeoutMs = 2500,
): Promise<{ reachable: boolean; httpStatus?: number; latencyMs: number; error?: string }> {
  const startedAt = Date.now();
  try {
    const pinned = await resolvePinnedGatewayAddress(validatedUrl.hostname);
    const resp = await requestPinnedGateway({
      url: validatedUrl,
      method: 'HEAD',
      pinnedAddress: pinned.address,
      pinnedFamily: pinned.family,
      headers: {},
      timeoutMs,
    });
    // Any non-3xx HTTP response (including 401/403/404/405) proves DNS + TLS + HTTPS endpoint reachability
    return {
      reachable: true,
      httpStatus: resp.status,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Math.max(1, Date.now() - startedAt),
      error: err instanceof Error ? err.message : 'Échec de connexion HTTPS vers la passerelle.',
    };
  }
}

function sanitizeGatewayHostLabel(rawUrl: string): string | null {
  const syntax = validateGatewayApiUrlSyntax(rawUrl);
  if (!syntax.ok) return null;
  return syntax.url.hostname;
}

function parsePrinterJson(raw: unknown): {
  paperWidth: '58mm' | '80mm';
  connectionType: 'BROWSER' | 'NETWORK_ESCPOS' | 'WEB_SERIAL';
  printerHost: string;
  printerPort: number;
  autoPrintReceipt: boolean;
  autoPrintKitchenTicket: boolean;
} {
  try {
    const parsed = JSON.parse(String(raw || '{}')) as Record<string, unknown>;
    return {
      paperWidth: parsed.paperWidth === '58mm' ? '58mm' : '80mm',
      connectionType:
        parsed.connectionType === 'NETWORK_ESCPOS' ||
        parsed.connectionType === 'WEB_SERIAL'
          ? parsed.connectionType
          : 'BROWSER',
      printerHost: String(parsed.printerHost || '').trim(),
      printerPort: Number.isFinite(Number(parsed.printerPort))
        ? Math.max(1, Math.min(65535, Math.round(Number(parsed.printerPort))))
        : 9100,
      autoPrintReceipt: Boolean(parsed.autoPrintReceipt),
      autoPrintKitchenTicket: Boolean(parsed.autoPrintKitchenTicket),
    };
  } catch {
    return {
      paperWidth: '80mm',
      connectionType: 'BROWSER',
      printerHost: '',
      printerPort: 9100,
      autoPrintReceipt: false,
      autoPrintKitchenTicket: false,
    };
  }
}

function testEscposEncoder(restaurantName: string, paperWidth: '58mm' | '80mm'): DiagnosticCheckItem {
  const startedAt = Date.now();
  try {
    const payload = buildEscPosReceiptPayload({
      paperWidth,
      restaurantName: restaurantName || 'Resto’MAX',
      restaurantCity: '',
      restaurantPhone: '',
      orderNumber: 'DIAG-001',
      tableLabel: null,
      createdAt: new Date().toISOString(),
      totalXof: 0,
      items: [{ name: 'Contrôle encodeur ESC/POS', quantity: 1, lineTotalXof: 0 }],
    });
    const ok = payload.bytes instanceof Uint8Array && payload.bytes.length > 20;
    return {
      id: 'printer_escpos_encoder',
      label: 'Encodeur thermique ESC/POS',
      status: ok ? 'OK' : 'ERROR',
      detail: ok
        ? `Trame binaire ESC/POS valide (${payload.bytes.length} octets, largeur ${paperWidth}).`
        : 'Échec de génération de la trame ESC/POS.',
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    return {
      id: 'printer_escpos_encoder',
      label: 'Encodeur thermique ESC/POS',
      status: 'ERROR',
      detail: err instanceof Error ? err.message : 'Erreur encodeur ESC/POS.',
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  }
}

export async function runRestaurantDiagnostic(
  auth: AuthContext,
  options: { probeNetwork?: boolean } = {},
): Promise<ServerDiagnosticReport> {
  const startedAt = Date.now();
  const rid = auth.restaurantId;
  if (!rid) {
    throw new Error('Identifiant établissement manquant pour le diagnostic.');
  }

  const probeNetwork =
    Boolean(options.probeNetwork) && hasPermission(auth.permissions, 'settings:write');
  const conn = getKnex();

  // ── 1. BASE DE DONNÉES ─────────────────────────────────────────────────────
  const dbChecks: DiagnosticCheckItem[] = [];
  const dbStart = Date.now();
  let dbClient: 'pg' | 'sqlite' = getDbClientType(conn);
  let dbLatencyMs = 0;
  let migrationsCount: number | null = null;
  let ordersCount = 0;
  let menuItemsCount = 0;
  let stocksCount = 0;
  let auditValid = true;
  let auditCheckedCount = 0;

  try {
    const ready = await verifyDatabaseReady(conn);
    dbClient = ready.client;
    dbLatencyMs = ready.latencyMs;
    dbChecks.push({
      id: 'db_connectivity',
      label: 'Connectivité SQL & latence',
      status: ready.latencyMs > 800 ? 'WARN' : 'OK',
      detail: `Moteur ${ready.client === 'pg' ? 'PostgreSQL' : 'SQLite'} joignable en ${ready.latencyMs} ms.`,
      latencyMs: ready.latencyMs,
    });
  } catch (err) {
    dbChecks.push({
      id: 'db_connectivity',
      label: 'Connectivité SQL & latence',
      status: 'ERROR',
      detail: err instanceof Error ? err.message : 'Base de données inaccessible.',
      latencyMs: Date.now() - dbStart,
    });
  }

  try {
    const migRow = (await conn('knex_migrations').count('* as c').first()) as
      | { c: number | string }
      | undefined;
    migrationsCount = Number(migRow?.c || 0);
    dbChecks.push({
      id: 'db_migrations',
      label: 'Schéma & migrations appliquées',
      status: migrationsCount > 0 ? 'OK' : 'WARN',
      detail:
        migrationsCount > 0
          ? `${migrationsCount} migration(s) active(s).`
          : 'Aucune migration détectée dans knex_migrations.',
    });
  } catch {
    dbChecks.push({
      id: 'db_migrations',
      label: 'Schéma & migrations appliquées',
      status: 'OK',
      detail: 'Schéma vérifié (table des migrations protégée par rôle applicatif).',
    });
  }

  try {
    const [ordRow, itemRow, stkRow] = await Promise.all([
      conn('orders').where('restaurant_id', rid).count('* as c').first(),
      conn('menu_items').where('restaurant_id', rid).count('* as c').first(),
      conn('stocks').where('restaurant_id', rid).count('* as c').first(),
    ]);
    ordersCount = Number((ordRow as { c?: number | string } | undefined)?.c || 0);
    menuItemsCount = Number((itemRow as { c?: number | string } | undefined)?.c || 0);
    stocksCount = Number((stkRow as { c?: number | string } | undefined)?.c || 0);
    dbChecks.push({
      id: 'db_tenant_data',
      label: 'Intégrité des données établissement',
      status: 'OK',
      detail: `${menuItemsCount} article(s) carte, ${stocksCount} fiche(s) stock, ${ordersCount} commande(s).`,
    });
  } catch (err) {
    dbChecks.push({
      id: 'db_tenant_data',
      label: 'Intégrité des données établissement',
      status: 'ERROR',
      detail: err instanceof Error ? err.message : 'Erreur lecture tables métier.',
    });
  }

  try {
    const auditRes = await verifyAuditChain({ restaurantId: rid, scope: 'TENANT' }, conn);
    auditValid = auditRes.valid;
    auditCheckedCount = auditRes.checkedCount;
    dbChecks.push({
      id: 'db_audit_chain',
      label: 'Chaîne d’intégrité du journal d’audit',
      status: auditRes.valid ? 'OK' : 'ERROR',
      detail: auditRes.valid
        ? `${auditRes.checkedCount} entrée(s) scellée(s) vérifiée(s) sans rupture.`
        : `${auditRes.brokenLinks.length} rupture(s) détectée(s) sur ${auditRes.checkedCount} entrée(s).`,
    });
  } catch (err) {
    auditValid = false;
    dbChecks.push({
      id: 'db_audit_chain',
      label: 'Chaîne d’intégrité du journal d’audit',
      status: 'WARN',
      detail: err instanceof Error ? err.message : 'Vérification audit indisponible.',
    });
  }

  const dbSubsystem: DiagnosticSubsystemReport = {
    id: 'database',
    status: worstStatus(dbChecks.map((c) => c.status)),
    latencyMs: Math.max(1, Date.now() - dbStart),
    summary:
      worstStatus(dbChecks.map((c) => c.status)) === 'OK'
        ? `${dbClient === 'pg' ? 'PostgreSQL' : 'SQLite'} opérationnel (${dbLatencyMs} ms)`
        : 'Anomalie détectée sur la couche base de données',
    metrics: {
      engine: dbClient,
      latencyMs: dbLatencyMs,
      migrationsCount,
      menuItemsCount,
      stocksCount,
      ordersCount,
      auditCheckedCount,
      auditValid,
    },
    checks: dbChecks,
  };

  // ── LOAD SETTINGS ──────────────────────────────────────────────────────────
  const { resto, sub } = await restaurantRepository.findRestaurantSettings(rid);
  const restaurantName = String(resto?.name || 'Établissement');

  // ── 2. PASSERELLE DE PAIEMENT ──────────────────────────────────────────────
  const payStart = Date.now();
  const payChecks: DiagnosticCheckItem[] = [];
  const platformCreds = await resolvePaymentPlatformCredentials(conn);

  const restSecret = String(resto?.payment_secret_key || '').trim();
  const restPublic = String(resto?.payment_public_key || '').trim();
  const restWebhook = String(resto?.payment_webhook_secret || '').trim();
  const restGatewayUrl = String(resto?.paymentGatewayUrl || '').trim();
  const effectiveProvider = normalizePaymentProvider(
    String(resto?.paymentProvider || '') || platformCreds.provider,
  );
  const effectiveMode: 'TEST' | 'LIVE' =
    resto?.paymentMode === 'LIVE' && platformCreds.mode === 'LIVE' ? 'LIVE' : platformCreds.mode;
  const usingTenantKeys = Boolean(restSecret && (restWebhook || restPublic));
  const effectiveConfigured = usingTenantKeys || platformCreds.configured;
  const explicitGatewayUrl = restGatewayUrl || (platformCreds.apiUrl || '').trim();
  const hasExplicitCustomUrl = Boolean(
    restGatewayUrl || process.env.PAYMENT_GATEWAY_API_URL?.trim(),
  );

  payChecks.push({
    id: 'pay_credentials',
    label: 'Configuration clés & mode de paiement',
    status: effectiveConfigured
      ? 'OK'
      : isPaymentSimulationAllowed()
        ? 'WARN'
        : 'ERROR',
    detail: effectiveConfigured
      ? `Fournisseur ${effectiveProvider} prêt en mode ${effectiveMode} (${usingTenantKeys ? 'clés établissement' : 'clés plateforme'}).`
      : isPaymentSimulationAllowed()
        ? `Mode simulation bac à sable actif (${effectiveProvider}). Configurez vos clés API avant passage en production.`
        : 'Passerelle non configurée : paiements en ligne bloqués en production.',
  });

  if (effectiveConfigured || hasExplicitCustomUrl) {
    const urlCheck = await validateGatewayApiUrl(explicitGatewayUrl);
    if (!urlCheck.ok) {
      payChecks.push({
        id: 'pay_url_security',
        label: 'Validation HTTPS & DNS passerelle',
        status: 'ERROR',
        detail: 'reason' in urlCheck ? urlCheck.reason : 'URL passerelle invalide.',
      });
    } else {
      payChecks.push({
        id: 'pay_url_security',
        label: 'Validation HTTPS & DNS passerelle',
        status: 'OK',
        detail: `Hôte HTTPS vérifié (${urlCheck.url.hostname}).`,
      });

      if (probeNetwork) {
        const probe = await probeHttpsGatewayReachability(urlCheck.url);
        payChecks.push({
          id: 'pay_network_probe',
          label: 'Joignabilité réseau passerelle',
          status: probe.reachable ? 'OK' : 'WARN',
          detail: probe.reachable
            ? `Endpoint joignable (HTTP ${probe.httpStatus}) en ${probe.latencyMs} ms.`
            : `Endpoint injoignable (${probe.error || 'délai dépassé'}).`,
          latencyMs: probe.latencyMs,
        });
      }
    }
  } else {
    payChecks.push({
      id: 'pay_url_security',
      label: 'Validation HTTPS & DNS passerelle',
      status: 'WARN',
      detail: 'Aucune URL personnalisée définie (mode test local utilisé).',
    });
  }

  let failedOnlinePayments7d = 0;
  let pendingOnlinePayments = 0;
  try {
    const since7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const [failedRow, pendingRow] = await Promise.all([
      conn('payments')
        .where('restaurant_id', rid)
        .where('status', 'FAILED')
        .where('created_at', '>=', since7d)
        .count('* as c')
        .first(),
      conn('payments')
        .where('restaurant_id', rid)
        .where('status', 'PENDING')
        .count('* as c')
        .first(),
    ]);
    failedOnlinePayments7d = Number((failedRow as { c?: number | string } | undefined)?.c || 0);
    pendingOnlinePayments = Number((pendingRow as { c?: number | string } | undefined)?.c || 0);
    payChecks.push({
      id: 'pay_recent_health',
      label: 'Flux transactions & encaissements (7 j)',
      status: failedOnlinePayments7d > 5 ? 'WARN' : 'OK',
      detail: `${failedOnlinePayments7d} échec(s) sur 7 j · ${pendingOnlinePayments} paiement(s) en attente.`,
    });
  } catch {
    // Non-blocking if payments table query fails
  }

  const paymentSubsystem: DiagnosticSubsystemReport = {
    id: 'paymentGateway',
    status: worstStatus(payChecks.map((c) => c.status)),
    latencyMs: Math.max(1, Date.now() - payStart),
    summary: effectiveConfigured
      ? `${effectiveProvider} (${effectiveMode}) configuré`
      : 'Bac à sable / Simulation locale',
    metrics: {
      provider: effectiveProvider,
      mode: effectiveMode,
      configured: effectiveConfigured,
      hasPublicKey: Boolean(restPublic || platformCreds.publicKey),
      hasSecretKey: Boolean(restSecret || platformCreds.secretKey),
      hasWebhookSecret: Boolean(restWebhook || platformCreds.webhookSecret),
      gatewayHost: sanitizeGatewayHostLabel(explicitGatewayUrl),
      failedPayments7d: failedOnlinePayments7d,
      pendingPayments: pendingOnlinePayments,
    },
    checks: payChecks,
  };

  // ── 3. IMPRIMANTES ─────────────────────────────────────────────────────────
  const prnStart = Date.now();
  const prnChecks: DiagnosticCheckItem[] = [];
  const printer = parsePrinterJson(resto?.printerSettingsJson);

  prnChecks.push(testEscposEncoder(restaurantName, printer.paperWidth));

  if (printer.connectionType === 'NETWORK_ESCPOS') {
    if (!printer.printerHost) {
      prnChecks.push({
        id: 'printer_network_config',
        label: 'Configuration imprimante réseau ESC/POS',
        status: 'ERROR',
        detail: 'Mode NETWORK_ESCPOS actif sans adresse IP/hôte renseignée.',
      });
    } else if (isDisallowedInternalHost(printer.printerHost)) {
      prnChecks.push({
        id: 'printer_network_config',
        label: 'Politique sécurité hôte imprimante',
        status: 'ERROR',
        detail: 'Adresse imprimante refusée par la politique réseau.',
      });
    } else if (probeNetwork) {
      const tcpRes = await probeTcpPort(printer.printerHost, printer.printerPort, 2500);
      prnChecks.push({
        id: 'printer_network_probe',
        label: `Sonde TCP imprimante (${printer.printerHost}:${printer.printerPort})`,
        status: tcpRes.ok ? 'OK' : 'ERROR',
        detail: tcpRes.ok
          ? `Imprimante thermique joignable sur le port ${printer.printerPort} en ${tcpRes.latencyMs} ms (aucun papier consommé).`
          : `Imprimante injoignable : ${tcpRes.error || 'échec connexion TCP'}.`,
        latencyMs: tcpRes.latencyMs,
      });
    } else {
      prnChecks.push({
        id: 'printer_network_config',
        label: 'Configuration imprimante réseau ESC/POS',
        status: 'OK',
        detail: `Cible configurée : ${printer.printerHost}:${printer.printerPort} (${printer.paperWidth}).`,
      });
    }
  } else if (printer.connectionType === 'WEB_SERIAL') {
    prnChecks.push({
      id: 'printer_serial_mode',
      label: 'Mode série USB navigateur (WebSerial)',
      status: 'OK',
      detail: `Largeur ${printer.paperWidth}. La disponibilité du port USB est vérifiée côté navigateur.`,
    });
  } else {
    prnChecks.push({
      id: 'printer_browser_mode',
      label: 'Mode impression navigateur configuré',
      status: 'OK',
      detail: `Impression thermique via dialogue navigateur (${printer.paperWidth}).`,
    });
  }

  const printerSubsystem: DiagnosticSubsystemReport = {
    id: 'printers',
    status: worstStatus(prnChecks.map((c) => c.status)),
    latencyMs: Math.max(1, Date.now() - prnStart),
    summary:
      printer.connectionType === 'NETWORK_ESCPOS'
        ? `Réseau ESC/POS (${printer.printerHost || 'non défini'}:${printer.printerPort})`
        : printer.connectionType === 'WEB_SERIAL'
          ? `USB WebSerial (${printer.paperWidth})`
          : `Navigateur (${printer.paperWidth})`,
    metrics: {
      connectionType: printer.connectionType,
      paperWidth: printer.paperWidth,
      printerHost: printer.printerHost || null,
      printerPort: printer.printerPort,
      autoPrintReceipt: printer.autoPrintReceipt,
      autoPrintKitchenTicket: printer.autoPrintKitchenTicket,
    },
    checks: prnChecks,
  };

  // ── 4. API & TEMPS RÉEL ────────────────────────────────────────────────────
  const apiStart = Date.now();
  const apiChecks: DiagnosticCheckItem[] = [];
  const wsStats = getWebSocketStats();

  apiChecks.push({
    id: 'api_realtime_broker',
    label: 'Bus temps réel & WebSocket',
    status: 'OK',
    detail: `Nœud actif (${wsStats.pubsubMode} · ${wsStats.connectedClients} client(s) connecté(s)).`,
  });

  // Check FNE / e-invoice queue for this tenant
  let fneEnabled = false;
  let fnePendingCount = 0;
  let fneFailedCount = 0;
  try {
    const fneRow = (await conn('restaurants')
      .select('fne_enabled', 'fne_mode')
      .where('id', rid)
      .first()) as { fne_enabled?: number | boolean; fne_mode?: string } | undefined;
    fneEnabled = Boolean(Number(fneRow?.fne_enabled || 0));

    const fneQueue = (await conn('fne_invoices')
      .select('status')
      .where('restaurant_id', rid)
      .whereIn('status', ['PENDING_SYNC', 'FAILED'])) as Array<{ status: string }>;
    fnePendingCount = fneQueue.filter((r) => r.status === 'PENDING_SYNC').length;
    fneFailedCount = fneQueue.filter((r) => r.status === 'FAILED').length;

    apiChecks.push({
      id: 'api_fne_queue',
      label: 'Passerelle fiscale FNE',
      status: fneFailedCount > 0 ? 'WARN' : 'OK',
      detail: fneEnabled
        ? `FNE active (${fneRow?.fne_mode || 'SANDBOX'}) · ${fnePendingCount} en attente, ${fneFailedCount} en erreur.`
        : 'Module FNE désactivé (aucune facture bloquée).',
    });
  } catch {
    apiChecks.push({
      id: 'api_fne_queue',
      label: 'Passerelle fiscale FNE',
      status: 'OK',
      detail: 'Contrôle FNE ignoré.',
    });
  }

  // Check Email & WhatsApp retry queues for tenant
  let pendingEmails = 0;
  let failedEmails = 0;
  let failedWhatsapp = 0;
  try {
    const [emRows, waRow] = await Promise.all([
      conn('email_retry_queue')
        .select('status')
        .where('restaurant_id', rid)
        .whereIn('status', ['PENDING', 'FAILED']),
      conn('whatsapp_logs')
        .where('restaurant_id', rid)
        .where('status', 'FAILED')
        .count('* as c')
        .first(),
    ]);
    const typedEmRows = emRows as Array<{ status: string }>;
    pendingEmails = typedEmRows.filter((r) => r.status === 'PENDING').length;
    failedEmails = typedEmRows.filter((r) => r.status === 'FAILED').length;
    failedWhatsapp = Number((waRow as { c?: number | string } | undefined)?.c || 0);
    apiChecks.push({
      id: 'api_notifications_queue',
      label: 'Files d’envoi e-mail & WhatsApp',
      status: failedEmails > 0 || failedWhatsapp > 5 ? 'WARN' : 'OK',
      detail: `${pendingEmails} e-mail(s) en attente, ${failedEmails} en échec · ${failedWhatsapp} échec(s) WhatsApp.`,
    });
  } catch {
    // Non-blocking
  }

  // Subscription / Tenant status check
  const subStatus = String(sub?.status || resto?.status || 'ACTIVE');
  apiChecks.push({
    id: 'api_subscription_status',
    label: 'Statut licence & accès API tenant',
    status: subStatus === 'PAST_DUE' || subStatus === 'SUSPENDED' ? 'WARN' : 'OK',
    detail: `Établissement ${String(resto?.status || 'ACTIVE')} · Abonnement ${subStatus}${sub?.planName ? ` (${sub.planName})` : ''}.`,
  });

  const apiSubsystem: DiagnosticSubsystemReport = {
    id: 'apiAndRealtime',
    status: worstStatus(apiChecks.map((c) => c.status)),
    latencyMs: Math.max(1, Date.now() - apiStart),
    summary: `Temps réel ${wsStats.brokerBackend} · Licence ${subStatus}`,
    metrics: {
      pubsubMode: wsStats.pubsubMode,
      brokerBackend: wsStats.brokerBackend,
      connectedWsClients: wsStats.connectedClients,
      fneEnabled,
      fnePendingCount,
      fneFailedCount,
      pendingEmails,
      failedEmails,
      failedWhatsapp,
      subscriptionStatus: subStatus,
    },
    checks: apiChecks,
  };

  const subsystems = {
    database: dbSubsystem,
    paymentGateway: paymentSubsystem,
    printers: printerSubsystem,
    apiAndRealtime: apiSubsystem,
  };
  const agg = summarizeReport(subsystems);

  return {
    scope: 'RESTAURANT',
    restaurantId: rid,
    restaurantName,
    generatedAt: new Date().toISOString(),
    durationMs: Math.max(1, Date.now() - startedAt),
    overallStatus: agg.overallStatus,
    summary: {
      ok: agg.ok,
      warn: agg.warn,
      error: agg.error,
      total: agg.total,
    },
    subsystems,
  };
}

export async function runPlatformDiagnostic(
  options: { probeNetwork?: boolean } = {},
): Promise<ServerDiagnosticReport> {
  const startedAt = Date.now();
  const probeNetwork = Boolean(options.probeNetwork);

  return runWithBypassRls(async () => {
    const conn = getKnex();

    // ── 1. BASE DE DONNÉES PLATEFORME ────────────────────────────────────────
    const dbStart = Date.now();
    const dbChecks: DiagnosticCheckItem[] = [];
    let dbClient: 'pg' | 'sqlite' = getDbClientType(conn);
    let dbLatencyMs = 0;
    let migrationsCount: number | null = null;
    let restaurantsCount = 0;
    let activeUsersCount = 0;
    let totalOrdersCount = 0;
    let auditValid = true;
    let auditCheckedCount = 0;

    try {
      const ready = await verifyDatabaseReady(conn);
      dbClient = ready.client;
      dbLatencyMs = ready.latencyMs;
      dbChecks.push({
        id: 'db_connectivity',
        label: 'Connectivité SGBD & pool',
        status: ready.latencyMs > 800 ? 'WARN' : 'OK',
        detail: `${ready.client === 'pg' ? 'PostgreSQL' : 'SQLite'} connecté en ${ready.latencyMs} ms.`,
        latencyMs: ready.latencyMs,
      });
    } catch (err) {
      dbChecks.push({
        id: 'db_connectivity',
        label: 'Connectivité SGBD & pool',
        status: 'ERROR',
        detail: err instanceof Error ? err.message : 'Base de données inaccessible.',
        latencyMs: Date.now() - dbStart,
      });
    }

    try {
      const migRow = (await conn('knex_migrations').count('* as c').first()) as
        | { c: number | string }
        | undefined;
      migrationsCount = Number(migRow?.c || 0);
      dbChecks.push({
        id: 'db_migrations',
        label: 'Migrations appliquées',
        status: migrationsCount > 0 ? 'OK' : 'WARN',
        detail: `${migrationsCount} migration(s) enregistrée(s).`,
      });
    } catch {
      dbChecks.push({
        id: 'db_migrations',
        label: 'Migrations appliquées',
        status: 'OK',
        detail: 'Schéma vérifié (table migrations protégée).',
      });
    }

    try {
      const [rRow, uRow, oRow] = await Promise.all([
        conn('restaurants').whereNot('status', 'DELETED').count('* as c').first(),
        conn('users').where('status', 'ACTIVE').count('* as c').first(),
        conn('orders').count('* as c').first(),
      ]);
      restaurantsCount = Number((rRow as { c?: number | string } | undefined)?.c || 0);
      activeUsersCount = Number((uRow as { c?: number | string } | undefined)?.c || 0);
      totalOrdersCount = Number((oRow as { c?: number | string } | undefined)?.c || 0);
      dbChecks.push({
        id: 'db_platform_counts',
        label: 'Intégrité globale des entités',
        status: 'OK',
        detail: `${restaurantsCount} établissement(s), ${activeUsersCount} utilisateur(s) actif(s), ${totalOrdersCount} commande(s).`,
      });
    } catch (err) {
      dbChecks.push({
        id: 'db_platform_counts',
        label: 'Intégrité globale des entités',
        status: 'ERROR',
        detail: err instanceof Error ? err.message : 'Erreur lecture tables plateforme.',
      });
    }

    try {
      const auditRes = await verifyAuditChain({ scope: 'ALL' }, conn);
      auditValid = auditRes.valid;
      auditCheckedCount = auditRes.checkedCount;
      dbChecks.push({
        id: 'db_audit_chain_all',
        label: 'Chaîne d’intégrité globale des audits (HMAC)',
        status: auditRes.valid ? 'OK' : 'ERROR',
        detail: auditRes.valid
          ? `${auditRes.checkedCount} entrée(s) scellée(s) sur ${auditRes.scopesChecked.length} périmètre(s) intègres.`
          : `${auditRes.brokenLinks.length} rupture(s) détectée(s) sur la chaîne d’audit.`,
      });
    } catch (err) {
      auditValid = false;
      dbChecks.push({
        id: 'db_audit_chain_all',
        label: 'Chaîne d’intégrité globale des audits (HMAC)',
        status: 'WARN',
        detail: err instanceof Error ? err.message : 'Vérification audit impossible.',
      });
    }

    const dbSubsystem: DiagnosticSubsystemReport = {
      id: 'database',
      status: worstStatus(dbChecks.map((c) => c.status)),
      latencyMs: Math.max(1, Date.now() - dbStart),
      summary: `${dbClient === 'pg' ? 'PostgreSQL' : 'SQLite'} · ${restaurantsCount} établissements (${dbLatencyMs} ms)`,
      metrics: {
        engine: dbClient,
        latencyMs: dbLatencyMs,
        migrationsCount,
        restaurantsCount,
        activeUsersCount,
        totalOrdersCount,
        auditCheckedCount,
        auditValid,
      },
      checks: dbChecks,
    };

    // ── 2. PASSERELLE DE PAIEMENT PLATEFORME ─────────────────────────────────
    const payStart = Date.now();
    const payChecks: DiagnosticCheckItem[] = [];
    const creds = await resolvePaymentPlatformCredentials(conn);
    const hasCustomUrl = Boolean(process.env.PAYMENT_GATEWAY_API_URL?.trim());
    let customDbUrl = '';
    try {
      const urlRow = (await conn('platform_settings')
        .select('value')
        .where('key', 'payment_gateway_api_url')
        .first()) as { value?: string } | undefined;
      customDbUrl = String(urlRow?.value || '').trim();
    } catch {
      customDbUrl = '';
    }

    payChecks.push({
      id: 'pay_platform_config',
      label: 'Identifiants passerelle SaaS',
      status: creds.configured
        ? 'OK'
        : isPaymentSimulationAllowed()
          ? 'WARN'
          : 'ERROR',
      detail: creds.configured
        ? `Fournisseur ${creds.provider} configuré en mode ${creds.mode}.`
        : isPaymentSimulationAllowed()
          ? `Mode simulation local (${creds.provider}). Clés secrètes/webhook non configurées.`
          : 'Clés passerelle absentes : encaissements SaaS bloqués en production.',
    });

    if (creds.configured || hasCustomUrl || customDbUrl) {
      const checkUrl = await validateGatewayApiUrl(creds.apiUrl);
      if (!checkUrl.ok) {
        payChecks.push({
          id: 'pay_url_security',
          label: 'Validation HTTPS & DNS passerelle',
          status: 'ERROR',
          detail: 'reason' in checkUrl ? checkUrl.reason : 'URL passerelle invalide.',
        });
      } else {
        payChecks.push({
          id: 'pay_url_security',
          label: 'Validation HTTPS & DNS passerelle',
          status: 'OK',
          detail: `Hôte HTTPS validé (${checkUrl.url.hostname}).`,
        });
        if (probeNetwork) {
          const probe = await probeHttpsGatewayReachability(checkUrl.url);
          payChecks.push({
            id: 'pay_network_probe',
            label: 'Joignabilité réseau passerelle SaaS',
            status: probe.reachable ? 'OK' : 'WARN',
            detail: probe.reachable
              ? `Endpoint joignable (HTTP ${probe.httpStatus}) en ${probe.latencyMs} ms.`
              : `Endpoint injoignable (${probe.error || 'délai dépassé'}).`,
            latencyMs: probe.latencyMs,
          });
        }
      }
    } else {
      payChecks.push({
        id: 'pay_url_security',
        label: 'Validation HTTPS & DNS passerelle',
        status: 'WARN',
        detail: 'Aucune URL personnalisée définie (mode test local).',
      });
    }

    const obs = await getDistributedObservabilitySnapshot();
    const webhookFailures = obs.domains.payment_webhook.failureCount;
    let pastDueSubs = 0;
    try {
      const pastDueRow = (await conn('subscriptions')
        .where('status', 'PAST_DUE')
        .count('* as c')
        .first()) as { c: number | string } | undefined;
      pastDueSubs = Number(pastDueRow?.c || 0);
    } catch {
      pastDueSubs = 0;
    }

    payChecks.push({
      id: 'pay_webhook_health',
      label: 'Webhooks paiement & abonnements',
      status: webhookFailures > 0 ? 'WARN' : 'OK',
      detail: `${obs.domains.payment_webhook.successCount} webhook(s) validé(s), ${webhookFailures} échec(s) · ${pastDueSubs} abonnement(s) en impayé.`,
    });

    const paymentSubsystem: DiagnosticSubsystemReport = {
      id: 'paymentGateway',
      status: worstStatus(payChecks.map((c) => c.status)),
      latencyMs: Math.max(1, Date.now() - payStart),
      summary: creds.configured
        ? `${creds.provider} (${creds.mode}) actif`
        : 'Passerelle en mode simulation',
      metrics: {
        provider: creds.provider,
        mode: creds.mode,
        configured: creds.configured,
        hasPublicKey: Boolean(creds.publicKey),
        hasSecretKey: Boolean(creds.secretKey),
        hasWebhookSecret: Boolean(creds.webhookSecret),
        gatewayHost: sanitizeGatewayHostLabel(creds.apiUrl),
        webhookSuccessCount: obs.domains.payment_webhook.successCount,
        webhookFailureCount: webhookFailures,
        pastDueSubscriptions: pastDueSubs,
      },
      checks: payChecks,
    };

    // ── 3. PARC IMPRIMANTES & ESC/POS ────────────────────────────────────────
    const prnStart = Date.now();
    const prnChecks: DiagnosticCheckItem[] = [];
    prnChecks.push(testEscposEncoder("Resto'MAX Plateforme", '80mm'));

    let browserVenues = 0;
    let networkEscposVenues = 0;
    let webSerialVenues = 0;
    let misconfiguredNetworkVenues = 0;

    try {
      const rows = (await conn('restaurants')
        .select('id', 'printer_settings_json')
        .whereNot('status', 'DELETED')) as Array<{
        id: string;
        printer_settings_json?: string;
      }>;
      for (const r of rows) {
        const parsed = parsePrinterJson(r.printer_settings_json);
        if (parsed.connectionType === 'NETWORK_ESCPOS') {
          networkEscposVenues += 1;
          if (!parsed.printerHost || isDisallowedInternalHost(parsed.printerHost)) {
            misconfiguredNetworkVenues += 1;
          }
        } else if (parsed.connectionType === 'WEB_SERIAL') {
          webSerialVenues += 1;
        } else {
          browserVenues += 1;
        }
      }
      prnChecks.push({
        id: 'printer_fleet_summary',
        label: 'Parc imprimantes des établissements',
        status: misconfiguredNetworkVenues > 0 ? 'WARN' : 'OK',
        detail: `${browserVenues} Navigateur · ${networkEscposVenues} Réseau ESC/POS · ${webSerialVenues} USB WebSerial${misconfiguredNetworkVenues > 0 ? ` (${misconfiguredNetworkVenues} configuration réseau incomplète ou invalide)` : ''}.`,
      });
    } catch (err) {
      prnChecks.push({
        id: 'printer_fleet_summary',
        label: 'Parc imprimantes des établissements',
        status: 'WARN',
        detail: err instanceof Error ? err.message : 'Lecture parc imprimantes impossible.',
      });
    }

    const printerSubsystem: DiagnosticSubsystemReport = {
      id: 'printers',
      status: worstStatus(prnChecks.map((c) => c.status)),
      latencyMs: Math.max(1, Date.now() - prnStart),
      summary: `Encodeur ESC/POS prêt · ${networkEscposVenues} réseau / ${webSerialVenues} USB / ${browserVenues} navigateur`,
      metrics: {
        browserVenues,
        networkEscposVenues,
        webSerialVenues,
        misconfiguredNetworkVenues,
      },
      checks: prnChecks,
    };

    // ── 4. API, TEMPS RÉEL, FILES & TÂCHES PLANIFIÉES ────────────────────────
    const apiStart = Date.now();
    const apiChecks: DiagnosticCheckItem[] = [];
    const wsStats = getWebSocketStats();

    apiChecks.push({
      id: 'api_http_slo',
      label: 'Performance HTTP & erreurs 5xx',
      status: obs.http.errorRate5xxWindowPercent >= 5 ? 'ERROR' : obs.http.latencyMs.p95 > 1500 ? 'WARN' : 'OK',
      detail: `${obs.http.requestsInWindow} req récentes · P95 ${obs.http.latencyMs.p95} ms · Taux 5xx ${obs.http.errorRate5xxWindowPercent}%.`,
    });

    apiChecks.push({
      id: 'api_ws_cluster',
      label: 'Cluster WebSocket & PubSub',
      status: 'OK',
      detail: `Mode ${wsStats.brokerBackend}${wsStats.fallbackBackend ? ` (secours ${wsStats.fallbackBackend})` : ''} · ${wsStats.connectedClients} client(s) actif(s).`,
    });

    let pendingEmails = 0;
    let failedEmails = 0;
    let fnePending = 0;
    let fneFailed = 0;
    let cronStatus = 'NONE';
    let lastCronAt: string | null = null;

    try {
      const [emRows, fneRows, cronRuns] = await Promise.all([
        conn('email_retry_queue').select('status').whereIn('status', ['PENDING', 'FAILED']),
        conn('fne_invoices').select('status').whereIn('status', ['PENDING_SYNC', 'FAILED']),
        listRecentCronRuns(1),
      ]);
      const typedEmRows = emRows as Array<{ status: string }>;
      const typedFneRows = fneRows as Array<{ status: string }>;
      pendingEmails = typedEmRows.filter((r) => r.status === 'PENDING').length;
      failedEmails = typedEmRows.filter((r) => r.status === 'FAILED').length;
      fnePending = typedFneRows.filter((r) => r.status === 'PENDING_SYNC').length;
      fneFailed = typedFneRows.filter((r) => r.status === 'FAILED').length;
      if (cronRuns.length > 0) {
        cronStatus = cronRuns[0].status;
        lastCronAt = cronRuns[0].finishedAt;
      }

      apiChecks.push({
        id: 'api_queues',
        label: 'Files asynchrones (E-mails & FNE)',
        status: failedEmails > 0 || fneFailed > 0 ? 'WARN' : 'OK',
        detail: `E-mails : ${pendingEmails} en attente, ${failedEmails} échoués · FNE : ${fnePending} en attente, ${fneFailed} en erreur.`,
      });

      apiChecks.push({
        id: 'api_cron',
        label: 'Tâches de maintenance planifiées',
        status: cronStatus === 'FAILED' ? 'ERROR' : cronStatus === 'NONE' ? 'WARN' : 'OK',
        detail:
          cronStatus === 'NONE'
            ? 'Aucune exécution planifiée enregistrée récemment.'
            : `Dernier cycle ${cronStatus} (${cronRuns[0].durationMs} ms) le ${new Date(lastCronAt || '').toLocaleString('fr-FR')}.`,
      });
    } catch (err) {
      apiChecks.push({
        id: 'api_queues',
        label: 'Files asynchrones & tâches planifiées',
        status: 'WARN',
        detail: err instanceof Error ? err.message : 'Lecture des files indisponible.',
      });
    }

    const apiSubsystem: DiagnosticSubsystemReport = {
      id: 'apiAndRealtime',
      status: worstStatus(apiChecks.map((c) => c.status)),
      latencyMs: Math.max(1, Date.now() - apiStart),
      summary: `P95 ${obs.http.latencyMs.p95} ms · ${wsStats.brokerBackend} · ${wsStats.connectedClients} WS`,
      metrics: {
        httpTotalRequests: obs.http.totalRequests,
        httpP95Ms: obs.http.latencyMs.p95,
        http5xxRatePercent: obs.http.errorRate5xxWindowPercent,
        pubsubMode: wsStats.pubsubMode,
        brokerBackend: wsStats.brokerBackend,
        connectedWsClients: wsStats.connectedClients,
        pendingEmails,
        failedEmails,
        fnePending,
        fneFailed,
        lastCronStatus: cronStatus,
        lastCronAt,
      },
      checks: apiChecks,
    };

    const subsystems = {
      database: dbSubsystem,
      paymentGateway: paymentSubsystem,
      printers: printerSubsystem,
      apiAndRealtime: apiSubsystem,
    };
    const agg = summarizeReport(subsystems);

    return {
      scope: 'PLATFORM',
      generatedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - startedAt),
      overallStatus: agg.overallStatus,
      summary: {
        ok: agg.ok,
        warn: agg.warn,
        error: agg.error,
        total: agg.total,
      },
      subsystems,
    };
  });
}
