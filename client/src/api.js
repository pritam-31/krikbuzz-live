/** Single Axios client: env base URL + JWT from localStorage. */
import axios from 'axios';

const LAST_SCORE_KEY = 'krikbuzz-last-score';

// `same-origin` (or `/`) is used for the single-service Railway deploy where
// Express serves both the built frontend and API/WS on one URL.
const configuredBase = import.meta.env.VITE_API_URL;
const baseURL = configuredBase === 'same-origin' || configuredBase === '/'
  ? ''
  : (configuredBase || 'http://localhost:4000');

const api = axios.create({
  baseURL,
  timeout: 10000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('krikbuzz-token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// PWA bonus (Prompt 16): remember the last score snapshot so the offline
// banner can show "Offline – last known score at <time>" even when the API is
// on a separate origin from the app shell (local dev / Vercel + Render setup).
api.interceptors.response.use(
  (response) => {
    const url = response.config?.url || '';
    if (/^\/api\/matches\/[^/]+\/score(\?|$)/.test(url) && response.data?.match) {
      try {
        localStorage.setItem(LAST_SCORE_KEY, JSON.stringify({
          match: response.data.match,
          savedAt: new Date().toISOString(),
        }));
      } catch { /* storage full */ }
    }
    return response;
  },
  (error) => {
    const url = error.config?.url || '';
    if ((error.code === 'ERR_NETWORK' || !error.response) && /^\/api\/matches\/[^/]+\/score(\?|$)/.test(url)) {
      try {
        const savedRaw = localStorage.getItem(LAST_SCORE_KEY);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw);
          return Promise.resolve({
            status: 200,
            statusText: 'offline-cache',
            data: { success: true, match: saved.match, offlineSavedAt: saved.savedAt },
            headers: { 'x-krikbuzz-cached': '1' },
            config: error.config,
          });
        }
      } catch { /* fall through to original error */ }
    }
    return Promise.reject(error);
  }
);

export default api;
