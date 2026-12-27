/**
 * Module 8 chat tests - moderation pipeline, per-user limiter, persistence,
 * broadcast and pagination. MongoDB and AI network calls are mocked.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

jest.mock('../src/simulator/service.js', () => ({
  pause: jest.fn(async () => ({})), resume: jest.fn(async () => ({})),
  reset: jest.fn(async () => ({})), step: jest.fn(async () => ({})),
}));
jest.mock('../src/websocket/engine.js', () => ({
  initWebSocket: jest.fn(), onBallPersisted: jest.fn(), broadcastToMatch: jest.fn(),
}));
jest.mock('../src/models/chat.js', () => ({
  create: jest.fn(),
  getMatchPage: jest.fn(),
}));
jest.mock('../src/models/user.js', () => ({
  findById: jest.fn(),
}));
jest.mock('../src/utils/ai.js', () => ({
  askAI: jest.fn(),
  moderateChat: jest.fn(),
  templateAnswer: jest.fn(),
  buildPrompt: jest.fn(),
  configured: jest.fn(),
}));

const request = require('supertest');
const { createApp } = require('../src/config/app.js');
const Chat = require('../src/models/chat.js');
const User = require('../src/models/user.js');
const { moderateChat } = require('../src/utils/ai.js');
const { broadcastToMatch } = require('../src/websocket/engine.js');
const { generateToken } = require('../src/utils/token.js');
const {
  containsAbusiveLanguage,
  moderateLocalChat,
  resetChatHistory,
} = require('../src/middleware/chatMiddleware.js');

const app = createApp();
const token = generateToken({ _id: 'chat-user', role: 'fan' });
const otherToken = generateToken({ _id: 'other-user', role: 'fan' });

function send(text, auth = token) {
  const req = request(app)
    .post('/api/matches/demo/chat')
    .send({ text });
  if (auth) req.set('Authorization', `Bearer ${auth}`);
  return req;
}

beforeEach(() => {
  jest.clearAllMocks();
  resetChatHistory();

  // Provider unavailable is the realistic local default (placeholder keys).
  moderateChat.mockResolvedValue({ available: false, allowed: null, reason: null, provider: null });
  Chat.create.mockImplementation(async (data) => ({
    _id: 'chat-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...data,
  }));
  Chat.getMatchPage.mockResolvedValue({
    messages: [],
    page: 1,
    limit: 50,
    total: 0,
    hasMore: false,
  });
  User.findById.mockReturnValue({
    select: jest.fn().mockReturnValue({
      lean: jest.fn(async () => ({ name: 'Demo Fan' })),
    }),
  });
});

describe('local moderation rules', () => {
  test('detects abuse and leetspeak variants', () => {
    ['you idiot', 'f*** you', 'sh1t', 'go die', 'bhenchod', 'faggot'].forEach((text) => {
      expect(containsAbusiveLanguage(text)).toBe(true);
      expect(moderateLocalChat(text).suspicious).toBe(true);
    });
  });

  test('rejects links, repeated characters and spam', () => {
    expect(moderateLocalChat('visit https://spam.example').category).toBe('link');
    expect(moderateLocalChat('join www.bad-site.com').category).toBe('link');
    expect(moderateLocalChat('aaaaaaa').category).toBe('repeated');
    expect(moderateLocalChat('go go go go').category).toBe('spam');
    expect(moderateLocalChat('free followers here').category).toBe('spam');
  });

  test('allows normal cricket chat', () => {
    ['What a four!', 'great bowling', 'well played', 'India need 12 off 6'].forEach((text) => {
      expect(containsAbusiveLanguage(text)).toBe(false);
      expect(moderateLocalChat(text).suspicious).toBe(false);
    });
  });
});

describe('POST /api/matches/:id/chat - validation and auth', () => {
  test('empty text -> 400 and nothing saved or broadcast', async () => {
    const res = await send('   ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_MESSAGE');
    expect(Chat.create).not.toHaveBeenCalled();
    expect(broadcastToMatch).not.toHaveBeenCalled();
  });

  test('oversize text -> 400 and does not consume the rate limit', async () => {
    const res = await send('a'.repeat(281));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MESSAGE_TOO_LONG');
    expect(Chat.create).not.toHaveBeenCalled();

    // The invalid attempt must not count as one of the 5 allowed messages.
    for (let i = 0; i < 5; i += 1) {
      expect((await send(`valid ${i}`)).status).toBe(200);
    }
    expect((await send('6th')).status).toBe(429);
  });

  test('no token -> 401', async () => {
    const res = await send('hello', null);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('NO_TOKEN');
    expect(Chat.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/matches/:id/chat - moderation pipeline', () => {
  test('valid clean text with provider down -> saved as fallback + broadcast', async () => {
    const res = await send('What a boundary!');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      type: 'chat',
      text: 'What a boundary!',
      username: 'Demo Fan',
      moderationStatus: 'fallback',
    });
    expect(Chat.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'chat-user',
      matchId: 'demo',
      text: 'What a boundary!',
      moderationStatus: 'fallback',
    }));
    expect(broadcastToMatch).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({
        type: 'chat', id: 'chat-1', username: 'Demo Fan', text: 'What a boundary!',
      })
    );
  });

  test('local abuse -> 422, not saved, not broadcast', async () => {
    const res = await send('you idiot');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('ABUSIVE_MESSAGE');
    expect(res.body.error).toMatch(/respectful|abusive/i);
    expect(Chat.create).not.toHaveBeenCalled();
    expect(broadcastToMatch).not.toHaveBeenCalled();
    expect(moderateChat).not.toHaveBeenCalled();
  });

  test('local link/spam -> 422 before the LLM is called', async () => {
    const res = await send('visit www.spam-site.com now');
    expect(res.status).toBe(422);
    expect(res.body.category).toBe('link');
    expect(moderateChat).not.toHaveBeenCalled();
    expect(Chat.create).not.toHaveBeenCalled();
    expect(broadcastToMatch).not.toHaveBeenCalled();
  });

  test('LLM explicit allow -> moderationStatus ok', async () => {
    moderateChat.mockResolvedValue({ available: true, allowed: true, reason: null, provider: 'gemini' });
    const res = await send('Good ball, well played');
    expect(res.status).toBe(200);
    expect(res.body.moderationStatus).toBe('ok');
    expect(Chat.create).toHaveBeenCalledWith(expect.objectContaining({ moderationStatus: 'ok' }));
  });

  test('LLM rejection -> 422, not saved, not broadcast', async () => {
    moderateChat.mockResolvedValue({
      available: true,
      allowed: false,
      reason: 'Please do not harass other fans.',
      provider: 'gemini',
    });
    const res = await send('I do not like that call at all');
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Please do not harass other fans.');
    expect(Chat.create).not.toHaveBeenCalled();
    expect(broadcastToMatch).not.toHaveBeenCalled();
  });

  test('provider throws -> fail closed to local rules (clean saved fallback)', async () => {
    moderateChat.mockRejectedValue(new Error('provider down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await send('Tight over, great bowling');
    warn.mockRestore();
    expect(res.status).toBe(200);
    expect(res.body.moderationStatus).toBe('fallback');
    expect(Chat.create).toHaveBeenCalledTimes(1);
  });

  test('provider down + suspicious local content -> 422 (never silently allowed)', async () => {
    const res = await send('buy now free followers');
    expect(res.status).toBe(422);
    expect(Chat.create).not.toHaveBeenCalled();
    expect(broadcastToMatch).not.toHaveBeenCalled();
  });
});

describe('POST /api/matches/:id/chat - per-user rate limit', () => {
  test('5 messages in 10s pass, 6th -> 429 with Retry-After', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await send(`message ${i}`);
      expect(res.status).toBe(200);
    }
    const res = await send('message 6');
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
    expect(res.body.retryAfter).toBeGreaterThan(0);
    expect(res.headers['retry-after']).toBe(String(res.body.retryAfter));
    expect(Chat.create).toHaveBeenCalledTimes(5);
    expect(broadcastToMatch).toHaveBeenCalledTimes(5);
  });

  test('limiter is keyed by user id, not IP', async () => {
    // Both users hit the same IP (Supertest default), but each has its own
    // bucket. If the limiter were IP-keyed, user B would already be blocked.
    for (let i = 0; i < 5; i += 1) {
      expect((await send(`a-${i}`, token)).status).toBe(200);
    }
    expect((await send('a-6', token)).status).toBe(429);
    expect((await send('b-1', otherToken)).status).toBe(200);
  });
});

describe('GET /api/matches/:id/chat - pagination', () => {
  test('returns paginated history without auth', async () => {
    Chat.getMatchPage.mockResolvedValue({
      messages: [
        { id: 'm2', userId: 'u1', username: 'Demo Fan', text: 'second', moderationStatus: 'ok', createdAt: '2026-01-01T00:01:00.000Z' },
      ],
      page: 2,
      limit: 10,
      total: 11,
      hasMore: false,
    });

    const res = await request(app).get('/api/matches/demo/chat?page=2&limit=10');
    expect(res.status).toBe(200);
    expect(Chat.getMatchPage).toHaveBeenCalledWith('demo', 2, 10);
    expect(res.body).toMatchObject({ success: true, page: 2, limit: 10, total: 11, hasMore: false });
    expect(res.body.messages[0]).toMatchObject({ username: 'Demo Fan', text: 'second' });
  });
});
