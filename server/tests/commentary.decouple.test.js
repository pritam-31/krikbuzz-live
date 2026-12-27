/**
 * Module 9 - scoreboard/commentary decoupling proof.
 *
 * The simulator's `step()` must resolve and persist the authoritative match
 * state even while AI providers are slow or down. Commentary is generated
 * later on the queue's own async path.
 */
process.env.COMMENTARY_JOB_TIMEOUT_MS = '500';
process.env.COMMENTARY_MAX_RETRIES = '0';
process.env.COMMENTARY_RETRY_BACKOFF_MS = '1';

jest.mock('../src/models/commentary.js', () => {
  const store = new Map();
  class FakeCommentary {
    constructor(data = {}) {
      Object.assign(this, data);
      this._id = `c${store.size + 1}`;
      this.createdAt = data.createdAt || new Date('2026-12-22T00:00:00.000Z');
    }
  }
  FakeCommentary.__store = store;
  FakeCommentary.__docs = () => [...store.values()];
  FakeCommentary.__reset = () => store.clear();
  FakeCommentary.create = async (data) => {
    const key = `${data.matchId}:${data.seq}`;
    if (store.has(key)) {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    }
    const doc = new FakeCommentary(data);
    store.set(key, doc);
    return doc;
  };
  FakeCommentary.find = () => ({
    sort: () => ({ limit: () => ({ lean: async () => [...store.values()] }) }),
  });
  return FakeCommentary;
});

jest.mock('../src/models/ball.js', () => ({
  create: jest.fn(async (doc) => ({ ...doc, _id: `ball-${doc.seq}`, createdAt: new Date() })),
  deleteOne: jest.fn(async () => ({})),
  find: jest.fn(() => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) })),
}));

let mockCurrentMatch;
jest.mock('../src/models/match.js', () => ({
  findOne: jest.fn(() => ({ lean: async () => ({ ...mockCurrentMatch }) })),
  findOneAndUpdate: jest.fn((filter, update = {}) => ({
    lean: async () => {
      Object.assign(mockCurrentMatch, update.$set || {});
      return { ...mockCurrentMatch };
    },
  })),
  updateOne: jest.fn(async () => ({})),
  exists: jest.fn(async () => true),
}));

jest.mock('../src/models/prediction.js', () => ({
  updateMany: jest.fn(async () => ({ modifiedCount: 0 })),
  find: jest.fn(() => ({ lean: async () => [] })),
  findOneAndUpdate: jest.fn(async () => null),
}));

jest.mock('../src/utils/leaderboard.js', () => ({
  getLeaderboard: jest.fn(async () => ({ leaderboard: [], totalPlayers: 0 })),
}));

jest.mock('../src/websocket/engine.js', () => ({
  onBallPersisted: jest.fn(),
  broadcastToMatch: jest.fn(),
}));

jest.mock('../src/ai/providers.js', () => ({
  generate: jest.fn(),
  configured: jest.fn(() => true),
  providerOrder: jest.fn(() => ['gemini', 'groq']),
}));

const Match = require('../src/models/match.js');
const Commentary = require('../src/models/commentary.js');
const providers = require('../src/ai/providers.js');
const ws = require('../src/websocket/engine.js');
const simulator = require('../src/simulator/service.js');
const commentary = require('../src/ai/index.js');

const waitFor = async (predicate, timeoutMs = 1500) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

beforeAll(() => {
  commentary.attach(simulator.events);
});

beforeEach(() => {
  Commentary.__reset();
  // In production seq never resets; the test fake restarts at 0 each case.
  commentary.queue.done.clear();
  commentary.queue.seen.clear();
  providers.generate.mockReset();
  ws.broadcastToMatch.mockClear();
  Match.findOneAndUpdate.mockClear();
  mockCurrentMatch = {
    matchId: 'demo', status: 'live', cycle: 0, innings: 1, over: 1, ball: 1,
    legalBalls: 0, overRuns: 0, runs: 0, wickets: 0, latestSeq: 0,
    strikerId: 'BAT-1', nonStrikerId: 'BAT-2', bowlerId: 'BOWL-1',
    team1Squad: ['BAT-1', 'BAT-2'], team2Squad: ['BOWL-1', 'BOWL-2'],
  };
});

afterAll(() => {
  commentary.stop();
});

describe('scoreboard never waits on AI', () => {
  test('ticks keep persisting while provider calls are still pending', async () => {
    const pending = [];
    providers.generate.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));

    // Tick 1: authoritative state is persisted + emitted before AI resolves.
    const first = await simulator.step('demo');
    expect(first).toEqual({ stepped: true, seq: 1 });
    expect(mockCurrentMatch.latestSeq).toBe(1);
    expect(Match.findOneAndUpdate).toHaveBeenCalledTimes(1);

    await waitFor(() => pending.length === 1);
    // Provider call #1 is still unresolved...
    expect(Commentary.__docs()).toHaveLength(0);

    // Tick 2 completes even though tick 1's commentary is still in flight.
    const second = await simulator.step('demo');
    expect(second).toEqual({ stepped: true, seq: 2 });
    expect(mockCurrentMatch.latestSeq).toBe(2);
    expect(Match.findOneAndUpdate).toHaveBeenCalledTimes(2);

    await waitFor(() => pending.length === 2);

    // Now let both provider calls finish; commentary lands afterwards.
    pending[0]({ text: 'A delivery is bowled and the scoreboard keeps updating live.', provider: 'gemini' });
    pending[1]({ text: 'The bowler runs in and the live score moves on.', provider: 'groq' });
    await waitFor(() => Commentary.__docs().length === 2);
    expect(Commentary.__docs().map((doc) => doc.status)).toEqual(['ai', 'ai']);
  });

  test('AI outage (both providers down) still lets the score advance and stores fallback', async () => {
    providers.generate.mockResolvedValue({
      text: null, provider: null, errors: ['gemini: down', 'groq: down'],
    });

    const result = await simulator.step('demo');
    expect(result).toEqual({ stepped: true, seq: 1 });
    expect(mockCurrentMatch.latestSeq).toBe(1);

    await waitFor(() => Commentary.__docs().length === 1);
    expect(Commentary.__docs()[0]).toMatchObject({ seq: 1, status: 'fallback', provider: 'template' });
    expect(ws.broadcastToMatch).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ type: 'commentary', ballSeq: 1, source: 'fallback' })
    );
  });
});
