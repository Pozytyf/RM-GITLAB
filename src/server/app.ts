import express from 'express';
import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import { publicRouter } from './routes/public.ts';
import { authRouter } from './routes/auth.ts';
import { restaurantRouter } from './routes/restaurant.ts';
import { superAdminRouter } from './routes/superadmin.ts';
import { resolveSafeBaseUrl } from './controllers/authController.ts';
import { ensureCsrfCookie } from './auth.ts';
import { evaluateTrustedOrigin } from './origin.ts';
import { logStructured } from './logger.ts';
import { recordHttpMetric } from './services/observabilityService.ts';
import { runScheduledJobs, verifyCronAuthorization } from './services/cronService.ts';

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveSeoBaseUrl(req: express.Request): string {
  try {
    return resolveSafeBaseUrl(req);
  } catch {
    return 'https://restomax.ci';
  }
}

export function createExpressApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const rawRequestId = req.get('x-request-id')?.trim() || '';
    const requestId = /^[a-zA-Z0-9._-]{1,64}$/.test(rawRequestId)
      ? rawRequestId
      : crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), usb=(), payment=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const cspDirectives = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      ...(req.path.startsWith('/api') || process.env.NODE_ENV === 'production'
        ? ["frame-ancestors 'none'"]
        : []),
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://maps.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: wss:",
      "worker-src 'self' blob:",
    ];
    res.setHeader('Content-Security-Policy', cspDirectives.join('; '));
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    const startedAt = Date.now();
    const requestPath = (req.originalUrl || req.path).split('?')[0];
    res.on('finish', () => {
      if (!requestPath.startsWith('/api')) return;
      const durationMs = Date.now() - startedAt;
      recordHttpMetric({
        method: req.method,
        path: requestPath,
        statusCode: res.statusCode,
        durationMs,
      });
      if (res.statusCode >= 500) {
        logStructured('error', 'http.request_failed', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      } else if (durationMs >= 1000) {
        logStructured('warn', 'http.request_slow', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      } else {
        logStructured('info', 'http.request', {
          requestId,
          method: req.method,
          path: requestPath,
          statusCode: res.statusCode,
          durationMs,
        });
      }
    });
    next();
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString('utf8');
      },
    }),
  );
  app.use(cookieParser());

  const csrfExemptStatelessAuthPaths = new Set([
    '/api/auth/login',
    '/api/auth/register-restaurant',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/verify-email',
    '/api/auth/staff-invite/activate',
    '/api/auth/owner-activation/activate',
    '/api/auth/superadmin-activation/bootstrap',
    '/api/auth/superadmin-activation/activate-token',
  ]);

  app.use((req, res, next) => {
    const mutating =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';
    const hasCookieAuth = Boolean(req.cookies?.restomax_token);
    const hasBearer =
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ');
    const csrfCookie =
      typeof req.cookies?.restomax_csrf === 'string'
        ? req.cookies.restomax_csrf.trim()
        : '';

    if (hasCookieAuth && csrfCookie.length < 32) {
      ensureCsrfCookie(req, res);
    }

    const normalizedPath = req.path.replace(/\/+$/, '') || '/';
    if (
      mutating &&
      hasCookieAuth &&
      !hasBearer &&
      !csrfExemptStatelessAuthPaths.has(normalizedPath)
    ) {
      const originCheck = evaluateTrustedOrigin(req.get('origin'), req);
      if (originCheck.ok === false) {
        const reason = 'reason' in originCheck ? originCheck.reason : 'untrusted';
        const errorMsg =
          reason === 'missing'
            ? 'Origine requise pour cette opération.'
            : reason === 'invalid'
              ? 'Origine invalide.'
              : 'Origine de requête non autorisée.';
        res.status(403).json({ error: errorMsg });
        return;
      }

      const csrfHeader = String(req.get('x-csrf-token') || '').trim();
      const cookieBuf = Buffer.from(csrfCookie, 'utf8');
      const headerBuf = Buffer.from(csrfHeader, 'utf8');
      const csrfValid =
        csrfCookie.length >= 32 &&
        cookieBuf.length === headerBuf.length &&
        crypto.timingSafeEqual(cookieBuf, headerBuf);

      if (!csrfValid) {
        res.status(403).json({ error: 'Jeton CSRF invalide ou manquant.' });
        return;
      }
    }
    next();
  });

  // Public liveness endpoint: keep infrastructure topology and diagnostics private.
  app.get('/api/health', async (_req, res) => {
    const { verifyDatabaseReady } = await import('./knex.ts');
    try {
      const dbHealth = await verifyDatabaseReady();
      if (!dbHealth.connected) {
        res.status(503).json({ status: 'error', service: 'restomax' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ status: 'ok', service: 'restomax' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur base de données';
      console.error('[Healthcheck] Base de données indisponible:', message);
      res.status(503).json({ status: 'error', service: 'restomax' });
    }
  });

  const handleCronRun = async (req: express.Request, res: express.Response) => {
    const auth = verifyCronAuthorization(
      req.headers.authorization,
      req.get('x-cron-secret'),
    );
    if ('error' in auth) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const forceRetryDue = req.query.force === 'true' || req.body?.forceRetryDue === true;
      const result = await runScheduledJobs('HTTP', { forceRetryDue });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur exécution cron.';
      res.status(500).json({ error: message });
    }
  };
  app.get('/api/cron/run', handleCronRun);
  app.post('/api/cron/run', handleCronRun);

  // SEO endpoints: robots.txt & dynamic sitemap.xml
  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolveSeoBaseUrl(req).replace(/[\r\n]/g, '');
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /app',
        'Disallow: /superadmin',
        'Disallow: /api',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n'),
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = escapeXmlText(resolveSeoBaseUrl(req));
    const urls = [
      '/',
      '/fonctionnalites',
      '/tarifs',
      '/demonstration',
      '/a-propos',
      '/contact',
      '/faq',
      '/mentions-legales',
      '/confidentialite',
      '/cgu',
      '/cgv',
      '/cookies',
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${baseUrl}${u}</loc>
    <changefreq>weekly</changefreq>
  </url>`,
  )
  .join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  });

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/restaurant', restaurantRouter);
  app.use('/api/superadmin', superAdminRouter);

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (res.headersSent) return;
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const message =
        statusCode < 500 && err instanceof Error
          ? err.message
          : 'Erreur interne du serveur.';
      if (statusCode >= 500) {
        logStructured('error', 'http.unhandled_exception', {
          method: req.method,
          path: req.path,
          statusCode,
          error: err,
        });
      }
      res.status(statusCode).json({ error: message });
    },
  );

  return app;
}
