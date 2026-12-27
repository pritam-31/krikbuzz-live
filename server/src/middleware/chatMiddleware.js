/**
 * Chat middleware - Module 8.
 *
 * Express pipeline (exact order):
 *   validate -> per-USER rate limit -> local moderation -> AI moderation
 *   -> save -> broadcast.
 *
 * The limiter is keyed by the authenticated user id, never by IP. Rejects
 * include Retry-After. Local rules reject abuse/slurs/spam/repeated chars/links
 * before any LLM call, and are also the fail-closed fallback when the LLM is
 * unavailable.
 */

const MAX_CHAT_LENGTH = 280;
const WINDOW_MS = 10 * 1000;
const MAX_MESSAGES = 5;

// Normalized leetspeak / repeated-character patterns that are disallowed.
const ABUSIVE_PATTERNS = [
  /\b(?:f+[u4*]c+k+|f+u+c+k+e+r?|f+\*{2,}|f+[u4][*#@]{2,}k)(?!\w)/i,
  /\b(?:sh+i+t+|s[h$]i[t1]+)\b/i,
  /\b(?:b+i+t+c+h+|b[i1]tch)\b/i,
  /\b(?:b+a+s+t+a+r+d|b[a@]stard)\b/i,
  /\b(?:a[s$]{2}hole|asshole)\b/i,
  /\b(?:r+e+t+a+r+d(?:e+d)?|retard)\b/i,
  /\b(?:chutiya|bhenchod|madarchod|bhosdike|gandu|harami|randi|saala|sala)\b/i,
  /\b(?:kys|kill\s+yourself|go\s+die|die\s+p[ie]nc?e)\b/i,
  /\b(?:idiot|moron|stupid|loser|scumbag)\b/i,
  // Common slurs (kept separate from general insults for clarity).
  /\b(?:n[i1]gg(?:er|a|uh)|f[a4]gg(?:ot|0t)|tr[a4]nn(?:y|ie)|k[i1]ke|sp[i1]c|ch[i1]nk|p[a4]k[i1])\b/i,
];

// Links are not needed for live match chat and are a common spam vector.
const LINK_PATTERN = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|in|tv|me|gg|xyz|info|biz)\b|\bt\.me\/)/i;
// 5+ identical characters in a row ("aaaaa", "!!!!!!", "666666").
const REPEATED_CHAR_PATTERN = /(.)\1{4,}/;
// The same word 3+ times in a row ("go go go"), or common promo phrases.
const SPAM_PATTERN = /\b(\w+)(?:\s+\1){2,}\b/i;
const PROMO_PATTERN = /\b(?:buy\s+now|click\s+here|free\s+(?:coins|followers|likes)|dm\s+me)\b/i;

function containsAbusiveLanguage(text) {
  if (typeof text !== 'string') return false;
  // Collapse repeated letters and common leet substitutions before matching.
  const normalized = text
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/(.)\1{2,}/g, '$1$1');
  return ABUSIVE_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Step 1 - validate. Runs BEFORE the rate limiter so invalid submissions
 * never consume a user's 5-message allowance.
 */
function validateChatMessage(req, res, next) {
  const raw = (req.body || {}).text;
  if (typeof raw !== 'string' || !raw.trim()) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_MESSAGE',
      error: 'Message text is required.',
    });
  }
  if (raw.trim().length > MAX_CHAT_LENGTH) {
    return res.status(400).json({
      success: false,
      code: 'MESSAGE_TOO_LONG',
      error: `Message must be at most ${MAX_CHAT_LENGTH} characters.`,
    });
  }
  req.chatText = raw.trim();
  next();
}

/**
 * Step 2 - per-user rate limit (5 / 10s), with Retry-After on rejection.
 * No IP fallback: chat requires auth, so there is always a user id.
 */
const chatHistory = new Map(); // userId -> number[] of recent timestamps

function bucketKey(req) {
  const user = req.user && (req.user._id || req.user.userId);
  return user ? String(user) : null;
}

function prune(entries, now) {
  return entries.filter((timestamp) => now - timestamp < WINDOW_MS);
}

function rateLimitChat(req, res, next) {
  try {
    const key = bucketKey(req);
    if (!key) {
      return res.status(401).json({
        success: false,
        code: 'NO_TOKEN',
        error: 'Authentication required',
      });
    }

    const now = Date.now();
    const recent = prune(chatHistory.get(key) || [], now);
    if (recent.length >= MAX_MESSAGES) {
      chatHistory.set(key, recent);
      const retryAfter = Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        error: 'Too many messages. Maximum 5 messages per 10 seconds.',
        retryAfter,
      });
    }

    recent.push(now);
    chatHistory.set(key, recent);
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Step 3 - local moderation. Returns a decision object; never throws.
 */
function moderateLocalChat(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { suspicious: true, category: 'empty', reason: 'Message text is required.' };
  }
  if (containsAbusiveLanguage(text)) {
    return {
      suspicious: true,
      category: 'abuse',
      reason: 'Please keep chat respectful - abusive or hateful language is not allowed.',
    };
  }
  if (LINK_PATTERN.test(text)) {
    return { suspicious: true, category: 'link', reason: 'Links are not allowed in match chat.' };
  }
  if (REPEATED_CHAR_PATTERN.test(text)) {
    return { suspicious: true, category: 'repeated', reason: 'Repeated characters are not allowed.' };
  }
  if (SPAM_PATTERN.test(text) || PROMO_PATTERN.test(text)) {
    return { suspicious: true, category: 'spam', reason: 'Spam and promotional messages are not allowed.' };
  }
  return { suspicious: false, category: null, reason: null };
}

/** Express guard for step 3. Kept for backwards compatibility with callers. */
function checkAbusiveChat(req, res, next) {
  try {
    const decision = moderateLocalChat(req.chatText || (req.body || {}).text);
    req.localModeration = decision;
    if (decision.suspicious) {
      return res.status(422).json({
        success: false,
        code: 'ABUSIVE_MESSAGE',
        error: decision.reason,
        category: decision.category,
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** Backwards-compatible alias used by the route. */
const rejectSuspiciousChat = checkAbusiveChat;

/** Test helper - clears all in-memory rate-limit buckets. */
function resetChatHistory() {
  chatHistory.clear();
}

module.exports = {
  MAX_CHAT_LENGTH,
  containsAbusiveLanguage,
  validateChatMessage,
  rateLimitChat,
  moderateLocalChat,
  checkAbusiveChat,
  rejectSuspiciousChat,
  resetChatHistory,
};
