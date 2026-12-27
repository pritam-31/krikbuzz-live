# Krikbuzz Live - Architecture Documentation

## Overview
Krikbuzz Live is an AI-powered real-time cricket match centre built as a solo project for the India AI Open Round 2 (Full Stack track). The application provides live ball-by-ball commentary, predictions, chat, and leaderboard functionality for cricket matches.

## Technology Stack

### Frontend
- **React** + **Vite** for fast development and HMR
- **React Router** for client-side routing
- **TanStack Query** for server state management
- **Tailwind CSS** for styling
- **Axios** for API requests

### Backend
- **Node.js** + **Express** web server
- **native `ws` WebSocket** (NOT Socket.IO) for real-time updates
- **MongoDB** (Atlas or local) + **Mongoose** ODM
- **JWT + bcryptjs** for authentication
- **zod** for env and auth input validation; explicit guards elsewhere
- **express-rate-limit** + **helmet** for security

### AI Integration
- **Gemini** (primary) for natural language questions
- **Groq/OpenRouter** (secondary) as fallback
- Template-based fallback when AI keys are unavailable

## System Diagram (Implemented)

```mermaid
flowchart LR
  subgraph Browser["Browser (React + Vite + Tailwind)"]
    UI["Pages: Home · Auth · Live · Predictions<br/>Leaderboard · Chat · Ask · Admin"]
    Q["TanStack Query (REST cache)"]
    WSClient["useMatchSocket() (native WebSocket<br/>reconnect + ?since= replay)"]
    UI --> Q
    UI --> WSClient
  end

  subgraph Backend["Node / Express (server.cjs)"]
    MW["helmet · CORS allow-list · rate limits<br/>JWT auth / requireAdmin · zod validation"]
    REST["REST routes (/api/*)"]
    Hub["native ws hub<br/>replay buffer + de-dup + clientCount"]
    Sim["Simulator lease loop<br/>(validate → compute → persist → emit)"]
    AI["Commentary queue + Ask service<br/>Gemini → Groq → OpenRouter → template"]
    Metrics["runtimeMetrics<br/>AI/fallback counters + last 20 errors"]
    MW --> REST
    REST --> Sim
    REST --> AI
    Sim -->|"ball:persisted (serverTs)"| Hub
    AI -->|"commentary / chat / ask"| Hub
    REST --> Metrics
    AI --> Metrics
  end

  DB[("MongoDB / Mongoose<br/>matches · balls · predictions<br/>chats · aiCommentaries · users")]
  LLM["External LLM providers<br/>(optional; template fallback)"]

  Q -->|"HTTPS REST"| MW
  WSClient <-->|"WSS /ws/matches/:id?since="| Hub
  REST <--> DB
  Sim <--> DB
  AI <--> DB
  AI -.-> LLM
```

## Key Directories

### Server (`server/src/`)
- `config/` - Database connection + Express app factory
- `models/` - Mongoose schemas (User, Match, Ball, Prediction, Chat, AiCommentary)
- `routes/` - Express route handlers (thin controllers)
- `middleware/` - Auth, chat rate limiting/abuse detection, ask validation +
  per-user limiter, error handler
- `ai/` - Module 9: provider adapters (`providers.js`), commentary prompt/
  validator/templates (`commentaryService.js`), bounded priority queue
  (`commentaryQueue.js`), simulator wiring (`index.js`)
- `ask/` - Module 10 "Ask the Match": deterministic intent rules (`intents.js`),
  backend MongoDB facts/aggregations (`facts.js`), prompt/validation/templates
  and orchestration (`askService.js`)
- `simulator/` - Pure rules engine (`engine.js`) + authoritative service (`service.js`)
- `websocket/` - Native `ws` hub, replay buffering and broadcasts
- `utils/` - AI answers/moderation, JWT, leaderboard aggregation, prediction scoring,
  process-local `runtimeMetrics.js` (admin telemetry)

### Client (`client/src/`)
- `pages/` - LiveMatchCentre, Predictions, Leaderboard, Chat, Ask AI, Admin, Auth, Home
- `layouts/` - RootLayout
- `context/` - AuthProvider, ThemeProvider, MatchSocketProvider; app-wide `AuthGate` in `main.jsx`
- `api.js` - Axios instance with the base URL from `VITE_API_URL`

### Root Directories
- `docs/` - Architecture, API contracts, database schema, test reports, walkthrough
- `tests/` - Jest/Vitest test files
- `scripts/` - Helper scripts
- `README.md` - Project documentation

## API Contracts

### Health Check
- `GET /api/health` -> `{"status":"ok"}`

### Authentication
- `POST /api/auth/signup {name,email,password}` -> JWT + user. Role is ALWAYS 'fan'.
- `POST /api/auth/login {email,password}` -> JWT + user

### Matches
- `GET /api/matches` -> List of matches
- `GET /api/matches/:id/balls?since=seq` -> `{"balls":[{"seq":11,"totalRuns":4,"type":"FOUR",...}]}`
- `GET /api/matches/:id/commentary?limit=50&since=seq` -> AI/template commentary history (`ballSeq`, `source`, `text`)
- `GET /api/matches/:id/score` -> Match score data
- `GET /api/matches/:id/predictable` -> server-chosen next unstarted over
- `POST /api/matches/:id/predictions {innings,over,bucket}` -> Buckets: "0-5","6-10","11+"
- `GET /api/matches/:id/predictions` -> caller's own prediction history
- `GET /api/matches/:id/leaderboard` -> Leaderboard data
- `GET /api/matches/:id/chat?page=1&limit=50` -> paginated moderated history
- `POST /api/matches/:id/chat {text}` -> validate → per-user 5/10s limit (429 +
  Retry-After) → local abuse/link/spam rules (422) → LLM moderation → save →
  broadcast `{type:'chat'}`
- `POST /api/matches/:id/ask {question}` (auth) -> deterministic intent -> facts
  from MongoDB -> LLM (facts only) -> number validation / stats template ->
  `{"answer":"...", "provider":"gemini"|"template"|"rules", "intent":"..."}`;
  unknown/prediction/missing data -> fixed refusal
- `POST /api/matches/:id/simulate` -> Admin only (`pause` / `resume` / `step` / `reset`)
- `GET /api/matches/:id/admin/stats` -> Admin only; match state, `latestSeq`,
  `cycle`, WS client count, simulator status/tick, AI queue stats, AI/fallback
  counters, and the last 20 runtime errors (in-memory, newest first)

### WebSocket
- `WS /ws/matches/:id?since=seq`
- Ball message: `{type:'ball',seq,matchId,innings,over,ball,ballType,totalRuns,wicket,serverTs,...}`
  (`type` is the event name; the delivery type is `ballType`; `serverTs` is the
  epoch-ms persistence time used for latency measurement)
- `seq` appears ONLY in ball messages
- Commentary message: `{type:'commentary', ballSeq, text, source, provider, createdAt}` -
  deliberately uses `ballSeq`, never `seq`
- Other event types (`state`, `leaderboard`, `chat`) use their own names
- Without `?since` the server sends a `state` snapshot instead of replaying all history

## Database Schema

### User Model
- `name`: String, required, trimmed
- `email`: String, required, unique, lowercase, valid email format
- `passwordHash`: String, required, `select: false` (hidden by default), bcrypt 10 rounds
- `role`: String, enum ['fan', 'admin'], default 'fan' — signup forces 'fan'

### Match Model
- `matchId`: String, required, unique, default 'demo'
- `status`: Enum ['live', 'break', 'completed'], default 'live'
- `runs`, `wickets`, `over`, `legalBalls`, `overRuns`, `cycle`, `innings`: authoritative state
- `latestSeq`: Number, default 0 (globally increasing, never resets)
- `lockedUntil`, `breakUntil`: simulator lease / break scheduling
- `toScore()` builds the public projection (`overs`, `runRate`, `requiredRate`)

### Ball Model
- `seq`: Number, required, globally increasing; unique compound index `{ matchId: 1, seq: 1 }`
- `matchId`, `cycle`, `innings`, `over`, `ball` (legal-ball position 1–6), `legal`
- `runs`, `extras`, `extrasType`, `totalRuns` (prediction buckets use `totalRuns`)
- `batsman`, `nonStriker`, `bowler`
- `wicket`, `dismissal`, `playerOut`, `fielder`
- `type`: Enum ['dot','1','2','3','FOUR','SIX','WICKET','WIDE','NO_BALL','BYE','LEG_BYE']

### Prediction Model
- `userId`, `matchId`, `cycle`, `innings`, `over`, `bucket` ('0-5' | '6-10' | '11+')
- `status`: 'pending' → 'locked' → 'scored' | 'void'
- `points`, `actualRuns`, `actualBucket`, `correct`, `lockedBallSeq`, `scoredAt`
- Unique index `{ userId, matchId, cycle, innings, over }`

### Chat Model (Module 8)
- `userId` (User ref), `matchId`, `text` (max 280)
- `moderationStatus`: 'ok' (LLM allowed) | 'fallback' (provider unavailable,
  local rules allowed)
- `createdAt`; index `{ matchId: 1, createdAt: 1 }`
- Rejected messages are never persisted or broadcast.

### AiCommentary Model (Module 9)
- Collection `aiCommentaries`; `matchId`, `seq`, `text`, `source` ('ai' | 'fallback'),
  `provider` ('gemini' | 'groq' | 'openrouter' | 'template'), `facts`, `createdAt`
- Unique index `{ matchId: 1, seq: 1 }` (`uniq_commentary_match_seq`) - a duplicate
  commentary job can never store or broadcast a second line
- Stored only after output validation (non-empty, max ~25 words / 240 chars, every
  numeric token must exist in the structured facts, no repeat of recent lines)

## Architecture Rules

### Golden Rule: validate ball -> compute new state -> persist to MongoDB -> THEN broadcast
- Commentary, prediction scoring, leaderboard are async and must never block the scoreboard
- One authoritative match state in MongoDB
- Atomic DB updates using $inc / findOneAndUpdate
- Unique compound index: (matchId, seq) prevents duplicate balls
- `seq` is globally increasing and never resets, even across match cycles

### Single Simulator Owner
- One backend instance owns the simulator
- Self-scheduling loop, not setInterval
- >= 1 ball every 3 seconds
- `POST /api/matches/:id/simulate` (admin only)

### Never Trust Client
- Never trust client-submitted scores, innings or over
- Server validates all input and computes authoritative state
- Secrets only in env vars, never exposed to frontend
- CORS allow-list only

### AI Integration Rules
- AI never overwrites match data
- LLM never computes stats; backend computes them and LLM only phrases them
- Template fallback when AI keys unavailable
- Chat moderation is fail-closed: local rules run first and are the fallback
  decision if the LLM is unavailable or returns malformed JSON. Only an
  explicit `{"allowed":true}` from a provider produces `moderationStatus:'ok'`.
- Commentary is generated ONLY from structured facts (seq, type, runs, extras,
  batsman, bowler, score, over.ball, wicket info) with an explicit no-invention
  rule. Provider chain: Gemini → Groq/OpenRouter → deterministic template stored
  as `source:'fallback'`. The queue is async/bounded (concurrency 2, per-job
  timeout, 2 retries with backoff, overflow drops old low-priority jobs to
  fallback); wicket/FOUR/SIX/over-end are prioritised. The simulator tick never
  awaits it - with all AI keys disabled the score still advances every 3s.
- Ask the Match never lets the LLM compute stats. Deterministic keyword/regex
  rules choose one of ten supported intents first; the backend then computes
  verified facts from MongoDB (including `Ball.aggregate` for top scorer and
  leading wicket-taker, excluding run outs). The provider only phrases the
  supplied facts JSON; its answer is rejected if it contains any number or
  player name absent from the facts. If the provider is down, timed out or
  rejected, a deterministic stats template is returned. Unknown/out-of-scope/
  prediction questions and missing data return the fixed refusal. The question
  is treated as untrusted data and injection attempts bypass the LLM entirely.

## Security

### Helmet Middleware
- Sets various HTTP security headers

### CORS
- Allow-list only origin from env var
- Credentials supported

### Rate Limiting
- Global: 100 requests per 15 minutes per IP
- Chat: max 5 messages per 10 seconds per **user id** (not IP), with
  `Retry-After` on 429

### Input Validation
- All input validated centrally
- Zod/JS schemas for ball, prediction, ask, chat
- Central error handler with safe error messages
- MongoDB sanitization against NoSQL injection

### Error Handling
- Central error handler middleware
- Mongoose validation errors -> 400
- Duplicate key errors -> 409
- Cast errors -> 400
- JWT errors -> 401
- Custom ErrorResponse class for consistent errors

## What Breaks First at 100,000 Fans — **PROPOSED / UNIMPLEMENTED**

> **Status: PROPOSED ONLY.** None of the mitigations below are implemented in this
> project. The implemented system is a single Express process with an in-process
> `ws` hub and one MongoDB-backed simulator lease. These are design notes for a
> future scaling pass, not claims about the running app.

| Order | What breaks first | Why (in current design) | Proposed mitigation (unimplemented) |
|---|---|---|---|
| 1 | WebSocket fan-out on one Node process | One `ws` server serializes each ball once but sends to every socket on the same event loop; 100k TCP sockets + 50 MB/s of frames saturate one process | Horizontal shard of WS gateway processes + Redis Pub/Sub fan-out; sticky routing; per-match partition by `matchId` |
| 2 | Reconnect replay storm | Every disconnect/reconnect issues `?since=` and replays from MongoDB; a network blip with 100k clients causes a thundering herd of DB reads | Coalesced/cached replay ring (Redis Streams or in-memory last-N balls per match) + jittered exponential backoff |
| 3 | MongoDB hot document | Every 3s tick updates the single `matches` document via `findOneAndUpdate`; commentary/leaderboard/chat reads also hit the same cluster | Read replicas for projections; cache authoritative score in Redis; shard by `matchId` once there are many matches |
| 4 | Chat & Ask provider quotas | Per-user limits do not cap aggregate outbound LLM calls; 100k fans exhaust provider rate limits | Global LLM token budget + circuit breaker + larger template fallback share |
| 5 | Admin telemetry inconsistency | `runtimeMetrics` is in-memory per process; with >1 instance, `/admin/stats` shows only one process's counts | Central metrics store (Redis/Prometheus) with per-instance labels |
| 6 | Single simulator lease | Only one instance ticks (correct for consistency), so it is a single point of failure | Lease heartbeat + fast failover on `lockedUntil` expiry (already bounded by `LEASE_MS`), with observability/alerting |

## Working Protocol

### Before Coding a Module
1. Inspect the repo
2. State a short plan
3. List risks

### Implementation
1. Implement ONE module at a time, with tests
2. Actually run the tests and the code
3. Verify real API responses with curl or Supertest
4. NEVER fabricate API responses, test results, or metrics
5. NEVER leave a mandatory feature as a placeholder or TODO

### Code Style
- Small, meaningful git commits (conventional style)
- Make code simple enough to explain in a viva
- Add short comments explaining WHY for non-obvious logic

### Definition of Done for Any Feature
- Code + API + DB + error handling + authorization + frontend integration + passing tests + docs + works on deployed link

## API Response Shapes

### Success Response
```json
{
  "success": true,
  "...": "endpoint-specific fields (e.g. match, predictions, leaderboard)"
}
```

### Error Response
```json
{
  "success": false,
  "code": "VALIDATION_ERROR",
  "error": "Validation failed"
}
```

### Health Check Response
```json
{
  "status": "ok"
}
```

### Auth Signup Response
```json
{
  "success": true,
  "token": "jwt.token.here",
  "user": {
    "id": "userId",
    "name": "Name",
    "email": "email@example.com",
    "role": "fan"
  }
}
```