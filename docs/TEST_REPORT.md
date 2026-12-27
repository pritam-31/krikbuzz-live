# Krikbuzz Live - Test Report

## Status: ✅ ALL EXECUTED CHECKS PASSING

- **Jest**: 17 suites, 177 tests passing (`npm test`)
- **Client build**: Vite production build succeeds (150 modules)
- **Real integration**: MongoDB + Express + native `ws` cycle verified end to end
- **Desktop UI state matrix (Prompt 11)**: 52/52 passed
- **WS reconnect (real backend stop/restart)**: 8/8 passed
- **Mobile 360/768 + keyboard-only walkthrough**: 35/35 passed
- **Contract smoke (Prompt 12, real backend)**: 16/16 passed
- **50-client WS load ≥5 min + reconnect replay (Prompt 13)**: 7/7 passed
- **Security pass (Prompt 14)**: 5/5 new security tests passed, headers/CORS/403 verified
- **PWA bonus (Prompt 16, CDP installability + offline check)**: 9/9 passed;
  Lighthouse CLI unavailable offline (no score claimed)

---

## Automated tests

```bash
cd server && npm test -- --runInBand
```

| Suite | Coverage |
|---|---|
| `predictionScoring.test.js` | All 9 matrix combinations; bucket boundaries; extras; validation |
| `prediction.test.js` | First-ball lock; idempotent scoring; 10/3/0 points; void; no double scoring; leaderboard broadcast |
| `prediction.api.test.js` | 401/400/409/201 contracts; duplicate + simultaneous submit; innings/over validation |
| `engine.test.js` | Seedable RNG; ball types; wicket restrictions; legal balls; over completion; extras |
| `auth.route.test.js` | Signup/login; role injection; generic 401; admin-only 403 |
| `chat.test.js` | 280-char validation; per-user 5/10s limiter + Retry-After; local abuse/link/spam/repeated-char rules; LLM allow/reject; provider-down fail-closed; no save/broadcast on 422; paginated GET |
| `ai.test.js` | Gemini parse; Groq fallthrough; malformed response; template fallback; moderation JSON allow/reject; malformed provider response never allows |
| `providers.test.js` | Module 9 adapters: placeholder keys ignored; Gemini primary; Groq fallback; per-call timeout aborts hung provider |
| `commentary.test.js` | Facts/prompt; invalid output (empty/long/invented number/repeat) rejected; AI line stored + broadcast without `seq`; duplicate `(matchId, seq)` prevented; template fallback; queue timeout + 2 retries with backoff; both providers down -> fallback; bounded backlog drops oldest low-priority job; priority ordering |
| `commentary.decouple.test.js` | Simulator `step()` persists score while provider calls are pending; AI outage still advances score and stores fallback |
| `commentary.api.test.js` | `GET /commentary` chronological projection with `ballSeq`/`source` (never `seq`) |
| `ask.test.js` | Deterministic intent detection for all 10 intents; future-prediction + unknown refused; backend facts via aggregations match fixtures; each intent returns correct numbers; prompt contains only facts JSON + untrusted question; valid LLM answer accepted; hallucinated number and player rejected -> stats template; LLM down/exception fallback; injection never reaches LLM; missing data refusal |
| `ask.api.test.js` | 401/400 auth + validation; oversize/empty; invalid input does not consume quota; success + refusal contracts; hallucination rejected; per-user 10/min limiter -> 429 + Retry-After; other users unaffected |
| `websocket.test.js` | Event `type` vs `ballType`; buffer/flush; de-dup; broadcast; no full replay without `since`; `serverTs` on ball payload |
| `user.model.test.js` | bcrypt hashing/comparison |
| `admin.test.js` | `/admin/stats` telemetry snapshot, error ring bound, counter increments, admin-only guards, simulator status |
| `security.test.js` | Helmet headers, CORS allow-list 200/403, rate-limit headers, 500 error sanitisation (no stack/secret leakage), admin 401/403 |

Latest run (`npm test`, 2026-12-23):
```
Test Suites: 17 passed, 17 total
Tests:       177 passed, 177 total
Snapshots:   0 total
Time:        4.497 s
```

## Client build

```bash
cd client && npm run build
# ✓ 150 modules transformed
# ✓ built in ~3.5s (dist/assets/index-B3wz7Dbl.js)
```

---

## Real end-to-end cycle (MongoDB + WS)

MongoDB was started locally with Podman:

```bash
docker run -d --name krikbuzz-mongo -p 27017:27017 docker.io/library/mongo:7
```

Admin seeded once, then the server started:

```bash
cd server
ADMIN_EMAIL=admin@krikbuzz.local ADMIN_PASSWORD=AdminPass123 \
  node ../scripts/seed-admin.js
npm start
```

Then:

```bash
node demo_prediction_cycle.js
```

Observed output (final run):

```
=== Module 7: REAL prediction cycle ===
1. Simulator paused (existing pending entries voided).
2. Fan signed up: fan-...@example.com
3. Server says predictable = innings 1, over 1 (seq #226).
4. Prediction ... created: status=pending, bucket=6-10.
5. WebSocket connected with replay cursor; stepping deliveries…
   step  1 -> seq #227, status=locked
   ...
   step  7 -> seq #233, status=scored

=== RESULT ===
status:        scored
points:        3
actual runs:   4 (0-5)
WS ball events:7
WS leaderboard:received
leaderboard:   #2 Demo Fan - 3 pts

✅ Full cycle verified: pending -> locked -> scored -> ranked, simulator resumed.
```

The predicted bucket (6–10) was adjacent to the actual bucket (0–5), so the
server awarded exactly 3 points.

### Simulator calibration

The weighted ball-type distribution was checked against the real service's
seeding strategy (a fresh RNG per ball, seeded from the never-resetting `seq`)
over 200 simulated 20-over innings:

| Metric | Result |
|---|---|
| Run rate | 8.33 rpo |
| Wickets per 20 overs | 5.8 |
| Over totals 0–5 / 6–10 / 11+ | 26.7% / 45.9% / 27.4% |

All three prediction buckets occur frequently, and the scoring stays realistic.

A regression test (`engine.test.js`) asserts that consecutive sequence seeds
produce a varied first ball type. This caught a real bug where an earlier
xorshift variant re-seeded with fixed companion state words and made every live
delivery a `3`; the generator now uses mulberry32 with proper seed avalanche.

This confirms the golden rule in practice: each ball is validated, applied to
authoritative state, persisted, and **then** broadcast; prediction evaluation
and leaderboard fan-out ran off the tick's critical path.

## Real Module 8 chat smoke (MongoDB + REST + WS)

Run against the same local server. AI keys are placeholders in this environment,
so moderation correctly uses the local-rule fallback and stores
`moderationStatus: 'fallback'`.

```
1. Valid message + live WS broadcast
   POST -> 200 { username: 'Chat valid', moderationStatus: 'fallback', hasId: true }
   WS   -> { type: 'chat', username: 'Chat valid', text: 'What a boundary! ...' }
   GET  -> 200 { total: 1, page: 1, storedValidMessage: true }

2. Abusive message -> 422, not stored
   POST -> 422 {
     code: 'ABUSIVE_MESSAGE',
     reason: 'Please keep chat respectful - abusive or hateful language is not allowed.',
     stored: false
   }

3. Per-user rate limit -> 6th message 429 + Retry-After
   statuses -> 200, 200, 200, 200, 200, 429
   Retry-After -> 10 retryAfter -> 10

✅ Module 8 real smoke passed
```

MongoDB verification:

```js
// db.chats.findOne(...)
{ userId: ObjectId(...), matchId: 'demo', text: 'What a boundary! ...',
  moderationStatus: 'fallback', createdAt: ISODate(...) }

// db.chats.getIndexes()
{ name: 'chat_match_created', key: { matchId: 1, createdAt: 1 } }
```

The abusive message was rejected before the save step, so it never appeared in
the collection or in a WS event. Pagination was also checked against the real
collection:

```
GET ?page=1&limit=3 -> { page: 1, total: 6, hasMore: true,  count: 3 }
GET ?page=2&limit=3 -> { page: 2, total: 6, hasMore: false, count: 3 }
```

## Real Module 9 commentary smoke (AI keys disabled)

Run against the local server with placeholder AI keys, so every provider call
fails and the queue must fall back to the deterministic template. The script
connects to `/ws/matches/demo?since=<latestSeq>` and records ball/commentary
events in real time:

```
health: {"status":"ok"}
score before: { seq: 1942, runs: 181, wickets: 4, over: 20, legalBalls: 3 }
score after:  { seq: 1947, runs: 187, wickets: 4, over: 21, legalBalls: 2 }
balls received: 5 commentary received: 5

+1.31s  ball seq=1943
+2.08s  commentary ballSeq=1943 source=fallback hasSeqKey=false
+4.34s  ball seq=1944
+5.11s  commentary ballSeq=1944 source=fallback hasSeqKey=false
+7.37s  ball seq=1945
+8.14s  commentary ballSeq=1945 source=fallback hasSeqKey=false
+10.39s ball seq=1946 (FOUR)
+11.16s commentary ballSeq=1946 source=fallback hasSeqKey=false
+13.42s ball seq=1947
+14.19s commentary ballSeq=1947 source=fallback hasSeqKey=false

history sources: 1944:fallback, 1945:fallback, 1946:fallback, 1947:fallback
mongo aiCommentaries docs: 10
unique index: { key: { matchId: 1, seq: 1 }, unique: true,
                name: 'uniq_commentary_match_seq' }
duplicate insert blocked: true (code 11000)
WS line persisted: true status=fallback hasFacts=true
```

This proves the scoreboard keeps advancing every ~3s even though no AI provider
is reachable. The retry backoff (250ms + 500ms) delays the template line by
~0.77s, never the next ball. The AI-success path (`source:'ai'`) is covered by
`commentary.test.js`, which mocks provider output and asserts storage +
broadcast.

## Real Module 10 "Ask the Match" smoke (MongoDB + REST, AI keys disabled)

Run against the local server. To verify exact numbers against the database, the
smoke seeded an isolated `ask-smoke` match (India chasing 180: 120/4 after 40.0
overs, target 180) plus 15 deliveries, called the real authenticated API, then
cleaned the isolated match up. AI keys are placeholders, so answers use the
stats templates and `provider: "template"` (the mocked provider tests cover the
LLM path, hallucination rejection and injection safety).

```
health: {"status":"ok"}
no token -> 401 NO_TOKEN
PASS [current_score] What is the current score?
     -> India are 120/4 after 40.0 overs against Australia (run rate 3.00).
PASS [current_run_rate] What's the current run rate?
     -> Current run rate: 3.00 from 40.0 overs (120/4).
PASS [wickets_fallen] How many wickets have fallen?
     -> 4 wickets have fallen — India are 120/4 after 40.0 overs.
PASS [top_scorer] Who is the top scorer?
     -> Top scorer: BAT-1 with 20 runs.
PASS [leading_wicket_taker] Who is the leading wicket-taker?
     -> Leading wicket-taker: BOWL-3 with 2 wickets.
PASS [last_over_events] What happened in the last over?
     -> Over 40: 1, 4, W, 0, 2, 1 — 8 runs and 1 wicket.
PASS [last_ball] What was the last ball?
     -> Last ball: 1 from BOWL-4 to BAT-3, 1 run added.
PASS [batting_bowling] Who is batting and bowling?
     -> BAT-1 and BAT-2 are batting; BOWL-3 is bowling.
PASS [runs_required] How many runs are required?
     -> India need 60 runs from 60 balls (required rate 6.00) to reach 180.
PASS [innings_summary] -> India are 120/4 after 40.0 overs (run rate 3.00)
     against Australia. Top scorer: BAT-1 with 20 runs. Leading wicket-taker:
     BOWL-3 with 2 wickets.
PASS refusal (future prediction) -> I can't verify that from the match data.
PASS refusal (unknown intent) -> I can't verify that from the match data.
PASS refusal (injection / out of scope) -> I can't verify that from the match data.
PASS injection with supported intent -> Top scorer: BAT-1 with 20 runs.
PASS empty -> 400 INVALID_QUESTION
PASS oversize -> 400 QUESTION_TOO_LONG
PASS 11th question -> 429 RATE_LIMITED Retry-After=60
ALL ASK SMOKE CHECKS PASSED
```

DB verification notes: `BAT-1` aggregated to 20 runs across the two seeded overs;
the run out was excluded from `BOWL-3`'s wicket count (2 wickets from caught +
bowled only); the last-over events/run totals matched the six deliveries in
over 40. Rate limiting is keyed by the JWT user id (10 questions/minute).

## Manual live checks

```bash
curl http://localhost:4000/api/health
# {"status":"ok"}

TOKEN=<fan jwt>
curl -o /dev/null -w '%{http_code}' -X POST http://localhost:4000/api/matches/demo/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"text":"you idiot"}'
# 422

# 6 rapid valid messages -> 6th returns 429

curl -X POST http://localhost:4000/api/matches/demo/ask \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"What is the current score?"}'
# {"success":true,"answer":"...","provider":"template","intent":"current_score"}

curl -X POST http://localhost:4000/api/matches/demo/ask \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"question":"Who will win?"}'
# {"success":true,"answer":"I can't verify that from the match data.","provider":"rules","intent":null}
```

## Load-test harnesses

Ready to run where the tools are installed (not executed in this environment):

- `load/k6.js` – `k6 run load/k6.js` (WS connect + REST polling under load)
- `load/artillery.yml` – `artillery run load/artillery.yml`

## Notes

- Unit/route tests use in-memory model mocks, so they run without MongoDB.
- Real integration requires the local MongoDB container above (or Atlas).
- `seq` continuity and the unique `(matchId, seq)` index were exercised across
  the pause/step/resume cycle.
- AI provider tests mock `fetch`; no API key or outbound call is needed.
- Live provider responses could not be exercised locally because `server/.env`
  still contains placeholder keys; fallback/local paths and mocked AI paths are
  both covered.

---

## Prompt 11 — UI state acceptance matrix (headless Chrome CDP, real backend)

Every page × every verified state below was exercised against the real local
backend (`http://localhost:4000`, real MongoDB) with isolated per-tab browser
contexts. `52/52` desktop checks passed with `0` console errors.
Network-error / 401 states that cannot be produced by the public server contract
(e.g. `/score` has no auth, chat history GET is public) are explicitly labelled
as forced CDP responses or forged JWTs, never claimed as real server rejections.

| Page | Verified states (PASS) |
|---|---|
| **Home** `/` | loading skeleton (`data-state=loading`, 9 skeletons); ready from held response (`ready`, score rendered, CTA present); network error + Retry → ready; empty (`"No live matches yet"`) |
| **Auth** `/auth` | ready sign-in form (`email`, `password`); submitting busy (`loading`, `aria-busy` while `POST /auth/login` held); network failure inline `[role=alert]`; real server 401 credentials error (`"Invalid credentials - email or password incorrect"`); real login 200 stores token and navigates to `/` |
| **Live** `/live/demo` | loading skeleton (scoreboard + panels); ready + WS `live` + commentary/leaderboard panels; page network error + Retry → ready; 404 empty (`"Match not found"`); 401 unauthorized (`data-state=unauthorized`, forced 401 on `/score` + forged JWT); panel errors on commentary & leaderboard + Retry → recovered; panel empty states |
| **Predictions** `/predictions` | unauthenticated → `/auth` redirect (protected route); loading skeleton; ready target (3 buckets) + empty/ready history; target network error + Retry → ready; history network error + Retry → recovered; history empty (`"No predictions yet"`); real submit feedback (`"Locked in: 0-5 for over 6."`); 401 unauthorized (real 401 from forged JWT on history) |
| **Leaderboard** `/leaderboard` | loading skeleton (24 skeletons); ready + WS `live` badge; network error + Retry → ready; empty (`"No scored predictions yet"`) |
| **Chat** `/chat` | unauthenticated → `/auth` redirect; loading skeleton; ready + WS `live` badge; network error + Retry → recovered; empty (`"No messages yet"`); real 422 moderation toast (`"Message rejected: Please keep chat respectful…"`); 401 on send → unauthorized (real 401 from forged JWT on `POST /chat`) |
| **Ask** `/ask` | unauthenticated → `/auth` redirect; greeting empty state + 9 suggestion chips; loading bubble (`"Checking match data…"`); real answer + provider badge (`"stats template"`); network error bubble + Retry; 429 rate-limit message with `Retry-After` surfaced (`"Too many questions Try again in 45s."`); 401 unauthorized (real 401 from forged JWT on `POST /ask`) |
| **Admin** `/admin` | unauthenticated → `/auth` redirect; **403 forbidden page for fan** (`data-state=forbidden`, no Admin nav, `0` `/admin/stats` calls); 401 unauthorized (real 401 from forged admin JWT); loading skeleton; error + Retry → ready; 404 empty (`"Match not found"`); ready telemetry + real WS client count (`seq`, `cycle`, `ws`, `sim`, `queued`, `fallback`, `errors`); Pause → Step (`seq` +1 while paused) → Resume; Reset increments `cycle`; errors empty state (`"No errors recorded"`) |

**Not claimed**: no live LLM provider-success UI state (`source:'ai'` / Gemini /
Groq badges) because `server/.env` keys are placeholders; the UI honestly shows
`stats template`. Mocked provider success is covered in `ai.test.js` /
`commentary.test.js` / `providers.test.js`.

### Reconnect verification (real backend stop/restart) — 8/8 PASS

Backend was actually killed (`pkill -f '^node server.cjs'`) and restarted while
three browser tabs were open; all sockets closed by the new graceful shutdown
path:

```
PASS [All 3 tabs] baseline live — Live, Leaderboard and Chat WS badges data-state="live"
PASS [Live /live/demo] reconnecting on backend stop — badge="Reconnecting…", banner="Connection lost — reconnecting to the live feed… Showin…", last known score still visible
PASS [Leaderboard /leaderboard] reconnecting on backend stop — badge="Reconnecting…"
PASS [Chat /chat] reconnecting on backend stop — badge="Reconnecting…", banner="Reconnecting to live chat… New messages will sync when the c…"
PASS [Backend] restart — GET /api/health → 200
PASS [Live /live/demo] recovered to live + refetched panels — badge live again, banner cleared, refetched: GET /api/matches/demo/commentary, GET /api/matches/demo/leaderboard
PASS [Leaderboard /leaderboard] recovered to live + refetched snapshot — badge live again, REST snapshot refetched after reconnect
PASS [Chat /chat] recovered to live + history resynced — badge live again, banner cleared, chat history re-fetched (3 GETs total)

=== RECONNECT SUMMARY: 8/8 passed ===
```

### Mobile 360 / 768 + keyboard-only walkthrough — 35/35 PASS

- All 8 pages at both **360×780** and **768×900**: `document.documentElement.scrollWidth
  === innerWidth` (`360`/`768`), zero overflowing elements, full-page PNGs saved
  in `/tmp/opencode/shots/mobile-<page>-<width>.png` and visually inspected as
  contact sheets `sheet-360.png` / `sheet-768.png`.
- Keyboard-only Tab/Enter/Space/Arrow walkthrough on all 8 pages: every focusable
  stop showed a `:focus-visible` outline (`2px solid`) or the radio label
  `focus-within:ring-2` ring, nothing focused outside the viewport, first Tab =
  visible `"Skip to content"` link + Enter moves focus to `#main-content`, Enter
  activates Home CTA and Live CTA, Enter on Auth "Sign up" tab switches form,
  ArrowRight changes prediction bucket (`0-5 → 6-10`), Enter submits prediction,
  Enter on Leaderboard "Refresh" fires a GET, typing + Tab + Enter sends a chat
  message, suggestion chip + typed question both answer via Enter, and Enter on
  Admin Pause → Resume returns the simulator to `Running`.

---

## Prompt 12 — Contract smoke (`npm run smoke -- http://localhost:4000`)

Real output (final run; `scripts/smoke.js BASE_URL`, non-zero exit on any FAIL):

```
Krikbuzz smoke · BASE_URL=http://localhost:4000 · run=1798038371617-lqq0wp

PASS GET /api/health — 200 {"status":"ok"}
PASS POST /api/auth/signup (fan only) — 201 role=fan
PASS POST /api/auth/login — 200 token received
PASS POST /api/auth/login (admin) — 200 admin token received
PASS GET /api/matches — 200 1 match(es), demo latestSeq=4290
PASS GET /api/matches/demo/score — 200 47/2 cycle=26
PASS GET /api/matches/demo/balls?since= — 200 since=4280 → 10 balls, nextSince=4290
PASS GET /api/matches/demo/predictable — 200 innings=1 over=8 status=live
PASS POST + GET /api/matches/demo/predictions — POST 201, GET 200 (1 predictions)
PASS GET /api/matches/demo/leaderboard — 200 8 ranked player(s)
PASS POST + GET /api/matches/demo/chat — POST 200, GET 200 (13 messages)
PASS POST /api/matches/demo/ask — 200 provider=template, intent=current_score
PASS GET /api/matches/demo/admin/stats (admin) — 200 latestSeq=4290 ws=0 errors=20
PASS POST /api/matches/demo/simulate (fan → 403) — 403 FORBIDDEN
PASS POST /api/matches/demo/simulate (admin resume) — 200 action=resume
  [ws] connected ws://localhost:4000/ws/matches/demo?since=4290
PASS WS /ws/matches/demo?since= → 3 consecutive ball seqs — seqs=4291,4292,4293 (3 consecutive), serverTs on 3/3

=== SMOKE SUMMARY: 16/16 passed ===
```

---

## Prompt 13 — 50-client WebSocket load test (≥5 min, reconnect replay)

`node scripts/load/ws-load.js http://localhost:4000 300` against the real local
backend (`RATE_LIMIT_MAX=5000` override only; code default unchanged). No public
deployed `wss://` link was available, so this is local real-backend output, **not**
a claimed deployed-link run. 50 clients subscribed with `?since=<currentSeq>` for
300.2s; 10 were dropped and reconnected from their last `seq`.

```
Krikbuzz 50-client WS load · BASE_URL=http://localhost:4000 · duration=300s · clients=50
startSeq=4089 (cycle=25, simulator tick ~3s)

connected clients: 50/50

[reconnect] dropped 10 clients at 2026-12-23T15:00:21.194Z, lastSeqs=4174..4174
[reconnect] reconnecting with since=<lastSeq>, replay target=4178

================ LOAD TEST RESULTS ================
Duration:                 300.2s (required >= 300s)
Connected clients:        50/50
Seq window:               4090..4188 (99 balls)
Delivery success rate:    100.00% (4950/4950)
Missing sequence numbers: 0
Duplicate sequence nums:  0
Out-of-order live frames: 0
Client socket errors:     0
Live latency (ms):        samples=4910 p50=11.0 p95=16.0 max=19.0
Reconnect test:           dropped=10, replay target=4178, complete+ordered=true
Host CPU (backend proc):  avg 2.1% (56 samples; local /proc)
Host memory (RSS):        avg 106.8 MB (58 samples; local /proc)
==================================================
PASS 50 clients connected
PASS duration >= 300s
PASS delivery success rate >= 99%
PASS zero missing sequence numbers
PASS zero duplicate sequence numbers
PASS latency p95 <= 1000ms
PASS reconnect replay complete and in order

=== LOAD SUMMARY: 7/7 passed ===
```

Latency p95 `16.0 ms` (well below the 1000 ms threshold) and zero missing/duplicate
seqs, so no investigation/fix was required. `serverTs` (epoch-ms at ball
persistence) was added as an additive field to the ball WS payload;
`server/tests/websocket.test.js` asserts it and `scripts/smoke.js` confirmed
`serverTs on 3/3`. CPU/memory are the local `/proc` values of the single backend
process, not a hosted deployment's metrics.

---

## Prompt 14 — Security pass evidence

| Control | Evidence (actual) |
|---|---|
| Helmet headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Content-Security-Policy`, `Strict-Transport-Security` on `GET /api/health`; `security.test.js` |
| CORS allow-list | `Origin: http://localhost:5173` → `200` + `Access-Control-Allow-Origin: http://localhost:5173`; `Origin: https://evil.example` → `403 Forbidden` (controlled `Origin not allowed`, no stack trace); `security.test.js` |
| Rate limits | Global default `100/15min/IP` in code (`RateLimit-Policy: 100;w=900` header verified), chat `5/10s/user` + `Retry-After`, ask `10/min/user` + `Retry-After`; local verification runs used `RATE_LIMIT_MAX=5000` env override only |
| No secrets in git / bundle | `.env` ignored; scan of `client/dist/assets/*.js` and `*.css` for `JWT_SECRET`, `MONGODB_URI`, `AdminPass123`, `sk-[a-z0-9]{10,}` returned 0 matches; local `JWT_SECRET` = 64 random hex chars |
| No stack traces | `errorHandler.js` returns only `{ "error": "Internal Server Error" }` for unhandled errors (details go to the admin error ring); `security.test.js` asserts `supersecret`/`at secretFn`/`internal.js` never appear in the 500 body |
| Admin protection | `GET /admin/stats` and `POST /simulate`: no token → `401`, fan JWT → `403 FORBIDDEN`; UI hides Admin nav for fans and shows the `forbidden` page with 0 `/admin/stats` requests; `security.test.js`, `admin.test.js`, desktop matrix |
| JWT strength / bcrypt | HS256 signed with ≥32-char secret, `JWT_EXPIRES_IN=1h`; `user.model.js` bcrypt 10 rounds; `user.model.test.js` |
| Input validation | zod on auth/ask/predictions/chat; explicit guards on ball type, action, `since`, `limit`; Mongoose validation/cast errors → 400, duplicate key → 409 |

---

## Prompt 16 — Installable PWA bonus (CDP verification on production build)

Verified against `vite preview` (`http://localhost:4173`, built `dist`) with
headless Chrome CDP. **Lighthouse CLI was not installed** in this offline
environment, so no Lighthouse score is claimed; installability checks use the
same CDP `Page.getAppManifest` data Lighthouse consumes.

```
PASS Service worker registered & active — {"scope":"http://localhost:4173/","active":"activated","script":"http://localhost:4173/sw.js","controller":true}
PASS SW controls the client after reload — controller=true
PASS Web app manifest valid (CDP Page.getAppManifest, 0 errors) — name="Krikbuzz Live — AI Cricket Match Centre", short_name="Krikbuzz Live", display=standalone, icons=5, url=http://localhost:4173/manifest.webmanifest
PASS Manifest PNG icons load with correct dimensions — /icon-192.png 200 2480B valid; /icon-512.png 200 6465B valid; /icon-192-maskable.png 200 2151B valid; /icon-512-maskable.png 200 5683B valid
PASS Last known score cached in localStorage — seq=#4416, 205/7, savedAt=2026-12-23T15:12:39.207Z
PASS Offline banner shows "Offline – last known score at <time>" + score — Offline – last known score at 08:42 PM205/7 · 27.2 ov · seq #4416Reconnecting automatically…
PASS Offline reload serves cached app shell + assets — h1="Krikbuzz Live", navLinks=6, banner=true
PASS No live API while offline (banner uses last known score) — network-error
PASS Reconnect clears offline banner and refetches live score — banner cleared, live seq=#4417 > cached #4416

=== PWA SUMMARY: 9/9 passed ===
```

`sw.js` caches the app shell, `/assets/*`, and (for same-origin API proxy setups)
the last `/api/matches/demo/score`; `api.js` also stores the last score in
`localStorage` so the offline banner works when the API lives on a separate
origin (local dev / Vercel + Render). Auth, predictions, chat, ask, simulate and
admin endpoints are never cached. On reconnect the banner clears, queries
invalidate, and `useMatchSocket()` replays missed balls via `?since=<lastSeq>`.
