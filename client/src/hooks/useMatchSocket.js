/**
 * Shared native-WebSocket lifecycle for match pages (Module 11).
 *
 * - connects to /ws/matches/:id (optionally ?since=<seq>)
 * - returns status: 'connecting' | 'live' | 'reconnecting'
 * - reconnects after any close (clean or not) with a fixed delay
 * - callbacks are read through a ref so new render closures never reconnect
 * - cleans up timers and handlers on unmount
 */
import { useEffect, useRef, useState } from 'react';

export function websocketBase() {
  const raw = String(import.meta.env.VITE_API_URL || 'http://localhost:4000');
  if (raw === 'same-origin' || raw === '/') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}`;
  }
  return raw.replace(/^http/, 'ws').replace(/\/$/, '');
}

export function useMatchSocket({
  matchId,
  enabled = true,
  getSince,
  onMessage,
  onOpen,
  reconnectMs = 2000,
}) {
  const [status, setStatus] = useState('connecting');
  const handlers = useRef({ getSince, onMessage, onOpen });
  handlers.current = { getSince, onMessage, onOpen };

  useEffect(() => {
    if (!enabled) {
      setStatus('connecting');
      return undefined;
    }

    let disposed = false;
    let socket = null;
    let timer = null;
    let everConnected = false;

    setStatus('connecting');

    const connect = () => {
      if (disposed) return;

      let since = handlers.current.getSince ? handlers.current.getSince() : null;
      if (since === undefined) since = null;
      const query = since === null ? '' : `?since=${encodeURIComponent(since)}`;
      const next = new WebSocket(
        `${websocketBase()}/ws/matches/${encodeURIComponent(matchId)}${query}`
      );
      socket = next;

      next.onopen = () => {
        if (disposed || socket !== next) return;
        const reconnected = everConnected;
        everConnected = true;
        setStatus('live');
        handlers.current.onOpen?.({ reconnected });
      };

      next.onmessage = (event) => {
        if (disposed || socket !== next) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch (_) {
          return;
        }
        handlers.current.onMessage?.(message);
      };

      next.onerror = () => {
        if (disposed || socket !== next) return;
        try {
          next.close();
        } catch (_) {
          /* ignore */
        }
      };

      next.onclose = () => {
        if (disposed || socket !== next) return;
        setStatus('reconnecting');
        timer = setTimeout(connect, reconnectMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          socket.close();
        } catch (_) {
          /* ignore */
        }
      }
    };
  }, [matchId, enabled, reconnectMs]);

  return status;
}
