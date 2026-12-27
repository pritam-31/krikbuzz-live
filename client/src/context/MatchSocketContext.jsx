import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';

function websocketBase() {
  const raw = String(import.meta.env.VITE_API_URL || 'http://localhost:4000');
  if (raw === 'same-origin' || raw === '/') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}`;
  }
  return raw.replace(/^http/, 'ws').replace(/\/$/, '');
}

const MatchSocketContext = createContext(null);

export function MatchSocketProvider({ matchId = 'demo', children }) {
  const [status, setStatus] = useState('connecting');
  const listenersRef = useRef(new Set());
  const openListenersRef = useRef(new Set());
  const sinceRef = useRef(null);
  const desiredSinceRef = useRef(null);

  useEffect(() => {
    let disposed = false;
    let socket = null;
    let timer = null;
    let everConnected = false;
    setStatus('connecting');

    const connect = () => {
      if (disposed) return;
      const since = desiredSinceRef.current ?? sinceRef.current;
      const query = since == null ? '' : `?since=${encodeURIComponent(since)}`;
      const next = new WebSocket(`${websocketBase()}/ws/matches/${encodeURIComponent(matchId)}${query}`);
      socket = next;

      next.onopen = () => {
        if (disposed || socket !== next) return;
        const reconnected = everConnected;
        everConnected = true;
        setStatus('live');
        openListenersRef.current.forEach((fn) => { try { fn({ reconnected }); } catch {} });
      };

      next.onmessage = (event) => {
        if (disposed || socket !== next) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message?.type === 'ball' && Number.isFinite(Number(message.seq))) {
          sinceRef.current = Math.max(Number(sinceRef.current || 0), Number(message.seq));
        }
        listenersRef.current.forEach((fn) => { try { fn(message); } catch {} });
      };

      next.onerror = () => { try { next.close(); } catch {} };
      next.onclose = () => {
        if (disposed || socket !== next) return;
        setStatus('reconnecting');
        timer = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
        try { socket.close(); } catch {}
      }
    };
  }, [matchId]);

  const value = useMemo(() => ({
    status,
    setSinceHint: (seq) => {
      const n = Number(seq);
      if (Number.isFinite(n) && n >= 0) desiredSinceRef.current = n;
    },
    subscribe: (fn) => { listenersRef.current.add(fn); return () => listenersRef.current.delete(fn); },
    onOpen: (fn) => { openListenersRef.current.add(fn); return () => openListenersRef.current.delete(fn); },
  }), [status]);

  return <MatchSocketContext.Provider value={value}>{children}</MatchSocketContext.Provider>;
}

export function useSharedMatchSocket() {
  return useContext(MatchSocketContext);
}
