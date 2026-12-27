# Krikbuzz Live - Deployment Guide

## Overview
This document describes the exact steps to deploy Krikbuzz Live to production.
The frontend runs on Vercel/Netlify, and the backend runs on an always-on Node.js host.

## Frontend Deployment (Vercel or Netlify)

### Step 1: Connect Repository
1. Go to [Vercel](https://vercel.com/) or [Netlify](https://netlify.app/)
2. Click "New Project" or "Add new site"
3. Import your GitHub repository
4. Select the root directory of the krikbuzz-live project

### Step 2: Configure Environment Variables
In the dashboard, add the following environment variables:

**Vercel:**
1. Go to Project Settings → Environment Variables
2. Add each variable:

| Variable | Value | Description |
|---|---|---|
| `VITE_API_URL` | `https://your-backend-url.vercel.app` | Your backend API URL |

**Netlify:**
1. Go to Site Settings → Build & deploy environment variables
2. Add the same variables:

| Variable | Example Value |
|---|---|
| `VITE_API_URL` | `https://krikbuzz-backend.vercel.app` |

### Step 3: Deploy
1. Click "Deploy"
2. Wait for the build to complete
3. The frontend will be available at your subdomain (e.g., `krikbuzz.vercel.app`)

### Step 4: Verify
1. Visit your frontend URL
2. Open browser dev tools
3. Check `http://your-backend-url/api/health` returns `{"status":"ok"}`
4. WebSocket should auto-connect at `ws://your-backend-url/ws/matches/demo` (use `wss://` in production; add `?since=seq` only when replaying missed balls)

## Backend Deployment (Always-on Node.js Host)

### Requirements
- Hosting that supports Node.js and WebSockets (e.g., Render, Railway, Fly.io, Node.js Anywhere)
- MongoDB Atlas cluster with network access enabled

### Step 1: Deploy the Server
1. Deploy the `server/` directory to your Node.js host
2. The start command is `npm start`, which runs `node server.cjs`

### Step 2: Set Environment Variables
In your host's dashboard, add the following variables:

| Variable | Required | Description |
|---|---|---|
| `MONGODB_URI` | ✅ | MongoDB Atlas connection string |
| `JWT_SECRET` | ✅ | Strong random string (32+ characters) |
| `JWT_EXPIRES_IN` | Optional | Token lifetime (default `1h`) |
| `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` | Optional | Tried in that order; template fallback when absent |
| `CORS_ORIGIN` | ✅ | Your frontend URL (e.g., `https://krikbuzz.vercel.app`) |
| `ADMIN_EMAIL` | ✅ | Admin account email address |
| `ADMIN_PASSWORD` | ✅ | Admin account password |
| `PORT` | Optional | Port number (default: 4000) |
| `TICK_MS` | Optional | Simulator tick interval in ms (default: 3000, minimum 1000) |
| `OVERS_PER_INNINGS` | Optional | Maximum overs per innings (default: 50) |
| `RATE_LIMIT_WINDOW_MS` | Optional | Global rate-limit window (default `900000` = 15 min) |
| `RATE_LIMIT_MAX` | Optional | Global requests/window/IP (default `100`; do **not** raise in production) |
| `COMMENTARY_JOB_TIMEOUT_MS` | Optional | Per-job commentary AI timeout (default 2500 ms) |

**Do not** commit `.env` (listed in `.gitignore`). Generate `JWT_SECRET` with
`openssl rand -hex 32` (≥ 32 random chars); verify `server/.env` is not in git
and that no API keys appear in `client/dist/assets/*.js`. Use `wss://` and
`https://` in production — the WebSocket client derives its scheme from
`VITE_API_URL`.

### Step 2: Configure MongoDB Atlas
1. Go to [MongoDB Atlas](https://www.mongodb.com/atlas.com)
2. Click "Network Access" on the left sidebar
3. Click "Add IP Address" and add:
   - `0.0.0.0/0` (allows all IPs, for simplicity; restrict in production)
   - Or add your host's specific IP/domain
4. Create a database user if not already created:
   - Username and password with read/write permissions
   - Note these credentials for the `MONGODB_URI`

### Step 3: Set the MONGODB_URI
Format: `mongodb+srv://<username>:<password>@cluster0.mongodb.net/krikbuzz_live`

Example: `mongodb+srv://admin:password123@cluster0.xyz.mongodb.net/krikbuzz_live`

### Step 4: Deploy and Verify
1. Deploy your Node.js application
2. The server will start and automatically begin generating 1 ball every 3 seconds
3. Check the logs for: "🏏 Simulator started (tick 3000ms, seq continues from DB)"
4. Verify the health endpoint: `http://your-host:4000/api/health` returns `{"status":"ok"}`

## Full Deployment Workflow

### Option A: Vercel + Render (Recommended)
1. **Vercel**: Deploy frontend, get `VITE_API_URL`
2. **Render**: Deploy backend, set environment variables
3. **Update**: Set `VITE_API_URL` on Vercel to point to the Render URL
4. **Test**: Verify the full flow works end-to-end

### Option B: Netlify + Fly.io
1. **Netlify**: Deploy frontend, set `VITE_API_URL`
2. **Fly.io**: Deploy backend, set environment variables
3. **Update**: Configure `VITE_API_URL` on Netlify
4. **Test**: Full end-to-end verification

## Deployment Hardening & Restart Safety

- **Environment**: production sets `NODE_ENV=production`, a strong 32+ char
  `JWT_SECRET`, exact `CORS_ORIGIN` (no wildcards), provider keys only on the
  backend, and `VITE_API_URL` pointing at the `https://` backend on the frontend.
- **`/api/health`**: returns `{"status":"ok"}` with 200 when MongoDB is connected;
  point an uptime monitor (UptimeRobot/Pingdom) at it and restart the process on
  repeated failures.
- **Restart-safe `seq`**: `latestSeq` lives in MongoDB (`matches`) and is protected
  by the conditional `findOneAndUpdate` + unique `(matchId, seq)` index on `balls`.
  On restart the simulator resumes from the persisted `latestSeq`, never resets
  it; `?since=<lastSeq>` on `wss://` replays any missed deliveries gap-free.
- **Graceful shutdown**: `server.cjs` closes the `ws` hub and HTTP connections
  on `SIGINT`/`SIGTERM` (with a 5s force-exit fallback), so clients see
  `Reconnecting…` rather than a half-open socket.
- **Rate limits**: global 100/15min/IP (verification harnesses may temporarily
  override `RATE_LIMIT_MAX` locally only), chat 5/10s/user, ask 10/min/user.
- **No stack traces**: unexpected 500s return only `{"error":"Internal Server Error"}`;
  details go to the process-local admin error ring and server logs.

Run the deployed-link contract smoke and 50-client load harness after deploying:

```bash
npm run smoke -- https://your-backend-url
BASE_URL=https://your-backend-url npm run load
```

## Post-Deployment Checklist
- [ ] Frontend loads without errors
- [ ] `/api/health` returns `{"status":"ok"}`
- [ ] WebSocket connects and receives ball messages every ~3 seconds
- [ ] Admin page can start/stop the simulator
- [ ] Authentication works (signup/login)
- [ ] Chat messages can be sent (rate-limited to 5/10s)
- [ ] Ask the Match (`/ask`, auth-protected) returns verified-fact answers or
      stats templates; "Who will win?" returns the fixed refusal; ask requests
      are validated (max 300) and rate-limited to 10/min per user
- [ ] Live Match shows commentary with an AI/Template badge; with AI keys
      disabled the score still advances every ~3s and commentary is `fallback`
- [ ] `aiCommentaries` has unique index `uniq_commentary_match_seq` on
      `{ matchId: 1, seq: 1 }`
- [ ] MongoDB Atlas network access is configured for the host IP
- [ ] No secrets are exposed in the frontend code or git history
- [ ] Monitoring/uptime service is configured (e.g., UptimeRobot, Pingdom)

## Development vs Production
- **Development**: `npm run dev` in both server and client directories
- **Production**: Built frontend (`npm run build`) served by the Node.js backend, or separate Vercel/Netlify frontend pointing to the backend API

## Troubleshooting

### Common Issues
1. **CORS error**: Ensure `CORS_ORIGIN` matches your frontend URL exactly
2. **WebSocket disconnect**: Check that the backend WebSocket endpoint is correct
3. **MongoDB connection error**: Verify `MONGODB_URI` and Atlas network access
4. **Rate limit exceeded (429)**: Wait 10 seconds between chat messages or up to a minute after 10 Ask the Match questions
5. **Abusive language (422)**: Rephrase your chat message without restricted words
6. **AI answers look generic**: no provider key is configured, so the template fallback is active. Set `GEMINI_API_KEY` (or Groq/OpenRouter) for model-generated answers

### Logs to Check
- Server: "🏏 Simulator started (tick 3000ms, seq continues from DB)"
- Server: "📡 MongoDB connected"
- Server: "🌐 Environment: development/production"
- Client: WebSocket connection open/close events
- Frontend: Any API error responses (401, 429, 422, 500)

## Uninstall/Cleanup
1. Remove environment variables from your hosting dashboards
2. Revoke MongoDB Atlas network access if no longer needed
3. Delete the deployed repositories from Vercel/Netlify/Fly.io
4. Remove the `.env` file from the server directory (never commit to git)
