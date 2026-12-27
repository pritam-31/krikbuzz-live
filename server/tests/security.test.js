/** Security pass tests (Prompt 14): headers, CORS allow-list, error sanitisation, admin guards. */
const request = require('supertest');
const { createApp } = require('../src/config/app.js');
const { errorHandler } = require('../src/middleware/errorHandler.js');
const { recordError, getErrors, resetRuntimeMetrics } = require('../src/utils/runtimeMetrics.js');

const app = createApp();

beforeEach(() => resetRuntimeMetrics());

describe('security headers & CORS allow-list', () => {
  test('helmet sets baseline security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  test('allowed origin gets CORS headers, disallowed origin gets 403', async () => {
    const ok = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const denied = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(denied.status).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    expect(JSON.stringify(denied.body)).not.toMatch(/at \w+ \(|Error:|stack/i);
  });

  test('rate-limit standard headers are present', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['ratelimit-limit']).toBeDefined();
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });
});

describe('error handler sanitisation', () => {
  test('500 responses never include stack traces or internal messages', async () => {
    const sandbox = createApp();
    sandbox.get('/__boom', (_req, _res, next) => {
      const err = new Error('DB password=supersecret\n    at secretFn (/srv/internal.js:42:1)');
      err.stack = 'Error: DB password=supersecret\n    at secretFn (/srv/internal.js:42:1)';
      next(err);
    });
    sandbox.use(errorHandler);

    const res = await request(sandbox).get('/__boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal Server Error' });
    expect(JSON.stringify(res.body)).not.toMatch(/supersecret|secretFn|internal\.js|stack/i);
    expect(getErrors()[0].message).toMatch(/DB password=supersecret/);
  });
});

describe('admin route guards', () => {
  test('no token → 401, fan token → 403 on stats and simulate', async () => {
    const jwt = require('jsonwebtoken');
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-security-suite';
    const fan = jwt.sign({ userId: 'u1', role: 'fan' }, process.env.JWT_SECRET, { expiresIn: '1h' });

    for (const [method, path] of [
      ['get', '/api/matches/demo/admin/stats'],
      ['post', '/api/matches/demo/simulate'],
    ]) {
      const unauth = await request(app)[method](path).send({ action: 'pause' });
      expect(unauth.status).toBe(401);
      const forbidden = await request(app)[method](path).set('Authorization', `Bearer ${fan}`).send({ action: 'pause' });
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.code).toBe('FORBIDDEN');
    }
  });
});
