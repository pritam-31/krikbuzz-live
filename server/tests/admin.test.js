/**
 * Module 11 - Admin dashboard API contract + runtime metrics tests.
 * GET /api/matches/:id/admin/stats (admin only) and simulator controls.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

jest.mock('../src/simulator/service.js', () => ({
  pause: jest.fn(async () => ({ running: false })),
  resume: jest.fn(async () => ({ running: true })),
  reset: jest.fn(async () => ({ reset: true, voidedPredictions: 2, latestSeq: 75 })),
  step: jest.fn(async () => ({ stepped: true, seq: 76 })),
  getStatus: jest.fn(() => ({ running: true, tickMs: 3000, oversPerInnings: 50, matchId: 'demo' })),
}));

jest.mock('../src/websocket/engine.js', () => ({
  initWebSocket: jest.fn(),
  onBallPersisted: jest.fn(),
  broadcastToMatch: jest.fn(),
  getClientCounts: jest.fn(() => ({ total: 3, byMatch: { demo: 2, other: 1 } })),
}));

jest.mock('../src/ai/index.js', () => ({
  queue: {
    size: 3,
    activeCount: 1,
    concurrency: 2,
    maxQueue: 20,
    stats: { enqueued: 10, completed: 6, dropped: 1, retries: 2, failed: 1, duplicates: 0 },
  },
}));

jest.mock('../src/models/match.js', () => {
  function Match(doc) {
    Object.assign(this, doc);
  }
  Match.prototype.toScore = function toScore() {
    return {
      matchId: this.matchId,
      status: this.status,
      cycle: this.cycle,
      innings: this.innings,
      over: this.over,
      ball: this.ball,
      legalBalls: this.legalBalls,
      overs: `${this.over - 1}.${this.legalBalls}`,
      runs: this.runs,
      wickets: this.wickets,
      target: this.target,
      latestSeq: this.latestSeq,
    };
  };
  Match.findOne = jest.fn();
  return Match;
});

const request = require('supertest');
const { createApp } = require('../src/config/app.js');
const Match = require('../src/models/match.js');
const simulator = require('../src/simulator/service.js');
const { generateToken } = require('../src/utils/token.js');
const {
  recordError,
  getErrors,
  recordCommentary,
  getCommentaryCounters,
  resetRuntimeMetrics,
  MAX_ERRORS,
} = require('../src/utils/runtimeMetrics.js');

const app = createApp();
const adminToken = generateToken({ _id: 'admin-1', role: 'admin' });
const fanToken = generateToken({ _id: 'fan-1', role: 'fan' });

const MATCH = {
  matchId: 'demo', status: 'live', cycle: 1, innings: 1, over: 13,
  ball: 4, legalBalls: 3, runs: 87, wickets: 2, target: null, latestSeq: 75,
};

function stats(token) {
  const req = request(app).get('/api/matches/demo/admin/stats');
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetRuntimeMetrics();
  Match.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(MATCH) });
  simulator.getStatus.mockReturnValue({
    running: true, tickMs: 3000, oversPerInnings: 50, matchId: 'demo',
  });
});

describe('runtime metrics', () => {
  test('keeps newest-first errors capped at MAX_ERRORS with long messages truncated', () => {
    for (let i = 0; i < MAX_ERRORS + 5; i += 1) {
      recordError('simulator', `error-${i}-${'x'.repeat(400)}`);
    }
    const errors = getErrors();
    expect(errors).toHaveLength(MAX_ERRORS);
    expect(errors[0].message).toContain(`error-${MAX_ERRORS + 4}-`);
    expect(errors[0].message.length).toBeLessThanOrEqual(300);
    expect(errors[0].scope).toBe('simulator');
    expect(new Date(errors[0].at).toString()).not.toBe('Invalid Date');
  });

  test('counts persisted commentary lines by provenance', () => {
    recordCommentary('ai');
    recordCommentary('fallback');
    recordCommentary('fallback');
    recordCommentary('unknown');
    expect(getCommentaryCounters()).toEqual({ aiCount: 1, fallbackCount: 2 });
    resetRuntimeMetrics();
    expect(getCommentaryCounters()).toEqual({ aiCount: 0, fallbackCount: 0 });
  });
});

describe('GET /api/matches/:id/admin/stats', () => {
  test('401 without a token', async () => {
    const res = await stats(null);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NO_TOKEN');
    expect(Match.findOne).not.toHaveBeenCalled();
  });

  test('403 for a fan before touching the database', async () => {
    const res = await stats(fanToken);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect(Match.findOne).not.toHaveBeenCalled();
  });

  test('404 for an unknown match (admin)', async () => {
    Match.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(null) });
    const res = await stats(adminToken);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('MATCH_NOT_FOUND');
  });

  test('200 returns match state, WS count, simulator, queue stats, fallbacks and errors', async () => {
    recordCommentary('ai');
    recordCommentary('fallback');
    recordCommentary('fallback');
    recordError('commentary', 'provider unavailable');

    const res = await stats(adminToken);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    expect(res.body.match).toMatchObject({
      matchId: 'demo', status: 'live', runs: 87, wickets: 2, overs: '12.3',
      latestSeq: 75, cycle: 1,
    });
    expect(res.body.websocket).toEqual({ connected: 2, total: 3, byMatch: { demo: 2, other: 1 } });
    expect(res.body.simulator).toEqual({
      running: true, tickMs: 3000, oversPerInnings: 50, matchId: 'demo',
    });
    expect(res.body.commentary.queue).toMatchObject({
      queued: 3, active: 1, concurrency: 2, maxQueue: 20,
      enqueued: 10, completed: 6, dropped: 1, retries: 2, failed: 1, duplicates: 0,
    });
    expect(res.body.commentary.fallbackCount).toBe(2);
    expect(res.body.commentary.aiCount).toBe(1);
    expect(res.body.commentary.since).toBe('process_start');
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0]).toMatchObject({ scope: 'commentary', message: 'provider unavailable' });
    expect(new Date(res.body.serverTime).toString()).not.toBe('Invalid Date');
  });
});

describe('POST /api/matches/:id/simulate (admin controls)', () => {
  function simulate(action, token) {
    const req = request(app).post('/api/matches/demo/simulate').send({ action });
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  test('fan is rejected with 403 and simulator is not called', async () => {
    const res = await simulate('pause', fanToken);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect(simulator.pause).not.toHaveBeenCalled();
  });

  test('admin 400 for an invalid action', async () => {
    const res = await simulate('explode', adminToken);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_ACTION');
  });

  test('admin can pause, resume, step and reset', async () => {
    for (const action of ['pause', 'resume', 'step', 'reset']) {
      const res = await simulate(action, adminToken);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, action });
      expect(simulator[action]).toHaveBeenCalledWith('demo');
    }
  });
});
