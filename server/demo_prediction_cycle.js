const WebSocket = require('ws');

const BASE = process.env.API_BASE_URL || 'http://localhost:4000';
const WS_BASE = BASE.replace(/^http/, 'ws').replace(/\/$/, '');
const MATCH_ID = 'demo';

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function login(email, password) {
  return (await api('/api/auth/login', { method: 'POST', body: { email, password } })).token;
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const health = await api('/api/health');
      if (health.status === 'ok') return;
    } catch { /* server still starting */ }
    await sleep(500);
  }
  throw new Error(`Server at ${BASE} is not healthy. Start it with "npm start".`);
}

async function main() {
  await waitForHealth();
  console.log('=== Module 7: REAL prediction cycle ===\n');

  const adminToken = await login(
    process.env.ADMIN_EMAIL || 'admin@krikbuzz.local',
    process.env.ADMIN_PASSWORD || 'AdminPass123'
  );
  await api(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', token: adminToken, body: { action: 'pause' } });
  console.log('1. Simulator paused (existing pending entries voided).');

  const email = `fan-${Date.now()}@example.com`;
  const signup = await api('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Demo Fan', email, password: 'FanPass123' },
  });
  const fanToken = signup.token;
  const userId = String(signup.user.id);
  console.log(`2. Fan signed up: ${email}`);

  const scoreBefore = (await api(`/api/matches/${MATCH_ID}/score`)).match;
  const target = (await api(`/api/matches/${MATCH_ID}/predictable`)).predictable;
  console.log(`3. Server says predictable = innings ${target.innings}, over ${target.over} (seq #${scoreBefore.latestSeq}).`);

  const submitted = await api(`/api/matches/${MATCH_ID}/predictions`, {
    method: 'POST',
    token: fanToken,
    body: { innings: target.innings, over: target.over, bucket: '6-10' },
  });
  console.log(`4. Prediction ${submitted.prediction.id} created: status=${submitted.prediction.status}, bucket=${submitted.prediction.bucket}.`);

  const events = [];
  const socket = new WebSocket(`${WS_BASE}/ws/matches/${MATCH_ID}?since=${scoreBefore.latestSeq}`);
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  socket.on('message', (raw) => {
    try { events.push(JSON.parse(raw.toString())); } catch { /* ignore non-JSON */ }
  });
  console.log('5. WebSocket connected with replay cursor; stepping deliveries…');

  let prediction = null;
  for (let step = 1; step <= 30; step += 1) {
    const result = await api(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST', token: adminToken, body: { action: 'step' },
    });
    await sleep(150); // let the async scoring pass finish
    const history = (await api(`/api/matches/${MATCH_ID}/predictions`, { token: fanToken })).predictions;
    prediction = history.find((p) => String(p._id) === String(submitted.prediction.id));
    console.log(`   step ${String(step).padStart(2)} -> seq #${result.seq}, status=${prediction?.status || '?'}`);
    if (prediction?.status === 'scored') break;
  }

  socket.close();
  if (!prediction || prediction.status !== 'scored') {
    throw new Error('Prediction did not reach "scored" within 30 deliveries.');
  }

  const leaderboard = (await api(`/api/matches/${MATCH_ID}/leaderboard`)).leaderboard;
  const row = leaderboard.find((entry) => entry.userId === userId);
  const leaderboardEvent = events.find((event) => event.type === 'leaderboard');
  const ballEvents = events.filter((event) => event.type === 'ball');

  console.log('\n=== RESULT ===');
  console.log(`status:        ${prediction.status}`);
  console.log(`points:        ${prediction.points}`);
  console.log(`actual runs:   ${prediction.actualRuns} (${prediction.actualBucket})`);
  console.log(`WS ball events:${ballEvents.length}`);
  console.log(`WS leaderboard:${leaderboardEvent ? 'received' : 'MISSING'}`);
  console.log(`leaderboard:   ${row ? `#${row.rank} ${row.name} - ${row.points} pts` : 'MISSING'}`);

  if (!row) throw new Error('Scored prediction is missing from the leaderboard.');
  if (!leaderboardEvent) throw new Error('No leaderboard broadcast was received over WS.');
  if (!ballEvents.length) throw new Error('No ball events were received over WS.');

  await api(`/api/matches/${MATCH_ID}/simulate`, { method: 'POST', token: adminToken, body: { action: 'resume' } });
  console.log('\n✅ Full cycle verified: pending -> locked -> scored -> ranked, simulator resumed.');
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}`);
  process.exit(1);
});