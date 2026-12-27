/**
 * WebSocket Engine - Module 5 (native `ws`, NOT Socket.IO)
 *
 * Endpoint: /ws/matches/:id?since=seq
 *
 * Guarantees:
 *  - One hub per matchId.
 *  - JSON.stringify ONCE per event; the same string goes to every socket.
 *  - Race-free connect: register + buffer, replay seq > since, flush buffer
 *    (skipping seq <= lastSent), then switch to direct live sends.
 *  - Heartbeat ping/pong ~25s; dead sockets terminated.
 *  - Slow consumers (bufferedAmount > 1MB) are closed.
 *  - Other event types (commentary / leaderboard / chat) share the socket.
 *  - Ball feed is public; all writes/actions stay on REST (client frames are
 *    ignored so no one can inject a fake broadcast).
 */
const WebSocket = require('ws');
const Ball = require('../models/ball.js');
const Match = require('../models/match.js');

const HEARTBEAT_MS = 25000;
const REPLAY_CHUNK = 100;
const MAX_BUFFERED_BYTES = 1024 * 1024;

/** matchId -> Set<clientState> */
const matchHub = new Map();
/** Active WebSocket.Server (set by initWebSocket) so shutdown can terminate cleanly. */
let activeWss = null;

function clientsFor(matchId) {
  if (!matchHub.has(matchId)) matchHub.set(matchId, new Set());
  return matchHub.get(matchId);
}

/** Count currently open sockets for a match (admin telemetry). */
function clientCount(matchId) {
  const clients = matchHub.get(matchId);
  if (!clients) return 0;
  let count = 0;
  clients.forEach((client) => {
    if (client.socket && client.socket.readyState === WebSocket.OPEN) count += 1;
  });
  return count;
}

/** Open socket counts across every match hub. */
function getClientCounts() {
  const byMatch = {};
  let total = 0;
  matchHub.forEach((_clients, matchId) => {
    const count = clientCount(matchId);
    if (count > 0) {
      byMatch[matchId] = count;
      total += count;
    }
  });
  return { total, byMatch };
}

function safeSend(client, payload) {
  const ws = client.socket;
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
    console.warn(`⚠️ Closing slow WebSocket client (bufferedAmount=${ws.bufferedAmount})`);
    ws.close(1013, 'Slow consumer');
    return false;
  }
  try {
    ws.send(payload);
    return true;
  } catch (_) {
    return false;
  }
}

function ballPayload(ball) {
  // Serialized exactly once, reused for every client.
  // NOTE: `type` is the EVENT type. The delivery type is `ballType`.
  return JSON.stringify({
    type: 'ball',
    seq: ball.seq,
    matchId: ball.matchId,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extras: ball.extras,
    extrasType: ball.extrasType,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    dismissal: ball.dismissal,
    playerOut: ball.playerOut,
    fielder: ball.fielder,
    ballType: ball.type,
    legal: ball.legal,
    striker: ball.batsman,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    // Epoch ms assigned at persistence time; additive field used for
    // end-to-end latency measurement (Prompt 13) without changing the contract.
    serverTs: Number(new Date(ball.createdAt || Date.now()).getTime()),
  });
}

/**
 * Called by the simulator AFTER a ball has been persisted.
 * Buffers for clients still replaying; sends directly to ready clients.
 */
function onBallPersisted(event) {
  const ball = event && (event.ball || event.ballEvent);
  if (!ball || !ball.matchId) return;

  const clients = matchHub.get(ball.matchId);
  if (!clients || clients.size === 0) return;

  const payload = ballPayload(ball); // ONE stringify per event

  clients.forEach((client) => {
    if (ball.seq <= (client.lastSent || 0)) return; // never duplicate
    if (!client.ready) {
      client.buffer.push({ seq: ball.seq, payload });
      return;
    }
    if (safeSend(client, payload)) client.lastSent = ball.seq;
  });
}

/** Broadcast an arbitrary event (leaderboard / commentary / chat) to a match. */
function broadcastToMatch(matchId, payload, excludeSocket) {
  const clients = matchHub.get(matchId);
  if (!clients || clients.size === 0) return false;
  const str = JSON.stringify(payload);
  let sent = false;
  clients.forEach((client) => {
    if (client.socket === excludeSocket) return;
    if (safeSend(client, str)) sent = true;
  });
  return sent;
}

function startHeartbeat(client) {
  const ws = client.socket;
  client.alive = true;
  client.heartbeat = setInterval(() => {
    if (!client.alive) {
      console.warn('⏰ WebSocket heartbeat timeout - terminating');
      ws.terminate();
      return;
    }
    client.alive = false;
    try { ws.ping(); } catch (_) { /* socket may have closed */ }
  }, HEARTBEAT_MS);
  ws.on('pong', () => { client.alive = true; });
}

async function replayAndActivate(client, matchId, since) {
  let latest = null;
  let cursor = since;

  if (cursor == null) {
    // No `since` means "live from now", NOT the entire history. Read the
    // authoritative seq first, then replay anything persisted after it.
    latest = await Match.findOne({ matchId }).lean();
    cursor = latest && Number.isFinite(latest.latestSeq) ? latest.latestSeq : 0;
    client.lastSent = cursor;
  }

  // Step 2: read balls with seq > cursor, in order, chunked.
  let lastSeq = cursor;
  for (;;) {
    const balls = await Ball.find({ matchId, seq: { $gt: lastSeq } })
      .sort({ seq: 1 })
      .limit(REPLAY_CHUNK)
      .lean();
    if (!balls.length) break;

    let chunkLast = lastSeq;
    for (const ball of balls) {
      // Advance the cursor even if a socket died mid-replay: never loop forever.
      safeSend(client, ballPayload(ball));
      chunkLast = ball.seq;
    }
    lastSeq = chunkLast;
    client.lastSent = chunkLast;
    if (balls.length < REPLAY_CHUNK) break;
  }

  // Step 3: flush live events buffered while replaying, skipping duplicates.
  const buffered = client.buffer.sort((a, b) => a.seq - b.seq);
  client.buffer = [];
  for (const item of buffered) {
    if (item.seq <= client.lastSent) continue;
    if (safeSend(client, item.payload)) client.lastSent = item.seq;
  }

  // Step 4: switch to direct live sending.
  client.ready = true;

  // Send a snapshot so a fresh client can render without an extra REST call.
  if (since == null) {
    safeSend(client, JSON.stringify({
      type: 'state',
      matchId,
      latestSeq: latest ? latest.latestSeq : 0,
      status: latest ? latest.status : 'live',
    }));
  }
}

function initWebSocket(server) {
  const wss = new WebSocket.Server({ noServer: true });
  activeWss = wss;

  server.on('upgrade', (request, socket, head) => {
    let pathname;
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch (_) {
      socket.destroy();
      return;
    }
    const m = pathname.match(/^\/ws\/matches\/([^/]+)\/?$/);
    if (!m) {
      // Not our upgrade path - leave it alone.
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, decodeURIComponent(m[1]));
    });
  });

  wss.on('connection', (ws, request, matchIdFromPath) => {
    const url = new URL(request.url, 'http://localhost');
    const sinceRaw = url.searchParams.get('since');
    const since = sinceRaw === null || sinceRaw === '' || Number.isNaN(Number(sinceRaw))
      ? null
      : Math.max(Number(sinceRaw), 0);

    const client = {
      socket: ws,
      lastSent: since || 0,
      ready: false,
      buffer: [],
      alive: true,
      heartbeat: null,
    };

    // Step 1: register immediately so no live event is lost.
    const clients = clientsFor(matchIdFromPath);
    clients.add(client);

    Match.exists({ matchId: matchIdFromPath })
      .then((exists) => {
        if (!exists) {
          ws.close(1008, `Unknown match: ${matchIdFromPath}`);
          return;
        }
        return replayAndActivate(client, matchIdFromPath, since)
          .then(() => startHeartbeat(client));
      })
      .catch((err) => console.error('❌ WebSocket replay error:', err.message));

    ws.on('message', () => {
      // Client -> server events are intentionally ignored. Chat, predictions,
      // commentary and admin actions are server-authoritative and REST-only, so
      // a client can never inject a fake ball, chat or commentary broadcast.
    });

    const cleanup = () => {
      if (client.heartbeat) clearInterval(client.heartbeat);
      clients.delete(client);
      if (clients.size === 0) matchHub.delete(matchIdFromPath);
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  return wss;
}

/**
 * Graceful shutdown: terminate every connected socket and stop the WS server.
 * Without this, `httpServer.close()` waits forever for upgraded sockets and
 * clients never observe a close event (so they cannot show "Reconnecting").
 */
function closeWebSocket() {
  matchHub.forEach((clients) => {
    clients.forEach((client) => {
      if (client.heartbeat) clearInterval(client.heartbeat);
      try {
        if (client.socket && typeof client.socket.terminate === 'function') {
          client.socket.terminate();
        }
      } catch (_) {
        /* ignore sockets already closed */
      }
    });
  });
  matchHub.clear();
  if (activeWss) {
    try {
      activeWss.close();
    } catch (_) {
      /* server may not be running (tests) */
    }
    activeWss = null;
  }
}

module.exports = {
  initWebSocket,
  closeWebSocket,
  onBallPersisted,
  broadcastToMatch,
  ballPayload,
  replayAndActivate,
  clientCount,
  getClientCounts,
  matchHub,
};
