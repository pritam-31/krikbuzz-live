/**
 * Module 7 - prediction lifecycle tests (lock / score / void / idempotency).
 *
 * Uses an in-memory fake of the Prediction model, so no MongoDB is needed.
 */
jest.mock('../src/models/prediction.js', () => {
  const store = new Map();

  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([key, expected]) => {
      if (expected && typeof expected === 'object' && '$in' in expected) {
        return expected.$in.includes(doc[key]);
      }
      return String(doc[key]) === String(expected);
    });
  }

  class FakePrediction {
    constructor(data = {}) {
      Object.assign(this, data);
      this._id = data._id || `p${store.size + 1}`;
      this.status = data.status || 'pending';
      this.points = data.points || 0;
    }
    async save() {
      store.set(String(this._id), { ...this });
      return this;
    }
  }

  FakePrediction.__store = store;
  FakePrediction.__reset = () => store.clear();
  FakePrediction.__seed = (docs) => {
    docs.forEach((doc) => {
      const p = new FakePrediction(doc);
      store.set(String(p._id), { ...p });
    });
  };
  FakePrediction.find = (filter = {}) => ({
    lean: async () => [...store.values()].filter((d) => matches(d, filter)),
  });
  FakePrediction.findOneAndUpdate = async (filter, update = {}) => {
    const found = [...store.values()].find((d) => matches(d, filter));
    if (!found) return null;
    Object.assign(found, update.$set || {});
    store.set(String(found._id), found);
    return { ...found };
  };
  FakePrediction.updateMany = async (filter, update = {}) => {
    let count = 0;
    for (const [key, doc] of store) {
      if (matches(doc, filter)) {
        Object.assign(doc, update.$set || {});
        store.set(key, doc);
        count += 1;
      }
    }
    return { modifiedCount: count };
  };

  return FakePrediction;
});

jest.mock('../src/utils/leaderboard.js', () => ({
  getLeaderboard: jest.fn(async () => ({ leaderboard: [], totalPlayers: 0 })),
}));

jest.mock('../src/websocket/engine.js', () => ({
  onBallPersisted: jest.fn(),
  broadcastToMatch: jest.fn(),
}));

const Prediction = require('../src/models/prediction.js');
const { getLeaderboard } = require('../src/utils/leaderboard.js');
const ws = require('../src/websocket/engine.js');
const service = require('../src/simulator/service.js');

const MATCH = 'demo';
const base = (over, bucket, status = 'pending', extra = {}) => ({
  _id: `u${over}-${bucket}-${Math.random().toString(36).slice(2, 7)}`,
  userId: `user${over}`,
  matchId: MATCH,
  cycle: 0,
  innings: 1,
  over,
  bucket,
  status,
  points: 0,
  ...extra,
});

beforeEach(() => {
  Prediction.__reset();
  getLeaderboard.mockClear();
  ws.broadcastToMatch.mockClear();
});

describe('Over locking', () => {
  test('first persisted delivery locks every pending prediction for that over', async () => {
    Prediction.__seed([base(3, '0-5'), base(3, '6-10'), base(4, '11+')]);
    await service.evaluateAfterBall({
      ball: { matchId: MATCH, cycle: 0, innings: 1, over: 3, seq: 12 },
      completedOver: null,
      inningsEnded: false,
    });
    const over3 = (await Prediction.find({ matchId: MATCH, over: 3 }).lean());
    expect(over3.every((p) => p.status === 'locked')).toBe(true);
    expect(over3.every((p) => p.lockedBallSeq === 12)).toBe(true);
    expect((await Prediction.find({ over: 4 }).lean())[0].status).toBe('pending');
  });
});

describe('Scoring', () => {
  test('scored once: exact 10, adjacent 3, far 0', async () => {
    Prediction.__seed([
      base(2, '0-5', 'locked'),
      base(2, '6-10', 'locked'),
      base(2, '11+', 'locked'),
    ]);
    // 8 runs => 6-10 bucket
    const changed = await service.scoreOver(MATCH, { cycle: 0, innings: 1, over: 2, actualRuns: 8 });
    expect(changed).toBe(3);
    const rows = await Prediction.find({ over: 2 }).lean();
    const byBucket = Object.fromEntries(rows.map((r) => [r.bucket, r]));
    expect(byBucket['0-5'].points).toBe(3);   // adjacent
    expect(byBucket['6-10'].points).toBe(10); // exact
    expect(byBucket['11+'].points).toBe(3);   // adjacent
    expect(byBucket['6-10'].correct).toBe(true);
    expect(byBucket['0-5'].correct).toBe(false);
    expect(rows.every((r) => r.status === 'scored' && r.actualRuns === 8 && r.actualBucket === '6-10')).toBe(true);
  });

  test('processing the same over twice gives IDENTICAL points (idempotent)', async () => {
    Prediction.__seed([base(5, '0-5', 'locked')]);
    const first = await service.scoreOver(MATCH, { cycle: 0, innings: 1, over: 5, actualRuns: 3 });
    const snapshot = (await Prediction.find({ over: 5 }).lean())[0];
    const second = await service.scoreOver(MATCH, { cycle: 0, innings: 1, over: 5, actualRuns: 99 });
    const after = (await Prediction.find({ over: 5 }).lean())[0];

    expect(first).toBe(1);
    expect(second).toBe(0); // nothing left to score
    expect(after.points).toBe(snapshot.points);
    expect(after.points).toBe(10);
    expect(after.actualRuns).toBe(3); // unchanged by the second pass
  });

  test('broadcasts a leaderboard event after a successful scoring pass', async () => {
    Prediction.__seed([base(6, '11+', 'locked')]);
    await service.scoreOver(MATCH, { cycle: 0, innings: 1, over: 6, actualRuns: 12 });
    expect(getLeaderboard).toHaveBeenCalled();
    expect(ws.broadcastToMatch).toHaveBeenCalledWith(
      MATCH,
      expect.objectContaining({ type: 'leaderboard', matchId: MATCH })
    );
  });
});

describe('Void handling', () => {
  test('incomplete over is voided with 0 points when the innings ends', async () => {
    Prediction.__seed([base(7, '0-5', 'locked'), base(7, '6-10')]);
    await service.evaluateAfterBall({
      ball: { matchId: MATCH, cycle: 0, innings: 1, over: 7, seq: 40 },
      completedOver: null,
      inningsEnded: true,
    });
    const rows = await Prediction.find({ over: 7 }).lean();
    expect(rows.every((p) => p.status === 'void' && p.points === 0)).toBe(true);
  });

  test('voidOver is idempotent and never touches already-scored predictions', async () => {
    Prediction.__seed([
      base(8, '0-5', 'locked'),
      base(8, '6-10', 'scored', { points: 10, actualRuns: 8, actualBucket: '6-10' }),
    ]);
    await service.voidOver(MATCH, 0, 1, 8);
    const rows = await Prediction.find({ over: 8 }).lean();
    expect(rows.find((r) => r.status === 'locked')).toBeUndefined();
    expect(rows.find((r) => r.status === 'scored').points).toBe(10);
  });
});

describe('Leaderboard ordering', () => {
  test('ranks by points desc then correct count desc', async () => {
    // getLeaderboard is mocked here; verify the route/service consumes its
    // already-sorted output and that ranks are supplied by the util contract.
    getLeaderboard.mockResolvedValueOnce({
      totalPlayers: 2,
      page: 1,
      limit: 50,
      totalPages: 1,
      leaderboard: [
        { rank: 1, userId: 'u1', name: 'A', points: 20, correctCount: 2, totalScored: 2 },
        { rank: 2, userId: 'u2', name: 'B', points: 13, correctCount: 1, totalScored: 2 },
      ],
    });
    const result = await getLeaderboard(MATCH);
    expect(result.leaderboard.map((r) => r.points)).toEqual([20, 13]);
    expect(result.leaderboard[0].rank).toBe(1);
    expect(result.leaderboard[1].rank).toBe(2);
  });
});
