#!/usr/bin/env node
/**
 * Krikbuzz Live - 50-client realtime WebSocket load test (Prompt 13)
 *
 * Usage:
 *   node scripts/load/ws-load.js [BASE_URL] [DURATION_SECONDS]
 *   BASE_URL=https://<LIVE_BACKEND> npm run load
 *
 * Connects 50 concurrent clients to /ws/matches/demo?since=<currentSeq>,
 * measures end-to-end latency from the persisted ball's `serverTs`, checks
 * delivery completeness / ordering / duplicates, then drops 10 clients and
 * reconnects them with their last seq to verify gap-free ordered replay.
 * Also samples host CPU/memory when /proc exposes the backend process.
 */
'use strict';

const WebSocket = require('../../server/node_modules/ws');
const { execSync } = require('child_process');
const fs = require('fs');

const BASE_URL = (process.argv[2] || process.env.BASE_URL || 'http://localhost:4000').replace(/\/+$/, '');
const DURATION_SEC = Math.max(300, Number(process.argv[3] || process.env.LOAD_DURATION_SEC || 300));
const CLIENTS = 50;
const RECONNECT_CLIENTS = 10;
const DROP_WAIT_MS = 12000;
const MAX_LATENCY_MS = 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const urlFor = (since) => {
  const u = new URL(BASE_URL);
  return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}/ws/matches/demo?since=${since}`;
};

async function getScore() {
  const res = await fetch(`${BASE_URL}/api/matches/demo/score`);
  if (!res.ok) throw new Error(`GET /score ${res.status}`);
  return (await res.json()).match;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

/* -------------------- host CPU / memory sampling -------------------- */
function backendPid() {
  try {
    const out = execSync("pgrep -f '^node server.cjs' | head -1", { encoding: 'utf8' }).trim();
    return out ? Number(out) : null;
  } catch (_) { return null; }
}

function readProc(pid) {
  if (!pid) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/);
    const utime = Number(after[11]); // field 14
    const stime = Number(after[12]); // field 15
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssMatch = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
    const cpuLine = fs.readFileSync('/proc/stat', 'utf8').split('\n').find((l) => l.startsWith('cpu '));
    const cpuParts = cpuLine.trim().split(/\s+/).slice(1).map(Number);
    const idle = cpuParts[3] + cpuParts[4];
    const total = cpuParts.reduce((a, b) => a + b, 0);
    return { utime, stime, rssMb: rssMatch ? Number(rssMatch[1]) / 1024 : null, idle, total, clkTck: Number(execSync('getconf CLK_TCK', { encoding: 'utf8' }).trim()) || 100 };
  } catch (_) { return null; }
}

function sampleHost(samples) {
  const pid = backendPid();
  const now = readProc(pid);
  if (!now) return;
  const prev = samples[samples.length - 1];
  if (!prev || prev.pid !== pid) { samples.push({ ...now, pid }); return; }
  const wallSec = (Date.now() - prev.at) / 1000;
  const procTicks = (now.utime - prev.utime) + (now.stime - prev.stime);
  const procCpu = wallSec > 0 ? (procTicks / now.clkTck / wallSec) * 100 : null;
  const totalDelta = now.total - prev.total;
  const idleDelta = now.idle - prev.idle;
  const sysCpu = totalDelta > 0 ? ((totalDelta - idleDelta) / totalDelta) * 100 : null;
  samples.push({ ...now, pid, procCpu, sysCpu, rssMb: now.rssMb, at: Date.now() });
}

/* -------------------- client state -------------------- */
function createClient(id, since) {
  const state = {
    id, since, ws: null, connected: false,
    received: new Map(), // seq -> { serverTs, at, phase }
    duplicates: 0, outOfOrder: 0,
    latencies: [], lastSeq: since,
    replayTarget: null, replayComplete: false, replayOrdered: true,
    replayStartSeq: null, replayExpected: 0, lastReplaySeq: null,
    dropped: false, reconnected: false, errors: [],
  };
  connect(state, since);
  return state;
}

function connect(state, since) {
  const ws = new WebSocket(urlFor(since));
  state.ws = ws;
  let phase = since === state.since && state.reconnected ? 'replay' : 'live';

  ws.on('open', () => { state.connected = true; });
  ws.on('error', (err) => { state.errors.push(err.message); });
  ws.on('close', () => { if (!state.dropped) state.errors.push('unexpected close'); });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (_) { return; }
    if (msg.type === 'error') { state.errors.push(`error frame: ${msg.error}`); return; }
    if (msg.type !== 'ball') return;
    const seq = Number(msg.seq);
    const at = Date.now();

    if (state.reconnected && state.replayTarget !== null && seq <= state.replayTarget) {
      phase = 'replay';
    } else {
      phase = 'live';
    }

    if (state.received.has(seq)) state.duplicates += 1;
    else state.received.set(seq, { serverTs: Number(msg.serverTs), at, phase });

    if (seq <= state.lastSeq && phase === 'live') state.outOfOrder += 1;
    state.lastSeq = Math.max(state.lastSeq, seq);

    if (phase === 'live' && Number.isFinite(msg.serverTs)) {
      state.latencies.push(at - Number(msg.serverTs));
    }

    if (state.replayTarget !== null && seq <= state.replayTarget) {
      if (state.replayStartSeq === null) state.replayStartSeq = seq;
      if (state.lastReplaySeq !== null && seq !== state.lastReplaySeq + 1) {
        state.replayOrdered = false;
      }
      state.lastReplaySeq = seq;
      const expectedCount = state.replayTarget - state.replaySince;
      let allPresent = true;
      for (let s = state.replaySince + 1; s <= state.replayTarget; s += 1) {
        if (!state.received.has(s)) { allPresent = false; break; }
      }
      state.replayComplete = allPresent;
    }
  });
}

async function main() {
  console.log(`Krikbuzz 50-client WS load · BASE_URL=${BASE_URL} · duration=${DURATION_SEC}s · clients=${CLIENTS}`);
  const startScore = await getScore();
  const startSeq = Number(startScore.latestSeq);
  console.log(`startSeq=${startSeq} (cycle=${startScore.cycle}, simulator tick ~3s)\n`);

  const hostSamples = [];
  sampleHost(hostSamples);

  const started = Date.now();
  const clients = [];
  for (let i = 0; i < CLIENTS; i += 1) clients.push(createClient(i, startSeq));

  // Wait for all 50 sockets to open.
  const connectDeadline = Date.now() + 15000;
  while (Date.now() < connectDeadline && clients.filter((c) => c.connected).length < CLIENTS) await sleep(100);
  const connectedCount = clients.filter((c) => c.connected).length;
  console.log(`connected clients: ${connectedCount}/${CLIENTS}`);

  // Reconnect phase at T = duration - 45s.
  const reconnectAt = started + (DURATION_SEC - 45) * 1000;
  let reconnectInfo = null;

  while (Date.now() - started < DURATION_SEC * 1000) {
    sampleHost(hostSamples);
    await sleep(5000);

    if (!reconnectInfo && Date.now() >= reconnectAt) {
      const drop = clients.slice(0, RECONNECT_CLIENTS);
      const lastSeqs = drop.map((c) => c.lastSeq);
      for (const c of drop) {
        c.dropped = true;
        try { c.ws.terminate(); } catch (_) {}
      }
      console.log(`\n[reconnect] dropped ${drop.length} clients at ${new Date().toISOString()}, lastSeqs=${lastSeqs[0]}..${lastSeqs[lastSeqs.length - 1]}`);
      await sleep(DROP_WAIT_MS);
      const target = Number((await getScore()).latestSeq);
      console.log(`[reconnect] reconnecting with since=<lastSeq>, replay target=${target}`);
      for (let i = 0; i < drop.length; i += 1) {
        const c = drop[i];
        c.reconnected = true;
        c.replayTarget = target;
        c.replaySince = lastSeqs[i];
        c.replayExpected = target - lastSeqs[i];
        connect(c, lastSeqs[i]);
      }
      reconnectInfo = { dropped: drop.length, target };
    }
  }

  const endScore = await getScore();
  const endSeq = Number(endScore.latestSeq);
  const expectedPerClient = endSeq - startSeq;
  for (const c of clients) { try { c.ws.close(); } catch (_) {} }

  const allLatencies = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
  const totalDuplicates = clients.reduce((s, c) => s + c.duplicates, 0);
  const totalOutOfOrder = clients.reduce((s, c) => s + c.outOfOrder, 0);
  const totalErrors = clients.reduce((s, c) => s + c.errors.length, 0);
  let totalUnique = 0;
  let totalMissing = 0;
  for (const c of clients) {
    let uniqueInWindow = 0;
    for (let seq = startSeq + 1; seq <= endSeq; seq += 1) {
      if (c.received.has(seq)) uniqueInWindow += 1;
    }
    totalUnique += uniqueInWindow;
    totalMissing += expectedPerClient - uniqueInWindow;
  }
  const totalExpected = CLIENTS * expectedPerClient;
  const deliveryRate = totalExpected > 0 ? (totalUnique / totalExpected) * 100 : 0;
  const replayClients = clients.slice(0, RECONNECT_CLIENTS);
  const replayOk = reconnectInfo && replayClients.every((c) => c.replayComplete && c.replayOrdered && c.duplicates === 0);

  const cpuSamples = hostSamples.filter((s) => Number.isFinite(s.procCpu));
  const rssSamples = hostSamples.filter((s) => Number.isFinite(s.rssMb));
  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const fmt = (v, unit = '') => v === null ? 'could not be measured' : `${v.toFixed(1)}${unit}`;

  console.log('\n================ LOAD TEST RESULTS ================');
  console.log(`Duration:                 ${((Date.now() - started) / 1000).toFixed(1)}s (required >= 300s)`);
  console.log(`Connected clients:        ${connectedCount}/${CLIENTS}`);
  console.log(`Seq window:               ${startSeq + 1}..${endSeq} (${expectedPerClient} balls)`);
  console.log(`Delivery success rate:    ${deliveryRate.toFixed(2)}% (${totalUnique}/${totalExpected})`);
  console.log(`Missing sequence numbers: ${totalMissing}`);
  console.log(`Duplicate sequence nums:  ${totalDuplicates}`);
  console.log(`Out-of-order live frames: ${totalOutOfOrder}`);
  console.log(`Client socket errors:     ${totalErrors}`);
  console.log(`Live latency (ms):        samples=${allLatencies.length} p50=${fmt(percentile(allLatencies, 50))} p95=${fmt(percentile(allLatencies, 95))} max=${fmt(percentile(allLatencies, 100))}`);
  console.log(`Reconnect test:           dropped=${reconnectInfo ? reconnectInfo.dropped : 0}, replay target=${reconnectInfo ? reconnectInfo.target : 'n/a'}, complete+ordered=${Boolean(replayOk)}`);
  console.log(`Host CPU (backend proc):  avg ${fmt(avg(cpuSamples.map((s) => s.procCpu)), '%')} (${cpuSamples.length} samples; local /proc)`);
  console.log(`Host memory (RSS):        avg ${fmt(avg(rssSamples.map((s) => s.rssMb)), ' MB')} (${rssSamples.length} samples; local /proc)`);
  console.log('==================================================');

  const assertions = [
    ['50 clients connected', connectedCount === CLIENTS],
    ['duration >= 300s', (Date.now() - started) / 1000 >= 300],
    ['delivery success rate >= 99%', deliveryRate >= 99],
    ['zero missing sequence numbers', totalMissing === 0],
    ['zero duplicate sequence numbers', totalDuplicates === 0],
    ['latency p95 <= 1000ms', percentile(allLatencies, 95) !== null && percentile(allLatencies, 95) <= MAX_LATENCY_MS],
    ['reconnect replay complete and in order', Boolean(replayOk)],
  ];
  for (const [name, ok] of assertions) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  const failed = assertions.filter(([, ok]) => !ok);
  console.log(`\n=== LOAD SUMMARY: ${assertions.length - failed.length}/${assertions.length} passed ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => { console.error('FATAL', err); process.exit(1); });
