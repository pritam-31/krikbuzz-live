/**
 * Krikbuzz Live service worker (Prompt 16 PWA bonus).
 *
 * Caches only the app shell + immutable built assets + the last known demo
 * score. Auth, predictions, chat, ask, simulate and admin endpoints are NEVER
 * cached, so offline use is read-only and cannot desync authoritative state.
 * On reconnect the page invalidates queries and the WS hook replays via ?since=.
 */
const SHELL_CACHE = 'krikbuzz-shell-v4';
const ASSET_CACHE = 'krikbuzz-assets-v4';
const SCORE_CACHE = 'krikbuzz-score-v4';
const SHELL_URLS = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
];
const LAST_SCORE_KEY = '/__last_score__';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => ![SHELL_CACHE, ASSET_CACHE, SCORE_CACHE].includes(k))
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

/**
 * Clone the response BEFORE its body is consumed/returned to the page, then
 * persist the clone in waitUntil so a slow cache write never blocks navigation.
 */
function cacheResponseClone(event, cacheName, request, response) {
  if (!response.ok) return;
  let clone;
  try {
    clone = response.clone();
  } catch (_) {
    return;
  }
  event.waitUntil((async () => {
    try {
      const body = await clone.arrayBuffer();
      const cache = await caches.open(cacheName);
      await cache.put(request, new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }));
    } catch (_) {
      // Cache quota / opaque response — never break the live response.
    }
  })());
}

/** Network-first wrapper that stores a JSON snapshot and serves it offline. */
async function networkFirstWithCache(request, event, cacheName, cacheKey) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) {
      cacheResponseClone(event, cacheName, cacheKey, fresh);
    }
    return fresh;
  } catch (_) {
    const saved = await cache.match(cacheKey);
    if (saved) {
      const body = await saved.text();
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Krikbuzz-Cached': '1' },
      });
    }
    return new Response(
      JSON.stringify({ success: false, code: 'OFFLINE', error: 'Offline and no cached score yet' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept the service worker script itself — it must always be fresh.
  if (url.pathname === '/sw.js') return;

  // SPA navigations: always network first; cached shell only when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () =>
        (await caches.match('/index.html')) || (await caches.match('/'))
      )
    );
    return;
  }

  // Immutable built assets: cache first, clone before returning the response.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((hit) => {
        if (hit) return hit;
        return fetch(request).then((response) => {
          cacheResponseClone(event, ASSET_CACHE, request, response);
          return response;
        });
      }).catch(() => fetch(request))
    );
    return;
  }

  // Last known score only — never cache auth/mutations/admin/chat/ask.
  if (url.pathname === '/api/matches/demo/score') {
    event.respondWith(networkFirstWithCache(request, event, SCORE_CACHE, LAST_SCORE_KEY));
  }
});
