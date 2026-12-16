import { useEffect, useRef, useState } from 'react';
import { getStoredToken } from '../services/api';

export interface WsEventMessage {
  type: string;
  payload?: unknown;
  timestamp?: string;
}

export function useWebSocketRoom(
  room: string | null,
  onEvent: (msg: WsEventMessage) => void,
  authKey?: string | null,
  wsToken?: string | null,
) {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const wsDisabled =
      typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env
        ?.VITE_DISABLE_WS === 'true';
    if (!room || wsDisabled || typeof WebSocket === 'undefined') {
      setConnected(false);
      return;
    }

    let active = true;
    let ws: WebSocket | null = null;
    let retryTimer: number | undefined;
    let failCount = 0;
    let everConnected = false;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = wsToken || getStoredToken();
      const url = `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(room)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (token && ws) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
        failCount = 0;
        everConnected = true;
        if (active) setConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsEventMessage;
          callbackRef.current(parsed);
        } catch {
          // Ignore malformed ws messages
        }
      };

      ws.onclose = () => {
        if (active) {
          setConnected(false);
          failCount += 1;
          // On serverless hosts (e.g. Vercel) WebSocket upgrades are unavailable;
          // pages already fall back to HTTP polling so stop retrying after 2 failed handshakes.
          if (!everConnected && failCount >= 2) {
            return;
          }
          const delay = Math.min(30000, 3000 * failCount);
          retryTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      active = false;
      setConnected(false);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  }, [room, authKey, wsToken]);

  return { connected };
}
