import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { createExpressApp } from './src/server/app.ts';
import { assertJwtConfig } from './src/server/auth.ts';
import { assertEncryptionConfig } from './src/server/secrets.ts';
import { closeDatabase, initDatabase } from './src/server/db.ts';
import { authService } from './src/server/services/authService.ts';
import {
  closeClusterPubSub,
  initClusterPubSub,
  setupWebSocketServer,
} from './src/server/ws.ts';
import { runScheduledJobs } from './src/server/services/cronService.ts';
import {
  startEmailQueueWorker,
  stopEmailQueueWorker,
} from './src/server/services/emailQueueService.ts';

function resolveCliArg(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${name}=`;
  const eqArg = process.argv.find((arg) => arg.startsWith(prefix));
  return eqArg ? eqArg.slice(prefix.length) : undefined;
}

function resolveListenPort(): number {
  const cliPort = resolveCliArg('--port');
  if (cliPort && Number.isFinite(Number(cliPort)) && Number(cliPort) > 0) {
    return Number(cliPort);
  }
  const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
  const nginxPort = process.env.NGINX_PORT
    ? Number(process.env.NGINX_PORT)
    : undefined;
  const defaultAppPort = process.env.DEFAULT_APP_PORT
    ? Number(process.env.DEFAULT_APP_PORT)
    : 3000;

  if (envPort && nginxPort && envPort === nginxPort) {
    return defaultAppPort;
  }
  return envPort || defaultAppPort || 3000;
}

async function startServer() {
  const port = resolveListenPort();
  const host = resolveCliArg('--host') || process.env.HOST || '0.0.0.0';
  const isProd = process.env.NODE_ENV === 'production';

  // Fail-fast : impossible de démarrer le serveur si la sécurité JWT, chiffrement ou base est invalide
  assertJwtConfig();
  assertEncryptionConfig();
  if (isProd && !process.env.CRON_SECRET?.trim()) {
    console.warn(
      '[Startup] CRON_SECRET absent en production : /api/cron/run restera verrouillé (HTTP 503).',
    );
  }
  await initDatabase();
  const deploySuperAdmin = await authService.ensureFirstSuperAdminAtDeploy();
  if (deploySuperAdmin.status === 'CREATED') {
    console.log(
      `[Startup] Premier Super-Administrateur créé automatiquement au déploiement (${deploySuperAdmin.email}).`,
    );
    if (process.env.SUPERADMIN_INIT_PASSWORD) {
      console.log(
        '[Startup] Recommandation sécurité : retirez SUPERADMIN_INIT_PASSWORD des variables d’environnement après le premier déploiement.',
      );
    }
  } else if (deploySuperAdmin.status === 'SKIPPED_NOT_CONFIGURED') {
    console.warn(
      '[Startup] Aucun Super-Administrateur actif détecté. Définissez SUPERADMIN_INIT_EMAIL et SUPERADMIN_INIT_PASSWORD au déploiement ou initialisez le compte via /activer-premier-super-admin.',
    );
  }

  const app = createExpressApp();
  const httpServer = http.createServer(app);

  // Attach real-time WebSocket server & shared cluster broker (Redis priority, PG LISTEN/NOTIFY fallback)
  const wss = setupWebSocketServer(httpServer);
  await initClusterPubSub();
  await startEmailQueueWorker();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  let cronTimer: ReturnType<typeof setInterval> | null = null;
  if (process.env.ENABLE_BACKGROUND_CRON === 'true') {
    const rawIntervalMs = Number(process.env.CRON_INTERVAL_MS || 5 * 60_000);
    const intervalMs = Number.isFinite(rawIntervalMs)
      ? Math.max(60_000, rawIntervalMs)
      : 5 * 60_000;
    cronTimer = setInterval(() => {
      void runScheduledJobs('INTERVAL').catch((err) => {
        console.error('[Cron] Maintenance interval failed:', err);
      });
    }, intervalMs);
    cronTimer.unref();
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Signal ${signal} reçu, fermeture propre en cours...`);
    if (cronTimer) {
      clearInterval(cronTimer);
      cronTimer = null;
    }
    try {
      stopEmailQueueWorker();

      // Stop accepting new HTTP requests and drain existing connections.
      const httpClosePromise = new Promise<void>((resolve) => {
        const forceCloseTimer = setTimeout(() => {
          httpServer.closeAllConnections?.();
          resolve();
        }, 10_000);
        httpServer.close(() => {
          clearTimeout(forceCloseTimer);
          resolve();
        });
      });
      httpServer.closeIdleConnections?.();

      // Give WebSocket clients time to close cleanly before terminating stragglers.
      const wsClosePromise = new Promise<void>((resolve) => {
        const forceCloseTimer = setTimeout(() => {
          for (const client of wss.clients) client.terminate();
          resolve();
        }, 5_000);
        wss.close(() => {
          clearTimeout(forceCloseTimer);
          resolve();
        });
        for (const client of wss.clients) {
          client.close(1001, 'Server shutting down');
        }
      });

      await Promise.all([httpClosePromise, wsClosePromise]);
      await closeClusterPubSub();
      await closeDatabase();
      process.exitCode = 0;
    } catch (err) {
      console.error('[Server] Erreur lors de la fermeture propre:', err);
      process.exitCode = 1;
    }
  };

  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });

  httpServer.listen(port, host, () => {
    console.log(`Resto'MAX server listening on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Resto’MAX server:', err);
  process.exit(1);
});
