/**
 * Match Routes - all /api/matches/* contracts + Module 7 predictions.
 *
 * GET  /api/matches
 * GET  /api/matches/:id/score
 * GET  /api/matches/:id/balls?since=seq
 * POST /api/matches/:id/predictions        (auth)
 * GET  /api/matches/:id/predictions        (auth, history)
 * GET  /api/matches/:id/leaderboard
 * GET  /api/matches/:id/chat?page=1&limit=50 (paginated history)
 * POST /api/matches/:id/chat              (auth, moderated)
 * POST /api/matches/:id/ask               (auth, validated, rate limited)
 * GET  /api/matches/:id/admin/stats        (admin only - Module 11)
 * POST /api/matches/:id/simulate           (admin only)
 */
const router = require('express').Router();
const Match = require('../models/match.js');
const Ball = require('../models/ball.js');
const Prediction = require('../models/prediction.js');
const Chat = require('../models/chat.js');
const Commentary = require('../models/commentary.js');
const User = require('../models/user.js');
const { authenticate, adminOnly } = require('../middleware/auth.js');
const {
  validateChatMessage,
  rateLimitChat,
  rejectSuspiciousChat,
} = require('../middleware/chatMiddleware.js');
const {
  validateAskQuestion,
  rateLimitAsk,
} = require('../middleware/askMiddleware.js');
const scoring = require('../utils/predictionScoring.js');
const { getLeaderboard } = require('../utils/leaderboard.js');
const simulator = require('../simulator/service.js');
const { broadcastToMatch, getClientCounts } = require('../websocket/engine.js');
const { moderateChat } = require('../utils/ai.js');
const { askMatch } = require('../ask/askService.js');
const { getErrors, getCommentaryCounters } = require('../utils/runtimeMetrics.js');

const error = (res, status, code, message, extra = {}) =>
  res.status(status).json({ success: false, code, error: message, ...extra });

/**
 * The ONLY predictable over is the next over that has not started yet.
 * `started` includes wide/no-ball deliveries, so a first ball always locks it.
 */
async function predictableOverFor(matchId, match) {
  const started = await Ball.countDocuments({
    matchId,
    cycle: match.cycle,
    innings: match.innings,
    over: match.over,
  }) > 0;
  return {
    innings: match.innings,
    over: started ? match.over + 1 : match.over,
    status: match.status,
  };
}

/* ------------------------------------------------------------------ */
/* GET /api/matches                                                    */
/* ------------------------------------------------------------------ */
router.get('/', async (req, res, next) => {
  try {
    const matches = await Match.find({}).lean();
    res.json({ success: true, matches: matches.map((m) => new Match(m).toScore()) });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/score                                          */
/* ------------------------------------------------------------------ */
router.get('/:id/score', async (req, res, next) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return error(res, 404, 'MATCH_NOT_FOUND', 'Match not found');
    res.json({ success: true, match: new Match(match).toScore() });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/balls?since=seq                                */
/* ------------------------------------------------------------------ */
router.get('/:id/balls', async (req, res, next) => {
  try {
    const matchId = req.params.id;
    const since = Number(req.query.since) || 0;
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 100;
    const balls = await Ball.getMatchBallsPage(matchId, since, page, limit);
    // {balls: [...]} with strictly increasing seq and no gaps.
    res.json({ success: true, balls, nextSince: balls.length ? balls[balls.length - 1].seq : since });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/commentary?limit=50&since=seq                  */
/*   Latest lines in chronological order (or everything after `since`). */
/*   `source` is 'ai' or 'fallback' - the UI labels both honestly.     */
/* ------------------------------------------------------------------ */
router.get('/:id/commentary', async (req, res, next) => {
  try {
    const limit = Number(req.query.limit) || 50;
    const since = req.query.since === undefined || req.query.since === ''
      ? null
      : Math.max(Number(req.query.since) || 0, 0);
    const docs = await Commentary.getMatchHistory(req.params.id, { limit, since });
    const commentary = docs.map((doc) => ({
      id: String(doc._id),
      matchId: doc.matchId,
      ballSeq: Number(doc.seq),
      text: doc.text,
      source: doc.status || doc.source,
      provider: doc.provider || null,
      createdAt: doc.createdAt
        ? new Date(doc.createdAt).toISOString()
        : new Date().toISOString(),
    }));
    res.json({
      success: true,
      commentary,
      nextSince: commentary.length ? commentary[commentary.length - 1].ballSeq : (since || 0),
    });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/predictable - what the server will accept      */
/* ------------------------------------------------------------------ */
router.get('/:id/predictable', async (req, res, next) => {
  try {
    const match = await Match.findOne({ matchId: req.params.id }).lean();
    if (!match) return error(res, 404, 'MATCH_NOT_FOUND', 'Match not found');
    res.json({ success: true, predictable: await predictableOverFor(req.params.id, match) });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* POST /api/matches/:id/predictions (auth)                            */
/*                                                                    */
/* Server decides the ONLY predictable over: the next over that has   */
/* not started. Client innings/over are validated against server state */
/* and never trusted.                                                 */
/*                                                                    */
/* Codes:                                                             */
/*   401 NO_TOKEN           - missing/invalid token                   */
/*   400 INVALID_BUCKET     - bucket not in 0-5 / 6-10 / 11+           */
/*   404 MATCH_NOT_FOUND                                              */
/*   409 OVER_NOT_PREDICTABLE - wrong over / already started / locked  */
/*   409 DUPLICATE_PREDICTION - one prediction per user per over       */
/*   201 success                                                      */
/* ------------------------------------------------------------------ */
router.post('/:id/predictions', authenticate, async (req, res, next) => {
  try {
    const matchId = req.params.id;
    const { bucket } = req.body || {};
    const userId = req.user._id || req.user.userId;
    const clientInnings = req.body.innings === undefined ? null : Number(req.body.innings);
    const clientOver = req.body.over === undefined ? null : Number(req.body.over);

    if (!scoring.isValidBucket(bucket)) {
      return error(res, 400, 'INVALID_BUCKET', 'bucket must be one of: 0-5, 6-10, 11+');
    }

    const match = await Match.findOne({ matchId }).lean();
    if (!match) return error(res, 404, 'MATCH_NOT_FOUND', 'Match not found');

    const target = await predictableOverFor(matchId, match);
    const predictable = match.status === 'live'
      && (clientInnings === null || clientInnings === target.innings)
      && (clientOver === null || clientOver === target.over)
      && clientOver !== null; // require explicit over so the user knows what they back

    if (!predictable) {
      return error(res, 409, 'OVER_NOT_PREDICTABLE',
        `Only innings ${target.innings}, over ${target.over} is predictable (status: ${target.status}).`,
        { predictable: target });
    }

    const prediction = new Prediction({
      userId,
      matchId,
      cycle: match.cycle,
      innings: target.innings,
      over: target.over,
      bucket,
      status: 'pending',
      points: 0,
    });

    try {
      await prediction.save();
    } catch (err) {
      if (err.code === 11000) {
        return error(res, 409, 'DUPLICATE_PREDICTION', 'You already predicted this over.');
      }
      throw err;
    }

    return res.status(201).json({
      success: true,
      prediction: {
        id: prediction._id,
        userId: String(userId),
        matchId,
        cycle: prediction.cycle,
        innings: prediction.innings,
        over: prediction.over,
        bucket: prediction.bucket,
        status: prediction.status,
        points: 0,
      },
    });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/predictions (auth) - user's history + result   */
/* ------------------------------------------------------------------ */
router.get('/:id/predictions', authenticate, async (req, res, next) => {
  try {
    const userId = req.user._id || req.user.userId;
    const predictions = await Prediction.find({ matchId: req.params.id, userId })
      .sort({ cycle: -1, innings: -1, over: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, predictions });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/leaderboard                                    */
/* ------------------------------------------------------------------ */
router.get('/:id/leaderboard', async (req, res, next) => {
  try {
    const result = await getLeaderboard(req.params.id, {
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 50,
    });
    res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/chat - paginated history (newest page first)   */
/* ------------------------------------------------------------------ */
router.get('/:id/chat', async (req, res, next) => {
  try {
    const result = await Chat.getMatchPage(
      req.params.id,
      Number(req.query.page) || 1,
      Number(req.query.limit) || 50
    );
    res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

async function displayNameFor(userId) {
  try {
    const user = await User.findById(userId).select('name').lean();
    return (user && user.name) || 'Fan';
  } catch (_) {
    // A missing profile must never block an already-moderated chat message.
    return 'Fan';
  }
}

/* ------------------------------------------------------------------ */
/* POST /api/matches/:id/chat                                          */
/*                                                                    */
/* Exact pipeline:                                                    */
/*   validate -> per-user rate limit -> local rules -> LLM moderation */
/*   -> save -> broadcast.                                            */
/*                                                                    */
/* Local abuse / links / spam / repeated chars -> 422 before the LLM.  */
/* LLM provider unavailable -> local rules decide; accepted messages   */
/* are stored with moderationStatus='fallback'. Suspicious content is  */
/* always rejected (FAIL-CLOSED).                                     */
/* ------------------------------------------------------------------ */
router.post(
  '/:id/chat',
  authenticate,
  validateChatMessage,
  rateLimitChat,
  rejectSuspiciousChat,
  async (req, res, next) => {
    try {
      const text = req.chatText;
      const matchId = req.params.id;
      const userId = req.user._id || req.user.userId;

      // Step 4 - LLM moderation. A thrown/rejected provider is treated exactly
      // like an unavailable provider, never as an allow.
      let decision;
      try {
        decision = await moderateChat(text);
      } catch (err) {
        console.warn(`Chat moderation provider unavailable: ${err.message}`);
        decision = { available: false, allowed: null, reason: null, provider: null };
      }

      if (decision.available && decision.allowed === false) {
        return error(res, 422, 'ABUSIVE_MESSAGE',
          decision.reason || 'This message was flagged by the moderator. Please keep chat respectful.');
      }

      // Explicit LLM allow -> 'ok'. Provider failure -> local rules already
      // passed, so keep the message but mark it 'fallback'.
      const moderationStatus = decision.available && decision.allowed === true ? 'ok' : 'fallback';

      // Step 5 - persist only after every moderation gate has passed.
      const username = await displayNameFor(userId);
      const doc = await Chat.create({ userId, matchId, text, moderationStatus });
      const createdAt = doc.createdAt instanceof Date
        ? doc.createdAt.toISOString()
        : new Date().toISOString();
      const message = {
        type: 'chat',
        id: String(doc._id),
        matchId,
        userId: String(userId),
        username,
        text,
        moderationStatus,
        createdAt,
      };

      // Step 6 - broadcast only after the save succeeded.
      broadcastToMatch(matchId, message);
      return res.json({ success: true, ...message });
    } catch (err) { next(err); }
  }
);

/* ------------------------------------------------------------------ */
/* POST /api/matches/:id/ask - "Ask the Match" (Module 10)             */
/*                                                                    */
/* Pipeline: auth -> validate -> per-user rate limit -> deterministic */
/* intent -> backend facts from MongoDB -> LLM (facts only) -> number */
/* validation / stats template. Unknown, out-of-scope, prediction and */
/* missing-data questions get the fixed refusal reply.                */
/* ------------------------------------------------------------------ */
router.post(
  '/:id/ask',
  authenticate,
  validateAskQuestion,
  rateLimitAsk,
  async (req, res, next) => {
    try {
      const result = await askMatch(req.params.id, req.askQuestion);
      res.json({ success: true, ...result });
    } catch (err) { next(err); }
  }
);

/* ------------------------------------------------------------------ */
/* GET /api/matches/:id/admin/stats (admin only) - Module 11           */
/*                                                                    */
/* Match state, latestSeq, cycle, connected WS clients, simulator      */
/* status, AI queue stats + fallback count and last errors.            */
/* In-memory metrics are process-local and reset on restart.           */
/* ------------------------------------------------------------------ */
router.get('/:id/admin/stats', authenticate, adminOnly, async (req, res, next) => {
  try {
    const matchId = req.params.id;
    const match = await Match.findOne({ matchId }).lean();
    if (!match) return error(res, 404, 'MATCH_NOT_FOUND', 'Match not found');

    // Lazy require so non-admin route tests never construct the queue.
    const { queue } = require('../ai/index.js');
    const counts = getClientCounts();
    const counters = getCommentaryCounters();
    const queueStats = queue && queue.stats ? { ...queue.stats } : {};

    res.json({
      success: true,
      serverTime: new Date().toISOString(),
      match: new Match(match).toScore(),
      simulator: typeof simulator.getStatus === 'function'
        ? simulator.getStatus()
        : { running: false, tickMs: null, oversPerInnings: null, matchId },
      websocket: {
        connected: counts.byMatch[matchId] || 0,
        total: counts.total,
        byMatch: counts.byMatch,
      },
      commentary: {
        queue: {
          queued: queue ? queue.size : 0,
          active: queue ? queue.activeCount : 0,
          concurrency: queue ? queue.concurrency : null,
          maxQueue: queue ? queue.maxQueue : null,
          ...queueStats,
        },
        aiCount: counters.aiCount,
        fallbackCount: counters.fallbackCount,
        since: 'process_start',
      },
      errors: getErrors(),
    });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* POST /api/matches/:id/simulate (admin only)                         */
/* ------------------------------------------------------------------ */
router.post('/:id/simulate', authenticate, adminOnly, async (req, res, next) => {
  try {
    const { action } = req.body || {};
    if (!['pause', 'resume', 'reset', 'step'].includes(action)) {
      return error(res, 400, 'INVALID_ACTION', 'action must be pause | resume | reset | step');
    }
    const matchId = req.params.id;
    const result = await simulator[action](matchId);
    res.json({ success: true, action, ...result });
  } catch (err) { next(err); }
});

module.exports = router;
