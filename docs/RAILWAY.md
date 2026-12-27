# Krikbuzz Live — Railway deployment (easy, 1 service)

**Recommended:** one Railway service serves the built React frontend, REST API
and `wss://` WebSocket on **one public `https://` URL**. No separate frontend
deploy, no CORS juggling, no serverless sleep.

How it works: `server/src/config/app.js` serves `client/dist` (with SPA
fallback) when built, and `client/src/api.js` + `useMatchSocket.js` use
same-origin paths when built with `VITE_API_URL=same-origin`.

Your repo and DB are already ready:
- GitHub: `https://github.com/pritam-31/krikbuzz-live` (branch `main`)
- MongoDB Atlas: `cluster0.qkmdulq.mongodb.net` (real `MONGODB_URI` is in the
  ignored `server/.env` — copy it into Railway Variables, **never** into
  `server/.env.example` or GitHub)

---

## Step 1 — Push latest code (1 min)

```bash
cd "/home/ptm/Pritam/krikbuzz live"
git add .
git commit -m "feat: single-origin Railway deploy support and guide"
git push origin main
```

`.gitignore` excludes `node_modules/`, `dist/`, `.env`, logs and caches.
Check before pushing: `git status` must NOT show `server/.env`.

## Step 2 — Atlas network access (30 sec)

MongoDB Atlas → **Network Access** → **Add IP Address** → `0.0.0.0/0` → Allow.
(Railway's outbound IP changes; without this, the app can't connect.)
Database Access user `ptm310706_db_user` must have `Read and write` role.

## Step 3 — Railway service (5 min)

1. [railway.app](https://railway.app) → **New Project** →
   **Deploy from GitHub repo** → choose `pritam-31/krikbuzz-live`.
2. Service → **Settings**:
   - **Root Directory**: `/` (leave blank/project root)
   - **Build Command**:
     ```bash
     cd client && npm install && VITE_API_URL=same-origin npm run build && cd ../server && npm install
     ```
   - **Start Command**:
     ```bash
     cd server && npm start
     ```
   - Railway injects `$PORT`; `server.cjs` already uses `process.env.PORT`.
3. **Variables** tab → add exactly:

| Variable | Value |
|---|---|
| `MONGODB_URI` | copy the **real** value from your local `server/.env` (`mongodb+srv://...`) |
| `JWT_SECRET` | `openssl rand -hex 32` (new 64-char random string) |
| `JWT_EXPIRES_IN` | `1h` |
| `CORS_ORIGIN` | your Railway URL from step 4, e.g. `https://krikbuzz-live-production.up.railway.app` |
| `VITE_API_URL` | `same-origin` |
| `NODE_ENV` | `production` |
| `ADMIN_EMAIL` | `admin@krikbuzz.local` |
| `ADMIN_PASSWORD` | a strong demo password (e.g. `AdminPass123`) |
| `TICK_MS` | `3000` |
| `OVERS_PER_INNINGS` | `10` |
| `GEMINI_API_KEY` (optional) | real key for live AI commentary; without it UI honestly shows `stats template` |

> Do **not** set `RATE_LIMIT_MAX` (default 100/15min/IP is safe for judging).
> Use Railway's **always-on** plan (trial/paid), not a sleeping tier — otherwise
> the 3s simulator stops when the container sleeps. Do **not** put the backend
> on Vercel (no WebSockets).

4. **Networking** → **Generate Domain** → copy
   `https://<name>.up.railway.app`, put it into `CORS_ORIGIN` (no trailing
   slash) → **Redeploy**.
5. Deploy logs should show:
   ```
   📡 MongoDB connected
   🚀 Server listening on :<PORT>
   🔌 WebSocket ready at /ws/matches/:id?since=seq
   🏏 Simulator started (tick 3000ms, seq continues from DB)
   ```

## Step 4 — Seed admin once

Railway service → **Shell** tab:

```bash
node scripts/seed-admin.js
```

It reads `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `MONGODB_URI` from Railway
Variables. Signup always creates `fan`; only this script creates `admin`.

## Step 5 — Verify live link

```bash
BASE=https://<name>.up.railway.app

curl $BASE/api/health                          # {"status":"ok"}
curl $BASE/                                    # 200 text/html (built React app)
curl "$BASE/api/matches/demo/balls?since=0" | head -c 200
npm run smoke -- $BASE                         # 16 checks incl. 3 consecutive WS balls
BASE_URL=$BASE npm run load                    # 50 clients, 300s, reconnect replay
```

Browser check:
1. Open `$BASE` → score ticks every 3s, `● API online`, `Live` WS badge.
2. DevTools → Network → WS →
   `wss://<name>.up.railway.app/ws/matches/demo?since=...` = `101 Switching Protocols`.
3. `/auth` → login with demo admin → `/admin` shows `latestSeq`, `cycle`, WS
   count, simulator controls.
4. Test on **2 browsers + 1 phone** (predict / chat 422 / Ask refusal / fan 403 page).
5. Paste the **real** smoke + load output into `docs/TEST_REPORT.md`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Blank page / 404 on `/live/demo` | Build cmd must include `VITE_API_URL=same-origin npm run build`; Start must be `cd server && npm start` |
| `403 Origin not allowed` | `CORS_ORIGIN` must equal exact `https://...up.railway.app`, no trailing slash |
| WebSocket won't connect | `wss://` needs the Node server process (not serverless); check deploy logs |
| `ECONNREFUSED` / Mongo timeout | Add `0.0.0.0/0` in Atlas Network Access; verify `MONGODB_URI` |
| `429 Too many requests` | 100/15min/IP global limit; wait 15 min before repeating smoke/load |
| Simulator stops after minutes | Container sleeping; switch to always-on Railway plan |
| Admin page 403 | Login with seeded `ADMIN_EMAIL`/`ADMIN_PASSWORD`; signup only creates `fan` |
| AI answers say `stats template` | Add `GEMINI_API_KEY` (or `GROQ_API_KEY`) in Variables and redeploy |

**Submit:** live URL (`https://...up.railway.app`), GitHub repo link, README,
demo admin credentials, and 6–8 min walkthrough rehearsal.
