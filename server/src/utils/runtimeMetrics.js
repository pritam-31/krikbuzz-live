/**
 * Process-local runtime metrics for the admin dashboard (Module 11).
 *
 * Deliberately in-memory and bounded: resets on restart, never grows without
 * limit, and never persists request bodies, tokens or secrets. Only a short
 * error message + scope + timestamp is retained for the "last errors" panel.
 */
const MAX_ERRORS = 20;
const MAX_MESSAGE_LENGTH = 300;

const state = {
  errors: [], // newest first
  aiCommentary: 0,
  fallbackCommentary: 0,
};

function messageOf(err) {
  if (typeof err === 'string') return err;
  if (err && typeof err.message === 'string' && err.message) return err.message;
  try {
    return String(err);
  } catch (_) {
    return 'Unknown error';
  }
}

/** Record a non-fatal or fatal runtime error for the admin dashboard. */
function recordError(scope, err) {
  state.errors.unshift({
    at: new Date().toISOString(),
    scope: String(scope || 'server').slice(0, 40),
    message: messageOf(err).slice(0, MAX_MESSAGE_LENGTH),
  });
  if (state.errors.length > MAX_ERRORS) state.errors.length = MAX_ERRORS;
}

/** Newest-first snapshot (copies so callers cannot mutate internal state). */
function getErrors(limit = MAX_ERRORS) {
  const n = Math.max(0, Math.min(Number(limit) || MAX_ERRORS, MAX_ERRORS));
  return state.errors.slice(0, n).map((entry) => ({ ...entry }));
}

/** Count a persisted commentary line by provenance ('ai' | 'fallback'). */
function recordCommentary(source) {
  if (source === 'ai') state.aiCommentary += 1;
  else if (source === 'fallback') state.fallbackCommentary += 1;
}

function getCommentaryCounters() {
  return {
    aiCount: state.aiCommentary,
    fallbackCount: state.fallbackCommentary,
  };
}

/** Test helper. */
function resetRuntimeMetrics() {
  state.errors.length = 0;
  state.aiCommentary = 0;
  state.fallbackCommentary = 0;
}

module.exports = {
  recordError,
  getErrors,
  recordCommentary,
  getCommentaryCounters,
  resetRuntimeMetrics,
  MAX_ERRORS,
};
