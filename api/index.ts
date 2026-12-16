import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createExpressApp } from '../src/server/app.ts';
import { assertJwtConfig } from '../src/server/auth.ts';
import { assertEncryptionConfig } from '../src/server/secrets.ts';
import { initDatabase } from '../src/server/db.ts';

let cachedApp: Express | null = null;
let readyPromise: Promise<Express> | null = null;

export async function getVercelExpressApp(): Promise<Express> {
  if (cachedApp) {
    return cachedApp;
  }
  if (!readyPromise) {
    readyPromise = (async () => {
      assertJwtConfig();
      assertEncryptionConfig();
      await initDatabase();
      const app = createExpressApp();
      cachedApp = app;
      return app;
    })().catch((err) => {
      readyPromise = null;
      cachedApp = null;
      throw err;
    });
  }
  return readyPromise;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    const app = await getVercelExpressApp();
    await new Promise<void>((resolve, reject) => {
      res.once('finish', () => resolve());
      res.once('close', () => resolve());
      app(req as never, res as never, (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });
  } catch (err) {
    console.error('[Vercel API] Initialization or request failure:', err);
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Service temporairement indisponible.',
        }),
      );
    }
  }
}
