/** Module 9 - GET /api/matches/:id/commentary history contract. No MongoDB. */
jest.mock('../src/models/commentary.js', () => ({
  getMatchHistory: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const Commentary = require('../src/models/commentary.js');
const routes = require('../src/routes/match.routes.js');

const app = express();
app.use(express.json());
app.use('/api/matches', routes);
app.use((err, req, res, next) => {
  res.status(500).json({ error: err.message });
});

beforeEach(() => {
  Commentary.getMatchHistory.mockReset();
});

describe('GET /api/matches/:id/commentary', () => {
  test('returns chronological history with source + ballSeq (never seq)', async () => {
    Commentary.getMatchHistory.mockResolvedValue([
      {
        _id: 'c1', matchId: 'demo', seq: 11, text: 'AI line.',
        status: 'ai', provider: 'gemini', createdAt: new Date('2026-12-22T10:00:00.000Z'),
      },
      {
        _id: 'c2', matchId: 'demo', seq: 12, text: 'Template line.',
        status: 'fallback', provider: 'template', createdAt: new Date('2026-12-22T10:00:03.000Z'),
      },
    ]);

    const res = await request(app).get('/api/matches/demo/commentary?limit=2&since=10');

    expect(res.status).toBe(200);
    expect(Commentary.getMatchHistory).toHaveBeenCalledWith('demo', { limit: 2, since: 10 });
    expect(res.body).toMatchObject({ success: true, nextSince: 12 });
    expect(res.body.commentary).toHaveLength(2);
    expect(res.body.commentary[0]).toMatchObject({
      id: 'c1', matchId: 'demo', ballSeq: 11, text: 'AI line.', source: 'ai', provider: 'gemini',
    });
    expect(res.body.commentary[0]).not.toHaveProperty('seq');
    expect(res.body.commentary[1]).toMatchObject({ ballSeq: 12, source: 'fallback' });
  });
});
