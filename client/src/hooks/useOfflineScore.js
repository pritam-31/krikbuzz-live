/** Offline score banner state (Prompt 16 PWA bonus). */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api.js';

const LAST_SCORE_KEY = 'krikbuzz-last-score';

function readSaved() {
  try {
    const raw = localStorage.getItem(LAST_SCORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function useOfflineScore() {
  const queryClient = useQueryClient();
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [servedFromCache, setServedFromCache] = useState(false);
  const [saved, setSaved] = useState(readSaved);

  useEffect(() => {
    const online = () => {
      setBrowserOnline(true);
      setServedFromCache(false);
      queryClient.invalidateQueries();
    };
    const offline = () => setBrowserOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [queryClient]);

  const { data } = useQuery({
    queryKey: ['offline-score'],
    queryFn: async () => {
      const res = await api.get('/api/matches/demo/score');
      const cached = res.headers?.['x-krikbuzz-cached'] === '1';
      setServedFromCache(cached);
      return { match: res.data.match, cached };
    },
    retry: false,
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (data?.match && !data.cached) {
      const snapshot = { match: data.match, savedAt: new Date().toISOString() };
      try { localStorage.setItem(LAST_SCORE_KEY, JSON.stringify(snapshot)); } catch { /* storage full */ }
      setSaved(snapshot);
    }
  }, [data]);

  const offline = !browserOnline || servedFromCache;
  const displaySaved = saved || (data?.match ? { match: data.match, savedAt: new Date().toISOString() } : null);
  return { offline, saved: displaySaved };
}
