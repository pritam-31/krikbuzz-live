/**
 * Module 7 - HTTP contract tests for /predictions and /leaderboard.
 * Everything is mocked in-memory, so no MongoDB / network is required.
 */
process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/models/match.js', () => {
  let current = null;
  return {
    __setMatch: (m) => { current = m; },
    findOne: jest.fn(() => ({ lean: async () => current })),
    find: jest.fn(() => ({ lean: async () => [] })),
  };
});
jest.mock('../src/models/ball.js', () => ({
  countDocuments: jest.fn(async () => 0),
  getMatchBallsPage: jest.fn(async () => []),
}));
jest.mock('../src/models/prediction.js', () => {
  const store = new Map();
  class FakePrediction {
    constructor(data = {}) {
      Object.assign(this, data);
      this._id = `pred-${store.size + 1}`;
      this.status = data.status || 'pending';
      this.points = data.points || 0;
    }
    key() {
      return [this.userId, this.matchId, this.cycle, this.innings, this.over].join('|');
    }
    async save() {
      if (store.has(this.key())) {
        const err = new Error('duplicate key');
        err.code = 11000;
        throw err;
      }
      store.set(this.key(), { ...this });
      return this;
    }
  }
  FakePrediction.__reset = () => store.clear();
  FakePrediction.find = (filter = {}) => ({
    sort: () => ({ limit: () => ({ lean: async () => [...store.values()] }) }),
    lean: async () => [...store.values()],
  });
  return FakePrediction;
});
jest.mock('../src/simulator/service.js', () => ({
  pause: jest.fn(async () => ({})),
  resume: jest.fn(async () => ({})),
  reset: jest.fn(async () => ({})),
  step: jest.fn(async () => ({})),
}));
jest.mock('../src/utils/leaderboard.js', () => ({
  getLeaderboard: jest.fn(async () => ({ leaderboard: [], totalPlayers: 0, page: 1, limit: 50, totalPages: 0 })),
}));

const express = require('express');
const request = require('supertest');
const Match = require('../src/models/match.js');
const Ball = require('../src/models/ball.js');
const Prediction = require('../src/models/prediction.js');
const { generateToken } = require('../src/utils/token.js');
const routes = require('../src/routes/match.routes.js');

const app = express();
app.use(express.json());
app.use('/api/matches', routes);
app.use((err, req, res, next) => {
  console.error('TEST APP ERROR:', err && err.stack);
  res.status(500).json({ error: err && err.message });
});

const fanToken = generateToken({ _id: 'user-1', role: 'fan' });
const adminToken = generateToken({ _id: 'admin-1', role: 'admin' });
const auth = (token) => ({ Authorization: `Bearer ${token}` });

const liveMatch = {
  matchId: 'demo', status: 'live', cycle: 0, innings: 1, over: 2,
  runs: 18, wickets: 1, legalBalls: 0, latestSeq: 6,
  team1Name: 'India', team2Name: 'Australia',
  team1Squad: ['BAT-1', 'BAT-2'], team2Squad: ['BOWL-1', 'BOWL-2'],
};

beforeEach(() => {
  Prediction.__reset();
  Match.__setMatch(liveMatch);
  Ball.countDocuments.mockResolvedValue(0); // over 2 has NOT started
});

describe('POST /api/matches/:id/predictions', () => {
  test('401 when no token is supplied', async () => {
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NO_TOKEN');
  });

  test('400 for an invalid bucket', async () => {
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(auth(fanToken))
      .send({ innings: 1, over: 2, bucket: '0-10' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_BUCKET');
  });

  test('409 for a wrong over (only the next unstarted over is predictable)', async () => {
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(auth(fanToken))
      .send({ innings: 1, over: 5, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OVER_NOT_PREDICTABLE');
    expect(res.body.predictable.over).toBe(2);
  });

  test('409 once the over has started (first ball persisted)', async () => {
    Ball.countDocuments.mockResolvedValue(1); // a delivery exists in over 2
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(auth(fanToken))
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OVER_NOT_PREDICTABLE');
    expect(res.body.predictable.over).toBe(3);
  });

  test('409 for a duplicate submission by the same user', async () => {
    const payload = { innings: 1, over: 2, bucket: '0-5' };
    const first = await request(app).post('/api/matches/demo/predictions').set(auth(fanToken)).send(payload);
    expect(first.status).toBe(201);
    expect(first.body.prediction.status).toBe('pending');
    const second = await request(app).post('/api/matches/demo/predictions').set(auth(fanToken)).send(payload);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('DUPLICATE_PREDICTION');
  });

  test('simultaneous double-submit: exactly one succeeds', async () => {
    const payload = { innings: 1, over: 2, bucket: '6-10' };
    const results = await Promise.all([
      request(app).post('/api/matches/demo/predictions').set(auth(fanToken)).send(payload),
      request(app).post('/api/matches/demo/predictions').set(auth(fanToken)).send(payload),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
  });

  test('client cannot submit a different innings than server state', async () => {
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(auth(fanToken))
      .send({ innings: 2, over: 2, bucket: '0-5' });
    expect(res.status).toBe(409);
  });
});

describe('GET /api/matches/:id/leaderboard', () => {
  test('returns ranked rows from the aggregation util', async () => {
    const { getLeaderboard } = require('../src/utils/leaderboard.js');
    getLeaderboard.mockResolvedValueOnce({
      totalPlayers: 2, page: 1, limit: 50, totalPages: 1,
      leaderboard: [
        { rank: 1, userId: 'u1', name: 'A', points: 20, correctCount: 2, totalScored: 2 },
        { rank: 2, userId: 'u2', name: 'B', points: 13, correctCount: 1, totalScored: 2 },
      ],
    });
    const res = await request(app).get('/api/matches/demo/leaderboard');
    expect(res.status).toBe(200);
    expect(res.body.leaderboard[0].rank).toBe(1);
    expect(res.body.leaderboard[1].points).toBe(13);
  });
});
