/** Module 9 - provider adapters (keys, failover, per-call timeout). No network. */
const originalEnv = { ...process.env };
const originalFetch = global.fetch;

function setKeys(keys) {
  ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'AI_PROVIDER_ORDER'].forEach((key) => delete process.env[key]);
  Object.assign(process.env, keys);
}

afterEach(() => {
  process.env = { ...originalEnv };
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('AI providers', () => {
  test('placeholder/missing keys are treated as unconfigured (no fetch)', async () => {
    setKeys({ GEMINI_API_KEY: 'your-gemini-key-here', GROQ_API_KEY: 'your-groq-key-here' });
    global.fetch = jest.fn(async () => { throw new Error('should not be called'); });
    const { generate } = require('../src/ai/providers.js');
    const result = await generate('prompt');
    expect(result).toMatchObject({ text: null, provider: null });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('Gemini primary is used when configured', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnopqrstuv' });
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Gemini line.' }] } }] }),
    }));
    const { generate } = require('../src/ai/providers.js');
    const result = await generate('prompt', { timeoutMs: 500 });
    expect(result).toMatchObject({ text: 'Gemini line.', provider: 'gemini' });
    expect(global.fetch.mock.calls[0][0]).toContain('generativelanguage.googleapis.com');
  });

  test('secondary provider (Groq) takes over when Gemini fails', async () => {
    setKeys({
      GEMINI_API_KEY: 'abcdefghijklmnopqrstuv',
      GROQ_API_KEY: 'abcdefghijklmnopqrstuv',
      AI_PROVIDER_ORDER: 'gemini,groq',
    });
    global.fetch = jest.fn(async (url) => {
      if (url.includes('googleapis')) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'Groq backup line.' } }] }),
      };
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { generate } = require('../src/ai/providers.js');
    const result = await generate('prompt', { timeoutMs: 500 });
    expect(result).toMatchObject({ text: 'Groq backup line.', provider: 'groq' });
    expect(result.errors[0]).toContain('gemini');
  });

  test('per-call timeout aborts a hung provider and returns null', async () => {
    setKeys({ GEMINI_API_KEY: 'abcdefghijklmnopqrstuv', AI_PROVIDER_ORDER: 'gemini' });
    global.fetch = jest.fn((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }));
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const { generate } = require('../src/ai/providers.js');
    const started = Date.now();
    const result = await generate('prompt', { timeoutMs: 25 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result).toMatchObject({ text: null, provider: null });
    expect(result.errors[0]).toMatch(/gemini/);
  });
});
