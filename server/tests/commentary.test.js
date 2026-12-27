/**
 * Module 9 - commentary generation, validation, queue and fallback tests.
 * No MongoDB and no network are used.
 */
jest.mock('../src/models/commentary.js', () => {
  const store = new Map();

  class FakeCommentary {
    constructor(data = {}) {
      Object.assign(this, data);
      this._id = data._id || `c${store.size + 1}`;
      this.createdAt = data.createdAt || new Date('2026-12-22T00:00:00.000Z');
    }
  }

  FakeCommentary.__store = store;
  FakeCommentary.__reset = () => store.clear();
  FakeCommentary.__docs = () => [...store.values()];

  FakeCommentary.create = async (data) => {
    const key = `${data.matchId}:${data.seq}`;
    if (store.has(key)) {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    }
    const doc = new FakeCommentary({ ...data, _id: `c${store.size + 1}` });
    store.set(key, doc);
    return doc;
  };

  FakeCommentary.find = (filter = {}) => {
    let results = [...store.values()].filter((doc) => doc.matchId === filter.matchId);
    return {
      sort(spec = {}) {
        results = results.sort((a, b) => (spec.seq === 1 ? a.seq - b.seq : b.seq - a.seq));
        return {
          limit: (n) => ({ lean: async () => results.slice(0, n) }),
        };
      },
    };
  };

  return FakeCommentary;
});

jest.mock('../src/ai/providers.js', () => ({
  generate: jest.fn(),
  configured: jest.fn(() => true),
  providerOrder: jest.fn(() => ['gemini', 'groq']),
}));

jest.mock('../src/websocket/engine.js', () => ({
  broadcastToMatch: jest.fn(),
}));

const Commentary = require('../src/models/commentary.js');
const providers = require('../src/ai/providers.js');
const ws = require('../src/websocket/engine.js');
const service = require('../src/ai/commentaryService.js');
const { CommentaryQueue } = require('../src/ai/commentaryQueue.js');

const ball = {
  matchId: 'demo', seq: 42, cycle: 0, innings: 1, over: 3, ball: 4,
  legal: true, runs: 4, extras: 0, extrasType: null, totalRuns: 4,
  batsman: 'BAT-1', nonStriker: 'BAT-2', bowler: 'BOWL-1',
  wicket: false, dismissal: null, playerOut: null, fielder: null, type: 'FOUR',
};
const match = { runs: 52, wickets: 2 };
const job = (overrides = {}) => ({
  ball: { ...ball, ...(overrides.ball || {}) },
  match: { ...match, ...(overrides.match || {}) },
  overComplete: Boolean(overrides.overComplete),
  priority: overrides.priority || 0,
});

const VALID_AI_TEXT = 'BAT-1 finds the boundary off BOWL-1 for four, moving the score to 52/2 at 3.4.';

const waitFor = async (predicate, timeoutMs = 1500) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

beforeEach(() => {
  Commentary.__reset();
  providers.generate.mockReset();
  ws.broadcastToMatch.mockReset();
});

describe('facts + prompt', () => {
  test('facts contain only structured match data', () => {
    const facts = service.buildFacts(ball, match, false);
    expect(facts).toMatchObject({
      seq: 42, overBall: '3.4', type: 'FOUR', runs: 4, extras: 0,
      batsman: 'BAT-1', bowler: 'BOWL-1', score: '52/2', over: 3, ball: 4,
      wicket: false, dismissal: null,
    });
    const prompt = service.buildCommentaryPrompt(facts, ['Earlier line.']);
    expect(prompt).toContain('Do NOT invent players');
    expect(prompt).toContain('at most 25 words');
    expect(prompt).toContain('Earlier line.');
    expect(prompt).toContain('"score":"52/2"');
  });
});

describe('output validation', () => {
  test('accepts a short line whose numbers all exist in the facts', () => {
    const facts = service.buildFacts(ball, match, false);
    const result = service.validateCommentary(VALID_AI_TEXT, facts, []);
    expect(result.ok).toBe(true);
  });

  test('rejects empty text', () => {
    const facts = service.buildFacts(ball, match, false);
    expect(service.validateCommentary('   ', facts, []).ok).toBe(false);
  });

  test('rejects an invented number (stat not in facts)', () => {
    const facts = service.buildFacts(ball, match, false);
    const result = service.validateCommentary(
      'BAT-1 brings up his 100th boundary with the score 52/2.',
      facts,
      []
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('100');
  });

  test('rejects overlong text and exact repeats of recent commentary', () => {
    const facts = service.buildFacts(ball, match, false);
    const long = Array.from({ length: 45 }, () => 'cricket').join(' ');
    expect(service.validateCommentary(long, facts, []).ok).toBe(false);
    expect(service.validateCommentary(VALID_AI_TEXT, facts, [VALID_AI_TEXT]).ok).toBe(false);
  });
});

describe('generateAndStore', () => {
  test('commentary generated, stored with status ai, and broadcast without a seq key', async () => {
    providers.generate.mockResolvedValue({ text: VALID_AI_TEXT, provider: 'gemini' });

    const result = await service.generateAndStore(job({ priority: 1 }));

    expect(result.duplicate).toBe(false);
    expect(Commentary.__docs()).toHaveLength(1);
    expect(Commentary.__docs()[0]).toMatchObject({
      matchId: 'demo', seq: 42, text: VALID_AI_TEXT, status: 'ai', provider: 'gemini',
    });

    expect(ws.broadcastToMatch).toHaveBeenCalledTimes(1);
    const [matchId, payload] = ws.broadcastToMatch.mock.calls[0];
    expect(matchId).toBe('demo');
    expect(payload).toMatchObject({
      type: 'commentary', ballSeq: 42, text: VALID_AI_TEXT, source: 'ai',
    });
    expect(payload).not.toHaveProperty('seq');
  });

  test('invalid provider output is rejected before saving/broadcasting', async () => {
    providers.generate.mockResolvedValue({
      text: 'BAT-1 hits his 100th boundary of the tournament.',
      provider: 'gemini',
    });

    await expect(service.generateAndStore(job())).rejects.toMatchObject({
      code: 'INVALID_COMMENTARY',
    });
    expect(Commentary.__docs()).toHaveLength(0);
    expect(ws.broadcastToMatch).not.toHaveBeenCalled();
  });

  test('no provider output throws so the queue can retry/fallback', async () => {
    providers.generate.mockResolvedValue({ text: null, provider: null, errors: ['gemini: down'] });
    await expect(service.generateAndStore(job())).rejects.toMatchObject({ code: 'NO_PROVIDER' });
    expect(Commentary.__docs()).toHaveLength(0);
  });
});

describe('template fallback + duplicate prevention', () => {
  test('template fallback is deterministic, factual and stored as fallback', async () => {
    const facts = service.buildFacts(ball, match, false);
    const first = service.templateCommentary(facts);
    const second = service.templateCommentary(facts);
    expect(first).toBe(second);
    expect(first).toContain('BAT-1');
    expect(first).toContain('BOWL-1');
    expect(first).toContain('52/2');
    expect(first).toContain('3.4');

    const result = await service.storeFallback(job());
    expect(result.duplicate).toBe(false);
    expect(Commentary.__docs()[0]).toMatchObject({
      seq: 42, status: 'fallback', provider: 'template', text: first,
    });
    expect(ws.broadcastToMatch.mock.calls[0][1]).toMatchObject({
      type: 'commentary', ballSeq: 42, source: 'fallback',
    });
    expect(ws.broadcastToMatch.mock.calls[0][1]).not.toHaveProperty('seq');
  });

  test('duplicate (matchId, seq) is prevented by the unique index', async () => {
    const first = await service.storeFallback(job());
    const second = await service.storeFallback(job());
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(Commentary.__docs()).toHaveLength(1);
    expect(ws.broadcastToMatch).toHaveBeenCalledTimes(1);
  });
});

describe('CommentaryQueue', () => {
  test('duplicate job enqueue is ignored while the first is still running', async () => {
    let release;
    const handler = jest.fn(() => new Promise((resolve) => { release = resolve; }));
    const queue = new CommentaryQueue({ concurrency: 1, timeoutMs: 500, handler });

    expect(queue.enqueue(job())).toBe(true);
    expect(queue.enqueue(job())).toBe(false);
    expect(queue.stats.duplicates).toBe(1);

    await waitFor(() => handler.mock.calls.length === 1);
    expect(handler).toHaveBeenCalledTimes(1);

    release({ duplicate: false });
    await waitFor(() => queue.stats.completed === 1);
    queue.stop();
  });

  test('per-job timeout retries twice with backoff then exhausted fallback', async () => {
    jest.useFakeTimers();
    try {
      const handler = jest.fn(() => new Promise(() => {})); // hung provider
      const onExhausted = jest.fn(async () => {});
      const queue = new CommentaryQueue({
        concurrency: 1,
        timeoutMs: 100,
        maxRetries: 2,
        backoffMs: 10,
        handler,
        onExhausted,
      });

      queue.enqueue(job());
      // attempt 1 times out at 100ms -> backoff 10ms
      await jest.advanceTimersByTimeAsync(110);
      expect(handler).toHaveBeenCalledTimes(2);
      // attempt 2 times out at 100ms -> backoff 20ms
      await jest.advanceTimersByTimeAsync(120);
      expect(handler).toHaveBeenCalledTimes(3);
      // attempt 3 times out at 100ms -> exhausted
      await jest.advanceTimersByTimeAsync(100);

      expect(queue.stats.retries).toBe(2);
      expect(queue.stats.failed).toBe(1);
      expect(onExhausted).toHaveBeenCalledTimes(1);
      expect(onExhausted.mock.calls[0][1].code).toBe('JOB_TIMEOUT');
      queue.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  test('both providers failing -> retries then template fallback stored', async () => {
    providers.generate.mockResolvedValue({
      text: null,
      provider: null,
      errors: ['gemini: HTTP 503', 'groq: HTTP 503'],
    });

    const queue = new CommentaryQueue({
      concurrency: 1,
      timeoutMs: 200,
      maxRetries: 2,
      backoffMs: 2,
      handler: service.generateAndStore,
      onExhausted: service.storeFallback,
    });

    queue.enqueue(job());
    await waitFor(() => queue.stats.failed === 1 && Commentary.__docs().length === 1);

    expect(providers.generate).toHaveBeenCalledTimes(3); // 1 + 2 retries
    expect(queue.stats.retries).toBe(2);
    expect(Commentary.__docs()[0]).toMatchObject({
      seq: 42, status: 'fallback', provider: 'template',
    });
    expect(ws.broadcastToMatch).toHaveBeenCalledTimes(1);
    expect(ws.broadcastToMatch.mock.calls[0][1].source).toBe('fallback');
    queue.stop();
  });

  test('backlog overflow drops the oldest low-priority job to template fallback', async () => {
    let release;
    const handler = jest.fn((j) => {
      if (j.ball.seq === 1) return new Promise((resolve) => { release = resolve; });
      return Promise.resolve({ duplicate: false });
    });
    const onDrop = jest.fn(async () => {});
    const queue = new CommentaryQueue({
      concurrency: 1, maxQueue: 2, timeoutMs: 500, handler, onDrop,
    });

    queue.enqueue(job({ ball: { seq: 1 } })); // active (blocks worker)
    await waitFor(() => handler.mock.calls.length === 1);
    queue.enqueue(job({ ball: { seq: 2 } }));
    queue.enqueue(job({ ball: { seq: 3 } }));
    queue.enqueue(job({ ball: { seq: 4 } })); // backlog full -> seq 2 dropped

    expect(queue.stats.dropped).toBe(1);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop.mock.calls[0][0].ball.seq).toBe(2);
    expect(queue.size).toBe(2);

    release({ duplicate: false });
    await waitFor(() => queue.stats.completed === 3);
    expect(handler.mock.calls.map((call) => call[0].ball.seq)).toEqual([1, 3, 4]);
    queue.stop();
  });

  test('priority jobs (wicket/FOUR/SIX/over-end) are processed first', () => {
    const handler = jest.fn(async () => ({}));
    const queue = new CommentaryQueue({ concurrency: 1, timeoutMs: 500, handler });
    queue.queue.push({ key: 'demo:1', priority: 0, ball: { matchId: 'demo', seq: 1 } });
    queue.queue.push({ key: 'demo:2', priority: 1, ball: { matchId: 'demo', seq: 2 } });
    queue.queue.push({ key: 'demo:3', priority: 0, ball: { matchId: 'demo', seq: 3 } });
    expect(queue.nextJob().ball.seq).toBe(2);
    expect(queue.nextJob().ball.seq).toBe(1);
    queue.queue = [];
    queue.stop();
  });
});
