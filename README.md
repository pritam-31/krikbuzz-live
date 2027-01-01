# Krikbuzz Live


AI-powered real-time cricket match centre built for India AI Open Round 2 (solo, Full Stack track).


- **Frontend**: React 18 + Vite + Tailwind + React Router + TanStack Query
- **Backend**: Node + Express + **native `ws`** (no Socket.IO) + MongoDB/Mongoose
- **Auth**: JWT + bcryptjs (10 rounds), role-based admin actions
- **AI**: Gemini → Groq → OpenRouter, with a deterministic template fallback
- **AI commentary**: bounded async queue + per-ball validation + template fallback
- **Ask the Match**: deterministic intents → MongoDB facts → LLM phrasing → number validation
- **Predictions**: three run buckets, scored when an over completes
- **Realtime**: gap-free `seq` replay on reconnect, reconnecting UI on all live pages
- **Admin dashboard**: live match state, `latestSeq`, cycle, WS client count,
  simulator pause/resume/reset/step, AI queue stats and last 20 runtime errors
- **PWA bonus (Prompt 16)**: installable manifest + 192/512 icons, service worker
  caching the app shell and last known score, `"Offline – last known score at <time>"`
  banner and automatic reconnect/replay

---

## Live URL / Demo access

> **Honesty note:** no public deployed link was provisioned in this environment.
> All verification below was executed against the **local running backend**
> `http://localhost:4000` (frontend `http://localhost:5173`) with real MongoDB.
> Deployment steps to publish a `https://` / `wss://` link are in
> [`docs/RAILWAY.md`](docs/RAILWAY.md) (recommended: single Railway service)
> and [`docs/DEPLOY.md`](docs/DEPLOY.md), and `npm run smoke -- <LIVE_URL>` /
> `BASE_URL=<LIVE_URL> npm run load` target any deployed backend directly.

| Item | Value |
|---|---|
| Local frontend | `http://localhost:5173` |
| Local backend | `http://localhost:4000` (`GET /api/health` → `{"status":"ok"}`) |
| Demo admin email | `admin@krikbuzz.local` |
| Demo admin password | `AdminPass123` |
| Demo fan account | Sign up any email/password (signup always assigns `role: 'fan'`) |

Admin credentials are supplied via `ADMIN_EMAIL` / `ADMIN_PASSWORD` when seeding;
never hard-code production admin passwords in source code.

---

## Quick start

### 1. MongoDB

Local container (Podman/Docker):

```bash
docker run -d --name krikbuzz-mongo -p 27017:27017 docker.io/library/mongo:7
```

Or use MongoDB Atlas and set `MONGODB_URI` accordingly.

### 2. Server

```bash
cd server
npm install
cp .env.example .env        # server/.env.example -> server/.env; adjust as needed
npm run dev                 # or: npm start
```

Health check: `curl http://localhost:4000/api/health` → `{"status":"ok"}`

### 3. Admin account (for simulator controls)

```bash
# From server/ directory
ADMIN_EMAIL=admin@krikbuzz.local ADMIN_PASSWORD=AdminPass123 \
  node ../scripts/seed-admin.js
```

### 4. Client

```bash
cd client
npm install
printf 'VITE_API_URL=http://localhost:4000\n' > .env
npm run dev
```

Open `http://localhost:5173`. The app generates one ball every ~3 seconds
automatically; the simulator has a single MongoDB-backed lease owner.

---

## Environment variables

### `server/.env` (never committed; `.env` is in `.gitignore`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGODB_URI` | ✅ | – | MongoDB connection string |
| `JWT_SECRET` | ✅ | – | ≥32 random chars (`openssl rand -hex 32`) |
| `JWT_EXPIRES_IN` | – | `1h` | Token lifetime |
| `PORT` | – | `4000` | HTTP/WS port |
| `CORS_ORIGIN` | ✅ in prod | `http://localhost:5173` | Exact allowed frontend origin |
| `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` | – | placeholder | LLM provider chain; template fallback when absent |
| `RATE_LIMIT_WINDOW_MS` | – | `900000` | Global rate-limit window (15 min) |
| `RATE_LIMIT_MAX` | – | `100` | Global requests per IP per window |
| `TICK_MS` | – | `3000` | Simulator tick (clamped to ≥1000) |
| `OVERS_PER_INNINGS` | – | `50` | Simulation overs per innings |
| `COMMENTARY_JOB_TIMEOUT_MS` | – | `2500` | Per-job AI timeout |

### `client/.env`

| Variable | Example | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:4000`, `https://your-backend`, or `same-origin` | REST base URL; also derives `ws:`/`wss:` for WebSocket. `same-origin` uses the current host (Railway single-service deploy) |

---

## Verification: tests, smoke and load

```bash
# Unit + route + integration tests (17 suites / 177 tests; mocks, no live DB needed)
npm test
# or: cd server && npm test -- --runInBand

# Frontend production build
cd client && npm run build

# Contract smoke against a running backend (real MongoDB + WS)
npm run smoke -- http://localhost:4000
# or target any deployed backend:
BASE_URL=https://your-backend.example.com npm run smoke

# 50 concurrent WS clients for >=5 min + reconnect replay (real backend)
npm run load -- http://localhost:4000 300
# or: BASE_URL=wss-or-https-backend npm run load

# REAL prediction lifecycle (server + MongoDB must be running)
cd server && node demo_prediction_cycle.js

# Optional external load harnesses (require k6 / Artillery installed)
k6 run load/k6.js
artillery run load/artillery.yml
```

`scripts/smoke.js BASE_URL` checks `/api/health`, signup, login (fan + admin),
`/matches`, `/score`, `/balls?since=`, `/predictable`, predictions POST+GET,
leaderboard, chat POST+GET, ask, admin stats, simulate (fan 403 + admin resume),
and a real WebSocket subscription receiving **≥3 consecutive ball `seq`s**.
It prints PASS/FAIL per check and exits non-zero on any failure.

`scripts/load/ws-load.js [BASE_URL] [DURATION_SECONDS]` connects 50 clients to
`/ws/matches/demo?since=<currentSeq>` for ≥300s, measures `serverTs` latency
(p50/p95/max), delivery success, missing/duplicate seqs, drops 10 clients and
reconnects from their last seq to verify ordered replay, and samples host
CPU/memory via `/proc` when available. All actual results are in
[`docs/TEST_REPORT.md`](docs/TEST_REPORT.md).

---

## REST API & errors

Full contracts: [`docs/API_CONTRACTS.md`](docs/API_CONTRACTS.md).
Database collections and indexes: [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md).

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Liveness (`{"status":"ok"}`) |
| POST | `/api/auth/signup`, `/api/auth/login` | – | JWT auth (signup forces `fan`) |
| GET | `/api/matches` | – | Match list incl. `latestSeq` |
| GET | `/api/matches/:id/score` | – | Authoritative score |
| GET | `/api/matches/:id/balls?since=seq` | – | Gap-free ball replay |
| GET | `/api/matches/:id/commentary?limit=50&since=seq` | – | AI/template commentary history |
| GET | `/api/matches/:id/predictable` | – | Server-chosen next over |
| POST / GET | `/api/matches/:id/predictions` | fan | Submit bucket / own history |
| GET | `/api/matches/:id/leaderboard` | – | Scored predictions only |
| GET / POST | `/api/matches/:id/chat` | – / fan | Paginated history / moderated chat |
| POST | `/api/matches/:id/ask` | fan | Ask the Match (facts + LLM or template) |
| POST | `/api/matches/:id/simulate` | admin | `pause` / `resume` / `step` / `reset` |
| GET | `/api/matches/:id/admin/stats` | admin | Match, `latestSeq`, cycle, WS count, AI queue, last 20 errors |
| WS | `/ws/matches/:id?since=seq` | – | `ball` / `state` / `commentary` / `leaderboard` / `chat` |

**Error conventions**: JSON `{ "success": false, "code": "...", "error": "..." }`
with `400` validation, `401` `NO_TOKEN` / `INVALID_TOKEN`, `403` `FORBIDDEN` for
fan on admin routes, `404` `MATCH_NOT_FOUND`, `409` duplicate key / prediction,
`422` `ABUSIVE_MESSAGE`, `429` `RATE_LIMITED` + `Retry-After`, and `500`
`{"error":"Internal Server Error"}` (never a stack trace or internal message).

---

## WebSocket protocol & reconnect

- Native `ws` at `ws(s)://<host>/ws/matches/:id?since=<seq>`. `type` is always the
  event name; ball delivery type is `ballType`; ball events carry `seq` (never
  resets, even across cycles) and `serverTs` (epoch-ms persistence time).
  Commentary uses `ballSeq`, never `seq`.
- **Without `?since`**: server sends a `state` snapshot and live events from that
  moment; it does not replay all history.
- **With `?since=seq`**: server registers the client *before* replaying balls with
  `seq > since`, then flushes buffered live events with de-duplication, so a
  reconnect cannot double-count or skip a delivery.
- Client `useMatchSocket()` uses exponential backoff, flips the `ConnectionBadge`
  to `Reconnecting…` (with a visible banner on Live/Chat preserving the last
  known score/history), and on recovery triggers REST refetch of score,
  commentary, leaderboard, predictions and chat history.
- Graceful server shutdown (`SIGINT`/`SIGTERM`) closes WS clients and HTTP
  connections so the reconnecting UI activates instead of hanging on a half-open socket.

---

## Design decisions

- **Single source of truth**: the `matches` document; ball writes use
  `findOneAndUpdate` conditioned on `latestSeq` and `balls` has a unique
  `(matchId, seq)` index.
- **Golden rule**: validate ball → compute new state → persist → **then**
  broadcast. Commentary, scoring and leaderboard fan-out never block a tick.
- **`seq` never resets**, including on cycle rollover and admin `reset`; restart
  resumes from MongoDB and `?since=` replays missed deliveries gap-free.
- **AI never computes stats**: backend computes verified facts; LLM only phrases
  them and every number/player in its answer is validated against those facts,
  else the deterministic stats template is returned. Chat moderation is
  fail-closed (local rules first and fallback).
- **Never trust the client**: client scores/innings/overs are ignored; secrets
  stay in `server/.env`; CORS allow-list, helmet, global/chat/ask rate limits,
  zod/explicit validation; 500s sanitised.
- **Dark-navy design system** shared in `client/src/components/ui.jsx` and
  `index.css`: `LoadingState`, `ErrorState`, `EmptyState`, `UnauthorizedState`,
  `ForbiddenState`, `ConnectionBadge`, `Toast`, `Skeleton` — consistent across
  all pages at 360/768/desktop, keyboard-focus-visible.

Architecture diagram and explicitly **PROPOSED / UNIMPLEMENTED** 100,000-fan
bottleneck analysis: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
6–8 minute demo script: [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md).
Deployment hardening: [`docs/DEPLOY.md`](docs/DEPLOY.md).

---

## PWA bonus (Prompt 16)

Files: `client/public/manifest.webmanifest`, `client/public/sw.js`,
`client/public/icon-192.png`, `icon-512.png` (+ `-maskable` variants),
`client/src/hooks/useOfflineScore.js`, `client/src/api.js` (last-score cache
interceptor), `client/src/layouts/RootLayout.jsx` (offline banner).

- Installable on `https://` (or `localhost`): standalone display, 192/512 PNG
  + maskable icons, theme/background color `#0f0f1f`.
- Service worker caches the app shell + immutable `/assets/*` and (when the API
  is same-origin behind a reverse proxy) the last `/api/matches/demo/score`;
  **never** caches auth, predictions, chat, ask, simulate or admin endpoints.
- When offline the banner reads `Offline – last known score at <HH:MM>` with the
  cached `runs/wickets · overs · seq #`; on reconnect it clears, TanStack Query
  invalidates snapshots and `useMatchSocket()` replays missed balls via `?since=`.
- Verified via CDP on the production build (`vite preview`): **9/9 PASS**
  (`Page.getAppManifest` with 0 errors, valid icon dimensions, active/controlling
  SW, offline reload of cached shell, offline banner, live reconnect).
- **Lighthouse PWA CLI** was not installed in this offline environment, so a
  Lighthouse score is **not claimed**; on a deployed HTTPS origin run
  `npx lighthouse <frontend-url> --only-categories=pwa`.

## Known issues / honest limitations

- **No live LLM provider responses in this environment**: `server/.env` holds
  placeholder keys, so live AI success (`source:'ai'`, `provider:'gemini'|'groq'`)
  could not be exercised here; UI honestly shows the `stats template` badge and
  all provider success/fallback/hallucination paths are covered by mocked Jest tests.
- **No public deployed URL**: Prompts 12/13 were executed against the real local
  backend. Smoke and load scripts are written to accept any deployed `BASE_URL`;
  deployed-link numbers are not claimed.
- **Admin telemetry is process-local**: `runtimeMetrics` (AI/fallback counts,
  last 20 errors) resets on restart and reflects a single Node process;
  multi-instance central metrics are PROPOSED, not implemented.
- **External k6/Artillery** are not installed; the included Node `ws` load harness
  (Prompt 13) is the executed 50-client test.
- **Verification-only rate-limit override**: local CDP/smoke/load runs used
  `RATE_LIMIT_MAX=5000`; production code default remains `100` per 15 min.

Other docs: [`UI_AUDIT.md`](docs/UI_AUDIT.md),
[`TEST_REPORT.md`](docs/TEST_REPORT.md),
[`ARCHITECTURE.md`](docs/ARCHITECTURE.md),
[`DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md),
[`WALKTHROUGH.md`](docs/WALKTHROUGH.md), [`DEPLOY.md`](docs/DEPLOY.md).
