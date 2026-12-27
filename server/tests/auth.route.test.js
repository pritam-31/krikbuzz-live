/** Auth route tests - in-memory User mock, no MongoDB required. */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

jest.mock('../src/models/user.js', () => {
  const store = new Map();
  class FakeUser {
    constructor(data = {}) {
      Object.assign(this, data);
      this._id = `user-${store.size + 1}`;
      this.role = data.role || 'fan';
    }
    async save() {
      // pretend bcrypt hashing; comparison below uses the same transform
      this.passwordHash = `hash:${this.passwordHash}`;
      store.set(this.email, { ...this });
      return this;
    }
    async comparePassword(candidate) {
      const stored = store.get(this.email);
      return Boolean(stored && stored.passwordHash === `hash:${candidate}`);
    }
  }
  FakeUser.__reset = () => store.clear();
  FakeUser.exists = async ({ email }) => store.has(email);
  FakeUser.findOne = ({ email }) => ({
    select: async () => {
      const found = store.get(email);
      if (!found) return null;
      return new FakeUser(found);
    },
  });
  return FakeUser;
});

const express = require('express');
const request = require('supertest');
const { createApp } = require('../src/config/app.js');
const User = require('../src/models/user.js');
const { generateToken } = require('../src/utils/token.js');

jest.mock('../src/simulator/service.js', () => ({
  pause: jest.fn(async () => ({ running: false })),
  resume: jest.fn(async () => ({ running: true })),
  reset: jest.fn(async () => ({})),
  step: jest.fn(async () => ({})),
}));

const app = createApp();

beforeEach(() => User.__reset());

describe('POST /api/auth/signup', () => {
  test('valid signup returns 201 + token, role fan, no passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'Test User', email: 'test@example.com', password: 'Password123' });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  test('duplicate email -> 409', async () => {
    const body = { name: 'Test User', email: 'dup@example.com', password: 'Password123' };
    await request(app).post('/api/auth/signup').send(body);
    const res = await request(app).post('/api/auth/signup').send(body);
    expect(res.status).toBe(409);
  });

  test('invalid body -> 400', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'AB', email: 'invalid', password: 'short' });
    expect(res.status).toBe(400);
  });

  test('role injection is ignored', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'Test User', email: 'inject@example.com', password: 'Password123', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
  });
});

describe('POST /api/auth/login', () => {
  test('valid credentials -> 200 + token', async () => {
    await request(app).post('/api/auth/signup')
      .send({ name: 'Test User', email: 'login@example.com', password: 'Password123' });
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'Password123' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  test('wrong password -> generic 401', async () => {
    await request(app).post('/api/auth/signup')
      .send({ name: 'Test User', email: 'wrong@example.com', password: 'Password123' });
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'wrong@example.com', password: 'WrongPassword' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid credentials/i);
  });

  test('unknown email -> same generic 401', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: 'Password123' });
    expect(res.status).toBe(401);
  });
});

describe('Role middleware', () => {
  test('fan token -> 403 on admin route; admin token -> 200', async () => {
    const fan = generateToken({ _id: 'u1', role: 'fan' });
    const admin = generateToken({ _id: 'u2', role: 'admin' });
    const forbidden = await request(app).post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fan}`).send({ action: 'pause' });
    expect(forbidden.status).toBe(403);

    const simulator = require('../src/simulator/service.js');
    simulator.pause.mockResolvedValue({ running: false });
    const allowed = await request(app).post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${admin}`).send({ action: 'pause' });
    expect(allowed.status).toBe(200);
  });
});
