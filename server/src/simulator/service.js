/**
 * Simulator Service - Modules 4 & 7
 *
 * Golden rule: validate -> compute -> PERSIST -> broadcast.
 * Commentary, prediction scoring and leaderboard updates run asynchronously
 * from the `ball:persisted` event and never block the 3s tick.
 *
 * - One authoritative state in MongoDB; writes use findOneAndUpdate + atomic
 *   operators and are conditioned on `latestSeq` (compare-and-set).
 * - `seq` is globally increasing and NEVER resets, including on cycle rollover.
 * - A MongoDB lease makes sure only one backend instance owns the loop.
 * - Predictions for an over are locked on the first persisted delivery, scored
 *   when the over completes, and voided if the over never completes.
 */
const { EventEmitter } = require('events');
const Match = require('../models/match.js');
const Ball = require('../models/ball.js');
const Prediction = require('../models/prediction.js');
const engine = require('./engine.js');
const scoring = require('../utils/predictionScoring.js');
const leaderboardUtil = require('../utils/leaderboard.js');
const ws = require('../websocket/engine.js');
const { recordError } = require('../utils/runtimeMetrics.js');

const events = new EventEmitter();
events.setMaxListeners(20);

const MATCH_ID = 'demo';
const TICK_MS = Math.max(Number(process.env.TICK_MS) || 3000, 1000);
const OVERS_PER_INNINGS = Number(process.env.OVERS_PER_INNINGS) || 50;
const BREAK_MS = 20000 + Math.floor(Math.random() * 10000); // 20-30s between cycles
const LEASE_MS = TICK_MS + 5000;

let running = false;
let timer = null;

/* ------------------------------------------------------------------ */
/* Event wiring - evaluation is ASYNC and off the tick's critical path  */
/* ------------------------------------------------------------------ */
events.on('ball:persisted', (event) => {
  // Real-time ball feed: fast, one serialization, never awaited by the tick.
  try { ws.onBallPersisted(event); } catch (err) {
    console.error('WS broadcast error:', err.message);
    recordError('websocket', err);
  }

  // Prediction lock / score / void + leaderboard broadcast: async, no blocking.
  setImmediate(() => {
    evaluateAfterBall(event).catch((err) => {
      console.error('❌ Prediction evaluation error:', err.message);
      recordError('predictions', err);
    });
  });
});

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */
async function ensureMatchExists(matchId) {
  let match = await Match.findOne({ matchId }).lean();
  if (!match) {
    await Match.create({
      matchId,
      status: 'live',
      cycle: 0,
      innings: 1,
      over: 1,
      ball: 1,
      legalBalls: 0,
      overRuns: 0,
      runs: 0,
      wickets: 0,
      latestSeq: 0,
    });
    match = await Match.findOne({ matchId }).lean();
  }
  return match;
}

async function acquireLease(matchId) {
  const now = new Date();
  return Match.findOneAndUpdate(
    {
      matchId,
      $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
    },
    { $set: { lockedUntil: new Date(now.getTime() + LEASE_MS) } },
    { new: true }
  ).lean();
}

async function releaseLease(matchId) {
  await Match.updateOne({ matchId }, { $set: { lockedUntil: null } });
}

async function voidAllPending(matchId) {
  const res = await Prediction.updateMany(
    { matchId, status: { $in: ['pending', 'locked'] } },
    { $set: { status: 'void', points: 0 } }
  );
  return res.modifiedCount || 0;
}

async function voidOver(matchId, cycle, innings, over) {
  const res = await Prediction.updateMany(
    { matchId, cycle, innings, over, status: { $in: ['pending', 'locked'] } },
    { $set: { status: 'void', points: 0 } }
  );
  if (res.modifiedCount > 0) {
    console.log(`⚠️ Voided ${res.modifiedCount} prediction(s) for incomplete over ${innings}.${over}`);
    await broadcastLeaderboard(matchId);
  }
  return res.modifiedCount || 0;
}

/**
 * Idempotent scoring. The status guard in findOneAndUpdate means running this
 * twice for the same over can never award points twice.
 */
async function scoreOver(matchId, completedOver) {
  const { cycle, innings, over, actualRuns } = completedOver;
  const actualBucket = scoring.getBucketFromRuns(actualRuns);

  const candidates = await Prediction.find({
    matchId, cycle, innings, over,
    status: { $in: ['pending', 'locked'] },
  }).lean();

  let changed = 0;
  for (const pred of candidates) {
    const points = scoring.pointsFor(pred.bucket, actualBucket);
    const updated = await Prediction.findOneAndUpdate(
      { _id: pred._id, status: { $in: ['pending', 'locked'] } },
      {
        $set: {
          status: 'scored',
          points,
          actualRuns,
          actualBucket,
          correct: scoring.isCorrect(pred.bucket, actualBucket),
          scoredAt: new Date(),
        },
      },
      { new: true }
    );
    if (updated) changed += 1;
  }

  if (changed > 0) {
    console.log(`💯 Scored ${changed} prediction(s): ${innings}.${over} ran ${actualRuns} (${actualBucket})`);
    await broadcastLeaderboard(matchId);
  }
  return changed;
}

async function broadcastLeaderboard(matchId) {
  try {
    const leaderboard = await leaderboardUtil.getLeaderboard(matchId, { page: 1, limit: 50 });
    ws.broadcastToMatch(matchId, {
      type: 'leaderboard',
      matchId,
      leaderboard: leaderboard.leaderboard,
      totalPlayers: leaderboard.totalPlayers,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Leaderboard broadcast error:', err.message);
    recordError('websocket', err);
  }
}

/** Async work triggered from ball:persisted. */
async function evaluateAfterBall(event) {
  const { ball, completedOver, inningsEnded } = event;
  if (!ball) return;

  const matchId = ball.matchId;

  // Lock every prediction for the over that just received its first (or any)
  // delivery. The status filter makes this idempotent.
  await Prediction.updateMany(
    {
      matchId,
      cycle: ball.cycle,
      innings: ball.innings,
      over: ball.over,
      status: 'pending',
    },
    {
      $set: {
        status: 'locked',
        lockedAt: new Date(),
        lockedBallSeq: ball.seq,
      },
    }
  );

  if (completedOver) {
    // A completed over is scored even if the innings ends on the last ball.
    await scoreOver(matchId, completedOver);
  } else if (inningsEnded) {
    // Innings ended mid-over: predictions for that over can never resolve.
    await voidOver(matchId, ball.cycle, ball.innings, ball.over);
  }
}

/* ------------------------------------------------------------------ */
/* One tick: generate -> compute -> PERSIST -> emit                    */
/* ------------------------------------------------------------------ */
async function persistOneBall(matchId) {
  const match = await ensureMatchExists(matchId);

  // Fresh deterministic RNG per delivery, seeded from the never-resetting seq.
  const rng = engine.createRNG(match.latestSeq + 1 + match.cycle * 100000);
  const type = engine.weightedBallType(rng);
  const { runsOffBat, extras, extrasType, totalRuns } = engine.determineRuns(type, rng);

  const legal = type !== 'WIDE' && type !== 'NO_BALL';
  let wicket = false;
  let dismissal = null;
  let playerOut = null;
  let fielder = null;
  if (type === 'WICKET' || ((type === 'WIDE' || type === 'NO_BALL') && rng.random() < 0.08)) {
    const wk = engine.determineWicket(type, rng);
    wicket = true;
    dismissal = wk.dismissalType;
    playerOut = wk.playerOut;
    fielder = wk.fielder;
  }

  const seq = match.latestSeq + 1;
  const nextLegalBalls = legal ? match.legalBalls + 1 : match.legalBalls;
  const ballPosition = Math.min(nextLegalBalls, 6);
  const overComplete = legal && nextLegalBalls === 6;
  const overRunsIncluding = match.overRuns + totalRuns;

  const runs = match.runs + totalRuns;
  const wickets = match.wickets + (wicket ? 1 : 0);
  const inningsEnded = wickets >= 10 || (overComplete && match.over >= OVERS_PER_INNINGS);

  let strikerId = match.strikerId;
  let nonStrikerId = match.nonStrikerId;
  if (totalRuns % 2 === 1 && !wicket) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }
  let bowlerId = match.bowlerId;
  if (overComplete) {
    const bowlers = match.innings === 1 ? match.team2Squad : match.team1Squad;
    const idx = bowlers.indexOf(bowlerId);
    bowlerId = bowlers[(idx + 1) % bowlers.length] || bowlers[0];
  }

  const ballDoc = {
    matchId,
    seq,
    cycle: match.cycle,
    innings: match.innings,
    over: match.over,
    ball: ballPosition,
    legal,
    runs: runsOffBat,
    extras,
    extrasType,
    totalRuns,
    batsman: match.strikerId,
    nonStriker: match.nonStrikerId,
    bowler: match.bowlerId,
    wicket,
    dismissal,
    playerOut,
    fielder,
    type,
  };

  let saved;
  try {
    saved = await Ball.create(ballDoc); // unique (matchId, seq) guard
  } catch (err) {
    if (err.code === 11000) return null; // already persisted by another writer
    throw err;
  }

  // Atomic compare-and-set: only the writer that still owns this seq wins.
  const updated = await Match.findOneAndUpdate(
    { matchId, latestSeq: match.latestSeq },
    {
      $set: {
        latestSeq: seq,
        runs,
        wickets,
        overRuns: overComplete ? 0 : overRunsIncluding,
        legalBalls: overComplete ? 0 : nextLegalBalls,
        ball: overComplete ? 1 : ballPosition,
        over: overComplete ? match.over + 1 : match.over,
        strikerId,
        nonStrikerId,
        bowlerId,
        ...(inningsEnded
          ? { status: 'break', breakUntil: new Date(Date.now() + BREAK_MS) }
          : {}),
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    // Lost the race: roll back the ball so the sequence stays gapless.
    await Ball.deleteOne({ matchId, seq });
    return null;
  }

  events.emit('ball:persisted', {
    ball: saved,
    match: updated,
    completedOver: overComplete
      ? { cycle: match.cycle, innings: match.innings, over: match.over, actualRuns: overRunsIncluding }
      : null,
    inningsEnded,
  });

  return saved;
}

/** Start the next innings/cycle. `latestSeq` is deliberately untouched. */
async function rollover(matchId) {
  const match = await ensureMatchExists(matchId);
  await voidAllPending(matchId);
  await Match.findOneAndUpdate(
    { matchId },
    {
      $set: {
        status: 'live',
        cycle: match.cycle + 1,
        innings: 1,
        over: 1,
        ball: 1,
        legalBalls: 0,
        overRuns: 0,
        runs: 0,
        wickets: 0,
        target: null,
        breakUntil: null,
        strikerId: match.team1Squad?.[0] || 'BAT-1',
        nonStrikerId: match.team1Squad?.[1] || 'BAT-2',
        bowlerId: match.team2Squad?.[0] || 'BOWL-1',
      },
    },
    { new: true }
  );
  console.log(`🔄 New cycle ${match.cycle + 1} started (seq continues at ${match.latestSeq})`);
}

/** Returns the delay (ms) until the next tick. */
async function tick(matchId) {
  const lease = await acquireLease(matchId);
  if (!lease) return TICK_MS; // another instance owns the loop

  try {
    let match = await Match.findOne({ matchId }).lean();
    if (!match) match = await ensureMatchExists(matchId);

    if (match.status === 'break' || match.status === 'completed') {
      if (!match.breakUntil || new Date() >= new Date(match.breakUntil)) {
        await rollover(matchId);
      } else {
        return Math.max(new Date(match.breakUntil).getTime() - Date.now(), 250);
      }
    }

    await persistOneBall(matchId);
    return TICK_MS;
  } catch (err) {
    console.error('❌ Simulator tick error:', err.message);
    recordError('simulator', err);
    return TICK_MS;
  } finally {
    await releaseLease(matchId);
  }
}

/* ------------------------------------------------------------------ */
/* Loop control - self-scheduling setTimeout, never setInterval         */
/* ------------------------------------------------------------------ */
function schedule(matchId, delay = TICK_MS) {
  if (!running) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = null;
    if (!running) return;
    const nextDelay = await tick(matchId);
    schedule(matchId, nextDelay);
  }, delay);
}

function startTickLoop(matchId = MATCH_ID) {
  if (running) return;
  running = true;
  ensureMatchExists(matchId)
    .catch((e) => {
      console.error('Simulator init error:', e.message);
      recordError('simulator', e);
    })
    .finally(() => schedule(matchId, TICK_MS));
  console.log(`🏏 Simulator started (tick ${TICK_MS}ms, seq continues from DB)`);
}

function stopTickLoop() {
  running = false;
  if (timer) clearTimeout(timer);
  timer = null;
  voidAllPending(MATCH_ID).catch(() => {}); // interrupted over -> void
}

async function pause(matchId = MATCH_ID) {
  running = false;
  if (timer) clearTimeout(timer);
  timer = null;
  return { running };
}

async function resume(matchId = MATCH_ID) {
  startTickLoop(matchId);
  return { running: true };
}

async function reset(matchId = MATCH_ID) {
  const voided = await voidAllPending(matchId);
  const match = await ensureMatchExists(matchId);
  await Match.findOneAndUpdate(
    { matchId },
    {
      $set: {
        status: 'live',
        cycle: match.cycle + 1,
        innings: 1,
        over: 1,
        ball: 1,
        legalBalls: 0,
        overRuns: 0,
        runs: 0,
        wickets: 0,
        target: null,
        breakUntil: null,
        lockedUntil: null,
        strikerId: match.team1Squad?.[0] || 'BAT-1',
        nonStrikerId: match.team1Squad?.[1] || 'BAT-2',
        bowlerId: match.team2Squad?.[0] || 'BOWL-1',
      },
    }
  );
  return { reset: true, voidedPredictions: voided, latestSeq: match.latestSeq };
}

async function step(matchId = MATCH_ID) {
  const ball = await persistOneBall(matchId);
  return { stepped: Boolean(ball), seq: ball ? ball.seq : null };
}

/** Read-only snapshot for the admin dashboard. */
function getStatus() {
  return {
    running,
    tickMs: TICK_MS,
    oversPerInnings: OVERS_PER_INNINGS,
    matchId: MATCH_ID,
  };
}

module.exports = {
  getStatus,
  startTickLoop,
  stopTickLoop,
  pause,
  resume,
  reset,
  step,
  events,
  evaluateAfterBall,
  scoreOver,
  voidOver,
  voidAllPending,
  broadcastLeaderboard,
  MATCH_ID,
  TICK_MS,
  OVERS_PER_INNINGS,
};
