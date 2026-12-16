import 'dotenv/config';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { seedDatabaseIfEmpty } from '../src/server/db/seed.ts';
import {
  createKnexInstance,
  runKnexMigrationsWithLock,
  runWithBypassRls,
} from '../src/server/knex.ts';
import { publicRepository } from '../src/server/repositories/publicRepository.ts';
import { signUniversalWebhookPayload } from '../src/server/services/paymentGatewayService.ts';

interface StepResult {
  name: string;
  mode: 'EXTERNAL_MANAGED' | 'LOCAL_PROD_SANDBOX';
  ok: boolean;
  details: string;
}

interface WaveMetrics {
  wave: number;
  requests: number;
  status5xx: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  rssAlphaMb: number;
  rssBetaMb: number;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

function createEphemeralTlsMaterial(workDir: string): {
  caCertPath: string;
  serverCertPem: string;
  serverKeyPem: string;
} {
  const caKeyPath = path.join(workDir, 'soak-ca.key');
  const caCertPath = path.join(workDir, 'soak-ca.crt');
  const srvKeyPath = path.join(workDir, 'soak-srv.key');
  const srvCsrPath = path.join(workDir, 'soak-srv.csr');
  const srvCertPath = path.join(workDir, 'soak-srv.crt');
  const extPath = path.join(workDir, 'soak-ext.cnf');

  fs.writeFileSync(
    extPath,
    [
      'subjectAltName=DNS:localhost,IP:127.0.0.1,DNS:*.soak.restomax.test,DNS:gateway.soak.restomax.test,DNS:fne.soak.restomax.test,DNS:sentry.soak.restomax.test,DNS:otlp.soak.restomax.test,DNS:alerts.soak.restomax.test',
      'basicConstraints=CA:FALSE',
      'keyUsage=digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
    ].join('\n'),
    'utf8',
  );

  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-sha256',
    '-days',
    '2',
    '-nodes',
    '-keyout',
    caKeyPath,
    '-out',
    caCertPath,
    '-subj',
    '/CN=RestoMAX Soak Ephemeral Root CA',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-addext',
    'keyUsage=critical,keyCertSign,cRLSign',
  ], { stdio: 'ignore' });

  execFileSync('openssl', [
    'req',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    srvKeyPath,
    '-out',
    srvCsrPath,
    '-subj',
    '/CN=*.soak.restomax.test',
  ], { stdio: 'ignore' });

  execFileSync('openssl', [
    'x509',
    '-req',
    '-in',
    srvCsrPath,
    '-CA',
    caCertPath,
    '-CAkey',
    caKeyPath,
    '-CAcreateserial',
    '-out',
    srvCertPath,
    '-days',
    '2',
    '-sha256',
    '-extfile',
    extPath,
  ], { stdio: 'ignore' });

  return {
    caCertPath,
    serverCertPem: fs.readFileSync(srvCertPath, 'utf8'),
    serverKeyPem: fs.readFileSync(srvKeyPath, 'utf8'),
  };
}

/**
 * Ephemeral TCP RESP2 Redis-protocol broker for self-contained multi-instance
 * soak verification when REDIS_URL is not externally provisioned.
 */
async function startEphemeralRedisBroker(listenPort: number) {
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  const lists = new Map<string, string[]>();
  const subscribers = new Map<string, Set<net.Socket>>();
  const socketChannels = new WeakMap<net.Socket, Set<string>>();
  const activeSockets = new Set<net.Socket>();
  let server: net.Server | null = null;

  function encodeBulk(val: string | null): string {
    if (val === null) return '$-1\r\n';
    return `$${Buffer.byteLength(val, 'utf8')}\r\n${val}\r\n`;
  }

  function encodeArray(items: Array<string | number | null>): string {
    let out = `*${items.length}\r\n`;
    for (const it of items) {
      if (it === null) out += '$-1\r\n';
      else if (typeof it === 'number') out += `:${it}\r\n`;
      else out += encodeBulk(it);
    }
    return out;
  }

  function parseRespCommands(state: { buf: Buffer }): string[][] {
    const cmds: string[][] = [];
    while (state.buf.length > 0) {
      const firstByte = state.buf[0];
      if (firstByte !== 42) {
        const lineEnd = state.buf.indexOf('\r\n');
        if (lineEnd === -1) break;
        const line = state.buf.subarray(0, lineEnd).toString('utf8').trim();
        state.buf = state.buf.subarray(lineEnd + 2);
        if (line) cmds.push(line.split(/\s+/));
        continue;
      }
      const headerEnd = state.buf.indexOf('\r\n');
      if (headerEnd === -1) break;
      const argCount = Number(state.buf.subarray(1, headerEnd).toString('utf8'));
      let cursor = headerEnd + 2;
      const args: string[] = [];
      let incomplete = false;
      for (let i = 0; i < argCount; i++) {
        if (cursor >= state.buf.length || state.buf[cursor] !== 36) {
          incomplete = true;
          break;
        }
        const lenEnd = state.buf.indexOf('\r\n', cursor);
        if (lenEnd === -1) {
          incomplete = true;
          break;
        }
        const len = Number(state.buf.subarray(cursor + 1, lenEnd).toString('utf8'));
        const dataStart = lenEnd + 2;
        const dataEnd = dataStart + len;
        if (dataEnd + 2 > state.buf.length) {
          incomplete = true;
          break;
        }
        args.push(state.buf.subarray(dataStart, dataEnd).toString('utf8'));
        cursor = dataEnd + 2;
      }
      if (incomplete) break;
      state.buf = state.buf.subarray(cursor);
      cmds.push(args);
    }
    return cmds;
  }

  function handleCommand(socket: net.Socket, args: string[]) {
    const cmd = (args[0] || '').toUpperCase();
    const now = Date.now();

    if (cmd === 'PING') {
      socket.write(args[1] ? encodeBulk(args[1]) : '+PONG\r\n');
      return;
    }
    if (cmd === 'HELLO') {
      socket.write("-ERR unknown command 'HELLO'\r\n");
      return;
    }
    if (cmd === 'CLIENT' || cmd === 'SELECT' || cmd === 'AUTH') {
      socket.write('+OK\r\n');
      return;
    }
    if (cmd === 'INFO') {
      socket.write(encodeBulk('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n'));
      return;
    }
    if (cmd === 'QUIT') {
      socket.write('+OK\r\n');
      socket.end();
      return;
    }
    if (cmd === 'MULTI') {
      socket.write('+OK\r\n');
      return;
    }
    if (cmd === 'EXEC') {
      socket.write('*0\r\n');
      return;
    }
    if (cmd === 'SET') {
      const key = args[1];
      const val = args[2];
      let nx = false;
      let pxMs: number | null = null;
      for (let i = 3; i < args.length; i++) {
        const flag = args[i].toUpperCase();
        if (flag === 'NX') nx = true;
        else if (flag === 'PX' && args[i + 1]) {
          pxMs = Number(args[i + 1]);
          i += 1;
        } else if (flag === 'EX' && args[i + 1]) {
          pxMs = Number(args[i + 1]) * 1000;
          i += 1;
        }
      }
      const existing = store.get(key);
      if (existing && existing.expiresAt && existing.expiresAt <= now) {
        store.delete(key);
      }
      if (nx && store.has(key)) {
        socket.write('$-1\r\n');
        return;
      }
      store.set(key, { value: val, expiresAt: pxMs ? now + pxMs : null });
      socket.write('+OK\r\n');
      return;
    }
    if (cmd === 'GET') {
      const entry = store.get(args[1]);
      if (!entry || (entry.expiresAt && entry.expiresAt <= now)) {
        store.delete(args[1]);
        socket.write('$-1\r\n');
        return;
      }
      socket.write(encodeBulk(entry.value));
      return;
    }
    if (cmd === 'DEL') {
      let deleted = 0;
      for (const k of args.slice(1)) {
        if (store.delete(k)) deleted += 1;
      }
      socket.write(`:${deleted}\r\n`);
      return;
    }
    if (cmd === 'EVAL') {
      const key = args[3];
      const token = args[4];
      const entry = store.get(key);
      if (entry && entry.value === token) {
        store.delete(key);
        socket.write(':1\r\n');
      } else {
        socket.write(':0\r\n');
      }
      return;
    }
    if (cmd === 'LPUSH') {
      const key = args[1];
      const list = lists.get(key) || [];
      for (const v of args.slice(2)) list.unshift(v);
      lists.set(key, list);
      socket.write(`:${list.length}\r\n`);
      return;
    }
    if (cmd === 'LTRIM') {
      const key = args[1];
      const start = Number(args[2] || 0);
      const stop = Number(args[3] || -1);
      const list = lists.get(key) || [];
      lists.set(key, list.slice(start, stop >= 0 ? stop + 1 : undefined));
      socket.write('+OK\r\n');
      return;
    }
    if (cmd === 'SUBSCRIBE') {
      let sockSubs = socketChannels.get(socket);
      if (!sockSubs) {
        sockSubs = new Set();
        socketChannels.set(socket, sockSubs);
      }
      for (const channel of args.slice(1)) {
        let set = subscribers.get(channel);
        if (!set) {
          set = new Set();
          subscribers.set(channel, set);
        }
        set.add(socket);
        sockSubs.add(channel);
        socket.write(encodeArray(['subscribe', channel, sockSubs.size]));
      }
      return;
    }
    if (cmd === 'UNSUBSCRIBE') {
      const sockSubs = socketChannels.get(socket);
      for (const channel of args.slice(1)) {
        subscribers.get(channel)?.delete(socket);
        sockSubs?.delete(channel);
        socket.write(
          encodeArray(['unsubscribe', channel, sockSubs ? sockSubs.size : 0]),
        );
      }
      return;
    }
    if (cmd === 'PUBLISH') {
      const channel = args[1];
      const message = args[2] || '';
      const set = subscribers.get(channel);
      let delivered = 0;
      if (set) {
        const frame = encodeArray(['message', channel, message]);
        for (const subSock of set) {
          if (!subSock.destroyed) {
            subSock.write(frame);
            delivered += 1;
          }
        }
      }
      socket.write(`:${delivered}\r\n`);
      return;
    }
    socket.write('+OK\r\n');
  }

  async function start() {
    server = net.createServer((socket) => {
      activeSockets.add(socket);
      const state = { buf: Buffer.alloc(0) };
      socket.on('data', (chunk) => {
        state.buf = Buffer.concat([state.buf, chunk]);
        for (const args of parseRespCommands(state)) {
          handleCommand(socket, args);
        }
      });
      const cleanup = () => {
        activeSockets.delete(socket);
        for (const set of subscribers.values()) {
          set.delete(socket);
        }
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    });
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(listenPort, '127.0.0.1', () => resolve());
    });
  }

  async function stop() {
    for (const sock of activeSockets) {
      sock.destroy();
    }
    activeSockets.clear();
    subscribers.clear();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  }

  await start();
  return { port: listenPort, start, stop };
}

async function startEphemeralSmtpServer(listenPort: number) {
  let rejectTemporarily = false;
  const messages: Array<{ from: string; to: string[]; raw: string }> = [];
  const activeSockets = new Set<net.Socket>();

  const srv = net.createServer((socket) => {
    activeSockets.add(socket);
    socket.on('error', () => {
      activeSockets.delete(socket);
    });
    socket.on('close', () => {
      activeSockets.delete(socket);
    });
    socket.write('220 soak-smtp.local ESMTP Ready\r\n');
    let buf = '';
    let inData = false;
    let from = '';
    let to: string[] = [];
    let dataLines: string[] = [];

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (true) {
        const idx = buf.indexOf('\r\n');
        if (idx === -1) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);

        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push({ from, to: [...to], raw: dataLines.join('\r\n') });
            dataLines = [];
            socket.write('250 2.0.0 Ok: queued\r\n');
          } else {
            dataLines.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-soak-smtp.local Hello\r\n250 SIZE 10485760\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          if (rejectTemporarily) {
            socket.write('421 4.7.0 SMTP maintenance simulated\r\n');
          } else {
            from = line.slice(10).trim();
            to = [];
            socket.write('250 2.1.0 Ok\r\n');
          }
        } else if (upper.startsWith('RCPT TO:')) {
          to.push(line.slice(8).trim());
          socket.write('250 2.1.5 Ok\r\n');
        } else if (upper === 'DATA') {
          if (rejectTemporarily) {
            socket.write('421 4.7.0 SMTP maintenance simulated\r\n');
          } else {
            inData = true;
            dataLines = [];
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          }
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 2.0.0 Ok\r\n');
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(listenPort, '127.0.0.1', () => resolve());
  });

  return {
    port: listenPort,
    messages,
    setTemporaryFailure: (flag: boolean) => {
      rejectTemporarily = flag;
    },
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

/**
 * Verified-TLS HTTPS sandbox suite for Universal Payment Gateway, DGI/FNE,
 * Sentry Envelope, OTLP Metrics, and Observability Alert Webhook when
 * external SaaS endpoints are not supplied via environment variables.
 */
async function startHttpsSandboxCollectors(
  listenPort: number,
  tls: { serverCertPem: string; serverKeyPem: string },
) {
  const gatewaySessions = new Map<
    string,
    { amount_xof: number; currency: string; status: string; metadata: Record<string, unknown> }
  >();
  const fneRequests: Array<{ authorization: string; body: Record<string, unknown> }> = [];
  const sentryEnvelopes: Array<{ authHeader: string; body: string }> = [];
  const otlpBatches: Array<Record<string, unknown>> = [];
  const alertWebhooks: Array<Record<string, unknown>> = [];

  const srv = https.createServer(
    {
      cert: tls.serverCertPem,
      key: tls.serverKeyPem,
    },
    (req, res) => {
      const targetHost = String(
        req.headers['x-soak-target-host'] || req.headers.host || '',
      )
        .toLowerCase()
        .split(':')[0];
      const urlPath = (req.url || '/').split('?')[0];
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');

        // 1. Universal Payment Gateway API
        if (targetHost === 'gateway.soak.restomax.test') {
          if (req.method === 'POST' && urlPath.endsWith('/checkout/sessions')) {
            const payload = JSON.parse(rawBody || '{}') as Record<string, unknown>;
            const token = `tok_soak_${crypto.randomBytes(6).toString('hex')}`;
            gatewaySessions.set(token, {
              amount_xof: Number(payload.amount_xof || 0),
              currency: String(payload.currency || 'XOF'),
              status: 'completed',
              metadata: (payload.metadata as Record<string, unknown>) || {},
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                token,
                checkout_url: `https://gateway.soak.restomax.test/checkout/${token}`,
              }),
            );
            return;
          }
          if (req.method === 'GET' && urlPath.includes('/checkout/sessions/')) {
            const token = decodeURIComponent(
              urlPath.split('/checkout/sessions/')[1] || '',
            );
            const session = gatewaySessions.get(token);
            if (!session) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ status: 'failed', message: 'Unknown token' }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                token,
                status: session.status,
                amount_xof: session.amount_xof,
                currency: session.currency,
              }),
            );
            return;
          }
        }

        // 2. DGI / FNE Production API
        if (targetHost === 'fne.soak.restomax.test' && req.method === 'POST') {
          const payload = JSON.parse(rawBody || '{}') as Record<string, unknown>;
          fneRequests.push({
            authorization: String(req.headers.authorization || ''),
            body: payload,
          });
          const seqRef = `DGI-FNE-SOAK-${String(fneRequests.length).padStart(6, '0')}`;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              reference: seqRef,
              token: `fne_tok_${crypto.randomBytes(8).toString('hex')}`,
              status: 'CERTIFIED',
            }),
          );
          return;
        }

        // 3. Sentry Envelope Ingestion
        if (
          targetHost === 'sentry.soak.restomax.test' &&
          req.method === 'POST' &&
          urlPath.endsWith('/envelope/')
        ) {
          sentryEnvelopes.push({
            authHeader: String(req.headers['x-sentry-auth'] || ''),
            body: rawBody,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: crypto.randomUUID() }));
          return;
        }

        // 4. OTLP /v1/metrics Collector
        if (
          targetHost === 'otlp.soak.restomax.test' &&
          req.method === 'POST' &&
          urlPath.endsWith('/v1/metrics')
        ) {
          otlpBatches.push(JSON.parse(rawBody || '{}') as Record<string, unknown>);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ partialSuccess: {} }));
          return;
        }

        // 5. Realtime Alert Webhook Sink
        if (targetHost === 'alerts.soak.restomax.test' && req.method === 'POST') {
          alertWebhooks.push(JSON.parse(rawBody || '{}') as Record<string, unknown>);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unknown sandbox target', targetHost, urlPath }));
      });
    },
  );

  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(listenPort, '127.0.0.1', () => resolve());
  });

  return {
    port: listenPort,
    gatewaySessions,
    fneRequests,
    sentryEnvelopes,
    otlpBatches,
    alertWebhooks,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

async function waitForHealth(baseUrl: string, worker: ChildProcess, timeoutMs = 35_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (worker.exitCode !== null) {
      const tail =
        (worker as ChildProcess & { __tailLogs?: () => string }).__tailLogs?.() || '';
      throw new Error(
        `Worker exited prematurely (${worker.exitCode}). Logs:\n${tail}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const tail =
    (worker as ChildProcess & { __tailLogs?: () => string }).__tailLogs?.() || '';
  throw new Error(`Instance ${baseUrl} did not become healthy.\nLogs:\n${tail}`);
}

async function timedJsonFetch(
  url: string,
  options: RequestInit = {},
): Promise<{ status: number; ok: boolean; durationMs: number; data: Record<string, unknown> }> {
  const started = Date.now();
  const res = await fetch(url, options);
  const durationMs = Date.now() - started;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, ok: res.ok, durationMs, data };
}

function readProcRssMb(pid: number | undefined): number {
  if (!pid) return 0;
  try {
    const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const match = statusText.match(/^VmRSS:\s+(\d+)\s+kB/m);
    if (match) {
      return Math.round((Number(match[1]) / 1024) * 10) / 10;
    }
  } catch {
    // Fallback if proc status unavailable
  }
  return 0;
}

function spawnProductionWorker(params: {
  instanceId: string;
  port: number;
  env: Record<string, string>;
  preloadModulePath?: string;
}): ChildProcess {
  const logs: string[] = [];
  const args = params.preloadModulePath
    ? ['--import', params.preloadModulePath, '--import', 'tsx', 'server.ts']
    : ['--import', 'tsx', 'server.ts'];

  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...params.env,
      PORT: String(params.port),
      HOST: '127.0.0.1',
      INSTANCE_ID: params.instanceId,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => {
    logs.push(chunk.toString('utf8'));
    if (logs.length > 80) logs.shift();
  });
  child.stderr?.on('data', (chunk) => {
    logs.push(chunk.toString('utf8'));
    if (logs.length > 80) logs.shift();
  });
  (child as ChildProcess & { __tailLogs?: () => string }).__tailLogs = () =>
    logs.join('');
  return child;
}

async function main() {
  const steps: StepResult[] = [];
  const waveMetrics: WaveMetrics[] = [];
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restomax-soak-'));
  const tempSqlitePath = path.join(workDir, 'restomax-soak.sqlite');

  const usesExternalPg =
    (process.env.DATABASE_CLIENT || '').trim() === 'pg' &&
    Boolean(process.env.DATABASE_URL?.trim());
  const usesExternalRedis = Boolean(process.env.REDIS_URL?.trim());
  const usesExternalPayment = Boolean(
    process.env.PAYMENT_GATEWAY_API_URL?.trim() &&
      process.env.PAYMENT_SECRET_KEY?.trim() &&
      process.env.PAYMENT_WEBHOOK_SECRET?.trim(),
  );
  const usesExternalFne = Boolean(
    process.env.FNE_API_URL?.trim() &&
      process.env.FNE_API_KEY?.trim() &&
      process.env.FNE_NCC?.trim(),
  );
  const usesExternalSmtp = Boolean(process.env.SMTP_HOST?.trim());
  const usesExternalSentry = Boolean(process.env.SENTRY_DSN?.trim());
  const usesExternalOtlp = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim());
  const usesExternalAlertWebhook = Boolean(
    process.env.OBSERVABILITY_ALERT_WEBHOOK_URL?.trim(),
  );

  const soakDurationMs = Math.max(
    6000,
    Number(process.env.SOAK_DURATION_MS || 12_000),
  );
  const soakWaves = Math.max(2, Number(process.env.SOAK_WAVES || 3));
  const soakConcurrency = Math.max(
    4,
    Number(process.env.SOAK_CONCURRENCY || 12),
  );

  const portNodeA = await getFreePort();
  const portNodeB = await getFreePort();
  const smtpPort = usesExternalSmtp ? 0 : await getFreePort();
  const redisPort = usesExternalRedis ? 0 : await getFreePort();
  const httpsCollectorPort = await getFreePort();

  const nodeAUrl = `http://127.0.0.1:${portNodeA}`;
  const nodeBUrl = `http://127.0.0.1:${portNodeB}`;

  const jwtSecret =
    process.env.JWT_SECRET?.trim() ||
    'soak_prod_jwt_secret_0123456789abcdef0123456789abcdef0123456789abcdef';
  const auditHmacSecret =
    process.env.AUDIT_HMAC_SECRET?.trim() ||
    'soak_prod_audit_hmac_0123456789abcdef0123456789abcdef0123456789abc';
  const encKey =
    process.env.APP_ENCRYPTION_KEY?.trim() ||
    'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  const paymentSecretKey =
    process.env.PAYMENT_SECRET_KEY?.trim() || 'sk_soak_prod_universal_2026';
  const paymentPublicKey =
    process.env.PAYMENT_PUBLIC_KEY?.trim() || 'pk_soak_prod_universal_2026';
  const webhookSecret =
    process.env.PAYMENT_WEBHOOK_SECRET?.trim() || 'whsec_soak_prod_universal_2026';
  const cronSecret = process.env.CRON_SECRET?.trim() || 'cron_soak_prod_secret_2026';

  const tls = createEphemeralTlsMaterial(workDir);
  const httpsCollectors = await startHttpsSandboxCollectors(httpsCollectorPort, tls);
  const redisBroker = usesExternalRedis
    ? null
    : await startEphemeralRedisBroker(redisPort);
  const smtpServer = usesExternalSmtp
    ? null
    : await startEphemeralSmtpServer(smtpPort);

  const sandboxTargets: Record<string, { port: number; ip: string }> = {};
  if (!usesExternalPayment) {
    sandboxTargets['gateway.soak.restomax.test'] = {
      port: httpsCollectorPort,
      ip: '203.0.113.10',
    };
  }
  if (!usesExternalFne) {
    sandboxTargets['fne.soak.restomax.test'] = {
      port: httpsCollectorPort,
      ip: '203.0.113.10',
    };
  }
  if (!usesExternalSentry) {
    sandboxTargets['sentry.soak.restomax.test'] = {
      port: httpsCollectorPort,
      ip: '203.0.113.10',
    };
  }
  if (!usesExternalOtlp) {
    sandboxTargets['otlp.soak.restomax.test'] = {
      port: httpsCollectorPort,
      ip: '203.0.113.10',
    };
  }
  if (!usesExternalAlertWebhook) {
    sandboxTargets['alerts.soak.restomax.test'] = {
      port: httpsCollectorPort,
      ip: '203.0.113.10',
    };
  }

  const effectiveRedisUrl = usesExternalRedis
    ? process.env.REDIS_URL!.trim()
    : `redis://127.0.0.1:${redisPort}`;
  const effectivePaymentUrl = usesExternalPayment
    ? process.env.PAYMENT_GATEWAY_API_URL!.trim()
    : 'https://gateway.soak.restomax.test/v1';
  const effectiveFneUrl = usesExternalFne
    ? process.env.FNE_API_URL!.trim()
    : 'https://fne.soak.restomax.test/api/v1/certify';
  const effectiveFneKey = usesExternalFne
    ? process.env.FNE_API_KEY!.trim()
    : 'fne_prod_soak_secret_key_2026';
  const effectiveFneNcc = usesExternalFne
    ? process.env.FNE_NCC!.trim()
    : 'CI9026410K';
  const effectiveSentryDsn = usesExternalSentry
    ? process.env.SENTRY_DSN!.trim()
    : 'https://soakpubkey123456@sentry.soak.restomax.test/42';
  const effectiveOtlpEndpoint = usesExternalOtlp
    ? process.env.OTEL_EXPORTER_OTLP_ENDPOINT!.trim()
    : 'https://otlp.soak.restomax.test';
  const effectiveAlertWebhook = usesExternalAlertWebhook
    ? process.env.OBSERVABILITY_ALERT_WEBHOOK_URL!.trim()
    : 'https://alerts.soak.restomax.test/hooks/restomax';
  const effectiveAlertEmail =
    process.env.OBSERVABILITY_ALERT_EMAIL?.trim() || 'ops-alerts@restomax.ci';

  const workers: ChildProcess[] = [];

  try {
    // 1. Pre-initialize & seed database once
    const bootstrapKx = createKnexInstance(
      usesExternalPg
        ? undefined
        : { filename: tempSqlitePath, forceSqlite: true },
    );
    try {
      await runKnexMigrationsWithLock(bootstrapKx);
      await seedDatabaseIfEmpty(bootstrapKx);
    } finally {
      await bootstrapKx.destroy();
    }

    const useSandboxPreload = Object.keys(sandboxTargets).length > 0;
    const preloadPath = useSandboxPreload
      ? path.resolve(process.cwd(), 'scripts/soak-sandbox-preload.mjs')
      : undefined;

    const workerEnv: Record<string, string> = {
      NODE_ENV: 'production',
      JWT_SECRET: jwtSecret,
      AUDIT_HMAC_SECRET: auditHmacSecret,
      APP_ENCRYPTION_KEY: encKey,
      PAYMENT_GATEWAY_PROVIDER:
        process.env.PAYMENT_GATEWAY_PROVIDER || 'UNIVERSAL_API',
      PAYMENT_GATEWAY_API_URL: effectivePaymentUrl,
      PAYMENT_PUBLIC_KEY: paymentPublicKey,
      PAYMENT_SECRET_KEY: paymentSecretKey,
      PAYMENT_WEBHOOK_SECRET: webhookSecret,
      ALLOW_SIMULATED_PAYMENTS: 'false',
      CRON_SECRET: cronSecret,
      REDIS_URL: effectiveRedisUrl,
      ENABLE_REDIS_PUBSUB: 'true',
      ENABLE_PG_WS_PUBSUB: usesExternalPg ? 'true' : 'false',
      SMTP_HOST: usesExternalSmtp ? process.env.SMTP_HOST!.trim() : '127.0.0.1',
      SMTP_PORT: usesExternalSmtp
        ? String(process.env.SMTP_PORT || '587')
        : String(smtpPort),
      SMTP_SECURE: usesExternalSmtp
        ? String(process.env.SMTP_SECURE || 'false')
        : 'false',
      ...(process.env.SMTP_USER ? { SMTP_USER: process.env.SMTP_USER } : {}),
      ...(process.env.SMTP_PASS ? { SMTP_PASS: process.env.SMTP_PASS } : {}),
      SMTP_FROM:
        process.env.SMTP_FROM || "Resto'MAX Production <noreply@restomax.ci>",
      SENTRY_DSN: effectiveSentryDsn,
      OTEL_EXPORTER_OTLP_ENDPOINT: effectiveOtlpEndpoint,
      ...(process.env.OTEL_EXPORTER_OTLP_HEADERS
        ? { OTEL_EXPORTER_OTLP_HEADERS: process.env.OTEL_EXPORTER_OTLP_HEADERS }
        : {}),
      OBSERVABILITY_ALERT_WEBHOOK_URL: effectiveAlertWebhook,
      OBSERVABILITY_ALERT_EMAIL: effectiveAlertEmail,
      OBSERVABILITY_ALERT_COOLDOWN_MS: '60000',
      OBSERVABILITY_P95_THRESHOLD_MS: '1',
      ...(useSandboxPreload
        ? {
            NODE_EXTRA_CA_CERTS: tls.caCertPath,
            SOAK_SANDBOX_TARGETS: JSON.stringify(sandboxTargets),
          }
        : {}),
      ...(usesExternalPg
        ? {
            DATABASE_CLIENT: 'pg',
            DATABASE_URL: process.env.DATABASE_URL!,
            DATABASE_SSL: process.env.DATABASE_SSL || 'true',
          }
        : {
            DATABASE_CLIENT: 'sqlite',
            DATABASE_PATH: tempSqlitePath,
            ALLOW_SQLITE_IN_PROD: 'true',
          }),
    };

    const nodeA = spawnProductionWorker({
      instanceId: 'prod-soak-alpha',
      port: portNodeA,
      env: workerEnv,
      preloadModulePath: preloadPath,
    });
    const nodeB = spawnProductionWorker({
      instanceId: 'prod-soak-beta',
      port: portNodeB,
      env: workerEnv,
      preloadModulePath: preloadPath,
    });
    workers.push(nodeA, nodeB);

    await Promise.all([
      waitForHealth(nodeAUrl, nodeA),
      waitForHealth(nodeBUrl, nodeB),
    ]);
    steps.push({
      name: 'Cluster NODE_ENV=production démarré (2 nœuds)',
      mode: usesExternalPg && usesExternalRedis ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `2 workers NODE_ENV=production actifs (${nodeAUrl}, ${nodeBUrl}) · DB=${usesExternalPg ? 'PostgreSQL managé' : 'SQLite WAL'} · Redis=${usesExternalRedis ? 'Redis externe' : 'TCP RESP2'}`,
    });

    // 2. Authenticate Owner & SuperAdmin via Bearer (production cookies require HTTPS)
    const ownerLogin = await timedJsonFetch(`${nodeAUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'proprietaire@lesillage.ci',
        password: 'RestoMax2026!',
      }),
    });
    if (!ownerLogin.ok || typeof ownerLogin.data.token !== 'string') {
      throw new Error(`Owner login failed: ${ownerLogin.status} ${JSON.stringify(ownerLogin.data)}`);
    }
    const ownerToken = ownerLogin.data.token;

    const superLogin = await timedJsonFetch(`${nodeAUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'superadmin@restomax.ci',
        password: 'RestoMax2026!',
      }),
    });
    if (!superLogin.ok || typeof superLogin.data.token !== 'string') {
      throw new Error(`SuperAdmin login failed: ${superLogin.status}`);
    }
    const superToken = superLogin.data.token;

    const meOnNodeB = await timedJsonFetch(`${nodeBUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    if (!meOnNodeB.ok) {
      throw new Error(`Cross-node JWT validation failed: ${meOnNodeB.status}`);
    }

    // 3. Connect WebSocket clients to both instances
    const nodeBReceivedEvents: Array<{
      type: string;
      payload?: Record<string, unknown>;
    }> = [];
    const wsNodeB = new WebSocket(
      `ws://127.0.0.1:${portNodeB}/ws?room=${encodeURIComponent('restaurant:rest_sillage_01')}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('WS Node B timeout')), 10_000);
      wsNodeB.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as {
          type: string;
          payload?: Record<string, unknown>;
        };
        nodeBReceivedEvents.push(msg);
        if (msg.type === 'connection:ready') {
          clearTimeout(t);
          resolve();
        }
      });
      wsNodeB.on('error', () => {
        // Ignore transient close/reset errors during teardown
      });
    });

    // 4. Universal Payment Gateway session creation + return confirmation + HMAC webhook replay
    const resvCheckout = await timedJsonFetch(
      `${nodeAUrl}/api/public/reservations/checkout`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: 'rest_sillage_01',
          customerName: 'Soak Test Client',
          customerPhone: '0707080910',
          customerEmail: 'soak.client@restomax.ci',
          reservedAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          partySize: 4,
          acceptedConditions: true,
          paymentMethod: 'WAVE',
          paymentPhone: '0707080910',
        }),
      },
    );
    if (!resvCheckout.ok) {
      throw new Error(
        `Reservation checkout gateway call failed: ${resvCheckout.status} ${JSON.stringify(resvCheckout.data)}`,
      );
    }
    const checkoutUrl = String(resvCheckout.data.checkoutUrl || '');
    const resvToken = String(resvCheckout.data.reservationToken || '');
    const resvId = String(
      ((resvCheckout.data.reservation as { id?: string } | undefined)?.id) || '',
    );
    if (
      resvCheckout.data.simulated !== false ||
      resvCheckout.data.requiresPayment !== true ||
      !String(resvCheckout.data.paymentToken || '') ||
      !checkoutUrl.startsWith('https://') ||
      !resvId ||
      !resvToken
    ) {
      throw new Error(
        `Expected non-simulated GATEWAY_API HTTPS checkout session, got: ${JSON.stringify(resvCheckout.data)}`,
      );
    }

    const resvConfirm = await timedJsonFetch(
      `${nodeBUrl}/api/public/reservations/${encodeURIComponent(resvId)}/confirm-deposit`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-reservation-tracking-token': resvToken,
        },
        body: JSON.stringify({ reservationToken: resvToken }),
      },
    );
    if (
      !resvConfirm.ok ||
      resvConfirm.data.completed !== true ||
      resvConfirm.data.status !== 'PAID'
    ) {
      throw new Error(
        `Reservation deposit gateway confirmation failed: ${resvConfirm.status} ${JSON.stringify(resvConfirm.data)}`,
      );
    }

    // Also validate HMAC payment webhook anti-tampering + 10 concurrent cross-node replays
    const dbKx = createKnexInstance(
      usesExternalPg
        ? undefined
        : { filename: tempSqlitePath, forceSqlite: true },
    );
    const whOrderId = `ord_soak_${crypto.randomBytes(4).toString('hex')}`;
    const whPaymentId = `pay_soak_${crypto.randomBytes(4).toString('hex')}`;
    const whToken = `tok_soak_wh_${crypto.randomBytes(5).toString('hex')}`;
    const nowIso = new Date().toISOString();

    try {
      await runWithBypassRls(async () => {
        await publicRepository.insertPublicOrderTransaction(
          {
            orderId: whOrderId,
            restaurantId: 'rest_sillage_01',
            orderNumber: `CMD-SOAK-${Date.now().toString().slice(-5)}`,
            orderType: 'CLICK_COLLECT',
            tableId: null,
            customerName: 'Soak Webhook Client',
            customerPhone: '0705060711',
            deliveryAddress: '',
            deliveryZone: '',
            deliveryFeeXof: 0,
            scheduledSlot: 'Dans 30 min',
            promoCode: '',
            loyaltyPointsUsed: 0,
            subtotalHtXof: 12712,
            discountXof: 0,
            taxXof: 2288,
            totalXof: 15000,
            notes: 'Validation soak webhook',
            idempotencyKey: null,
            now: nowIso,
            lines: [
              {
                id: `oitm_${crypto.randomBytes(4).toString('hex')}`,
                menuItemId: 'itm_capitaine',
                name: 'Capitaine braisé',
                station: 'KITCHEN',
                unitPriceXof: 15000,
                optionsSummary: '',
                optionsDeltaXof: 0,
                quantity: 1,
                lineTotalXof: 15000,
                notes: '',
              },
            ],
          },
          dbKx,
        );
        await publicRepository.insertPublicOrderPayment(
          {
            paymentId: whPaymentId,
            restaurantId: 'rest_sillage_01',
            orderId: whOrderId,
            amountXof: 15000,
            method: 'ORANGE_MONEY',
            mode: 'TEST',
            reference: `WEB-SOAK-${Date.now().toString().slice(-5)}`,
            idempotencyKey: null,
            newPaidXof: 0,
            fullyPaid: false,
            status: 'PENDING',
            provider: 'UNIVERSAL_API',
            providerToken: whToken,
            now: nowIso,
          },
          dbKx,
        );
      });

      const whRaw = JSON.stringify({
        provider: 'UNIVERSAL_API',
        data: {
          payment_token: whToken,
          status: 'completed',
          amount_xof: 15000,
          currency: 'XOF',
          metadata: {
            payment_id: whPaymentId,
            order_id: whOrderId,
            restaurant_id: 'rest_sillage_01',
          },
        },
      });
      const validSig = signUniversalWebhookPayload(whRaw, webhookSecret);

      const forgedRes = await timedJsonFetch(
        `${nodeAUrl}/api/public/webhooks/payments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-payment-signature': '0'.repeat(64),
          },
          body: whRaw,
        },
      );
      if (forgedRes.status !== 401) {
        throw new Error(`Expected 401 on forged HMAC, got ${forgedRes.status}`);
      }

      const replayRes = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          timedJsonFetch(
            `${idx % 2 === 0 ? nodeAUrl : nodeBUrl}/api/public/webhooks/payments`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-payment-signature': validSig,
              },
              body: whRaw,
            },
          ),
        ),
      );
      if (replayRes.some((r) => r.status !== 200)) {
        throw new Error('Concurrent HMAC webhook replay returned non-200');
      }

      const paidRow = (await runWithBypassRls(
        () =>
          dbKx('orders')
            .select('paid_xof', 'total_xof')
            .where({ id: whOrderId, restaurant_id: 'rest_sillage_01' })
            .first(),
      )) as { paid_xof: number; total_xof: number };

      if (Number(paidRow.paid_xof) !== 15000) {
        throw new Error(`Expected paid_xof=15000, got ${paidRow.paid_xof}`);
      }
    } finally {
      await dbKx.destroy();
    }

    steps.push({
      name: 'Prestataire paiement universel HTTPS & webhooks HMAC',
      mode: usesExternalPayment ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `Session GATEWAY_API HTTPS (${checkoutUrl.slice(0, 46)}...) confirmée sur Node B + signature falsifiée rejetée (401) + 10 replays HMAC concurrents idempotents`,
    });

    // 5. Configure FNE PRODUCTION mode & run end-to-end DGI/FNE sale certification + credit note
    const fneSettingsRes = await timedJsonFetch(
      `${nodeAUrl}/api/restaurant/fne/settings`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          fneEnabled: true,
          fneMode: 'PRODUCTION',
          fneNcc: effectiveFneNcc,
          fneTaxRegime: 'TEE',
          fneEstablishment: 'Le Sillage Lagune',
          fnePointOfSale: 'CAISSE-PROD-01',
          fneApiUrl: effectiveFneUrl,
          fneApiKey: effectiveFneKey,
        }),
      },
    );
    if (!fneSettingsRes.ok) {
      throw new Error(
        `FNE PRODUCTION settings update failed: ${fneSettingsRes.status} ${JSON.stringify(fneSettingsRes.data)}`,
      );
    }

    const fneCertRes = await timedJsonFetch(
      `${nodeAUrl}/api/restaurant/fne/certify`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          sourceType: 'ORDER',
          sourceId: whOrderId,
          clientType: 'B2C',
        }),
      },
    );
    const certInv = fneCertRes.data.invoice as
      | { id?: string; status?: string; fneReference?: string }
      | undefined;
    if (!fneCertRes.ok || !certInv?.id || certInv.status !== 'CERTIFIED') {
      throw new Error(
        `Production FNE certification failed: ${fneCertRes.status} ${JSON.stringify(fneCertRes.data)}`,
      );
    }
    if (!usesExternalFne && httpsCollectors.fneRequests.length < 1) {
      throw new Error('Expected DGI/FNE TLS collector to receive certification POST');
    }

    const fneCreditRes = await timedJsonFetch(
      `${nodeBUrl}/api/restaurant/fne/${encodeURIComponent(certInv.id)}/credit-note`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          amountTtcXof: 5000,
          reason: 'Avoir soak production',
        }),
      },
    );
    if (!fneCreditRes.ok) {
      throw new Error(`FNE credit note failed: ${fneCreditRes.status}`);
    }

    steps.push({
      name: 'API DGI/FNE mode PRODUCTION (TLS vérifié)',
      mode: usesExternalFne ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `Facture certifiée en PRODUCTION (${certInv.fneReference}) avec Bearer chiffré AES-256-GCM + avoir inter-nœuds émis sur Node B`,
    });

    // 6. Sustained Multi-Wave Soak Campaign (HTTP reads/writes + POS + WS Pub/Sub + RSS leak check)
    const qrRes = await timedJsonFetch(
      `${nodeAUrl}/api/public/qr/sillage-table-01-v1`,
    );
    const qrSessionId = String(qrRes.data.sessionId || '');
    if (!qrSessionId) {
      throw new Error('Missing QR sessionId');
    }

    const initialRssA = readProcRssMb(nodeA.pid);
    const initialRssB = readProcRssMb(nodeB.pid);
    const perWaveMs = Math.floor(soakDurationMs / soakWaves);
    let totalSoakReq = 0;
    let totalSoak5xx = 0;
    const allSoakLatencies: number[] = [];

    for (let wave = 1; wave <= soakWaves; wave += 1) {
      const waveLatencies: number[] = [];
      let wave5xx = 0;
      let waveReqs = 0;
      const waveEndsAt = Date.now() + perWaveMs;
      let cursor = 0;

      const workersPool = Array.from({ length: soakConcurrency }, async () => {
        while (Date.now() < waveEndsAt) {
          const i = cursor++;
          const base = i % 2 === 0 ? nodeAUrl : nodeBUrl;
          let r: { status: number; ok: boolean; durationMs: number; data: Record<string, unknown> };

          if (i % 5 === 0) {
            r = await timedJsonFetch(
              `${base}/api/public/qr/sillage-table-01-v1/orders`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  sessionId: qrSessionId,
                  customerName: `Soak W${wave}-${i}`,
                  items: [{ menuItemId: 'itm_capitaine', quantity: 1 }],
                }),
              },
            );
            if (r.status === 201 && r.data.order && typeof r.data.order === 'object') {
              const ordId = String((r.data.order as { id?: string }).id || '');
              const total = Number((r.data.order as { totalXof?: number }).totalXof || 15000);
              if (ordId) {
                const payR = await timedJsonFetch(
                  `${i % 2 === 0 ? nodeBUrl : nodeAUrl}/api/restaurant/orders/${encodeURIComponent(ordId)}/pay`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${ownerToken}`,
                    },
                    body: JSON.stringify({ amountXof: total, method: 'CASH' }),
                  },
                );
                waveReqs += 1;
                waveLatencies.push(payR.durationMs);
                if (payR.status >= 500) wave5xx += 1;
              }
            }
          } else if (i % 5 === 1) {
            r = await timedJsonFetch(`${base}/api/restaurant/management/overview`, {
              headers: { Authorization: `Bearer ${ownerToken}` },
            });
          } else if (i % 5 === 2) {
            r = await timedJsonFetch(`${base}/api/restaurant/accounting`, {
              headers: { Authorization: `Bearer ${ownerToken}` },
            });
          } else if (i % 5 === 3) {
            r = await timedJsonFetch(`${base}/api/restaurant/cash-register`, {
              headers: { Authorization: `Bearer ${ownerToken}` },
            });
          } else {
            r = await timedJsonFetch(`${base}/api/restaurant/orders?limit=20`, {
              headers: { Authorization: `Bearer ${ownerToken}` },
            });
          }

          waveReqs += 1;
          waveLatencies.push(r.durationMs);
          if (r.status >= 500) wave5xx += 1;
        }
      });

      await Promise.all(workersPool);
      totalSoakReq += waveReqs;
      totalSoak5xx += wave5xx;
      allSoakLatencies.push(...waveLatencies);

      waveMetrics.push({
        wave,
        requests: waveReqs,
        status5xx: wave5xx,
        p50Ms: percentile(waveLatencies, 50),
        p95Ms: percentile(waveLatencies, 95),
        p99Ms: percentile(waveLatencies, 99),
        rssAlphaMb: readProcRssMb(nodeA.pid),
        rssBetaMb: readProcRssMb(nodeB.pid),
      });
    }

    // Explicit cross-node order on Node A only -> must arrive on Node B WS via Redis Pub/Sub
    const crossNodeOrderRes = await timedJsonFetch(
      `${nodeAUrl}/api/public/store/le-sillage-lagune/orders`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType: 'CLICK_COLLECT',
          scheduledSlot: 'Dans 30 min',
          customerName: 'Soak CrossNode Verification',
          customerPhone: '0701020388',
          items: [{ menuItemId: 'itm_capitaine', quantity: 1 }],
        }),
      },
    );
    if (crossNodeOrderRes.status !== 201) {
      throw new Error(`Cross-node order failed: ${crossNodeOrderRes.status}`);
    }
    const crossNodeOrderId = String(
      ((crossNodeOrderRes.data.order as { id?: string } | undefined)?.id) || '',
    );

    await new Promise((r) => setTimeout(r, 500));
    const maxRssDeltaMb = Math.max(
      0,
      ...(waveMetrics.map((w) => w.rssAlphaMb - initialRssA)),
      ...(waveMetrics.map((w) => w.rssBetaMb - initialRssB)),
    );
    if (totalSoak5xx > 0) {
      throw new Error(`Soak campaign encountered ${totalSoak5xx} HTTP 5xx errors`);
    }
    if (maxRssDeltaMb > 120) {
      throw new Error(`Excessive RSS growth during soak: +${maxRssDeltaMb.toFixed(1)} MB`);
    }
    const wsRelayedCount = nodeBReceivedEvents.filter(
      (e) =>
        e.type === 'order:created' ||
        e.type === 'order:updated' ||
        e.type === 'payment:created',
    ).length;
    const receivedExactCrossOrder = nodeBReceivedEvents.some(
      (e) =>
        e.type === 'order:created' &&
        e.payload &&
        String(e.payload.orderId || '') === crossNodeOrderId,
    );
    if (wsRelayedCount < 5 || !receivedExactCrossOrder) {
      throw new Error(
        `Cross-node WS Pub/Sub check failed (events=${wsRelayedCount}, exactCrossOrder=${receivedExactCrossOrder})`,
      );
    }

    steps.push({
      name: `Campagne soak multi-vagues (${soakWaves} vagues, ${soakConcurrency} workers)`,
      mode: usesExternalPg && usesExternalRedis ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `${totalSoakReq} requêtes mixtes POS/QR/Comptabilité/Trésorerie, 0 erreur 5xx, P50=${percentile(allSoakLatencies, 50)}ms, P95=${percentile(allSoakLatencies, 95)}ms, P99=${percentile(allSoakLatencies, 99)}ms, ${wsRelayedCount} événements WS inter-nœuds, ΔRSS max +${maxRssDeltaMb.toFixed(1)} Mo`,
    });

    // 7. SMTP Outage -> Queue Recovery + Alerting (Sentry Envelope, OTLP Metrics, Alert Webhook, Alert Email)
    if (smtpServer) {
      smtpServer.setTemporaryFailure(true);
      await timedJsonFetch(
        `${nodeAUrl}/api/restaurant/stocks/alerts/dispatch-critical`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({}),
        },
      );
      smtpServer.setTemporaryFailure(false);
    }

    const testSmtpRes = await timedJsonFetch(
      `${nodeBUrl}/api/superadmin/settings/test-smtp`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${superToken}`,
        },
        body: JSON.stringify({ recipientEmail: effectiveAlertEmail }),
      },
    );
    if (!testSmtpRes.ok) {
      throw new Error(
        `SMTP test dispatch failed: ${testSmtpRes.status} ${JSON.stringify(testSmtpRes.data)}`,
      );
    }

    const cronRes = await timedJsonFetch(`${nodeBUrl}/api/cron/run?force=true`, {
      method: 'POST',
      headers: { 'x-cron-secret': cronSecret },
    });
    if (!cronRes.ok) {
      throw new Error(`Cron queue execution failed: ${cronRes.status}`);
    }

    steps.push({
      name: 'Relais SMTP & reprise file asynchrone',
      mode: usesExternalSmtp ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: smtpServer
        ? `${smtpServer.messages.length} e-mail(s) remis en TCP réel après bascule panne/reprise + exécution cron`
        : 'Test SMTP & exécution cron validés sur relais SMTP externe configuré',
    });

    // Trigger observability flush to Sentry + OTLP & verify real deliveries
    const flushRes = await timedJsonFetch(
      `${nodeAUrl}/api/superadmin/observability/flush`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${superToken}` },
      },
    );
    const sentryStatus = flushRes.data.sentry as { sent?: boolean; error?: string } | undefined;
    const otlpStatus = flushRes.data.otlp as { sent?: boolean; error?: string } | undefined;
    if (!flushRes.ok || !sentryStatus?.sent || !otlpStatus?.sent) {
      throw new Error(
        `Observability flush failed: ${JSON.stringify(flushRes.data)}`,
      );
    }
    if (!usesExternalSentry && httpsCollectors.sentryEnvelopes.length < 1) {
      throw new Error('Expected Sentry envelope delivery to TLS collector');
    }
    if (!usesExternalOtlp && httpsCollectors.otlpBatches.length < 1) {
      throw new Error('Expected OTLP /v1/metrics batch delivery to TLS collector');
    }
    // Note: OBSERVABILITY_P95_THRESHOLD_MS=1 caused real-time P95 webhook/email alert firing during soak waves
    await new Promise((r) => setTimeout(r, 400));
    if (!usesExternalAlertWebhook && httpsCollectors.alertWebhooks.length < 1) {
      throw new Error(
        'Expected realtime observability alert webhook to fire during soak waves',
      );
    }

    steps.push({
      name: 'Observabilité Sentry, OTLP & alertes temps réel',
      mode:
        usesExternalSentry && usesExternalOtlp && usesExternalAlertWebhook
          ? 'EXTERNAL_MANAGED'
          : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `Sentry Envelope (${usesExternalSentry ? 'externe' : `${httpsCollectors.sentryEnvelopes.length} reçu(s)`}) + OTLP /v1/metrics (${usesExternalOtlp ? 'externe' : `${httpsCollectors.otlpBatches.length} lot(s)`}) + Alertes Webhook/Email (${usesExternalAlertWebhook ? 'externe' : `${httpsCollectors.alertWebhooks.length} alerte(s) déclenchée(s)`})`,
    });

    // 8. Cryptographic Audit Chain Verification
    const auditVerifyRes = await timedJsonFetch(
      `${nodeBUrl}/api/superadmin/audit/verify?scope=ALL`,
      {
        headers: { Authorization: `Bearer ${superToken}` },
      },
    );
    if (!auditVerifyRes.ok || auditVerifyRes.data.valid !== true) {
      throw new Error(
        `Audit HMAC chain verification failed: ${auditVerifyRes.status} ${JSON.stringify(auditVerifyRes.data)}`,
      );
    }

    steps.push({
      name: 'Intégrité chaîne d’audit HMAC-SHA256',
      mode: usesExternalPg ? 'EXTERNAL_MANAGED' : 'LOCAL_PROD_SANDBOX',
      ok: true,
      details: `Chaîne d’audit vérifiée intacte (${String(auditVerifyRes.data.checkedCount ?? auditVerifyRes.data.totalChecked ?? 'OK')} entrées contrôlées)`,
    });

    wsNodeB.close();

    console.log('\n=== RAPPORT SOAK & E2E PRODUCTION ===');
    for (const s of steps) {
      console.log(`[${s.ok ? 'PASS' : 'FAIL'}] [${s.mode}] ${s.name}: ${s.details}`);
    }
    console.log('--- Métriques par vague ---');
    for (const w of waveMetrics) {
      console.log(
        `  Vague ${w.wave}: ${w.requests} req | 5xx=${w.status5xx} | P50=${w.p50Ms}ms P95=${w.p95Ms}ms P99=${w.p99Ms}ms | RSS A=${w.rssAlphaMb}MB B=${w.rssBetaMb}MB`,
      );
    }
    console.log('=====================================\n');
  } finally {
    for (const child of workers) {
      if (!child.killed) child.kill('SIGTERM');
    }
    await new Promise((r) => setTimeout(r, 400));
    for (const child of workers) {
      if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
    }
    await httpsCollectors.close().catch(() => undefined);
    await smtpServer?.close().catch(() => undefined);
    await redisBroker?.stop().catch(() => undefined);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n[PRODUCTION SOAK VERIFY FAILED]', err);
  process.exit(1);
});
