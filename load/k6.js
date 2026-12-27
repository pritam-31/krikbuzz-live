/**
 * k6 smoke/load test: REST health + score polling and a native WS subscription.
 *
 * Run: k6 run load/k6.js
 * Optional: API_BASE_URL=http://localhost:4000
 */
import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';

export const options = {
  vus: 20,
  duration: '30s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

const BASE = __ENV.API_BASE_URL || 'http://localhost:4000';
const WS_BASE = BASE.replace(/^http/, 'ws').replace(/\/$/, '');

export default function () {
  const health = http.get(`${BASE}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 && r.json('status') === 'ok' });

  const score = http.get(`${BASE}/api/matches/demo/score`);
  check(score, { 'score 200': (r) => r.status === 200 && r.json('success') === true });

  const since = score.json('match.latestSeq') || 0;
  const result = ws.connect(
    `${WS_BASE}/ws/matches/demo?since=${since}`,
    {},
    (socket) => {
      socket.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw);
          if (msg.type === 'ball' && msg.seq <= since) {
            throw new Error(`duplicate/replayed ball ${msg.seq} with since=${since}`);
          }
        } catch (err) {
          console.error(err.message);
        }
      });
      socket.setTimeout(() => socket.close(), 4000);
    }
  );
  check(result, { 'ws upgrade 101': (r) => r && r.status === 101 });

  sleep(1);
}
