import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import https from 'node:https';

const rawTargets = process.env.SOAK_SANDBOX_TARGETS;

if (rawTargets) {
  /** @type {Record<string, { port: number; ip?: string }>} */
  let targets = {};
  try {
    targets = JSON.parse(rawTargets);
  } catch {
    targets = {};
  }

  const normalizeHost = (host) =>
    String(host || '')
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '');

  const originalLookup = dns.lookup.bind(dns);
  dns.lookup = function patchedLookup(hostname, options, callback) {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : options || {};
    const clean = normalizeHost(hostname);
    const target = targets[clean];
    if (target && typeof cb === 'function') {
      const ip = target.ip || '203.0.113.10';
      if (opts && opts.all) {
        queueMicrotask(() => cb(null, [{ address: ip, family: 4 }]));
      } else {
        queueMicrotask(() => cb(null, ip, 4));
      }
      return;
    }
    return originalLookup(hostname, options, callback);
  };

  const originalPromisesLookup = dnsPromises.lookup.bind(dnsPromises);
  dnsPromises.lookup = async function patchedPromisesLookup(hostname, options) {
    const clean = normalizeHost(hostname);
    const target = targets[clean];
    if (target) {
      const ip = target.ip || '203.0.113.10';
      if (options && typeof options === 'object' && options.all) {
        return [{ address: ip, family: 4 }];
      }
      return { address: ip, family: 4 };
    }
    return originalPromisesLookup(hostname, options);
  };

  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async function patchedFetch(input, init) {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return originalFetch(input, init);
    }
    const cleanHost = normalizeHost(parsed.hostname);
    const target = targets[cleanHost];
    if (!target) {
      return originalFetch(input, init);
    }

    const rewrittenUrl = `https://127.0.0.1:${target.port}${parsed.pathname}${parsed.search}`;
    const nextHeaders = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined),
    );
    nextHeaders.set('x-soak-target-host', cleanHost);

    if (input instanceof Request) {
      const cloned = new Request(rewrittenUrl, {
        method: input.method,
        headers: nextHeaders,
        body: input.body,
        duplex: 'half',
      });
      return originalFetch(cloned, init);
    }
    return originalFetch(rewrittenUrl, {
      ...init,
      headers: nextHeaders,
    });
  };

  const originalHttpsRequest = https.request.bind(https);
  https.request = function patchedHttpsRequest(urlOrOptions, optionsOrCb, maybeCb) {
    let opts = urlOrOptions;
    let cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
    let restOptions = typeof optionsOrCb === 'function' ? undefined : optionsOrCb;

    if (typeof urlOrOptions === 'string' || urlOrOptions instanceof URL) {
      const parsed = new URL(String(urlOrOptions));
      const cleanHost = normalizeHost(parsed.hostname);
      const target = targets[cleanHost];
      if (target) {
        const merged = {
          ...(restOptions || {}),
          protocol: 'https:',
          hostname: '127.0.0.1',
          port: target.port,
          path: `${parsed.pathname}${parsed.search}`,
          servername: cleanHost,
          headers: {
            ...(restOptions?.headers || {}),
            'x-soak-target-host': cleanHost,
          },
        };
        return originalHttpsRequest(merged, cb);
      }
      return originalHttpsRequest(urlOrOptions, optionsOrCb, maybeCb);
    }

    if (opts && typeof opts === 'object') {
      const cleanHost = normalizeHost(opts.hostname || opts.host);
      const target = targets[cleanHost];
      if (target) {
        const patchedOpts = {
          ...opts,
          hostname: '127.0.0.1',
          host: '127.0.0.1',
          port: target.port,
          servername: cleanHost,
          lookup: (_h, lookupOpts, lookupCb) => {
            const fn = typeof lookupOpts === 'function' ? lookupOpts : lookupCb;
            const o = typeof lookupOpts === 'function' ? {} : lookupOpts || {};
            if (o && o.all) {
              fn(null, [{ address: '127.0.0.1', family: 4 }]);
            } else {
              fn(null, '127.0.0.1', 4);
            }
          },
          headers: {
            ...(opts.headers || {}),
            'x-soak-target-host': cleanHost,
          },
        };
        return originalHttpsRequest(patchedOpts, cb);
      }
    }

    return originalHttpsRequest(urlOrOptions, optionsOrCb, maybeCb);
  };
}
