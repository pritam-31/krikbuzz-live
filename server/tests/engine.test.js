/** Cricket rules engine tests - pure functions, no MongoDB. */
const {
  createRNG,
  createMatchState,
  weightedBallType,
  determineRuns,
  determineWicket,
  processBall,
  overRuns,
} = require('../src/simulator/engine.js');

describe('RNG determinism', () => {
  test('same seed -> same sequence', () => {
    const a = createRNG(42);
    const b = createRNG(42);
    for (let i = 0; i < 100; i += 1) expect(a.random()).toBe(b.random());
  });
  test('different seeds -> different first value', () => {
    expect(createRNG(1).random()).not.toBe(createRNG(2).random());
  });
  test('consecutive seq seeds produce a varied first ball type', () => {
    // Regression: an earlier PRNG made every ball a '3' because it re-seeded
    // from the monotonically increasing seq with fixed companion state words.
    const types = new Set();
    for (let seq = 175; seq < 275; seq += 1) {
      types.add(weightedBallType(createRNG(seq + 1 + 100000)));
    }
    expect(types.size).toBeGreaterThanOrEqual(7);
  });
});

describe('Ball generation', () => {
  test('weightedBallType only returns known types', () => {
    const rng = createRNG(1);
    const valid = ['dot', '1', '2', '3', 'FOUR', 'SIX', 'WICKET', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'];
    for (let i = 0; i < 1000; i += 1) expect(valid).toContain(weightedBallType(rng));
  });

  test('all three over-total buckets are produced over 1000 overs', () => {
    const rng = createRNG(42);
    const buckets = new Set();
    for (let over = 0; over < 1000; over += 1) {
      let total = 0;
      for (let ball = 0; ball < 6; ball += 1) {
        const { runsOffBat, extras } = determineRuns(weightedBallType(rng), rng);
        total += runsOffBat + extras;
      }
      buckets.add(total <= 5 ? '0-5' : total <= 10 ? '6-10' : '11+');
    }
    expect(buckets).toEqual(new Set(['0-5', '6-10', '11+']));
  });
});

describe('determineRuns', () => {
  const rng = () => createRNG(9);
  test('dot / FOUR / SIX', () => {
    expect(determineRuns('dot', rng()).runsOffBat).toBe(0);
    expect(determineRuns('FOUR', rng()).runsOffBat).toBe(4);
    expect(determineRuns('SIX', rng()).runsOffBat).toBe(6);
  });
  test.each([
    ['WIDE', 'wide'], ['NO_BALL', 'no-ball'], ['BYE', 'bye'], ['LEG_BYE', 'leg-bye'],
  ])('%s gives one extra of type %s', (type, extrasType) => {
    const r = determineRuns(type, rng());
    expect(r.runsOffBat).toBe(0);
    expect(r.extras).toBe(1);
    expect(r.extrasType).toBe(extrasType);
  });
});

describe('determineWicket restrictions', () => {
  test('WIDE -> stumped or run out only', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(['stumped', 'run out']).toContain(determineWicket('WIDE', createRNG(i + 1)).dismissalType);
    }
  });
  test('NO_BALL -> run out only', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(determineWicket('NO_BALL', createRNG(i + 1)).dismissalType).toBe('run out');
    }
  });
});

describe('processBall', () => {
  const opts = { OVERS_PER_INNINGS: 50 };
  const state = () => ({ ...createMatchState({ overs: 0, legalBalls: 0, seq: 0 }), seq: 0 });

  test('dot is legal, 0 runs, increments legal balls and seq', () => {
    const r = processBall(state(), opts, createRNG(1), 'dot');
    expect(r.ballEvent.legal).toBe(true);
    expect(r.ballEvent.runs).toBe(0);
    expect(r.state.legalBalls).toBe(1);
    expect(r.state.seq).toBe(1);
  });

  test('WIDE / NO_BALL are illegal and do not consume a legal ball', () => {
    for (const type of ['WIDE', 'NO_BALL']) {
      const r = processBall(state(), opts, createRNG(3), type);
      expect(r.ballEvent.legal).toBe(false);
      expect(r.ballEvent.extras).toBe(1);
      expect(r.state.legalBalls).toBe(0);
    }
  });

  test('BYE is legal with extras only', () => {
    const r = processBall(state(), opts, createRNG(3), 'BYE');
    expect(r.ballEvent.legal).toBe(true);
    expect(r.ballEvent.runs).toBe(0);
    expect(r.ballEvent.extras).toBe(1);
  });

  test('sixth legal ball completes the over and advances overs', () => {
    let s = state();
    const rng = createRNG(5);
    for (let i = 0; i < 6; i += 1) {
      const r = processBall(s, opts, rng, 'dot');
      s = r.state;
    }
    expect(s.legalBalls).toBe(0);
    expect(s.overs).toBe(1);
  });

  test('innings ends at 10 wickets', () => {
    let s = { ...state(), wickets: 9 };
    const r = processBall(s, opts, createRNG(1), 'WICKET');
    expect(r.state.wickets).toBe(10);
    expect(r.state.status).toBe('completed');
  });

  test('overRuns includes extras', () => {
    const balls = [
      { runs: 4, extras: 0 }, { runs: 0, extras: 1 }, { runs: 2, extras: 0 },
      { runs: 0, extras: 1 }, { runs: 1, extras: 0 }, { runs: 0, extras: 0 },
    ];
    expect(overRuns(balls)).toBe(9);
  });
});
