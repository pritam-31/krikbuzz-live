/**
 * Module 10 - verified facts computed by the BACKEND from MongoDB.
 *
 * Every number that an answer may contain comes from these functions; the LLM
 * only receives the resulting JSON and never computes or queries stats.
 * Each builder returns `null` when the database does not contain the data
 * needed for the intent, which maps to the fixed refusal reply.
 */
const Ball = require('../models/ball.js');

const OVERS_PER_INNINGS = Number(process.env.OVERS_PER_INNINGS) || 50;

/** Pure projection mirroring Match#toScore so facts need no DB round-trip. */
function projectScore(m) {
  const over = Number(m.over) || 1;
  const legalBalls = Number(m.legalBalls) || 0;
  const runs = Number(m.runs) || 0;
  const wickets = Number(m.wickets) || 0;
  const target = m.target === undefined ? null : m.target;

  const overs = `${over - 1}.${legalBalls}`;
  const requiredRate = m.innings === 2 && target
    ? ((target - runs) / Math.max((OVERS_PER_INNINGS - (over - 1) - legalBalls / 6), 0.01)).toFixed(2)
    : null;
  const runRate = over > 1 || legalBalls > 0
    ? (runs / Math.max((over - 1) + legalBalls / 6, 0.01)).toFixed(2)
    : '0.00';

  return {
    matchId: m.matchId,
    status: m.status,
    cycle: Number(m.cycle) || 0,
    innings: Number(m.innings) || 1,
    over,
    ball: Number(m.ball) || 1,
    legalBalls,
    overs,
    runs,
    wickets,
    target,
    runRate,
    requiredRate,
    strikerId: m.strikerId || null,
    nonStrikerId: m.nonStrikerId || null,
    bowlerId: m.bowlerId || null,
    latestSeq: Number(m.latestSeq) || 0,
    team1Name: m.team1Name || 'Team 1',
    team2Name: m.team2Name || 'Team 2',
  };
}

function baseFacts(matchDoc, score) {
  return {
    match: `${score.team1Name} vs ${score.team2Name}`,
    teamBatting: score.team1Name,
    teamBowling: score.team2Name,
    innings: score.innings,
    status: score.status,
    score: `${score.runs}/${score.wickets}`,
    runs: score.runs,
    wickets: score.wickets,
    overs: score.overs,
    runRate: score.runRate,
    target: score.target,
    striker: score.strikerId,
    nonStriker: score.nonStrikerId,
    bowler: score.bowlerId,
  };
}

/* ------------------------------------------------------------------ */
/* Low-level stat queries (MongoDB aggregations)                       */
/* ------------------------------------------------------------------ */
async function fetchTopScorer(matchId, cycle) {
  const rows = await Ball.aggregate([
    { $match: { matchId, cycle, batsman: { $ne: null } } },
    {
      $group: {
        _id: '$batsman',
        runs: { $sum: '$runs' },
        ballsFaced: { $sum: { $cond: ['$legal', 1, 0] } },
        dismissals: { $sum: { $cond: ['$wicket', 1, 0] } },
      },
    },
    { $sort: { runs: -1, _id: 1 } },
    { $limit: 1 },
  ]);
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const top = rows[0];
  if (top.runs === undefined || top.runs === null) return null;
  return {
    name: top._id,
    runs: Number(top.runs) || 0,
    ballsFaced: Number(top.ballsFaced) || 0,
    dismissals: Number(top.dismissals) || 0,
  };
}

async function fetchLeadingWicketTaker(matchId, cycle) {
  const rows = await Ball.aggregate([
    {
      $match: {
        matchId,
        cycle,
        wicket: true,
        dismissal: { $ne: 'run out' },
        bowler: { $ne: null },
      },
    },
    { $group: { _id: '$bowler', wickets: { $sum: 1 } } },
    { $sort: { wickets: -1, _id: 1 } },
    { $limit: 1 },
  ]);
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const top = rows[0];
  if (top.wickets === undefined || top.wickets === null) return null;
  return { name: top._id, wickets: Number(top.wickets) || 0 };
}

function fetchLatestBall(matchId) {
  // `.lean()` on the chain returns a real promise in production; tests mock it.
  return Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
}

function fetchOverBalls(matchId, cycle, innings, over) {
  return Ball.find({ matchId, cycle, innings, over }).sort({ seq: 1 }).lean();
}

/* ------------------------------------------------------------------ */
/* Facts builders per intent                                           */
/* ------------------------------------------------------------------ */
async function topScorerFacts(matchDoc, score) {
  const topScorer = await fetchTopScorer(score.matchId, score.cycle);
  if (!topScorer || !topScorer.name) return null;
  return { ...baseFacts(matchDoc, score), topScorer };
}

async function leadingWicketTakerFacts(matchDoc, score) {
  const leadingWicketTaker = await fetchLeadingWicketTaker(score.matchId, score.cycle);
  if (!leadingWicketTaker || !leadingWicketTaker.name) return null;
  return { ...baseFacts(matchDoc, score), leadingWicketTaker };
}

async function wicketsFallenFacts(matchDoc, score) {
  return {
    ...baseFacts(matchDoc, score),
    wicketsFallen: score.wickets,
    wicketsRemaining: Math.max(10 - score.wickets, 0),
  };
}

async function lastOverFacts(matchDoc, score) {
  const latest = await fetchLatestBall(score.matchId);
  if (!latest) return null;
  const balls = await fetchOverBalls(
    score.matchId,
    latest.cycle,
    latest.innings,
    latest.over
  );
  if (!Array.isArray(balls) || balls.length === 0) return null;

  const events = balls.map((ball) => eventLabel(ball));
  const deliveries = balls.map((ball) => ({
    seq: Number(ball.seq),
    type: ball.type,
    runs: Number(ball.runs) || 0,
    extras: Number(ball.extras) || 0,
    totalRuns: Number(ball.totalRuns !== undefined ? ball.totalRuns : (ball.runs || 0) + (ball.extras || 0)),
    batsman: ball.batsman || null,
    bowler: ball.bowler || null,
    wicket: Boolean(ball.wicket),
  }));
  const runsInOver = deliveries.reduce((sum, ball) => sum + ball.totalRuns, 0);
  const wicketsInOver = deliveries.filter((ball) => ball.wicket).length;

  return {
    ...baseFacts(matchDoc, score),
    over: Number(latest.over),
    innings: Number(latest.innings),
    events,
    deliveries,
    ballCount: balls.length,
    runsInOver,
    wicketsInOver,
  };
}

async function currentRunRateFacts(matchDoc, score) {
  return {
    ...baseFacts(matchDoc, score),
    runRate: score.runRate,
  };
}

async function runsRequiredFacts(matchDoc, score) {
  // Only a chasing innings with a target has a required rate.
  if (score.innings !== 2 || !score.target) return null;
  const ballsBowled = (score.over - 1) * 6 + score.legalBalls;
  const ballsRemaining = Math.max(OVERS_PER_INNINGS * 6 - ballsBowled, 0);
  const runsRequired = Math.max(score.target - score.runs, 0);
  const requiredRate = ballsRemaining > 0
    ? (runsRequired / (ballsRemaining / 6)).toFixed(2)
    : score.requiredRate;
  return {
    ...baseFacts(matchDoc, score),
    target: score.target,
    runsRequired,
    ballsRemaining,
    requiredRate,
  };
}

async function lastBallFacts(matchDoc, score) {
  const latest = await fetchLatestBall(score.matchId);
  if (!latest) return null;
  return {
    ...baseFacts(matchDoc, score),
    lastBall: {
      seq: Number(latest.seq),
      over: Number(latest.over),
      ball: Number(latest.ball),
      type: latest.type,
      runs: Number(latest.runs) || 0,
      extras: Number(latest.extras) || 0,
      totalRuns: Number(
        latest.totalRuns !== undefined
          ? latest.totalRuns
          : (latest.runs || 0) + (latest.extras || 0)
      ),
      batsman: latest.batsman || null,
      bowler: latest.bowler || null,
      wicket: Boolean(latest.wicket),
      dismissal: latest.dismissal || null,
      playerOut: latest.playerOut || null,
      fielder: latest.fielder || null,
    },
  };
}

async function battingBowlingFacts(matchDoc, score) {
  if (!score.strikerId || !score.bowlerId) return null;
  return {
    ...baseFacts(matchDoc, score),
    batting: {
      striker: score.strikerId,
      nonStriker: score.nonStrikerId || null,
    },
    bowling: { bowler: score.bowlerId },
  };
}

async function inningsSummaryFacts(matchDoc, score) {
  const base = baseFacts(matchDoc, score);
  const [topScorer, leadingWicketTaker, lastBall] = await Promise.all([
    fetchTopScorer(score.matchId, score.cycle).catch(() => null),
    fetchLeadingWicketTaker(score.matchId, score.cycle).catch(() => null),
    fetchLatestBall(score.matchId).catch(() => null),
  ]);

  // Up to three highlights built ONLY from verified facts.
  const highlights = [
    `${score.team1Name} are ${score.runs}/${score.wickets} after ${score.overs} overs ` +
      `(run rate ${score.runRate}) against ${score.team2Name}.`,
  ];
  if (topScorer) {
    highlights.push(`Top scorer: ${topScorer.name} with ${topScorer.runs} runs.`);
  }
  if (leadingWicketTaker) {
    highlights.push(
      `Leading wicket-taker: ${leadingWicketTaker.name} with ${leadingWicketTaker.wickets} ` +
      `${leadingWicketTaker.wickets === 1 ? 'wicket' : 'wickets'}.`
    );
  }
  if (highlights.length < 3 && lastBall) {
    highlights.push(
      `Last ball: ${eventLabel(lastBall)} from ${lastBall.bowler || 'the bowler'} ` +
      `to ${lastBall.batsman || 'the batter'}.`
    );
  }

  return {
    ...base,
    topScorer,
    leadingWicketTaker,
    lastBall: lastBall
      ? {
          seq: Number(lastBall.seq),
          type: lastBall.type,
          batsman: lastBall.batsman || null,
          bowler: lastBall.bowler || null,
          wicket: Boolean(lastBall.wicket),
        }
      : null,
    highlights,
  };
}

async function currentScoreFacts(matchDoc, score) {
  return baseFacts(matchDoc, score);
}

const FACT_BUILDERS = {
  top_scorer: topScorerFacts,
  leading_wicket_taker: leadingWicketTakerFacts,
  wickets_fallen: wicketsFallenFacts,
  last_over_events: lastOverFacts,
  runs_required: runsRequiredFacts,
  current_run_rate: currentRunRateFacts,
  last_ball: lastBallFacts,
  batting_bowling: battingBowlingFacts,
  innings_summary: inningsSummaryFacts,
  current_score: currentScoreFacts,
};

/** Short label for a delivery used in templates (numbers come from facts). */
function eventLabel(ball) {
  const runs = Number(ball.runs) || 0;
  const extras = Number(ball.extras) || 0;
  const totalRuns = Number(ball.totalRuns !== undefined ? ball.totalRuns : runs + extras);
  switch (ball.type) {
    case 'dot': return '0';
    case '1': return '1';
    case '2': return '2';
    case '3': return '3';
    case 'FOUR': return '4';
    case 'SIX': return '6';
    case 'WICKET': return totalRuns > 0 ? `W+${totalRuns}` : 'W';
    case 'WIDE': return totalRuns > 1 ? `wd+${totalRuns - 1}` : 'wd';
    case 'NO_BALL': return totalRuns > 1 ? `nb+${totalRuns - 1}` : 'nb';
    case 'BYE': return `${totalRuns}b`;
    case 'LEG_BYE': return `${totalRuns}lb`;
    default: return String(totalRuns);
  }
}

/**
 * Compute verified facts for an intent.
 * @returns {Promise<object|null>} null when required data is missing.
 */
async function computeFacts(intent, matchDoc, score) {
  const builder = FACT_BUILDERS[intent];
  if (!builder) return null;
  return builder(matchDoc, score);
}

module.exports = {
  OVERS_PER_INNINGS,
  projectScore,
  baseFacts,
  computeFacts,
  eventLabel,
  FACT_BUILDERS,
};
