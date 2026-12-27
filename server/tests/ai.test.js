/** AI provider chain + template fallback tests. No network is used. */
const originalEnv = { ...process.env };
const originalFetch = global.fetch;

const match = {
  matchId: 'demo', team1Name: 'India', team2Name: 'Australia',
  innings: 1, runs: 87, wickets: 2, overs: '12.3', runRate: '6.96',
  latestSeq: 75, status: 'live', target: null,
};

function setKeys(keys) {
  ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'AI_PROVIDER_ORDER'].forEach((k) => delete process.env[k]);
  Object.assign(process.env, keys);
}

function mockFetch(handler) {
  global.fetch = jest.fn(handler);
}

afterEach(() => {
  process.env = { ...originalEnv };
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('askAI', () => {
  test('template fallback when no provider keys exist', async () => {
    setKeys({});
    mockFetch(async () => { throw new Error('should not be called'); });
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const { askAI } = require('../src/utils/ai.js');
    const result = await askAI("What's the run rate?", match);
    expect(result.provider).toBe('template');
    expect(result.answer).toContain('87/2');
    expect(result.answer).toContain('template fallback');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('uses Gemini when configured and returns its text', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Run rate is 6.96.' }] } }] }),
    }));

    const { askAI } = require('../src/utils/ai.js');
    const result = await askAI('run rate?', match);
    expect(result).toEqual({ provider: 'gemini', answer: 'Run rate is 6.96.' });
    expect(global.fetch.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
  });

  test('falls through to Groq when Gemini fails', async () => {
    setKeys({
      GEMINI_API_KEY: 'abcdefghijklmnop',
      GROQ_API_KEY: 'abcdefghijklmnop',
      AI_PROVIDER_ORDER: 'gemini,groq',
    });
    mockFetch(async (url) => {
      if (url.includes('googleapis')) throw new Error('HTTP 503');
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'Groq says 6.96.' } }] }),
      };
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const { askAI } = require('../src/utils/ai.js');
    const result = await askAI('run rate?', match);
    expect(result).toEqual({ provider: 'groq', answer: 'Groq says 6.96.' });
  });

  test('malformed provider response falls back to template', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({ ok: true, json: async () => ({ candidates: [] }) }));
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const { askAI } = require('../src/utils/ai.js');
    const result = await askAI('anything?', match);
    expect(result.provider).toBe('template');
  });
});

describe('moderateChat', () => {
  test('no provider configured -> available:false (local rules decide)', async () => {
    setKeys({});
    mockFetch(async () => { throw new Error('should not be called'); });
    const { moderateChat } = require('../src/utils/ai.js');
    const result = await moderateChat('What a boundary!');
    expect(result).toEqual({ available: false, allowed: null, reason: null, provider: null });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('explicit JSON allow -> available:true, allowed:true', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '```json\n{"allowed":true,"reason":""}\n```' }] } }],
      }),
    }));
    const { moderateChat } = require('../src/utils/ai.js');
    const result = await moderateChat('Great bowling');
    expect(result).toMatchObject({ available: true, allowed: true, provider: 'gemini' });
  });

  test('explicit JSON reject -> allowed:false with user-facing reason', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"allowed":false,"reason":"No harassment, please."}' }] } }],
      }),
    }));
    const { moderateChat } = require('../src/utils/ai.js');
    const result = await moderateChat('you are terrible');
    expect(result).toMatchObject({ available: true, allowed: false, reason: 'No harassment, please.' });
  });

  test('malformed/unparseable provider response -> available:false, never an allow', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Sure, looks fine!' }] } }] }),
    }));
    const { moderateChat } = require('../src/utils/ai.js');
    const result = await moderateChat('hello');
    expect(result.available).toBe(false);
    expect(result.allowed).toBe(null);
  });

  test('provider HTTP failure -> available:false', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnop' });
    mockFetch(async () => ({ ok: false, status: 503 }));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { moderateChat } = require('../src/utils/ai.js');
    const result = await moderateChat('hello');
    expect(result.available).toBe(false);
  });
});
