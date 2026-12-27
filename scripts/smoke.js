#!/usr/bin/env node
/**
 * Krikbuzz Live - Contract Smoke Script (Prompt 12)
 *
 * Usage:
 *   node scripts/smoke.js [BASE_URL]
 *   BASE_URL=https://your-deployed-backend.example.com node scripts/smoke.js
 *
 * Hits every documented REST endpoint plus a real WebSocket subscription that
 * must receive at least 3 consecutive ball sequence numbers. Prints PASS/FAIL
 * per check and exits non-zero on any failure.
 *
 * No secrets are hard-coded. Admin credentials come from SMOKE_ADMIN_EMAIL /
 * SMOKE_ADMIN_PASSWORD (demo defaults are used only if unset).
 */
'use strict';

const WebSocket = require('../server/node_modules/ws');

const BASE_URL = (process.argv[2] || process.env.BASE_URL || 'http://localhost:4000').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL || 'admin@krikbuzz.local';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD || 'AdminPass123';
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const FAN_EMAIL = `smoke-${RUN_ID}@example.com`;
const FAN_PASSWORD = 'SmokePass123';

const checks = [];
let fanToken = null;
let adminToken = null;
let demoSeq = 0;

function log(ok, name, detail = '') {
  checks.push({ ok, name, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch (_) { /* non-JSON error */ }
  return { status: res.status, data, headers: res.headers };
}

async function check(name, fn) {
  try {
    const detail = await fn();
    log(true, name, typeof detail === 'string' ? detail : '');
  } catch (err) {
    log(false, name, err.message);
  }
}

function expect(cond, msg) { if (!cond) throw new Error(msg); }

async function wsUrl() {
  const u = new URL(BASE_URL);
  const protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${u.host}/ws/matches/demo?since=${demoSeq}`;
}

function waitForBalls(url, required = 3, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const seqs = [];
    const payloads = [];
    let settled = false;
    const ws = new WebSocket(url);
    const timer = setTimeout(() => finish(new Error(`only ${seqs.length}/${required} ball seqs in ${timeoutMs}ms`)), timeoutMs);

    function finish(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) {}
      if (err) reject(err);
      else resolve({ seqs, payloads });
    }

    ws.on('open', () => console.log(`  [ws] connected ${url}`));
    ws.on('error', (err) => finish(err));
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (_) { return; }
      if (msg.type === 'error') return finish(new Error(`WS error frame: ${msg.error}`));
      if (msg.type !== 'ball') return;
      seqs.push(Number(msg.seq));
      payloads.push(msg);
      // Exactly 3 consecutive sequence numbers in order.
      if (seqs.length >= required) {
        for (let i = 1; i < seqs.length; i += 1) {
          if (seqs[i] !== seqs[i - 1] + 1) {
            return finish(new Error(`non-consecutive seqs: ${seqs.join(',')}`));
          }
        }
        finish(null);
      }
    });
  });
}

async function main() {
  console.log(`Krikbuzz smoke · BASE_URL=${BASE_URL} · run=${RUN_ID}\n`);

  await check('GET /api/health', async () => {
    const r = await req('/api/health');
    expect(r.status === 200 && r.data?.status === 'ok', `status=${r.status} body=${JSON.stringify(r.data)}`);
    return '200 {"status":"ok"}';
  });

  await check('POST /api/auth/signup (fan only)', async () => {
    const r = await req('/api/auth/signup', { method: 'POST', body: { name: 'Smoke Fan', email: FAN_EMAIL, password: FAN_PASSWORD } });
    expect(r.status === 201, `status=${r.status} body=${JSON.stringify(r.data)}`);
    expect(r.data.token && r.data.user?.role === 'fan', 'missing token or non-fan role');
    fanToken = r.data.token;
    return `201 role=${r.data.user.role}`;
  });

  await check('POST /api/auth/login', async () => {
    const r = await req('/api/auth/login', { method: 'POST', body: { email: FAN_EMAIL, password: FAN_PASSWORD } });
    expect(r.status === 200 && r.data.token, `status=${r.status} body=${JSON.stringify(r.data)}`);
    fanToken = r.data.token;
    return `200 token received`;
  });

  await check('POST /api/auth/login (admin)', async () => {
    const r = await req('/api/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    expect(r.status === 200 && r.data.token && r.data.user?.role === 'admin', `status=${r.status} body=${JSON.stringify(r.data)}`);
    adminToken = r.data.token;
    return `200 admin token received`;
  });

  await check('GET /api/matches', async () => {
    const r = await req('/api/matches');
    expect(r.status === 200 && Array.isArray(r.data.matches), `status=${r.status}`);
    expect(r.data.matches.some((m) => m.matchId === 'demo'), 'demo match missing');
    const demo = r.data.matches.find((m) => m.matchId === 'demo');
    demoSeq = Number(demo.latestSeq) || 0;
    return `200 ${r.data.matches.length} match(es), demo latestSeq=${demoSeq}`;
  });

  await check('GET /api/matches/demo/score', async () => {
    const r = await req('/api/matches/demo/score');
    expect(r.status === 200 && r.data.match?.matchId === 'demo', `status=${r.status}`);
    return `200 ${r.data.match.runs}/${r.data.match.wickets} cycle=${r.data.match.cycle}`;
  });

  await check('GET /api/matches/demo/balls?since=', async () => {
    const since = Math.max(0, demoSeq - 10);
    const r = await req(`/api/matches/demo/balls?since=${since}`);
    expect(r.status === 200 && Array.isArray(r.data.balls), `status=${r.status}`);
    for (let i = 1; i < r.data.balls.length; i += 1) {
      expect(Number(r.data.balls[i].seq) === Number(r.data.balls[i - 1].seq) + 1, 'gap or duplicate in balls page');
    }
    return `200 since=${since} → ${r.data.balls.length} balls, nextSince=${r.data.nextSince}`;
  });

  await check('GET /api/matches/demo/predictable', async () => {
    const r = await req('/api/matches/demo/predictable');
    expect(r.status === 200 && r.data.predictable?.over >= 1, `status=${r.status} body=${JSON.stringify(r.data)}`);
    return `200 innings=${r.data.predictable.innings} over=${r.data.predictable.over} status=${r.data.predictable.status}`;
  });

  await check('POST + GET /api/matches/demo/predictions', async () => {
    const target = (await req('/api/matches/demo/predictable')).data.predictable;
    const post = await req('/api/matches/demo/predictions', {
      method: 'POST', token: fanToken,
      body: { innings: target.innings, over: target.over, bucket: '0-5' },
    });
    expect([201, 409].includes(post.status), `POST status=${post.status} body=${JSON.stringify(post.data)}`);
    if (post.status === 201) expect(post.data.prediction?.bucket === '0-5', 'unexpected prediction shape');
    const history = await req('/api/matches/demo/predictions', { token: fanToken });
    expect(history.status === 200 && Array.isArray(history.data.predictions), `GET status=${history.status}`);
    return `POST ${post.status}, GET 200 (${history.data.predictions.length} predictions)`;
  });

  await check('GET /api/matches/demo/leaderboard', async () => {
    const r = await req('/api/matches/demo/leaderboard');
    expect(r.status === 200 && Array.isArray(r.data.leaderboard), `status=${r.status}`);
    return `200 ${r.data.leaderboard.length} ranked player(s)`;
  });

  await check('POST + GET /api/matches/demo/chat', async () => {
    const text = `Smoke check ${RUN_ID}`;
    const post = await req('/api/matches/demo/chat', { method: 'POST', token: fanToken, body: { text } });
    expect(post.status === 200 && post.data.text === text, `POST status=${post.status} body=${JSON.stringify(post.data)}`);
    const get = await req('/api/matches/demo/chat');
    expect(get.status === 200 && Array.isArray(get.data.messages), `GET status=${get.status}`);
    expect(get.data.messages.some((m) => m.text === text), 'sent message not in history');
    return `POST 200, GET 200 (${get.data.messages.length} messages)`;
  });

  await check('POST /api/matches/demo/ask', async () => {
    const r = await req('/api/matches/demo/ask', {
      method: 'POST', token: fanToken, body: { question: 'What is the current score?' },
    });
    expect(r.status === 200 && typeof r.data.answer === 'string' && r.data.answer.length > 0, `status=${r.status} body=${JSON.stringify(r.data)}`);
    return `200 provider=${r.data.provider}, intent=${r.data.intent}`;
  });

  await check('GET /api/matches/demo/admin/stats (admin)', async () => {
    const r = await req('/api/matches/demo/admin/stats', { token: adminToken });
    expect(r.status === 200 && r.data.match && r.data.simulator && r.data.commentary, `status=${r.status}`);
    return `200 latestSeq=${r.data.match.latestSeq} ws=${r.data.websocket.connected} errors=${r.data.errors.length}`;
  });

  await check('POST /api/matches/demo/simulate (fan → 403)', async () => {
    const r = await req('/api/matches/demo/simulate', { method: 'POST', token: fanToken, body: { action: 'pause' } });
    expect(r.status === 403 && r.data?.code === 'FORBIDDEN', `status=${r.status} body=${JSON.stringify(r.data)}`);
    return `403 FORBIDDEN`;
  });

  await check('POST /api/matches/demo/simulate (admin resume)', async () => {
    const r = await req('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { action: 'resume' } });
    expect(r.status === 200 && r.data.action === 'resume', `status=${r.status} body=${JSON.stringify(r.data)}`);
    return `200 action=resume`;
  });

  await check('WS /ws/matches/demo?since= → 3 consecutive ball seqs', async () => {
    const current = (await req('/api/matches/demo/score')).data.match.latestSeq;
    demoSeq = Number(current) || 0;
    const result = await waitForBalls(await wsUrl(), 3, 30000);
    const withTs = result.payloads.filter((p) => typeof p.serverTs === 'number').length;
    return `seqs=${result.seqs.join(',')} (3 consecutive), serverTs on ${withTs}/3`;
  });

  const passed = checks.filter((c) => c.ok).length;
  console.log(`\n=== SMOKE SUMMARY: ${passed}/${checks.length} passed ===`);
  if (passed !== checks.length) {
    console.log(checks.filter((c) => !c.ok).map((c) => `FAIL ${c.name}: ${c.detail}`).join('\n'));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
