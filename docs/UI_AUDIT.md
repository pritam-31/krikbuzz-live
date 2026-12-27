# UI/UX Fix & Audit Report

Scope: Dark/Light theming, Profile redesign, responsive layout, behaviour/polish.
No product logic or API contracts were changed; all fixes are client-side except one
same-origin CORS fix needed for single-origin built assets.

## Visual bugs found, causes, and fixes

| # | Bug | File(s) | Root cause | Fix |
|---|---|---|---|---|
| 1 | Theme toggle changed the icon but not the colours | `client/src/index.css`, `client/src/layouts/RootLayout.jsx` | `index.css` used hardcoded dark navy/lime colours with no `[data-theme]` light token set; `RootLayout` only set `data-theme` + `localStorage` | Defined semantic tokens (`--bg`, `--surface`, `--border`, `--text`, `--text-muted`, `--accent`, `--on-accent`, `--success`, `--warning`, `--danger`, `--focus`) for dark and light under `[data-theme]`; replaced hardcoded colour utilities across components/pages; added `ThemeContext.jsx` shared by header and Profile |
| 2 | Potential theme flash / blocked pre-paint script | `client/index.html`, `client/public/theme-init.js` | Helmet CSP `script-src 'self'` blocks inline scripts in `index.html` | Moved pre-paint theme bootstrap to external `/theme-init.js` served from `client/public/`; reads `krikbuzz-theme`, defaults to `prefers-color-scheme`, applies before first paint and updates `meta[name=theme-color]` |
| 3 | Built SPA assets returned 403 (`Origin not allowed`) on same origin | `server/src/config/app.js` | CORS callback only allowed `CORS_ORIGIN`; same-origin browser requests still send an `Origin` header, and `cors` callback did not receive `req` | Wrapped `cors()` in middleware with per-request `host`-based same-origin allow-list; disallowed origins still get 403 (security test passes) |
| 4 | `/profile` rendered with no styles | `client/src/pages/ProfilePage.jsx`, `client/src/index.css` | Profile markup used `.profile-*`, `.settings-card`, `.theme-option`, `.signout-button` classes that had zero CSS rules | Added complete styled profile system: identity card (avatar/name/email/role badge), labelled "Personal details" inputs with helper text and Save states, "Appearance" segmented Dark/Light control with selected state, separate danger Sign out; 1 column mobile, 2 columns from 1024px |
| 5 | Dual navigation on mobile, horizontal overflow and clipped nav labels (~434px) | `client/src/layouts/RootLayout.jsx`, `client/src/index.css` | Both header `.main-nav` and authenticated `.mobile-bottom-nav` rendered at every width; header links did not wrap or hide | `.desktop-nav` hidden below 768px; `.mobile-bottom-nav` hidden from 768px; 5-slot bottom bar + "More" sheet exposing Fan chat, Ask Match, Profile, Admin; centered `max-width: 1240px` page container |
| 6 | Small / low-contrast text | `client/src/index.css`, JSX pages | Many `text-[10px]`/`text-[11px]` utilities and low-contrast light-theme accent/muted tokens | Raised label floor to 12px, fluid `clamp()` headings, AA-compliant tokens (light accent `#356a1b`, faint `#5e7165`; dark faint `#a1aea2`), semantic status colours |
| 7 | "Connecting…" flash on every page navigation | `client/src/hooks/useMatchSocket.js`, `client/src/context/MatchSocketContext.jsx`, `client/src/main.jsx` | Each page mounted its own native WebSocket, reconnecting on navigation | Single app-level `MatchSocketProvider` in `main.jsx` keeps one native `ws` connection; `useMatchSocket` subscribes to shared stream (local fallback retained); header shows Connecting / Live / Reconnecting while last known data stays visible |
| 8 | AI commentary and Ask history trapped in small inner scroll boxes on mobile | `client/src/index.css` | Fixed `max-h-64` / `h-[22rem]` inner scroll containers | Mobile media query removes inner scroll so content scrolls with the page |
| 9 | Footer lost its theme styling after a token cleanup commit | `client/src/index.css` | `.site-footer` / `.footer-brand` rules were deleted in `c107e9d` | Restored themed footer rules + mobile safe-area padding |
| 10 | Mobile touch targets under 44px | `client/src/index.css` | `.theme-toggle` (40px), `.account-group` (42px), `.btn-sm` (36px), suggestion chips (26px), inline Retry links (16px) | Mobile CSS enforces >=44px height and width on interactive controls |
| 11 | Residual hardcoded Tailwind blue/amber/red classes | `client/src/components/ui.jsx`, `AIPage.jsx`, `ChatPage.jsx`, `PredictionsPage.jsx`, `LiveMatchCentrePage.jsx`, `AdminPage.jsx` | Old theme palette classes (`text-amber-*`, `bg-indicator`, `border-accent/40`, etc.) would not adapt to light theme | Replaced with semantic token classes (`text-warning`, `bg-danger-soft`, `border-accent-soft-border`, etc.) |
| 12 | No scroll-to-top on route change | `client/src/layouts/RootLayout.jsx` | Router had no restoration component on data router | Added `<ScrollRestoration />`; verified scroll returns to 0 on navigation |

Shared polish: 150–200ms hover/focus-visible/active/disabled transitions, visible focus rings
(`--focus`), `@media (prefers-reduced-motion: reduce)` disables animation/transition,
safe-area insets so the bottom bar never covers content, skeleton/empty/error+retry states
on data views via `client/src/components/ui.jsx`.

| 13 | `sw.js` "Response body is already used" clone error and CSP inline-script error on `/live` | `client/public/sw.js`, `client/src/main.jsx`, `server/src/config/app.js` | Stale v2 service worker called `res.clone()` asynchronously after `return res` (body already consumed); cached v1 HTML still contained the old inline theme script blocked by `script-src 'self'` | Bumped SW caches to `v4`, clone responses synchronously before returning and store via `event.waitUntil`, serve `/sw.js`, `index.html` and `/theme-init.js` with `no-cache, no-store, must-revalidate`, register SW with `updateViaCache: 'none'`, force `registration.update()`, and reload once when a new SW activates |
| 14 | App opened directly into match content without login/signup | `client/src/main.jsx`, `client/src/layouts/RootLayout.jsx`, `client/src/pages/AuthPage.jsx`, `client/src/context/AuthContext.jsx` | `withAuth` only wrapped some pages; `/`, `/leaderboard` and `/auth` were public and the nav/bottom bar showed before sign-in | Added app-wide `AuthGate` around the root route: every route except `/auth` redirects to `/auth` (preserving the intended return path) until a valid token exists; signed-in users visiting `/auth` go to `/`; hid nav/status/health polling when unauthenticated; removed the "Back to home" / "signed in as" auth-page escapes and unused `withAuth`/`PublicRoute` wrappers |

## Verification

- `npm test`: **17 suites / 177 tests PASS**.
- `VITE_API_URL=same-origin npm --prefix client run build`: **PASS**.
- Chrome DevTools Protocol audit: **9 routes × 7 widths (320/360/390/430/768/1024/1440) × 2 themes = 126 combinations**
  - 0 horizontal overflow, 0 clipped texts, 0 texts <12px
  - Correct nav mode at every width (bottom-only <768px, top-only >=768px)
  - 0 WCAG AA contrast failures (<4.5:1) across sampled text/background pairs
  - 0 JS exceptions and 0 app-origin HTTP errors
  - 54 screenshots captured in `/tmp/opencode/shots` (`{dark,light}-{360,768,1440}-<route>.png`)
- Behaviour checks (CDP):
  - 1 WebSocket connection created across SPA navigation (no reconnect on route change)
  - Scroll-to-top on route change
  - Profile: 1 column @360/768, 2 columns @1024/1440; labelled inputs, 2 theme options with selected state, styled Sign out
  - Mobile AI commentary and Ask history scroll with the page (`overflow-y: visible; max-height: none`)
  - Theme toggle changes colours + icon, persists to `localStorage`, reloads without flash
  - "More" bottom-sheet exposes all remaining destinations (Fan chat, Ask Match, Profile, Admin)
  - Connecting / Live status badge visible in header
  - 0 interactive targets below 44×44px @360px
- Auth-gate check (CDP, 20/20 PASS): every route (`/`, `/leaderboard`, `/live`, `/predictions`, `/chat`, `/ask`, `/profile`, `/admin`) redirects to `/auth` with the login/signup form and no navigation when signed out; signup form has name/email/password; after sign-in the intended destination loads; `/auth` redirects home; removing the token sends `/` back to `/auth`; auth screen has 0 overflow and 0 text <12px at 320/360/768/1440 in both themes
- Service-worker check (CDP, after activating v4 SW and navigating `/live`, `/profile`, `/`, `/live/demo`, `/ask` + reloads): 0 `clone` errors, 0 CSP errors, `/sw.js` served with `Cache-Control: no-cache, no-store, must-revalidate`, built assets cached successfully

## What could not be verified here

- Screenshots were captured programmatically, but this environment cannot display images to
  the agent, so visual correctness was verified through computed styles, DOM metrics,
  bounding boxes, contrast calculations and overflow checks rather than human eyeballing.
- The final CSS touch-target tweak was re-checked against a local static preview serving the
  exact built `client/dist` with stub REST/WS endpoints, because the MongoDB Atlas SRV DNS
  lookup began failing (`querySrv ESERVFAIL`) during the final pass. The earlier full CDP
  audit and behaviour checks ran against the Atlas-backed local server on `localhost:4000`.
- No public Railway URL is deployed yet; live HTTPS / `wss://` smoke and load evidence is
  still pending deployment.
- Live LLM provider responses remain unverified locally (no provider key configured).
