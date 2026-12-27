const Commentary = require('../models/commentary.js');
const providers = require('./providers.js');
const ws = require('../websocket/engine.js');
const { recordCommentary } = require('../utils/runtimeMetrics.js');

/** Prompt asks for ~25 words; validation allows a little slack. */
const MAX_WORDS = 40;
const MAX_CHARS = 240;
const RECENT_LIMIT = 3;

/* ------------------------------------------------------------------ */
/* Facts - the ONLY input the model is allowed to use                  */
/* ------------------------------------------------------------------ */
function buildFacts(ball, match = {}, overComplete = false) {
  const runsTotal = Number(match.runs ?? 0);
  const wickets = Number(match.wickets ?? 0);
  const over = Number(ball.over);
  const ballNo = Number(ball.ball);
  const totalRuns = Number(
    ball.totalRuns ?? (Number(ball.runs || 0) + Number(ball.extras || 0))
  );

  return {
    seq: Number(ball.seq),
    innings: Number(ball.innings),
    over,
    ball: ballNo,
    overBall: `${over}.${ballNo}`,
    type: ball.type,
    runs: Number(ball.runs || 0),
    extras: Number(ball.extras || 0),
    extrasType: ball.extrasType || null,
    totalRuns,
    batsman: ball.batsman || null,
    nonStriker: ball.nonStriker || null,
    bowler: ball.bowler || null,
    score: `${runsTotal}/${wickets}`,
    runsTotal,
    wickets,
    wicket: Boolean(ball.wicket),
    dismissal: ball.dismissal || null,
    playerOut: ball.playerOut || null,
    fielder: ball.fielder || null,
    overComplete: Boolean(overComplete),
  };
}

function buildCommentaryPrompt(facts, recent = []) {
  const recentBlock = recent.length
    ? recent.map((line, index) => `${index + 1}. ${line}`).join('\n')
    : '(none)';

  return `You are writing live ball-by-ball cricket commentary for a scoreboard app.

STRICT RULES:
- Use ONLY the structured facts below.
- Do NOT invent players, shots, statistics, teams, venues or history.
- Do NOT use any number that is not present in the facts.
- Write exactly ONE sentence, at most 25 words.
- Vary the wording. Do NOT repeat any of the recent commentary lines.

FACTS: ${JSON.stringify(facts)}

RECENT COMMENTARY (do not repeat):
${recentBlock}

Return only the commentary sentence. No quotes, labels, markdown or extra text.`;
}

/* ------------------------------------------------------------------ */
/* Output validation                                                   */
/* ------------------------------------------------------------------ */
function cleanText(raw) {
  let text = String(raw || '').trim();
  text = text.replace(/^```(?:[a-z]+)?\s*/i, '').replace(/\s*```$/i, '');
  text = text.replace(/^commentary\s*[:\-]\s*/i, '');
  text = text.replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every numeric token already present in the facts (including player names). */
function allowedNumbers(facts) {
  const allowed = new Set();

  const collect = (value) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      allowed.add(String(Math.abs(value)));
      return;
    }
    if (typeof value === 'string') {
      (value.match(/\d+/g) || []).forEach((token) => allowed.add(String(Number(token))));
    }
  };

  Object.values(facts).forEach(collect);
  return allowed;
}

/**
 * @returns {{ok: boolean, text?: string, reason?: string}}
 */
function validateCommentary(raw, facts, recent = []) {
  const text = cleanText(raw);
  if (!text) return { ok: false, reason: 'empty commentary' };

  const words = text.split(/\s+/).filter(Boolean);
  if (text.length > MAX_CHARS || words.length > MAX_WORDS) {
    return { ok: false, reason: `commentary too long (${words.length} words)` };
  }

  const allowed = allowedNumbers(facts);
  const invented = (text.match(/\d+/g) || [])
    .map((token) => String(Number(token)))
    .filter((token) => !allowed.has(token));
  if (invented.length) {
    return { ok: false, reason: `number not present in facts: ${invented.join(', ')}` };
  }

  const normalized = normalize(text);
  if (recent.some((line) => normalize(line) === normalized)) {
    return { ok: false, reason: 'repeats recent commentary' };
  }

  return { ok: true, text };
}

/* ------------------------------------------------------------------ */
/* Deterministic template fallback                                     */
/* ------------------------------------------------------------------ */
function templateCommentary(facts) {
  const seed = Number(facts.seq) || 0;
  const pick = (variants) => variants[seed % variants.length];

  const batsman = facts.batsman || 'the batsman';
  const bowler = facts.bowler || 'the bowler';
  const score = facts.score;
  const overBall = facts.overBall;
  const end = facts.overComplete ? ' to end the over' : '';

  if (facts.wicket) {
    const dismissal = facts.dismissal || 'out';
    const fielder = facts.fielder ? `, taken by ${facts.fielder}` : '';
    const outPlayer = facts.playerOut || batsman;
    return pick([
      `${outPlayer} departs ${dismissal}${fielder} with the score ${score} at ${overBall}${end}.`,
      `${batsman} is out ${dismissal}${fielder}, leaving the score ${score} at ${overBall}${end}.`,
    ]);
  }

  switch (facts.type) {
    case 'SIX':
      return pick([
        `${batsman} launches ${bowler} for six, moving the score to ${score} at ${overBall}${end}.`,
        `Six for ${batsman} off ${bowler}, and the score reads ${score} at ${overBall}${end}.`,
      ]);
    case 'FOUR':
      return pick([
        `${batsman} finds the boundary off ${bowler} for four, taking the score to ${score} at ${overBall}${end}.`,
        `Four for ${batsman} through the gap off ${bowler}, with the score ${score} at ${overBall}${end}.`,
      ]);
    case 'WIDE':
      return pick([
        `${bowler} sends down a wide, adding one extra as the score reads ${score} at ${overBall}${end}.`,
        `Wide from ${bowler}, one extra, and the score moves to ${score} at ${overBall}${end}.`,
      ]);
    case 'NO_BALL':
      return pick([
        `${bowler} oversteps for a no-ball, taking the score to ${score} at ${overBall}${end}.`,
        `No-ball called on ${bowler}, one extra, score ${score} at ${overBall}${end}.`,
      ]);
    case 'BYE':
      return pick([
        `Byes add ${facts.totalRuns} as the score reaches ${score} at ${overBall}${end}.`,
        `${facts.totalRuns} bye runs off ${bowler}, score ${score} at ${overBall}${end}.`,
      ]);
    case 'LEG_BYE':
      return pick([
        `Leg byes bring ${facts.totalRuns}, taking the score to ${score} at ${overBall}${end}.`,
        `${facts.totalRuns} leg bye runs as the score moves to ${score} at ${overBall}${end}.`,
      ]);
    case 'dot':
      return pick([
        `${bowler} keeps ${batsman} scoreless with a dot ball, score ${score} at ${overBall}${end}.`,
        `Dot ball from ${bowler} to ${batsman}, the score stays ${score} at ${overBall}${end}.`,
      ]);
    default:
      return pick([
        `${batsman} takes ${facts.totalRuns} off ${bowler}, score ${score} at ${overBall}${end}.`,
        `${facts.totalRuns} for ${batsman} from ${bowler}'s delivery, score ${score} at ${overBall}${end}.`,
      ]);
  }
}

/* ------------------------------------------------------------------ */
/* Persistence + broadcast                                             */
/* ------------------------------------------------------------------ */
function toPayload(doc) {
  // NOTE: deliberately `ballSeq`, never `seq`, so this can never be mistaken
  // for the ball event (which owns the `seq` key).
  return {
    type: 'commentary',
    matchId: doc.matchId,
    ballSeq: Number(doc.seq),
    text: doc.text,
    source: doc.status,
    provider: doc.provider || null,
    createdAt: doc.createdAt instanceof Date
      ? doc.createdAt.toISOString()
      : new Date(doc.createdAt || Date.now()).toISOString(),
  };
}

async function persistCommentary({ matchId, facts, text, source, provider = null }) {
  let doc;
  try {
    doc = await Commentary.create({
      matchId,
      seq: facts.seq,
      text,
      status: source,
      provider,
      facts,
    });
  } catch (err) {
    if (err && err.code === 11000) {
      // Unique (matchId, seq): another attempt already stored this ball.
      return { duplicate: true, doc: null, payload: null };
    }
    throw err;
  }

  // Provenance counters for the admin dashboard (only persisted lines count).
  recordCommentary(source);

  const payload = toPayload(doc);
  try {
    ws.broadcastToMatch(matchId, payload);
  } catch (err) {
    // A broadcast failure must never roll back a persisted commentary line.
    console.error('Commentary broadcast error:', err.message);
  }
  return { duplicate: false, doc, payload };
}

async function recentCommentary(matchId, limit = RECENT_LIMIT) {
  try {
    const docs = await Commentary.find({ matchId })
      .sort({ seq: -1 })
      .limit(limit)
      .lean();
    return docs.reverse().map((doc) => doc.text);
  } catch (_) {
    return [];
  }
}

/**
 * Generate an AI line and store it. Throws when no provider answers or the
 * output fails validation, which lets the queue retry and then fall back.
 */
async function generateAndStore(job) {
  const { ball, match, overComplete } = job;
  const facts = buildFacts(ball, match, overComplete);
  const recent = await recentCommentary(ball.matchId);

  const result = await providers.generate(buildCommentaryPrompt(facts, recent), {
    timeoutMs: Number(process.env.COMMENTARY_AI_TIMEOUT_MS) || undefined,
    maxTokens: 120,
    temperature: 0.7,
  });

  if (!result || !result.text) {
    const err = new Error('No AI provider returned commentary');
    err.code = 'NO_PROVIDER';
    throw err;
  }

  const validation = validateCommentary(result.text, facts, recent);
  if (!validation.ok) {
    const err = new Error(`Invalid commentary: ${validation.reason}`);
    err.code = 'INVALID_COMMENTARY';
    throw err;
  }

  return persistCommentary({
    matchId: ball.matchId,
    facts,
    text: validation.text,
    source: 'ai',
    provider: result.provider,
  });
}

/** Deterministic template line, stored honestly with source 'fallback'. */
async function storeFallback(job) {
  const { ball, match, overComplete } = job;
  const facts = buildFacts(ball, match, overComplete);
  return persistCommentary({
    matchId: ball.matchId,
    facts,
    text: templateCommentary(facts),
    source: 'fallback',
    provider: 'template',
  });
}

module.exports = {
  buildFacts,
  buildCommentaryPrompt,
  validateCommentary,
  templateCommentary,
  allowedNumbers,
  cleanText,
  toPayload,
  persistCommentary,
  recentCommentary,
  generateAndStore,
  storeFallback,
  MAX_WORDS,
  MAX_CHARS,
};
