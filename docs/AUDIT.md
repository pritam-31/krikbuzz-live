# Krikbuzz Live — Strict Hackathon Audit (Prompt 15)

Date: 2026-12-23 · Scope: all mandatory requirements from Modules 1–11 and
Prompts 11–14. **No new features were added in this audit.** Only two FAIL-level
security defects found during the Prompt 14 security pass were fixed before the
audit (CORS rejection returned `500` instead of `403`; unhandled `500` leaked
internal error messages), and the full suite was re-run after each change.

Legend: **PASS** = implemented and verified with real executed evidence;
**PARTIAL** = implemented and verified via mocks/local fallback, but one
environment-dependent condition could not be exercised here; **FAIL** =
mandatory requirement missing or broken.

| # | Checklist item | Verdict | Evidence (actual results) |
|---|---|---|---|
| 1 | Real-time ball-by-ball updates over native `ws` (no Socket.IO), gap-free `seq` replay | **PASS** | `server/src/websocket/engine.js` registers clients before replay and de-duplicates buffered events; `server/tests/websocket.test.js`; `scripts/smoke.js` PASS `WS … 3 consecutive ball seqs — seqs=4291,4292,4293, serverTs on 3/3`; 50-client load `100.00% (4950/4950)`, `0` missing, `0` duplicates, `0` out-of-order (`docs/TEST_REPORT.md`) |
| 2 | Single authoritative MongoDB match state, restart-safe `seq` that never resets | **PASS** | `matches.latestSeq` + conditional `findOneAndUpdate`; unique `(matchId, seq)` on `balls`; `TICK_MS` restart resumes from DB (`"🏏 Simulator started (tick 3000ms, seq continues from DB)"`); admin `reset` increments `cycle` while `seq` continues (desktop matrix PASS); `docs/DATABASE_SCHEMA.md`, `docs/DEPLOY.md` |
| 3 | Simulator ≥1 ball/3s with MongoDB lease; admin-only pause / resume / step / reset | **PASS** | `server/src/simulator/service.js` (`TICK_MS=3000`, `LEASE_MS=TICK_MS+5000`, self-scheduling `setTimeout`); admin `POST /simulate` PASS `fan → 403 FORBIDDEN`, `admin resume → 200`; desktop matrix PASS `Pause → Step (seq+1 while paused) → Resume`, `Reset increments cycle`; `/api/health` + `simulator.running=true` live |
| 4 | Predictions lifecycle `pending → locked → scored/void`, 10/3/0 matrix, leaderboard | **PASS** | `predictionScoring.test.js` (9 matrix combos + boundaries + extras); `prediction.test.js`, `prediction.api.test.js`; real end-to-end `node demo_prediction_cycle.js` output in `docs/TEST_REPORT.md` (`status: scored, points: 3, WS leaderboard: received`); smoke PASS `POST + GET /predictions`, `GET /leaderboard` |
| 5 | Moderated fan chat (422 abuse, 429 per-user limiter, LLM + fail-closed local fallback) | **PASS** | `chat.test.js`, `ai.test.js`; real smoke in `docs/TEST_REPORT.md` (`422 ABUSIVE_MESSAGE`, `stored: false`; 6th message `429` + `Retry-After: 10`); UI matrix PASS real `422` moderation toast and `429`/401 states; `moderationStatus: 'fallback'` stored when keys disabled |
| 6 | AI commentary decoupled from score tick, bounded queue, fact validation, template fallback | **PARTIAL** | Implemented: `server/src/ai/*` concurrency 2, timeout, 2 retries, priority, overflow drop, numeric-in-facts validation, `aiCommentaries` unique `(matchId, seq)`. Verified: `commentary.test.js`, `commentary.decouple.test.js`, `commentary.api.test.js`; real smoke 5 balls / 5 fallback lines, score advanced every ~3s with all keys disabled. **Not exercised locally**: live provider success `source:'ai'` (placeholder keys in `server/.env`; mocked provider paths pass in Jest) |
| 7 | Ask the Match: deterministic intents, MongoDB-verified facts, LLM phrasing, hallucination refusal, 429 | **PARTIAL** | Implemented: `server/src/ask/*` + `askMiddleware.js`, 10 intents, `Ball.aggregate`, number/player validation, fixed refusal, 10/min/user. Verified: `ask.test.js`, `ask.api.test.js`; real isolated-match smoke (`docs/TEST_REPORT.md`) passed all 10 intents, refusals, injection, 400/429; smoke PASS `provider=template, intent=current_score`; UI shows 429/401. **Not exercised locally**: live LLM success response (placeholder keys; mocked Jest covers it) |
| 8 | JWT auth + bcrypt 10 rounds, signup always `fan`, protected routes | **PASS** | `auth.route.test.js`, `user.model.test.js`; smoke PASS signup `role=fan`, login fan + admin; UI matrix PASS protected-route redirects and forged-JWT real `401` on `/predictions`, `/chat`, `/ask`, `/admin/stats`, `/matches/demo/score`, `/matches/demo/simulate` |
| 9 | Security: helmet, CORS allow-list, rate limits, no secrets in git/bundle, no stack traces, input validation | **PASS** | `security.test.js` (5 tests) + live curl: helmet headers present, allowed origin `200` + ACAO, `https://evil.example` → `403`, `500` returns only `{"error":"Internal Server Error"}`, admin `401`/`403`; global default `100/15min/IP` (`RateLimit-Policy` header), chat `5/10s`, ask `10/min`; `.env` gitignored, `client/dist/assets` secret scan = 0 matches; zod/explicit validation mapped to `400`/`409` |
| 10 | Admin dashboard (403 for fans), full UI state coverage, consistent dark-navy design, mobile 360/768, keyboard-only | **PASS** | Desktop matrix `52/52` PASS across Home/Auth/Live/Predictions/Leaderboard/Chat/Ask/Admin (loading, ready, empty, error+Retry, 401, 403, panel states), 0 console errors; fan `/admin` → `data-state=forbidden`, no Admin nav, 0 `/admin/stats` calls; reconnect `8/8` PASS on real stop/restart; mobile+keyboard `35/35` PASS, zero horizontal overflow at 360/768, focus-visible outlines, skip link, arrow/Enter keyboard actions (`docs/TEST_REPORT.md`) |
| 11 | Automated tests + deployed-link smoke + 50-client ≥5-min load with latency/reconnect/CPU-memory | **PARTIAL** | `npm test` → **17 suites / 177 tests PASS**, client build clean (150 modules); `npm run smoke -- http://localhost:4000` → **16/16 PASS**; `scripts/load/ws-load.js` real 300.2s run → **7/7 PASS** (`p50=11.0ms`, `p95=16.0ms`, `max=19.0ms`, `4950/4950`, `0` gaps/dups, drop-10 replay complete+ordered, backend CPU 2.1%, RSS 106.8 MB). **Not exercised**: a public deployed `wss://` URL (none provisioned); both scripts accept any `BASE_URL` and are documented for deployed runs |
| 12 | Complete docs: README, ARCHITECTURE diagram + PROPOSED 100k-fan section, API_CONTRACTS, DATABASE_SCHEMA, WALKTHROUGH (6–8 min), DEPLOY hardening, TEST_REPORT with only real results | **PASS** | `README.md` (live/local URL, setup, env, tests/smoke/load, contracts/errors, WS protocol/reconnect, design decisions, known issues, demo admin creds); `docs/ARCHITECTURE.md` (Mermaid diagram + **PROPOSED / UNIMPLEMENTED** 100,000-fan table); `docs/API_CONTRACTS.md` (`/admin/stats`, `serverTs`, 500 sanitisation); `docs/DATABASE_SCHEMA.md`; `docs/WALKTHROUGH.md` (timed 0:00–8:00 demo); `docs/DEPLOY.md` (env, `/api/health` uptime, restart-safe seq, `wss`, hardening); `docs/TEST_REPORT.md` updated to 17/177 with real outputs only |

## Summary

- **PASS**: 9 · **PARTIAL**: 3 · **FAIL**: 0
- All 3 PARTIAL verdicts are **environment limitations**, not missing mandatory
  code: (a) placeholder LLM keys mean live provider-success responses could not
  be exercised (template fallback + mocked provider tests cover the behaviour),
  and (b) no public deployed backend URL was provisioned, so smoke/load ran
  against the real local backend with real MongoDB. Both facts are stated in
  `README.md` and `docs/TEST_REPORT.md` without fabricated claims.
- Fixes made immediately before this audit (Prompt 14 security pass), each
  followed by a full `npm test` re-run (`17/177 PASS`):
  1. `server/src/config/app.js` + `server/src/middleware/errorHandler.js`:
     CORS allow-list rejection now returns controlled `403` via `statusCode`
     instead of an unhandled `500`.
  2. `server/src/middleware/errorHandler.js`: unhandled `500` responses return
     only `{"error":"Internal Server Error"}`; details retained in the
     process-local admin error ring (`runtimeMetrics.js`).
- **Prompt 16 (PWA bonus)** proceeded because there are no FAIL items affecting
  mandatory requirements: manifest + 192/512 (any/maskable) icons, active/controlling
  service worker caching shell + last score, `"Offline – last known score at <time>"`
  banner, and graceful reconnect/replay verified **9/9 PASS** via CDP on the
  production build (`docs/TEST_REPORT.md`). Lighthouse CLI could not be installed
  offline, so no Lighthouse score is claimed.
