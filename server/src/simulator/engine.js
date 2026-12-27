/**
 * Cricket Rules Engine - PURE FUNCTIONS (Module 3).
 *
 * No DB access, no timers, no side effects. Deterministic when seeded.
 * Used by the simulator service and by unit tests without MongoDB.
 *
 * Ball types: dot, 1, 2, 3, FOUR, SIX, WICKET, WIDE, NO_BALL, BYE, LEG_BYE
 *  - WIDE / NO_BALL : illegal, penalty 1 extra, do NOT consume a legal ball.
 *  - BYE / LEG_BYE  : legal, 1 extra, no runs off the bat.
 *  - Over ends after 6 legal deliveries; strike swaps on odd completed runs;
 *    bowler changes at the end of an over.
 *  - No-ball dismissals may only be run out; wide dismissals only
 *    stumped / run out (enforced by determineWicket).
 */

/* ------------------------------------------------------------------ */
/* Seedable PRNG (mulberry32)                                          */
/* ------------------------------------------------------------------ */
/**
 * The simulator re-seeds a fresh generator from `latestSeq` for EVERY ball.
 * The previous xorshift variant kept three fixed state words, so sequential
 * seeds produced nearly identical first outputs (every live ball became a
 * '3'). Mulberry32 avalanches the seed, so consecutive seq values give a
 * properly varied stream while staying fully deterministic for tests.
 */
function createRNG(seed) {
  let state = (Number(seed) || 1) >>> 0 || 123456789;

  return {
    random() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    seed(newSeed) {
      state = (Number(newSeed) || 1) >>> 0 || 123456789;
    },
  };
}

const BALL_TYPES = ['dot', '1', '2', '3', 'FOUR', 'SIX', 'WICKET', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'];

/** Weighted pick: T20-ish ~8 rpo with ~6 wickets/20 overs and 1-2 extras/over. */
function weightedBallType(rng) {
  const r = rng.random();
  if (r < 0.32) return 'dot';
  if (r < 0.60) return '1';
  if (r < 0.72) return '2';
  if (r < 0.75) return '3';
  if (r < 0.84) return 'FOUR';
  if (r < 0.89) return 'SIX';
  if (r < 0.94) return 'WICKET';
  if (r < 0.96) return 'WIDE';
  if (r < 0.975) return 'NO_BALL';
  if (r < 0.983) return 'LEG_BYE';
  if (r < 0.99) return 'BYE';
  return 'dot';
}

/** Runs off the bat + extras for a ball type. */
function determineRuns(type, rng) {
  let runsOffBat = 0;
  let extras = 0;
  let extrasType = null;

  switch (type) {
    case '1': runsOffBat = 1; break;
    case '2': runsOffBat = 2; break;
    case '3': runsOffBat = 3; break;
    case 'FOUR': runsOffBat = 4; break;
    case 'SIX': runsOffBat = 6; break;
    case 'WIDE': extras = 1; extrasType = 'wide'; break;
    case 'NO_BALL': extras = 1; extrasType = 'no-ball'; break;
    case 'BYE': extras = 1; extrasType = 'bye'; break;
    case 'LEG_BYE': extras = 1; extrasType = 'leg-bye'; break;
    default: break; // dot / WICKET
  }

  // Small overthrow chance on ordinary batting deliveries.
  if (rng.random() < 0.03 && !['WIDE', 'NO_BALL', 'WICKET', 'BYE', 'LEG_BYE'].includes(type) && runsOffBat < 4) {
    runsOffBat += 1;
  }

  return { runsOffBat, extras, extrasType, totalRuns: runsOffBat + extras };
}

/** Wicket details. Restrictions depend on the delivery type. */
function determineWicket(type, rng) {
  let possible;
  if (type === 'WIDE') possible = ['stumped', 'run out'];
  else if (type === 'NO_BALL') possible = ['run out'];
  else possible = ['bowled', 'caught', 'lbw', 'stumped', 'run out'];

  const dismissalType = possible[Math.floor(rng.random() * possible.length)];
  let playerOut = null;
  let fielder = null;

  if (dismissalType === 'caught') fielder = 'Fielder';
  if (dismissalType === 'stumped') { playerOut = 'Striker'; fielder = 'Wicketkeeper'; }
  if (dismissalType === 'run out') playerOut = 'Striker';

  return { dismissalType, playerOut, fielder };
}

/* ------------------------------------------------------------------ */
/* Initial state / helpers                                            */
/* ------------------------------------------------------------------ */
function createMatchState(options = {}) {
  const team1Players = options.team1Players || ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11'];
  const team2Players = options.team2Players || ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11'];
  return {
    innings: options.innings || '1',
    overs: 0,            // completed overs as sixths, e.g. 5.3 -> 5.5
    legalBalls: 0,       // legal balls in current over (0-5)
    runs: 0,
    wickets: 0,
    strikerId: team1Players[0],
    nonStrikerId: team1Players[1],
    bowlerId: team2Players[0],
    target: options.target || null,
    status: 'live',
    result: null,
    seq: 0,              // global sequence, never resets
  };
}

function getPlayers(state, options = {}) {
  const isInnings1 = String(state.innings) === '1';
  const batsmen = isInnings1 ? options.team1Players : options.team2Players;
  const bowlers = isInnings1 ? options.team2Players : options.team1Players;
  return {
    strikerId: state.strikerId || batsmen?.[0],
    nonStrikerId: state.nonStrikerId || batsmen?.[1],
    bowlers,
    batsmen,
  };
}

/** Total runs in an over INCLUDING extras. */
function overRuns(balls) {
  return (balls || []).reduce(
    (sum, b) => sum + (Number(b.runs) || 0) + (Number(b.extras) || 0),
    0
  );
}

/* ------------------------------------------------------------------ */
/* Core: processBall                                                   */
/* ------------------------------------------------------------------ */
/**
 * @param {object} state   - createMatchState() shape
 * @param {object} options - { OVERS_PER_INNINGS, team1Players, team2Players }
 * @param {object} rng     - createRNG() instance
 * @param {string} [type]  - force a ball type (otherwise generated via rng)
 * @returns {{ballEvent: object, state: object}}
 */
function processBall(state, options = {}, rng, type) {
  const OVERS_PER_INNINGS = options.OVERS_PER_INNINGS || 50;
  const isInnings1 = String(state.innings) === '1';
  const team1Players = options.team1Players || ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11'];
  const team2Players = options.team2Players || ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11'];

  const ballType = type || weightedBallType(rng);
  const legal = ballType !== 'WIDE' && ballType !== 'NO_BALL';
  const { runsOffBat, extras, extrasType, totalRuns } = determineRuns(ballType, rng);

  let wicket = false;
  let dismissalType = null;
  let playerOut = null;
  let fielder = null;
  // Wickets are certain on an explicit WICKET delivery, and rare on
  // wide/no-ball (where determineWicket enforces the allowed modes).
  const illegalWicket = (ballType === 'WIDE' || ballType === 'NO_BALL') && rng.random() < 0.08;
  if (ballType === 'WICKET' || illegalWicket) {
    const wk = determineWicket(ballType, rng);
    wicket = true;
    dismissalType = wk.dismissalType;
    playerOut = wk.playerOut;
    fielder = wk.fielder;
  }

  // Legal-ball tracking and over completion.
  const nextLegalBalls = legal ? state.legalBalls + 1 : state.legalBalls;
  const overComplete = legal && nextLegalBalls >= 6;
  const nextOvers = legal ? Math.round((state.overs + 1 / 6) * 6) / 6 : state.overs;

  let strikerId = state.strikerId;
  let nonStrikerId = state.nonStrikerId;
  let bowlerId = state.bowlerId;

  // Strike swaps on odd completed runs.
  if (totalRuns % 2 === 1 && !wicket) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  if (overComplete) {
    // Bowler cannot bowl consecutive overs.
    const bowlers = isInnings1 ? team2Players : team1Players;
    const idx = bowlers.indexOf(state.bowlerId);
    bowlerId = bowlers[(idx + 1) % bowlers.length] || bowlers[0];
  }

  let wickets = state.wickets + (wicket ? 1 : 0);
  const inningsEnded = wickets >= 10 || nextOvers >= OVERS_PER_INNINGS;
  const status = inningsEnded ? 'completed' : state.status;

  const ballEvent = {
    type: ballType,
    seq: state.seq + 1,
    legal,
    runs: runsOffBat,
    extras,
    extrasType,
    totalRuns,
    wicket,
    dismissalType,
    playerOut,
    fielder,
    batsman: state.strikerId,
    nonStriker: state.nonStrikerId,
    bowler: state.bowlerId,
    innings: Number(state.innings),
    over: Math.floor(state.overs) + 1,
    ball: Math.min(state.legalBalls + 1, 6),
  };

  const updatedState = {
    ...state,
    overs: nextOvers,
    legalBalls: overComplete ? 0 : nextLegalBalls,
    runs: state.runs + totalRuns,
    wickets,
    strikerId,
    nonStrikerId,
    bowlerId,
    status,
    result: inningsEnded ? (state.result || 'Innings ended') : state.result,
    seq: state.seq + 1,
    overComplete,
    completedOverRuns: overComplete ? null : undefined,
  };

  return { ballEvent, state: updatedState };
}

module.exports = {
  createRNG,
  createMatchState,
  getPlayers,
  weightedBallType,
  determineRuns,
  determineWicket,
  processBall,
  overRuns,
};
