/**
 * Module 10 - "Ask the Match" validation + per-user rate limiting.
 *
 * Pipeline: authenticate -> validate -> per-user rate limit -> answer engine.
 * Validation runs before the limiter so invalid input never consumes quota.
 * The limiter is keyed by the authenticated user id, never by IP.
 */

const MAX_QUESTION_LENGTH = 300;
const ASK_WINDOW_MS = 60 * 1000;
const ASK_MAX_QUESTIONS = 10;

function validateAskQuestion(req, res, next) {
  const raw = (req.body || {}).question;
  if (typeof raw !== 'string' || !raw.trim()) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_QUESTION',
      error: 'Question is required.',
    });
  }
  if (raw.trim().length > MAX_QUESTION_LENGTH) {
    return res.status(400).json({
      success: false,
      code: 'QUESTION_TOO_LONG',
      error: `Question must be at most ${MAX_QUESTION_LENGTH} characters.`,
    });
  }
  req.askQuestion = raw.trim();
  next();
}

const askHistory = new Map(); // userId -> number[] of recent timestamps

function prune(entries, now) {
  return entries.filter((timestamp) => now - timestamp < ASK_WINDOW_MS);
}

function rateLimitAsk(req, res, next) {
  try {
    const user = req.user && (req.user._id || req.user.userId);
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'NO_TOKEN',
        error: 'Authentication required',
      });
    }
    const key = String(user);
    const now = Date.now();
    const recent = prune(askHistory.get(key) || [], now);
    if (recent.length >= ASK_MAX_QUESTIONS) {
      askHistory.set(key, recent);
      const retryAfter = Math.max(1, Math.ceil((recent[0] + ASK_WINDOW_MS - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        error: `Too many questions. Maximum ${ASK_MAX_QUESTIONS} questions per minute.`,
        retryAfter,
      });
    }
    recent.push(now);
    askHistory.set(key, recent);
    next();
  } catch (err) {
    next(err);
  }
}

/** Test helper - clears all in-memory rate-limit buckets. */
function resetAskHistory() {
  askHistory.clear();
}

module.exports = {
  MAX_QUESTION_LENGTH,
  ASK_WINDOW_MS,
  ASK_MAX_QUESTIONS,
  validateAskQuestion,
  rateLimitAsk,
  resetAskHistory,
};
