import { useEffect, useRef, useState } from 'react';
import { useSharedMatchSocket } from '../context/MatchSocketContext.jsx';

export function websocketBase() {
  const raw = String(import.meta.env.VITE_API_URL || 'http://localhost:4000');
  if (raw === 'same-origin' || raw === '/') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}`;
  }
  return raw.replace(/^http/, 'ws').replace(/\/$/, '');
}

export function useMatchSocket({ matchId, enabled = true, getSince, onMessage, onOpen, reconnectMs = 2000 }) {
  const shared = useSharedMatchSocket();
  const [localStatus, setLocalStatus] = useState('connecting');
  const handlers = useRef({ getSince, onMessage, onOpen });
  handlers.current = { getSince, onMessage, onOpen };

  // Shared app-level connection (no reconnect on navigation).
  useEffect(() => {
    if (!shared || !enabled) return undefined;
    const since = handlers.current.getSince ? handlers.current.getSince() : null;
    if (since !== null && since !== undefined) shared.setSinceHint(since);
    const offMsg = shared.subscribe((message) => handlers.current.onMessage?.(message));
    const offOpen = shared.onOpen((evt) => {
      const sinceNow = handlers.current.getSince ? handlers.current.getSince() : null;
      if (sinceNow !== null && sinceNow !== undefined) shared.setSinceHint(sinceNow);
      handlers.current.onOpen?.(evt);
    });
    // Treat mount as an open so pages refresh missed data the same way as before.
    handlers.current.onOpen?.({ reconnected: false });
    return () => { offMsg(); offOpen(); };
  }, [shared, enabled, matchId]);

  // Fallback local socket (only when no provider).
  useEffect(() => {
    if (shared) return undefined;
    if (!enabled) { setLocalStatus('connecting'); return undefined; }
    let disposed = false; let socket = null; let timer = null; let everConnected = false;
    setLocalStatus('connecting');
    const connect = () => {
      if (disposed) return;
      let since = handlers.current.getSince ? handlers.current.getSince() : null;
      if (since === undefined) since = null;
      const query = since === null ? '' : `?since=${encodeURIComponent(since)}`;
      const next = new WebSocket(`${websocketBase()}/ws/matches/${encodeURIComponent(matchId)}${query}`);
      socket = next;
      next.onopen = () => { if (disposed || socket !== next) return; const reconnected = everConnected; everConnected = true; setLocalStatus('live'); handlers.current.onOpen?.({ reconnected }); };
      next.onmessage = (event) => { if (disposed || socket !== next) return; try { handlers.current.onMessage?.(JSON.parse(event.data)); } catch {} };
      next.onerror = () => { try { next.close(); } catch {} };
      next.onclose = () => { if (disposed || socket !== next) return; setLocalStatus('reconnecting'); timer = setTimeout(connect, reconnectMs); };
    };
    connect();
    return () => { disposed = true; if (timer) clearTimeout(timer); if (socket) { socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null; try { socket.close(); } catch {} } };
  }, [shared, matchId, enabled, reconnectMs]);

  return shared ? (enabled ? shared.status : 'connecting') : localStatus;
}

