import net from 'node:net';
import dns from 'node:dns/promises';

export function normalizeNetworkHost(rawHost: string): string {
  return rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .replace(/\.+$/, '');
}

function isNonCanonicalIpv4Encoding(host: string): boolean {
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return true;
  const parts = host.split('.');
  if (parts.length >= 2 && parts.length <= 4) {
    if (parts.every((p) => /^(?:\d+|0x[0-9a-f]+)$/i.test(p))) {
      if (parts.length !== 4) return true;
      if (parts.some((p) => /^0x/i.test(p) || /^0\d+$/.test(p))) return true;
    }
  }
  return false;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length === 4 && parts.every((n) => n >= 0 && n <= 255)) {
      return [parts[0], parts[1], parts[2], parts[3]];
    }
  }
  return null;
}

function parseIpv6Hextets(ip: string): number[] | null {
  if (!net.isIPv6(ip)) return null;
  let working = ip.toLowerCase();
  const lastColon = working.lastIndexOf(':');
  const tail = lastColon >= 0 ? working.slice(lastColon + 1) : '';
  if (tail.includes('.')) {
    const v4 = parseIpv4Octets(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const hextets = [
    ...left.map((h) => parseInt(h, 16)),
    ...Array<number>(missing).fill(0),
    ...right.map((h) => parseInt(h, 16)),
  ];
  if (hextets.length !== 8 || hextets.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) {
    return null;
  }
  return hextets;
}

export function extractEmbeddedIpv4(ip: string): [number, number, number, number] | null {
  const direct = parseIpv4Octets(ip);
  if (direct) return direct;
  const h = parseIpv6Hextets(ip);
  if (!h) return null;
  const isMapped = h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff;
  const isCompatible = h.slice(0, 6).every((x) => x === 0) && !(h[6] === 0 && (h[7] === 0 || h[7] === 1));
  if (isMapped || isCompatible) {
    return [(h[6] >> 8) & 0xff, h[6] & 0xff, (h[7] >> 8) & 0xff, h[7] & 0xff];
  }
  return null;
}

function isIpv4LoopbackOrMetadata(v4: [number, number, number, number]): boolean {
  const [a, b] = v4;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a >= 224) return true; // multicast & reserved
  return false;
}

export function isPrivateOrReservedIpv4(v4: [number, number, number, number]): boolean {
  if (isIpv4LoopbackOrMetadata(v4)) return true;
  const [a, b] = v4;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && v4[2] === 0) return true; // 192.0.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  return false;
}

export function isDisallowedInternalHost(rawHost: string): boolean {
  const host = normalizeNetworkHost(rawHost);
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (isNonCanonicalIpv4Encoding(host)) return true;

  const embeddedV4 = extractEmbeddedIpv4(host);
  if (embeddedV4) {
    return isPrivateOrReservedIpv4(embeddedV4);
  }

  const h6 = parseIpv6Hextets(host);
  if (h6) {
    const isZero = h6.every((x) => x === 0);
    const isLoopback = h6.slice(0, 7).every((x) => x === 0) && h6[7] === 1;
    const isLinkLocal = (h6[0] & 0xffc0) === 0xfe80;
    const isUniqueLocal = (h6[0] & 0xfe00) === 0xfc00;
    const isMulticast = (h6[0] & 0xff00) === 0xff00;
    const isGlobalUnicast = (h6[0] & 0xe000) === 0x2000;
    return !isGlobalUnicast || isZero || isLoopback || isLinkLocal || isUniqueLocal || isMulticast;
  }

  return false;
}

export async function sendRawBytesOverTcp(
  host: string,
  port: number,
  bytes: Uint8Array,
  timeoutMs = 4000,
): Promise<{ ok: boolean; bytesSent: number; error?: string }> {
  const cleanHost = normalizeNetworkHost(host);
  const cleanPort = Math.round(Number(port || 9100));
  if (!cleanHost) {
    return {
      ok: false,
      bytesSent: 0,
      error: 'Adresse IP ou hôte de l’imprimante thermique requis.',
    };
  }
  if (!Number.isFinite(cleanPort) || cleanPort !== 9100) {
    return {
      ok: false,
      bytesSent: 0,
      error: 'Seul le port TCP 9100 est autorisé pour l’impression ESC/POS.',
    };
  }
  if (isDisallowedInternalHost(cleanHost)) {
    return {
      ok: false,
      bytesSent: 0,
      error: 'Hôte réseau refusé pour des raisons de sécurité (réseau privé, boucle locale ou métadonnées).',
    };
  }

  let connectTarget = cleanHost;
  if (net.isIP(cleanHost) === 0) {
    try {
      const resolved = await dns.lookup(cleanHost, { all: true });
      if (!resolved.length || resolved.some((entry) => isDisallowedInternalHost(entry.address))) {
        return {
          ok: false,
          bytesSent: 0,
          error: 'Résolution DNS de l’imprimante refusée pour des raisons de sécurité.',
        };
      }
      connectTarget = resolved[0].address;
    } catch (err) {
      return {
        ok: false,
        bytesSent: 0,
        error: err instanceof Error ? err.message : 'Résolution DNS imprimante impossible.',
      };
    }
  }

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (result: { ok: boolean; bytesSent: number; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.connect(cleanPort, connectTarget, () => {
      socket.write(Buffer.from(bytes), (err) => {
        if (err) {
          finish({ ok: false, bytesSent: 0, error: err.message });
        } else {
          socket.end(() => {
            finish({ ok: true, bytesSent: bytes.length });
          });
        }
      });
    });

    socket.on('timeout', () => {
      finish({
        ok: false,
        bytesSent: 0,
        error: `Délai dépassé vers l’imprimante ${cleanHost}:${cleanPort}`,
      });
    });

    socket.on('error', (err) => {
      finish({ ok: false, bytesSent: 0, error: err.message });
    });
  });
}

export async function probeTcpPort(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<{ ok: boolean; latencyMs: number; resolvedAddress?: string; error?: string }> {
  const startMs = Date.now();
  const cleanHost = normalizeNetworkHost(host);
  const cleanPort = Math.round(Number(port || 9100));

  if (!cleanHost) {
    return {
      ok: false,
      latencyMs: Date.now() - startMs,
      error: 'Adresse IP ou hôte de l’imprimante thermique non configuré.',
    };
  }
  if (!Number.isFinite(cleanPort) || cleanPort !== 9100) {
    return {
      ok: false,
      latencyMs: Date.now() - startMs,
      error: 'Seul le port TCP 9100 est autorisé pour la sonde imprimante ESC/POS.',
    };
  }
  if (isDisallowedInternalHost(cleanHost)) {
    return {
      ok: false,
      latencyMs: Date.now() - startMs,
      error: 'Hôte réseau refusé par la politique de sécurité.',
    };
  }

  let connectTarget = cleanHost;
  if (net.isIP(cleanHost) === 0) {
    try {
      const resolved = await dns.lookup(cleanHost, { all: true });
      if (!resolved.length || resolved.some((entry) => isDisallowedInternalHost(entry.address))) {
        return {
          ok: false,
          latencyMs: Date.now() - startMs,
          error: 'Résolution DNS de l’imprimante refusée par la politique de sécurité.',
        };
      }
      connectTarget = resolved[0].address;
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startMs,
        error: err instanceof Error ? err.message : 'Résolution DNS imprimante impossible.',
      };
    }
  }

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (result: {
      ok: boolean;
      latencyMs: number;
      resolvedAddress?: string;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.connect(cleanPort, connectTarget, () => {
      const latencyMs = Math.max(1, Date.now() - startMs);
      socket.end(() => {
        finish({ ok: true, latencyMs, resolvedAddress: connectTarget });
      });
    });

    socket.on('timeout', () => {
      finish({
        ok: false,
        latencyMs: Date.now() - startMs,
        error: `Délai dépassé vers ${cleanHost}:${cleanPort}`,
      });
    });

    socket.on('error', (err) => {
      finish({
        ok: false,
        latencyMs: Date.now() - startMs,
        error: err.message,
      });
    });
  });
}
