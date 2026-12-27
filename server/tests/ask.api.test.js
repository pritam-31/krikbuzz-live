/**
 * Module 10 - POST /api/matches/:id/ask API contract tests.
 * Auth, validation, per-user rate limit, refusal and success contracts.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

jest.mock('../src/simulator/service.js', () => ({
  pause: jest.fn(async () => ({})), resume: jest.fn(async () => ({})),
  reset: jest.fn(async () => ({})), step: jest.fn(async () => ({})),
}));
jest.mock('../src/websocket/engine.js', () => ({
  initWebSocket: jest.fn(), onBallPersisted: jest.fn(), broadcastToMatch: jest.fn(),
}));
jest.mock('../src/models/match.js', () => ({
  findOne: jest.fn(),
}));
jest.mock('../src/models/ball.js', () => ({
  aggregate: jest.fn(),
  findOne: jest.fn(),
  find: jest.fn(),
}));
jest.mock('../src/ai/providers.js', () => ({
  generate: jest.fn(),
  configured: jest.fn(() => false),
  providerOrder: jest.fn(() => []),
  postJson: jest.fn(),
  adapters: {},
}));

const request = require('supertest');
const { createApp } = require('../src/config/app.js');
const Match = require('../src/models/match.js');
const Ball = require('../src/models/ball.js');
const providers = require('../src/ai/providers.js');
const { generateToken } = require('../src/utils/token.js');
const { resetAskHistory, MAX_QUESTION_LENGTH } = require('../src/middleware/askMiddleware.js');
const { REFUSAL } = require('../src/ask/intents.js');

const app = createApp();
const token = generateToken({ _id: 'ask-user-1', role: 'fan' });
const otherToken = generateToken({ _id: 'ask-user-2', role: 'fan' });

const MATCH = {
  matchId: 'demo', status: 'live', cycle: 1, innings: 1, over: 13,
  ball: 4, legalBalls: 3, runs: 87, wickets: 2, target: null,
  strikerId: 'BAT-1', nonStrikerId: 'BAT-2', bowlerId: 'BOWL-3',
  latestSeq: 75, team1Name: 'India', team2Name: 'Australia',
};

function ask(question, auth = token) {
  const req = request(app).post('/api/matches/demo/ask').send({ question });
  if (auth) req.set('Authorization', `Bearer ${auth}`);
  return req;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetAskHistory();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  Match.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(MATCH) });
  Ball.aggregate.mockResolvedValue([]);
  Ball.findOne.mockReturnValue({
    sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
  });
  Ball.find.mockReturnValue({
    sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
  });
  providers.generate.mockResolvedValue({ text: null, provider: null, errors: [] });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('POST /api/matches/:id/ask - auth + validation', () => {
  test('401 without a token', async () => {
    const res = await ask('What is the current score?', null);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NO_TOKEN');
    expect(providers.generate).not.toHaveBeenCalled();
  });

  test('400 for empty question', async () => {
    const res = await ask('   ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_QUESTION');
    expect(providers.generate).not.toHaveBeenCalled();
  });

  test('400 for oversize question', async () => {
    const res = await ask('a'.repeat(MAX_QUESTION_LENGTH + 1));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('QUESTION_TOO_LONG');
    expect(providers.generate).not.toHaveBeenCalled();
  });

  test('invalid questions do not consume the per-user rate limit', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await ask('')).status).toBe(400);
      expect((await ask('x'.repeat(MAX_QUESTION_LENGTH + 1))).status).toBe(400);
    }
    const res = await ask('What is the current score?');
    expect(res.status).toBe(200);
  });
});

describe('POST /api/matches/:id/ask - answers', () => {
  test('returns {answer} for a supported intent with template fallback', async () => {
    const res = await ask('What is the current score?');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      provider: 'template',
      intent: 'current_score',
    });
    expect(res.body.answer).toContain('India are 87/2');
    expect(res.body.answer).toContain('12.3 overs');
  });

  test('top scorer answer uses aggregation facts', async () => {
    Ball.aggregate.mockResolvedValue([{ _id: 'BAT-1', runs: 34, ballsFaced: 22, dismissals: 0 }]);
    const res = await ask('Who is the top scorer?');
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('Top scorer: BAT-1 with 34 runs.');
  });

  test('unsupported question returns the fixed refusal', async () => {
    const res = await ask('Who will win?');
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe(REFUSAL);
    expect(res.body.provider).toBe('rules');
    expect(providers.generate).not.toHaveBeenCalled();
  });

  test('LLM hallucinated number is rejected and template is returned', async () => {
    Ball.aggregate.mockResolvedValue([{ _id: 'BAT-1', runs: 34, ballsFaced: 22, dismissals: 0 }]);
    providers.generate.mockResolvedValue({
      text: 'BAT-1 has 999 runs.',
      provider: 'gemini',
      errors: [],
    });
    const res = await ask('Who is the top scorer?');
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe('template');
    expect(res.body.answer).toBe('Top scorer: BAT-1 with 34 runs.');
  });
});

describe('POST /api/matches/:id/ask - per-user rate limit', () => {
  test('11th question in a minute -> 429 with Retry-After; other users unaffected', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await ask('What is the current score?');
      expect(res.status).toBe(200);
    }
    const blocked = await ask('What is the current score?');
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    const other = await ask('What is the current score?', otherToken);
    expect(other.status).toBe(200);
  });
});
