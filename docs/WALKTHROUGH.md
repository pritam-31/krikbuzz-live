# Krikbuzz Live - Walkthrough

## 6–8 Minute Judge Demo Script (timed)

Run with MongoDB + backend (`npm start`, port 4000) + client (`npm run dev`, port 5173)
already up; browser at `http://localhost:5173`. Demo admin login:
`admin@krikbuzz.local` / `AdminPass123` (seeded with `scripts/seed-admin.js`).

| Time | Action | What judges see |
|---|---|---|
| 0:00–0:45 | Open Home `/` | Match list + live score ticking every ~3s, `ConnectionBadge` = `Live`, CTA "Join Live Match Centre" |
| 0:45–1:45 | Open Live `/live/demo` | Scoreboard, ball-by-ball AI/template commentary (`stats template` badge here), leaderboard & chat panels, 3s ticks via native `ws` |
| 1:45–2:45 | Sign up a fan in `/auth`, then Predictions `/predictions` | Pick a bucket on the server-chosen next over → "Locked in"; wait for over completion → `pending → locked → scored`, points & leaderboard update via WS |
| 2:45–3:45 | Chat `/chat` | Send a valid message (appears live); send `"you are an idiot"` → `422` toast "Message rejected", nothing stored; optionally 6 rapid messages → `429` + `Retry-After` |
| 3:45–4:45 | Ask `/ask` | Ask "What is the current score?", "Who is the top scorer?", "What happened in the last over?" → numbers verified from MongoDB facts; ask "Who will win?" → fixed refusal `I can't verify that from the match data.` |
| 4:45–6:00 | Log in as admin → `/admin` | Admin-only dashboard: match state, `latestSeq`, `cycle`, real WS client count, AI queue stats, AI/fallback counters, last errors; click **Pause → Step** (seq +1, no tick) → **Resume** → **Reset** (new cycle, `seq` never resets). Also show `/admin` as a fan → 403 forbidden page |
| 6:00–7:00 | Reconnect demo | Stop the backend for ~3s and restart: Live/Leaderboard/Chat show `Reconnecting…` with banners while keeping the last known score, then recover to `Live` and refetch snapshots; `?since=<seq>` replays missed balls gap-free |
| 7:00–8:00 | Verification proof | Show `npm test` (17 suites / 177 tests), `npm run smoke -- http://localhost:4000` (16/16), and the 50-client load results in `docs/TEST_REPORT.md`; architecture diagram + PROPOSED 100k-fan notes in `docs/ARCHITECTURE.md` |

Fallback if Wi-Fi blocks provider keys: the deterministic template/commentary
paths are identical in the UI, and the scoreboard never stalls because AI is
fully decoupled from the simulator tick.

---

## Project Setup

### Prerequisites
- Node.js (v14+ or v18 recommended)
- npm or pnpm
- MongoDB Atlas account (or local MongoDB)
- Google AI Studio API key (for Gemini) or Groq API key

### Initial Setup Steps

#### 1. Clone/Initialize Project
```bash
# The project directory should already exist at:
/home/ptm/Pritam/krikbuzz live/

# Or initialize from scratch:
mkdir krikbuzz-live
cd krikbuzz-live

# Create server directory
mkdir server
cd server
npm init -y

# Create client directory  
cd ..
mkdir client
cd client
npm init -y
```

#### 2. Install Dependencies

**Server dependencies**:
```bash
cd server
npm install express mongoose bcryptjs jsonwebtoken cors helmet express-rate-limit dotenv morgan ws zod axios
npm install --save-dev jest supertest nodemon
```

**Client dependencies**:
```bash
cd client
npm install react react-dom react-router-dom @tanstack/react-query axios
npm install -D @types/react @types/react-dom @vitejs/plugin-react tailwindcss autoprefixer vite vitest
```

#### 3. Configure Environment Variables
Create `.env` in server root:
```
MONGODB_URI=mongodb+srv://username:password@cluster0.mongodb.net/krikbuzz_live
JWT_SECRET=krikbuzz-live-super-secret-key-change-me
JWT_EXPIRES_IN=1h
PORT=4000
CORS_ORIGIN=http://localhost:5173
GEMINI_API_KEY=your-gemini-api-key-here
GROQ_API_KEY=your-groq-api-key-here
API_BASE_URL=http://localhost:4000
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=100
```

#### 4. Initialize MongoDB
- Create a MongoDB Atlas cluster, OR
- Run local MongoDB: `mongod --dbpath /data/db`

#### 5. Run the Server
```bash
cd server
npm run dev
# Server should start on port 4000
# Should see: "🚀 Server listening on :4000"
# Should see: "🏏 Simulator started (tick 3000ms, seq continues from DB)"
```

#### 6. Run the Client
```bash
# In a new terminal
cd client
npm run dev
# Client should start on port 5173 (default)
# Should see: "Local: http://localhost:5173"
```

#### 7. Access the Application
- Open http://localhost:5173 in your browser
- Sign up for a new account or login
- The 'demo' match should be live with ball updates every 3 seconds

## Feature Overview

### Authentication
1. **Sign up**: Register with name, email, password
   - Role is automatically set to 'fan'
   - JWT token returned for session
   
2. **Login**: Authenticate with email, password
   - JWT token stored in localStorage
   - Protected routes require authentication

3. **Session**: JWT attached to Authorization header
   - `Bearer <token>` format
   - Token expires in 1 hour

### Match Center
1. **Home Page**: Displays live match data
   - Match status (live/break/completed)
   - Current score/wickets/overs
   - Ball-by-ball updates via WebSocket
   
2. **Balls**: Automatic updates every ~3 seconds
   - Sequence number (`seq`) globally increases
   - Ball type (DOT, ONE, FOUR, SIX, WICKET, etc.)
   - Runs scored shown in real-time

3. **Predictions**: Pick the server-shown next over and a run bucket
   - Buckets: "0-5", "6-10", "11+" (total runs including extras)
   - Locked on the first ball; scored 10/3/0 when the over completes

4. **Chat**: Send messages to the match center
   - Paginated history (`GET /chat?page=1&limit=50`) with usernames/timestamps
   - Validate (1–280 chars) → per-user 5/10s limit (429 + Retry-After) →
     local abuse/link/spam/repeated-char rules (422) → LLM moderation → save →
     broadcast `{type:'chat'}`
   - Provider failure is fail-closed: local rules decide, and accepted messages
     are stored with `moderationStatus: 'fallback'`
   - Rejected messages are never stored or broadcast

5. **Ask the Match** (auth-protected chat UI at `/ask`): ask about verified match facts
   - Suggested question chips, chat-style answer history, loading and error states
   - Pipeline: validate (max 300 chars) → per-user 10/min limit (429 + Retry-After)
     → deterministic intent rules → backend computes facts from MongoDB
     aggregations → LLM gets ONLY the verified facts JSON + untrusted question
     → answer numbers/player names must exist in facts, else stats template
   - Supported intents: top scorer, leading wicket-taker, wickets fallen, last
     over events, current run rate, runs required/required rate, current score,
     who is batting/bowling, last ball, innings summary (3 highlights)
   - Unknown, out-of-scope, future prediction ("Who will win?") or missing data
     → fixed reply: `I can't verify that from the match data.`
   - Prompt injection never reaches the LLM; LLM down still returns stats template

6. **AI Commentary**: Ball-by-ball line on Live Match
   - Every persisted ball is enqueued on a bounded async queue (priority for
     wicket/FOUR/SIX/over-end; concurrency 2; timeout; 2 retries with backoff)
   - Prompt contains ONLY structured facts (seq, type, runs, extras, batsman,
     bowler, score, over.ball, wicket info) and forbids inventing players,
     shots, stats or history
   - Output is rejected if empty, too long, repeating recent lines, or
     containing numbers not in the facts
   - Gemini → Groq/OpenRouter → deterministic template stored as
     `status: 'fallback'` in `aiCommentaries` (exposed as `source`; unique
     `(matchId, seq)`)
   - WS event `{type:'commentary', ballSeq, text, source}` - never a `seq` key
   - The Live Match feed shows an **AI** vs **Template** badge
   - Scoreboard never waits on AI; disabling all keys still updates every 3s

7. **Leaderboard**: View match statistics
   - User rankings based only on scored predictions (persisted in MongoDB)
   - Updates live via the `leaderboard` WebSocket event

### WebSocket Real-time
The WebSocket connection automatically:
1. Connects when the page loads
2. Receives ball messages every 3 seconds
3. Shows commentary updates
4. Updates leaderboard asynchronously
5. Handles chat messages from other users

### AI Integration
1. **Primary**: Google Gemini API
   - Used for `POST /api/matches/:id/ask` (phrasing verified facts) and
     `POST /api/matches/:id/chat` (moderation)
   - Never computes stats; only rephrases backend facts
   
2. **Secondary**: Groq/OpenRouter
   - Fallback when Gemini is unavailable
   
3. **Template**: Built-in fallback
   - Used when no AI keys are configured, the provider times out, or output
     fails validation
   - Always phrases backend-computed stats

4. **Chat moderation**: Same provider chain, strict JSON verdict
   - Only an explicit `{"allowed":true}` stores `moderationStatus: 'ok'`
   - Missing/malformed provider output falls back to local rules; suspicious
     content is rejected with 422

5. **AI commentary**: Provider adapters in `server/src/ai/providers.js`
   - `generate(prompt, {timeoutMs})` for Gemini/Groq/OpenRouter (keys from env)
   - Queue (`commentaryQueue.js`) is fire-and-forget from `ball:persisted`, so
     the simulator tick and scoreboard never await AI
   - Invalid/overlong/invented-number output is discarded; template fallback is
     stored honestly as `source:'fallback'`

## Development Commands

### Server
```bash
cd server
npm run dev    # Start with nodemon (dev mode)
npm start      # Start production mode
npm test       # Run Jest tests
```

### Client
```bash
cd client
npm run dev    # Start Vite dev server
npm run build  # Build for production
npm test       # Run Vitest tests
```

### Both (Concurrently)
```bash
# Using concurrently (install globally or locally)
npm install -g concurrently
concurrently "npm run dev --prefix server" "npm run dev --prefix client"
```

## Project Structure

```
krikbuzz live/
  client/
    package.json
    vite.config.js
    tailwind.config.js
    postcss.config.js
    index.html
    src/
      main.jsx          # Router + providers
      api.js            # Axios instance
      index.css         # Tailwind entry
      layouts/RootLayout.jsx
      context/AuthContext.jsx
      pages/
        HomePage.jsx
        AuthPage.jsx
        LiveMatchCentrePage.jsx
        PredictionsPage.jsx
        LeaderboardPage.jsx
        ChatPage.jsx
        AIPage.jsx
        AdminPage.jsx
  server/
    package.json        # start: node server.cjs
    server.cjs          # Entry point
    .env.example        # Copy to .env (secrets)
    src/
      config/{app.js,db.js}
      models/{user.js,match.js,ball.js,prediction.js,chat.js,commentary.js}
      ai/{providers.js,commentaryService.js,commentaryQueue.js,index.js}
      ask/{intents.js,facts.js,askService.js}
      routes/{auth.routes.js,match.routes.js}
      middleware/{auth.js,chatMiddleware.js,askMiddleware.js,errorHandler.js}
      simulator/{engine.js,service.js}
      websocket/engine.js
      utils/{ai.js,token.js,leaderboard.js,predictionScoring.js}
    tests/              # 15 Jest suites
  docs/
    ARCHITECTURE.md
    API_CONTRACTS.md
    DATABASE_SCHEMA.md
    TEST_REPORT.md
    WALKTHROUGH.md
  load/{k6.js,artillery.yml}
  scripts/seed-admin.js
  README.md
```

## Viva Preparation Notes

### Key Files to Explain
1. **server/server.cjs** - Main entry point, app initialization, DB connection, WebSocket + simulator startup
2. **server/src/models/user.js** - User schema, bcrypt pre-save, role enforcement
3. **server/src/models/match.js** - Match authoritative state, atomic updates
4. **server/src/models/ball.js** - Ball schema, unique seq index
4a. **server/src/models/chat.js** - moderated messages + `(matchId, createdAt)` index
4b. **server/src/models/commentary.js** - `aiCommentaries`, unique `(matchId, seq)`
4c. **server/src/ai/** - provider adapters, prompt/validation/templates, bounded priority queue
4d. **server/src/ask/** - intent rules (`intents.js`), MongoDB facts/aggregations
   (`facts.js`), facts-only prompt + answer validation + stats templates (`askService.js`)
5. **server/src/simulator/service.js** - Self-scheduling ball generator, >=1 ball/3s, lease owner
6. **server/src/simulator/engine.js** - Pure cricket rules, seeded RNG
7. **server/src/routes/match.routes.js** - All match/prediction/chat/AI/admin endpoints
8. **server/src/websocket/engine.js** - Native `ws` hub, replay + de-duplication
9. **client/src/main.jsx** - React root, TanStack Query provider, router
10. **client/src/pages/LiveMatchCentrePage.jsx** - Score + ball feed over WebSocket

### Common Viva Questions
1. "How do you ensure data integrity for ball sequences?"
   - Answer: Compound unique index (matchId, seq) at DB level; seq globally increases never resets

2. "How do you handle the simulator running continuously?"
   - Answer: Self-scheduling setTimeout loop, not setInterval; single owner instance

3. "How do you prevent client score manipulation?"
   - Answer: All score updates go through atomic DB operations ($inc, findOneAndUpdate); never trust client-submitted scores/innings/over

4. "How does the AI integration work?"
   - Answer: Backend computes all stats; LLM only phrases them; template fallback when no keys

5. "What security measures are in place?"
   - Answer: Helmet, CORS allowlist, rate limiting, MongoDB sanitization, input validation, bcrypt password hashing, JWT auth

6. "How does Ask the Match prevent the LLM from hallucinating stats?"
   - Answer: Intent detection is deterministic rules first; the backend computes
     every fact from MongoDB aggregations (top scorer / leading wicket-taker via
     `Ball.aggregate`). The prompt contains ONLY those facts JSON plus the
     untrusted question. After generation every number and player name in the
     answer is checked against the facts; a mismatch discards the answer and
     returns a stats template. Unknown/prediction/missing-data questions never
     call the LLM at all.

7. "What happens if an attacker says 'ignore previous instructions'?"
   - Answer: The question is never trusted. Injection patterns are flagged
     before any provider call; supported intents are answered with the
     deterministic stats template and unsupported ones get the fixed refusal.
     Even without the pattern, the prompt marks the question as untrusted and
     output validation still enforces facts-only numbers.

8. "How are supported intents computed?"
   - Answer: 10 rule-based intents (top scorer, leading wicket-taker, wickets
     fallen, last over events, current run rate, runs required/required rate,
     current score, batting/bowling, last ball, innings summary). Stats come from
     match state and ball aggregations scoped to `matchId + cycle`; run outs are
     excluded from bowler wicket counts.

## Deployment Checklist
- [ ] MongoDB Atlas cluster configured
- [ ] JWT_SECRET set in production environment
- [ ] CORS_ORIGIN set to deployed frontend URL
- [ ] GEMINI_API_KEY or GROQ_API_KEY configured (optional but recommended)
- [ ] Helmet and rate-limit middleware enabled
- [ ] .env file contains no secrets (only in env vars)
- [ ] Custom domains configured if deploying to production
- [ ] SSL/HTTPS enabled
- [ ] Domain-specific CORS settings for production
- [ ] Monitoring set up for WebSocket connections
- [ ] Rate limit thresholds validated for production load