import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Database,
  Download,
  Loader2,
  Play,
  Printer,
  RefreshCw,
  Server,
  ShieldCheck,
  UploadCloud,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../app/providers/AuthProvider';
import { apiFetch } from '../services/api';
import { useToast } from './Toast';
import { LoadErrorBanner } from './LoadErrorBanner';
import { useWebSocketRoom } from '../hooks/useWebSocket';
import {
  listOfflineQueue,
  loadPosSnapshot,
  savePosSnapshot,
} from '../restaurant/pos/posOfflineDb';
import { syncOfflinePosQueue } from '../restaurant/pos/posOfflineSync';
import { executeThermalPrint, supportsWebSerial } from '../utils/thermalPrint';
import { formatDateTimeFr } from '../utils/format';
import type { DiningTable, MenuCategory, MenuItem, Order } from '../types';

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

interface ClientOfflineReport {
  status: DiagnosticCheckStatus;
  latencyMs: number;
  summary: string;
  metrics: {
    online: boolean;
    swSupported: boolean;
    swRegistered: boolean;
    swState: string;
    cacheCount: number;
    indexedDbReady: boolean;
    snapshotUpdatedAt: string | null;
    snapshotItemsCount: number;
    pendingQueueCount: number;
    failedQueueCount: number;
    storageUsageMb: number | null;
    storageQuotaMb: number | null;
  };
  checks: DiagnosticCheckItem[];
}

interface UnifiedSubsystemCard {
  key: 'database' | 'offlinePwa' | 'paymentGateway' | 'printers' | 'apiAndRealtime';
  title: string;
  subtitle: string;
  status: DiagnosticCheckStatus;
  latencyMs: number;
  summary: string;
  checks: DiagnosticCheckItem[];
  metricsList: Array<{ label: string; value: string }>;
}

export interface IntegrityAssertionResult {
  id: string;
  label: string;
  status: 'PASS' | 'FAIL';
  detail: string;
  durationMs: number;
}

export interface IntegrityModuleReport {
  id: 'pos' | 'kds' | 'stocks' | 'payments';
  name: string;
  status: 'PASS' | 'FAIL';
  durationMs: number;
  passed: number;
  failed: number;
  total: number;
  summary: string;
  assertions: IntegrityAssertionResult[];
}

export interface IntegritySuiteReport {
  scope: 'RESTAURANT' | 'PLATFORM';
  restaurantId: string | null;
  restaurantName: string;
  executedAt: string;
  durationMs: number;
  overallStatus: 'PASS' | 'FAIL';
  rolledBackCleanly: boolean;
  summary: {
    passedModules: number;
    failedModules: number;
    totalModules: number;
    passedAssertions: number;
    failedAssertions: number;
    totalAssertions: number;
  };
  modules: IntegrityModuleReport[];
}

type StatusFilter = 'ALL' | 'OK' | 'WARN' | 'ERROR';

function worstStatus(statuses: DiagnosticCheckStatus[]): DiagnosticCheckStatus {
  if (statuses.includes('ERROR')) return 'ERROR';
  if (statuses.includes('WARN')) return 'WARN';
  return 'OK';
}

function StatusLabel({ status }: { status: DiagnosticCheckStatus }) {
  const { t } = useTranslation();
  if (status === 'OK') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] dark:text-[#14B8A6] whitespace-nowrap shrink-0">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{t('diagnostic.statusOk')}</span>
      </span>
    );
  }
  if (status === 'WARN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309] dark:text-[#E5A32A] whitespace-nowrap shrink-0">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{t('diagnostic.statusWarn')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C] dark:text-[#F87171] whitespace-nowrap shrink-0">
      <XCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{t('diagnostic.statusError')}</span>
    </span>
  );
}

function formatMetricValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  return String(v);
}

export function SystemDiagnosticPanel({ mode }: { mode: 'OWNER' | 'SUPERADMIN' }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { notify } = useToast();

  const [serverReport, setServerReport] = useState<ServerDiagnosticReport | null>(null);
  const [offlineReport, setOfflineReport] = useState<ClientOfflineReport | null>(null);
  const [integrityReport, setIntegrityReport] = useState<IntegritySuiteReport | null>(null);
  const [apiProbes, setApiProbes] = useState<DiagnosticCheckItem[]>([]);
  const [printerBrowserChecks, setPrinterBrowserChecks] = useState<DiagnosticCheckItem[]>([]);
  const [runningAll, setRunningAll] = useState(false);
  const [runningIntegrity, setRunningIntegrity] = useState(false);
  const [runningOfflineAction, setRunningOfflineAction] = useState(false);
  const [printingTest, setPrintingTest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [integrityError, setIntegrityError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);

  const wsRoom =
    mode === 'SUPERADMIN'
      ? 'superadmin'
      : user?.restaurantId
        ? `restaurant:${user.restaurantId}`
        : null;
  const { connected: wsConnected } = useWebSocketRoom(
    wsRoom,
    useCallback(() => undefined, []),
    user?.id ?? null,
  );
  const wsConnectedRef = useRef(wsConnected);
  wsConnectedRef.current = wsConnected;

  const runClientOfflineProbe = useCallback(async (): Promise<ClientOfflineReport> => {
    const started = performance.now();
    const checks: DiagnosticCheckItem[] = [];
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

    checks.push({
      id: 'pwa_network',
      label: 'Connectivité réseau navigateur',
      status: online ? 'OK' : 'WARN',
      detail: online
        ? 'Terminal en ligne (synchronisation temps réel active).'
        : 'Terminal hors ligne (mode de secours local actif).',
    });

    const swSupported =
      typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    let swRegistered = false;
    let swState = 'Non supporté';
    if (swSupported) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        swRegistered = regs.length > 0;
        if (regs.length > 0) {
          const active = regs[0].active;
          const waiting = regs[0].waiting;
          const installing = regs[0].installing;
          swState = active
            ? waiting
              ? 'Actif (mise à jour en attente)'
              : 'Actif'
            : installing
              ? 'Installation en cours'
              : 'Enregistré';
        } else {
          swState = 'Non enregistré';
        }
        checks.push({
          id: 'pwa_sw',
          label: 'Service Worker PWA',
          status: swRegistered ? 'OK' : 'WARN',
          detail: swRegistered
            ? `${regs.length} Service Worker enregistré (${swState}).`
            : 'Service Worker non actif dans cette session (mode développement ou navigateur restreint).',
        });
      } catch (err) {
        checks.push({
          id: 'pwa_sw',
          label: 'Service Worker PWA',
          status: 'WARN',
          detail: err instanceof Error ? err.message : 'Accès Service Worker bloqué.',
        });
      }
    } else {
      checks.push({
        id: 'pwa_sw',
        label: 'Service Worker PWA',
        status: 'WARN',
        detail: 'API Service Worker indisponible sur ce navigateur.',
      });
    }

    let cacheCount = 0;
    if (typeof window !== 'undefined' && 'caches' in window) {
      try {
        const keys = await window.caches.keys();
        cacheCount = keys.length;
        checks.push({
          id: 'pwa_caches',
          label: 'Cache applicatif hors-ligne',
          status: cacheCount > 0 ? 'OK' : 'WARN',
          detail:
            cacheCount > 0
              ? `${cacheCount} espace(s) de cache actif(s) (${keys.slice(0, 3).join(', ')}).`
              : 'Aucun cache préchargé détecté pour le moment.',
        });
      } catch {
        checks.push({
          id: 'pwa_caches',
          label: 'Cache applicatif hors-ligne',
          status: 'WARN',
          detail: 'Impossible de lire CacheStorage.',
        });
      }
    }

    let storageUsageMb: number | null = null;
    let storageQuotaMb: number | null = null;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') {
          storageUsageMb = Math.round((est.usage / (1024 * 1024)) * 100) / 100;
        }
        if (typeof est.quota === 'number') {
          storageQuotaMb = Math.round((est.quota / (1024 * 1024)) * 10) / 10;
        }
      } catch {
        // Ignore quota read restriction
      }
    }

    let indexedDbReady = false;
    let snapshotUpdatedAt: string | null = null;
    let snapshotItemsCount = 0;
    let pendingQueueCount = 0;
    let failedQueueCount = 0;

    if (mode === 'OWNER' && user?.restaurantId) {
      try {
        const [snapshot, queue] = await Promise.all([
          loadPosSnapshot(user.restaurantId),
          listOfflineQueue(user.restaurantId),
        ]);
        indexedDbReady = true;
        if (snapshot) {
          snapshotUpdatedAt = snapshot.updatedAt;
          snapshotItemsCount = snapshot.items.length;
        }
        pendingQueueCount = queue.filter((q) => q.status === 'PENDING').length;
        failedQueueCount = queue.filter((q) => q.status === 'FAILED').length;

        checks.push({
          id: 'pwa_pos_snapshot',
          label: 'Cache local catalogue POS (IndexedDB)',
          status: snapshot ? 'OK' : 'WARN',
          detail: snapshot
            ? `${snapshot.items.length} article(s) et ${snapshot.tables.length} table(s) en cache · mis à jour le ${formatDateTimeFr(snapshot.updatedAt)}.`
            : 'Aucun instantané POS local encore enregistré (ouvrez la Caisse POS ou actualisez le cache).',
        });

        checks.push({
          id: 'pwa_pos_queue',
          label: 'File d’attente commandes hors-ligne',
          status: failedQueueCount > 0 ? 'ERROR' : pendingQueueCount > 0 ? 'WARN' : 'OK',
          detail:
            failedQueueCount > 0 || pendingQueueCount > 0
              ? `${pendingQueueCount} opération(s) en attente · ${failedQueueCount} en échec de synchronisation.`
              : 'Aucune opération locale bloquée en file d’attente.',
        });
      } catch (err) {
        checks.push({
          id: 'pwa_pos_snapshot',
          label: 'Stockage local IndexedDB POS',
          status: 'ERROR',
          detail: err instanceof Error ? err.message : 'IndexedDB POS inaccessible.',
        });
      }
    } else {
      indexedDbReady = typeof window !== 'undefined' && 'indexedDB' in window;
      checks.push({
        id: 'pwa_indexeddb',
        label: 'Stockage local navigateur (IndexedDB)',
        status: indexedDbReady ? 'OK' : 'WARN',
        detail: indexedDbReady
          ? 'Moteur IndexedDB prêt pour la mise en cache.'
          : 'IndexedDB indisponible dans ce contexte.',
      });
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const status = worstStatus(checks.map((c) => c.status));
    return {
      status,
      latencyMs,
      summary:
        mode === 'OWNER'
          ? failedQueueCount > 0
            ? `${failedQueueCount} opération(s) POS en échec`
            : pendingQueueCount > 0
              ? `${pendingQueueCount} opération(s) en attente de synchro`
              : snapshotUpdatedAt
                ? `Cache POS prêt (${snapshotItemsCount} articles)`
                : online
                  ? 'PWA en ligne'
                  : 'Mode hors-ligne actif'
          : swRegistered
            ? `PWA active (${cacheCount} caches)`
            : 'Navigateur prêt',
      metrics: {
        online,
        swSupported,
        swRegistered,
        swState,
        cacheCount,
        indexedDbReady,
        snapshotUpdatedAt,
        snapshotItemsCount,
        pendingQueueCount,
        failedQueueCount,
        storageUsageMb,
        storageQuotaMb,
      },
      checks,
    };
  }, [mode, user?.restaurantId]);

  const runClientApiAndBrowserPrinterProbes = useCallback(async () => {
    const endpoints =
      mode === 'SUPERADMIN'
        ? [
            { id: 'api_health', label: 'Endpoint santé (/api/health)', path: '/api/health' },
            { id: 'api_auth', label: 'Session authentifiée (/api/auth/me)', path: '/api/auth/me' },
            {
              id: 'api_sa_obs',
              label: 'Observabilité plateforme (/api/superadmin/observability)',
              path: '/api/superadmin/observability',
            },
          ]
        : [
            { id: 'api_health', label: 'Endpoint santé (/api/health)', path: '/api/health' },
            { id: 'api_auth', label: 'Session authentifiée (/api/auth/me)', path: '/api/auth/me' },
            {
              id: 'api_settings',
              label: 'Configuration établissement (/api/restaurant/settings)',
              path: '/api/restaurant/settings',
            },
          ];

    const results = await Promise.all(
      endpoints.map(async (ep): Promise<DiagnosticCheckItem> => {
        const t0 = performance.now();
        try {
          await apiFetch<unknown>(ep.path);
          const ms = Math.max(1, Math.round(performance.now() - t0));
          return {
            id: ep.id,
            label: ep.label,
            status: ms > 1500 ? 'WARN' : 'OK',
            detail: `Réponse HTTP 200 vérifiée en ${ms} ms.`,
            latencyMs: ms,
          };
        } catch (err) {
          const ms = Math.max(1, Math.round(performance.now() - t0));
          return {
            id: ep.id,
            label: ep.label,
            status: 'ERROR',
            detail: err instanceof Error ? err.message : 'Erreur d’appel API.',
            latencyMs: ms,
          };
        }
      }),
    );

    results.push({
      id: 'api_ws_browser',
      label: 'Canal WebSocket navigateur en direct',
      status: wsConnectedRef.current ? 'OK' : 'WARN',
      detail: wsConnectedRef.current
        ? `Connecté en temps réel sur la room ${wsRoom || 'active'}.`
        : 'Connexion WebSocket en cours d’établissement ou en mode secours polling.',
    });

    const webSerialAvailable = supportsWebSerial();
    const browserPrintReady = typeof window !== 'undefined' && typeof window.print === 'function';
    const printerChecks: DiagnosticCheckItem[] = [
      {
        id: 'printer_browser_dialog',
        label: 'Impression navigateur (window.print)',
        status: browserPrintReady ? 'OK' : 'WARN',
        detail: browserPrintReady
          ? 'API d’impression navigateur disponible.'
          : 'Dialogue d’impression navigateur indisponible.',
      },
      {
        id: 'printer_webserial',
        label: 'Interface USB directe (WebSerial)',
        status: webSerialAvailable ? 'OK' : 'WARN',
        detail: webSerialAvailable
          ? 'Navigateur compatible WebSerial (imprimantes thermiques USB directes).'
          : 'WebSerial non pris en charge par ce navigateur (utilisez Chrome/Edge ou le mode Navigateur / Réseau).',
      },
    ];

    setApiProbes(results);
    setPrinterBrowserChecks(printerChecks);
  }, [mode, wsRoom]);

  const runFullDiagnostic = useCallback(async () => {
    setRunningAll(true);
    setError(null);
    const endpoint =
      mode === 'SUPERADMIN'
        ? '/api/superadmin/diagnostic/run'
        : '/api/restaurant/diagnostic/run';

    try {
      const [srv, off] = await Promise.all([
        apiFetch<ServerDiagnosticReport>(endpoint, {
          method: 'POST',
          body: JSON.stringify({ probeNetwork: true }),
        }),
        runClientOfflineProbe(),
        runClientApiAndBrowserPrinterProbes(),
      ]);
      setServerReport(srv);
      setOfflineReport(off);
      setLastRunAt(new Date().toISOString());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible d’exécuter le diagnostic complet.',
      );
    } finally {
      setRunningAll(false);
    }
  }, [mode, runClientApiAndBrowserPrinterProbes, runClientOfflineProbe]);

  useEffect(() => {
    void runFullDiagnostic();
  }, [runFullDiagnostic]);

  const runIntegrityTests = useCallback(async () => {
    setRunningIntegrity(true);
    setIntegrityError(null);
    const endpoint =
      mode === 'SUPERADMIN'
        ? '/api/superadmin/diagnostic/integrity-tests'
        : '/api/restaurant/diagnostic/integrity-tests';
    try {
      const report = await apiFetch<IntegritySuiteReport>(endpoint, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setIntegrityReport(report);
      if (report.overallStatus === 'PASS') {
        notify(
          `Tests d'intégrité validés (${report.summary.passedAssertions}/${report.summary.totalAssertions} contrôles).`,
          'success',
        );
      } else {
        notify(
          `${report.summary.failedAssertions} contrôle(s) d'intégrité en échec.`,
          'error',
        );
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Impossible d'exécuter les tests d'intégrité.";
      setIntegrityError(message);
      notify(message, 'error');
    } finally {
      setRunningIntegrity(false);
    }
  }, [mode, notify]);

  const handleRefreshSw = async () => {
    if (!('serviceWorker' in navigator)) {
      notify('Service Worker non supporté sur ce navigateur.', 'error');
      return;
    }
    setRunningOfflineAction(true);
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update()));
      const updatedOffline = await runClientOfflineProbe();
      setOfflineReport(updatedOffline);
      notify(
        regs.length > 0
          ? 'Vérification et mise à jour du Service Worker effectuées.'
          : 'Aucun Service Worker actif détecté dans cette session.',
        'success',
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Échec actualisation Service Worker.',
        'error',
      );
    } finally {
      setRunningOfflineAction(false);
    }
  };

  const handleSyncOfflineQueue = async () => {
    if (!user?.restaurantId) return;
    setRunningOfflineAction(true);
    try {
      const result = await syncOfflinePosQueue(user.restaurantId, {
        includeFailed: true,
      });
      const updatedOffline = await runClientOfflineProbe();
      setOfflineReport(updatedOffline);
      if (result.abortedOffline) {
        notify('Terminal hors ligne : synchronisation reportée.', 'error');
      } else if (result.failedCount > 0) {
        notify(
          `${result.syncedCount} synchronisée(s), ${result.failedCount} encore en erreur.`,
          'error',
        );
      } else {
        notify(
          result.syncedCount > 0
            ? `${result.syncedCount} opération(s) locale(s) synchronisée(s) avec succès.`
            : 'Aucune opération locale en attente.',
          'success',
        );
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur synchronisation file POS.',
        'error',
      );
    } finally {
      setRunningOfflineAction(false);
    }
  };

  const handleRefreshPosCache = async () => {
    if (!user?.restaurantId) return;
    setRunningOfflineAction(true);
    try {
      const [menuRes, tablesRes, ordersRes] = await Promise.all([
        apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>('/api/restaurant/menu'),
        apiFetch<{ tables: DiningTable[] }>('/api/restaurant/tables'),
        apiFetch<{ orders: Order[] }>('/api/restaurant/orders'),
      ]);
      await savePosSnapshot({
        restaurantId: user.restaurantId,
        categories: menuRes.categories || [],
        items: menuRes.items || [],
        tables: tablesRes.tables || [],
        openOrders: (ordersRes.orders || []).filter(
          (o) => !['PAID', 'CANCELLED'].includes(o.status),
        ),
        updatedAt: new Date().toISOString(),
      });
      const updatedOffline = await runClientOfflineProbe();
      setOfflineReport(updatedOffline);
      notify('Cache hors-ligne POS actualisé avec succès.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible d’actualiser le cache POS.',
        'error',
      );
    } finally {
      setRunningOfflineAction(false);
    }
  };

  const handleTestThermalPrint = async () => {
    setPrintingTest(true);
    try {
      const res = await executeThermalPrint({
        kind: 'RECEIPT',
        orderNumber: 'DIAG-TEST',
        customerName: 'Test Diagnostic Resto’MAX',
        totalXof: 0,
        items: [{ name: 'Impression test diagnostic', quantity: 1, lineTotalXof: 0 }],
      });
      notify(
        res.dispatchedVia === 'NETWORK'
          ? 'Ticket de test envoyé à l’imprimante thermique réseau.'
          : res.dispatchedVia === 'WEB_SERIAL'
            ? 'Ticket de test envoyé via port série USB.'
            : 'Aperçu d’impression navigateur déclenché.',
        'success',
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Échec du test d’impression.',
        'error',
      );
    } finally {
      setPrintingTest(false);
    }
  };

  const subsystems = useMemo<UnifiedSubsystemCard[]>(() => {
    if (!serverReport && !offlineReport) return [];
    const list: UnifiedSubsystemCard[] = [];

    if (serverReport) {
      const db = serverReport.subsystems.database;
      list.push({
        key: 'database',
        title: t('diagnostic.sections.database'),
        subtitle: t('diagnostic.subtitles.database'),
        status: db.status,
        latencyMs: db.latencyMs,
        summary: db.summary,
        checks: db.checks,
        metricsList: [
          { label: 'Moteur', value: String(db.metrics.engine || '—').toUpperCase() },
          { label: 'Latence SQL', value: `${formatMetricValue(db.metrics.latencyMs)} ms` },
          { label: 'Migrations', value: formatMetricValue(db.metrics.migrationsCount) },
          {
            label: 'Chaîne audit HMAC',
            value: db.metrics.auditValid ? 'Intègre' : 'Rupture détectée',
          },
        ],
      });
    }

    if (offlineReport) {
      list.push({
        key: 'offlinePwa',
        title: t('diagnostic.sections.offlinePwa'),
        subtitle: t('diagnostic.subtitles.offlinePwa'),
        status: offlineReport.status,
        latencyMs: offlineReport.latencyMs,
        summary: offlineReport.summary,
        checks: offlineReport.checks,
        metricsList: [
          { label: 'Réseau terminal', value: offlineReport.metrics.online ? 'En ligne' : 'Hors ligne' },
          { label: 'Service Worker', value: offlineReport.metrics.swState },
          { label: 'Caches PWA', value: String(offlineReport.metrics.cacheCount) },
          {
            label: 'Stockage utilisé',
            value:
              offlineReport.metrics.storageUsageMb !== null
                ? `${offlineReport.metrics.storageUsageMb} Mo`
                : '—',
          },
        ],
      });
    }

    if (serverReport) {
      const pay = serverReport.subsystems.paymentGateway;
      list.push({
        key: 'paymentGateway',
        title: t('diagnostic.sections.paymentGateway'),
        subtitle: t('diagnostic.subtitles.paymentGateway'),
        status: pay.status,
        latencyMs: pay.latencyMs,
        summary: pay.summary,
        checks: pay.checks,
        metricsList: [
          { label: 'Fournisseur', value: formatMetricValue(pay.metrics.provider) },
          { label: 'Mode actif', value: formatMetricValue(pay.metrics.mode) },
          { label: 'Clé secrète', value: pay.metrics.hasSecretKey ? 'Configurée' : 'Absente' },
          { label: 'Webhook HMAC', value: pay.metrics.hasWebhookSecret ? 'Configuré' : 'Absent' },
        ],
      });

      const prn = serverReport.subsystems.printers;
      const mergedPrinterChecks = [...prn.checks, ...printerBrowserChecks];
      list.push({
        key: 'printers',
        title: t('diagnostic.sections.printers'),
        subtitle: t('diagnostic.subtitles.printers'),
        status: worstStatus(mergedPrinterChecks.map((c) => c.status)),
        latencyMs: prn.latencyMs,
        summary: prn.summary,
        checks: mergedPrinterChecks,
        metricsList:
          mode === 'OWNER'
            ? [
                { label: 'Mode actif', value: formatMetricValue(prn.metrics.connectionType) },
                { label: 'Format papier', value: formatMetricValue(prn.metrics.paperWidth) },
                { label: 'Hôte TCP', value: formatMetricValue(prn.metrics.printerHost) },
                { label: 'WebSerial USB', value: supportsWebSerial() ? 'Supporté' : 'Non supporté' },
              ]
            : [
                { label: 'Navigateur', value: `${formatMetricValue(prn.metrics.browserVenues)} site(s)` },
                { label: 'Réseau ESC/POS', value: `${formatMetricValue(prn.metrics.networkEscposVenues)} site(s)` },
                { label: 'USB WebSerial', value: `${formatMetricValue(prn.metrics.webSerialVenues)} site(s)` },
                { label: 'WebSerial poste', value: supportsWebSerial() ? 'Supporté' : 'Non supporté' },
              ],
      });

      const api = serverReport.subsystems.apiAndRealtime;
      const mergedApiChecks = [...api.checks, ...apiProbes];
      list.push({
        key: 'apiAndRealtime',
        title: t('diagnostic.sections.apiAndRealtime'),
        subtitle: t('diagnostic.subtitles.apiAndRealtime'),
        status: worstStatus(mergedApiChecks.map((c) => c.status)),
        latencyMs: api.latencyMs,
        summary: api.summary,
        checks: mergedApiChecks,
        metricsList: [
          { label: 'Broker Temps Réel', value: formatMetricValue(api.metrics.brokerBackend) },
          { label: 'WebSocket local', value: wsConnected ? 'Connecté' : 'Reconnexion' },
          { label: 'Clients WS actifs', value: formatMetricValue(api.metrics.connectedWsClients) },
          {
            label: mode === 'SUPERADMIN' ? 'Dernier Cron' : 'File E-mails',
            value:
              mode === 'SUPERADMIN'
                ? formatMetricValue(api.metrics.lastCronStatus)
                : `${formatMetricValue(api.metrics.pendingEmails)} en attente`,
          },
        ],
      });
    }

    return list;
  }, [apiProbes, mode, offlineReport, printerBrowserChecks, serverReport, t, wsConnected]);

  const counts = useMemo(() => {
    const ok = subsystems.filter((s) => s.status === 'OK').length;
    const warn = subsystems.filter((s) => s.status === 'WARN').length;
    const errorCount = subsystems.filter((s) => s.status === 'ERROR').length;
    return {
      total: subsystems.length,
      ok,
      warn,
      error: errorCount,
      overall: worstStatus(subsystems.map((s) => s.status)),
    };
  }, [subsystems]);

  const visibleSubsystems = useMemo(() => {
    if (filter === 'ALL') return subsystems;
    return subsystems.filter((s) => s.status === filter);
  }, [filter, subsystems]);

  const handleExportReport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      mode,
      serverReport,
      offlineReport,
      integrityReport,
      apiProbes,
      printerBrowserChecks,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagnostic-restomax-${mode.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    notify('Rapport de diagnostic exporté en JSON.', 'success');
  };

  const getSectionIcon = (key: UnifiedSubsystemCard['key']) => {
    switch (key) {
      case 'database':
        return Database;
      case 'offlinePwa':
        return offlineReport?.metrics.online ? Wifi : WifiOff;
      case 'paymentGateway':
        return CreditCard;
      case 'printers':
        return Printer;
      case 'apiAndRealtime':
      default:
        return Server;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-bold text-[var(--rm-ink)]">
                {t('diagnostic.heroTitle')}
              </h2>
              {subsystems.length > 0 && <StatusLabel status={counts.overall} />}
            </div>
            <p className="text-xs text-[var(--rm-ink-muted)] leading-relaxed">
              {mode === 'SUPERADMIN'
                ? t('diagnostic.heroSubtitleAdmin')
                : t('diagnostic.heroSubtitleOwner')}
            </p>
            {lastRunAt && (
              <p className="text-[11px] font-mono tabular-nums text-[var(--rm-ink-muted)]">
                {t('diagnostic.lastRun', {
                  date: formatDateTimeFr(lastRunAt),
                  duration: serverReport?.durationMs ?? 0,
                })}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportReport}
              disabled={runningAll || subsystems.length === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('diagnostic.exportBtn')}</span>
            </button>
            <button
              type="button"
              data-testid="run-integrity-tests-btn"
              onClick={() => void runIntegrityTests()}
              disabled={runningIntegrity || runningAll}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#182333] hover:bg-[#0F172A] dark:bg-[#1E293B] dark:hover:bg-[#334155] text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {runningIntegrity ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>
                {runningIntegrity
                  ? t('diagnostic.integrityRunningBtn')
                  : t('diagnostic.integrityBtn')}
              </span>
            </button>
            <button
              type="button"
              data-testid="run-full-diagnostic-btn"
              onClick={() => void runFullDiagnostic()}
              disabled={runningAll}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#EA7327] text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {runningAll ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>
                {runningAll ? t('diagnostic.runningBtn') : t('diagnostic.runAllBtn')}
              </span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        {subsystems.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[var(--rm-border)] grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--rm-ink-muted)]">
                {t('diagnostic.kpiModules')}
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[var(--rm-ink)]">
                {counts.total}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--rm-ink-muted)]">
                {t('diagnostic.statusOk')}
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#0F766E] dark:text-[#14B8A6]">
                {counts.ok}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--rm-ink-muted)]">
                {t('diagnostic.statusWarn')}
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#B45309] dark:text-[#E5A32A]">
                {counts.warn}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--rm-ink-muted)]">
                {t('diagnostic.statusError')}
              </p>
              <p className="mt-1 text-xl font-bold font-mono tabular-nums text-[#B91C1C] dark:text-[#F87171]">
                {counts.error}
              </p>
            </div>
          </div>
        )}
      </div>

      {error && <LoadErrorBanner message={error} onRetry={runFullDiagnostic} />}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filtrer par état de diagnostic"
          className="inline-flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: 'ALL', label: t('diagnostic.filterAll'), count: counts.total },
              { id: 'OK', label: t('diagnostic.statusOk'), count: counts.ok },
              { id: 'WARN', label: t('diagnostic.statusWarn'), count: counts.warn },
              { id: 'ERROR', label: t('diagnostic.statusError'), count: counts.error },
            ] as Array<{ id: StatusFilter; label: string; count: number }>
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#182333] text-white border-[#182333] dark:bg-[#FF8738] dark:border-[#FF8738]'
                    : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading skeleton on first pass */}
      {runningAll && subsystems.length === 0 && (
        <div className="space-y-4">
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 animate-pulse space-y-3"
            >
              <div className="h-4 w-48 rounded bg-[var(--rm-surface-muted)]" />
              <div className="h-3 w-72 rounded bg-[var(--rm-surface-muted)]" />
              <div className="h-16 w-full rounded bg-[var(--rm-surface-muted)]" />
            </div>
          ))}
        </div>
      )}

      {/* Diagnostic panels */}
      {!runningAll && visibleSubsystems.length === 0 && subsystems.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-8 text-center space-y-2">
          <Activity className="w-6 h-6 mx-auto text-[var(--rm-ink-muted)]" />
          <p className="text-sm font-semibold text-[var(--rm-ink)]">
            {t('diagnostic.emptyFilter')}
          </p>
        </div>
      )}

      <div className="space-y-4">
        {visibleSubsystems.map((sub) => {
          const Icon = getSectionIcon(sub.key);
          return (
            <section
              key={sub.key}
              data-testid={`diagnostic-section-${sub.key}`}
              className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden"
            >
              {/* Subsystem header */}
              <div className="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[var(--rm-border)]">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-[#FF8738]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                        {sub.title}
                      </h3>
                      <StatusLabel status={sub.status} />
                      <span className="text-[11px] font-mono tabular-nums text-[var(--rm-ink-muted)]">
                        {sub.latencyMs} ms
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--rm-ink-muted)]">
                      {sub.subtitle} — <span className="text-[var(--rm-ink)] font-medium">{sub.summary}</span>
                    </p>
                  </div>
                </div>

                {/* Contextual interactive actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {sub.key === 'offlinePwa' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRefreshSw()}
                        disabled={runningOfflineAction}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t('diagnostic.actions.refreshSw')}</span>
                      </button>
                      {mode === 'OWNER' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleRefreshPosCache()}
                            disabled={runningOfflineAction}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <Database className="w-3.5 h-3.5" />
                            <span>{t('diagnostic.actions.refreshPosCache')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSyncOfflineQueue()}
                            disabled={runningOfflineAction}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <UploadCloud className="w-3.5 h-3.5" />
                            <span>{t('diagnostic.actions.syncQueue')}</span>
                          </button>
                        </>
                      )}
                    </>
                  )}
                  {sub.key === 'printers' && mode === 'OWNER' && (
                    <button
                      type="button"
                      onClick={() => void handleTestThermalPrint()}
                      disabled={printingTest}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {printingTest ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Printer className="w-3.5 h-3.5" />
                      )}
                      <span>{t('diagnostic.actions.testPrint')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Technical metrics row (flat, single-elevation) */}
              <div className="px-5 py-3 bg-[var(--rm-surface-soft)] border-b border-[var(--rm-border)] grid grid-cols-2 sm:grid-cols-4 gap-4">
                {sub.metricsList.map((m) => (
                  <div key={m.label} className="min-w-0">
                    <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                      {m.label}
                    </p>
                    <p className="text-xs font-semibold font-mono tabular-nums text-[var(--rm-ink)] truncate">
                      {m.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Checks list */}
              <ul className="divide-y divide-[var(--rm-border)]">
                {sub.checks.map((chk) => (
                  <li
                    key={chk.id}
                    className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-[var(--rm-ink)]">{chk.label}</p>
                      <p className="text-[var(--rm-ink-muted)] leading-relaxed">
                        {chk.detail}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {chk.latencyMs !== undefined && (
                        <span className="font-mono tabular-nums text-[11px] text-[var(--rm-ink-muted)]">
                          {chk.latencyMs} ms
                        </span>
                      )}
                      <StatusLabel status={chk.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {/* End-to-end Functional Integrity Simulation Suite */}
      <section
        data-testid="diagnostic-integrity-suite"
        className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden"
      >
        <div className="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[var(--rm-border)]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-[#0F766E] dark:text-[#14B8A6]" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                  {t('diagnostic.integritySuite.title')}
                </h3>
                {integrityReport && (
                  <StatusLabel
                    status={integrityReport.overallStatus === 'PASS' ? 'OK' : 'ERROR'}
                  />
                )}
              </div>
              <p className="text-xs text-[var(--rm-ink-muted)] leading-relaxed">
                {t('diagnostic.integritySuite.subtitle')}
              </p>
              {integrityReport && (
                <p className="text-[11px] font-mono tabular-nums text-[var(--rm-ink-muted)]">
                  {t('diagnostic.integritySuite.metaLine', {
                    passed: integrityReport.summary.passedAssertions,
                    total: integrityReport.summary.totalAssertions,
                    duration: integrityReport.durationMs,
                    restaurant: integrityReport.restaurantName,
                  })}{' '}
                  · {t('diagnostic.integritySuite.rollbackNote')}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void runIntegrityTests()}
            disabled={runningIntegrity}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {runningIntegrity ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#14B8A6]" />
            )}
            <span>
              {runningIntegrity
                ? t('diagnostic.integrityRunningBtn')
                : t('diagnostic.integrityBtn')}
            </span>
          </button>
        </div>

        {integrityError && (
          <div className="p-5 border-b border-[var(--rm-border)]">
            <LoadErrorBanner message={integrityError} onRetry={runIntegrityTests} />
          </div>
        )}

        {runningIntegrity && !integrityReport && (
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="space-y-2 py-2">
                <div className="h-4 w-40 rounded bg-[var(--rm-surface-muted)]" />
                <div className="h-3 w-full rounded bg-[var(--rm-surface-muted)]" />
                <div className="h-3 w-3/4 rounded bg-[var(--rm-surface-muted)]" />
              </div>
            ))}
          </div>
        )}

        {!runningIntegrity && !integrityReport && !integrityError && (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs font-semibold text-[var(--rm-ink)]">
              {t('diagnostic.integritySuite.emptyTitle')}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)] max-w-2xl mx-auto leading-relaxed">
              {t('diagnostic.integritySuite.emptyDetail')}
            </p>
          </div>
        )}

        {integrityReport && (
          <>
            <div className="px-5 py-3 bg-[var(--rm-surface-soft)] border-b border-[var(--rm-border)] grid grid-cols-2 sm:grid-cols-4 gap-4">
              {integrityReport.modules.map((mod) => (
                <div key={mod.id} className="min-w-0">
                  <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                    {mod.name}
                  </p>
                  <div className="mt-0.5 flex items-center gap-2 text-xs font-mono tabular-nums">
                    <span
                      className={
                        mod.status === 'PASS'
                          ? 'font-bold text-[#0F766E] dark:text-[#14B8A6]'
                          : 'font-bold text-[#B91C1C] dark:text-[#F87171]'
                      }
                    >
                      {mod.status === 'PASS'
                        ? t('diagnostic.integritySuite.passLabel')
                        : t('diagnostic.integritySuite.failLabel')}
                    </span>
                    <span className="text-[var(--rm-ink-muted)]">·</span>
                    <span className="font-semibold text-[var(--rm-ink)]">
                      {mod.passed}/{mod.total}
                    </span>
                    <span className="text-[var(--rm-ink-muted)]">·</span>
                    <span className="text-[var(--rm-ink-muted)]">{mod.durationMs} ms</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="divide-y divide-[var(--rm-border)]">
              {integrityReport.modules.map((mod) => (
                <div key={mod.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <h4 className="text-xs font-bold text-[var(--rm-ink)]">
                        {mod.name}
                      </h4>
                      <StatusLabel status={mod.status === 'PASS' ? 'OK' : 'ERROR'} />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--rm-ink-muted)]">
                      {mod.summary} · {mod.durationMs} ms
                    </span>
                  </div>

                  <ul className="divide-y divide-[var(--rm-border)] border-t border-[var(--rm-border)]">
                    {mod.assertions.map((assertion) => (
                      <li
                        key={assertion.id}
                        className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-semibold text-[var(--rm-ink)]">
                            {assertion.label}
                          </p>
                          <p className="text-[var(--rm-ink-muted)] leading-relaxed">
                            {assertion.detail}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono tabular-nums text-[11px] text-[var(--rm-ink-muted)]">
                            {assertion.durationMs} ms
                          </span>
                          <StatusLabel
                            status={assertion.status === 'PASS' ? 'OK' : 'ERROR'}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
