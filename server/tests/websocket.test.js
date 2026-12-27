/** Native ws engine unit tests - no real sockets or MongoDB. */
jest.mock('ws', () => {
  const WebSocket = jest.fn().mockImplementation(() => ({}));
  WebSocket.OPEN = 1;
  WebSocket.Server = jest.fn().mockImplementation(() => ({
    on: jest.fn(), handleUpgrade: jest.fn(), emit: jest.fn(),
  }));
  return WebSocket;
});

let mockReplayBalls = [];
jest.mock('../src/models/ball.js', () => ({
  find: jest.fn(() => ({
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn(() => ({ lean: async () => mockReplayBalls })),
  })),
}));

let mockMatchDoc = { latestSeq: 5, status: 'live' };
jest.mock('../src/models/match.js', () => ({
  findOne: jest.fn(() => ({ lean: async () => mockMatchDoc })),
  exists: jest.fn(async () => true),
}));

const engine = require('../src/websocket/engine.js');
const Ball = require('../src/models/ball.js');

function fakeClient(overrides = {}) {
  return {
    socket: {
      readyState: 1, bufferedAmount: 0, send: jest.fn(), close: jest.fn(),
      ping: jest.fn(), on: jest.fn(), terminate: jest.fn(),
    },
    lastSent: 0,
    ready: true,
    buffer: [],
    alive: true,
    heartbeat: null,
    ...overrides,
  };
}

const delivery = {
  matchId: 'demo', seq: 6, cycle: 0, innings: 1, over: 2, ball: 1,
  runs: 4, extras: 0, extrasType: null, totalRuns: 4, wicket: false,
  dismissal: null, playerOut: null, fielder: null, type: 'FOUR', legal: true,
  batsman: 'BAT-1', nonStriker: 'BAT-2', bowler: 'BOWL-1',
  createdAt: new Date('2026-12-23T12:00:00.000Z'),
};

beforeEach(() => {
  engine.matchHub.clear();
  Ball.find.mockClear();
  mockReplayBalls = [];
  mockMatchDoc = { latestSeq: 5, status: 'live' };
});

describe('ballPayload', () => {
  test('event type stays "ball"; delivery type is ballType', () => {
    const parsed = JSON.parse(engine.ballPayload(delivery));
    expect(parsed.type).toBe('ball');
    expect(parsed.ballType).toBe('FOUR');
    expect(parsed.seq).toBe(6);
    expect(parsed.striker).toBe('BAT-1');
    expect(parsed.serverTs).toBe(Date.parse('2026-12-23T12:00:00.000Z'));
  });
});

describe('onBallPersisted', () => {
  test('sends the serialized ball once to a ready client', () => {
    const client = fakeClient();
    engine.matchHub.set('demo', new Set([client]));
    engine.onBallPersisted({ ball: delivery });
    expect(client.socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(client.socket.send.mock.calls[0][0])).toMatchObject({ type: 'ball', seq: 6, ballType: 'FOUR' });
    expect(client.lastSent).toBe(6);
  });

  test('buffers for a client still replaying', () => {
    const client = fakeClient({ ready: false });
    engine.matchHub.set('demo', new Set([client]));
    engine.onBallPersisted({ ball: delivery });
    expect(client.socket.send).not.toHaveBeenCalled();
    expect(client.buffer).toHaveLength(1);
  });

  test('never sends a duplicate seq', () => {
    const client = fakeClient({ lastSent: 6 });
    engine.matchHub.set('demo', new Set([client]));
    engine.onBallPersisted({ ball: delivery });
    expect(client.socket.send).not.toHaveBeenCalled();
  });
});

describe('broadcastToMatch', () => {
  test('broadcasts a leaderboard event as one string', () => {
    const client = fakeClient();
    engine.matchHub.set('demo', new Set([client]));
    engine.broadcastToMatch('demo', { type: 'leaderboard', leaderboard: [] });
    expect(client.socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(client.socket.send.mock.calls[0][0]).type).toBe('leaderboard');
  });
});

describe('closeWebSocket', () => {
  test('terminates every client socket and clears the hub', () => {
    const one = fakeClient();
    const two = fakeClient();
    engine.matchHub.set('demo', new Set([one, two]));
    engine.matchHub.set('other', new Set([fakeClient()]));
    engine.closeWebSocket();
    expect(one.socket.terminate).toHaveBeenCalled();
    expect(two.socket.terminate).toHaveBeenCalled();
    expect(engine.matchHub.size).toBe(0);
    expect(engine.getClientCounts()).toEqual({ total: 0, byMatch: {} });
  });

  test('is safe to call when nothing is connected', () => {
    expect(() => engine.closeWebSocket()).not.toThrow();
  });
});

describe('clientCount / getClientCounts', () => {
  test('counts only open sockets for a match', () => {
    const open = fakeClient();
    const closed = fakeClient({ socket: { readyState: 3, bufferedAmount: 0, send: jest.fn(), close: jest.fn() } });
    engine.matchHub.set('demo', new Set([open, closed]));
    expect(engine.clientCount('demo')).toBe(1);
    expect(engine.clientCount('missing')).toBe(0);
    expect(engine.getClientCounts()).toEqual({ total: 1, byMatch: { demo: 1 } });

    engine.matchHub.set('other', new Set([fakeClient()]));
    expect(engine.getClientCounts()).toEqual({ total: 2, byMatch: { demo: 1, other: 1 } });
  });
});

describe('replayAndActivate', () => {
  test('no ?since -> live from now (no full history replay) + state snapshot', async () => {
    const client = fakeClient({ ready: false });
    await engine.replayAndActivate(client, 'demo', null);
    expect(Ball.find).toHaveBeenCalledWith({ matchId: 'demo', seq: { $gt: 5 } });
    expect(client.socket.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(client.socket.send.mock.calls[0][0])).toMatchObject({
      type: 'state', matchId: 'demo', latestSeq: 5,
    });
    expect(client.ready).toBe(true);
  });

  test('flushes events buffered during replay, skipping duplicates', async () => {
    const client = fakeClient({
      ready: false,
      lastSent: 5,
      buffer: [
        { seq: 5, payload: '{"type":"ball","seq":5}' },
        { seq: 6, payload: '{"type":"ball","seq":6}' },
      ],
    });
    await engine.replayAndActivate(client, 'demo', 5);
    expect(client.socket.send).toHaveBeenCalledTimes(1);
    expect(client.socket.send.mock.calls[0][0]).toContain('"seq":6');
    expect(client.lastSent).toBe(6);
    expect(client.ready).toBe(true);
  });
});
