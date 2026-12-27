/**
 * AI helpers (Module 6 answers + Module 8 chat moderation).
 *
 * Provider failover lives in `src/ai/providers.js` (shared with Module 9
 * commentary). Gemini is primary, Groq / OpenRouter secondary, with a
 * deterministic template fallback for answers. No API key is ever logged or
 * sent to the client; keys are read only from environment variables.
 *
 * For chat moderation there is deliberately NO permissive default: if no
 * provider answers with an explicit, parseable decision, `moderateChat`
 * reports `available: false` and the route falls back to the local rules
 * (FAIL-CLOSED). Suspicious content is never silently allowed.
 */

const { generate, configured } = require('../ai/providers.js');

const REQUEST_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 8000;

function buildPrompt(question, match) {
  const context = match
    ? `Match ${match.matchId}: ${match.team1Name} vs ${match.team2Name}. ` +
      `Innings ${match.innings}, ${match.runs}/${match.wickets} after ${match.overs} overs ` +
      `(cycle ${match.cycle}, latest ball seq ${match.latestSeq}). ` +
      `Run rate ${match.runRate}${match.target ? `, target ${match.target}` : ''}.`
    : 'No live match data is available yet.';

  return `${context}\n\nFan question: ${question}\n\n` +
    `Answer in one or two short, friendly sentences. Use only the facts above. ` +
    `Do not invent scores, players or events. If you cannot answer from the ` +
    `context, say you only have live score data.`;
}

function buildModerationPrompt(text) {
  return `You are the moderator for a live cricket match chat. Inspect the fan ` +
    `message below. Reject abuse, hate/slurs, harassment, spam, repeated ` +
    `characters and links. Allow normal cricket chatter and questions.\n\n` +
    `Message: ${JSON.stringify(text)}\n\n` +
    `Return ONLY minified JSON, no markdown:\n` +
    `{"allowed":true,"reason":""} or {"allowed":false,"reason":"short user-facing reason"}`;
}

/**
 * Ask the configured providers in order and return the first usable text.
 * Shared by answers and moderation so both use the same failover chain.
 * @returns {Promise<{text: string|null, provider: string|null}>}
 */
async function providerText(prompt) {
  const { text, provider } = await generate(prompt, {
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxTokens: 180,
    temperature: 0.4,
  });
  return { text, provider };
}

function templateAnswer(question, match) {
  const q = String(question).trim().replace(/[?.!]+$/, '');
  if (!match) {
    return `I only have live score data right now, so I can't answer "${q}" yet. ` +
      `Once the simulator starts, ask me about the score or run rate. (template fallback)`;
  }
  return `${match.team1Name} are ${match.runs}/${match.wickets} after ${match.overs} overs ` +
    `against ${match.team2Name} (run rate ${match.runRate}). ` +
    `I only have live score data, so I can't say more about "${q}" right now. (template fallback)`;
}

/**
 * Module 6 answer engine.
 * @returns {Promise<{answer: string, provider: string}>}
 */
async function askAI(question, match) {
  const { text, provider } = await providerText(buildPrompt(question, match));
  if (text) return { answer: text, provider };
  return { answer: templateAnswer(question, match), provider: 'template' };
}

/** Tolerate ```json fences or prose around the JSON object. */
function parseModerationJson(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed.allowed !== 'boolean') return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function safeReason(reason, allowed) {
  if (allowed) return null;
  if (typeof reason !== 'string' || !reason.trim()) {
    return 'This message was flagged by the moderator. Please keep chat respectful.';
  }
  return reason.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/**
 * Module 8 chat moderation.
 *
 * @returns {Promise<{available: boolean, allowed: boolean|null, reason: string|null, provider: string|null}>}
 *   available=false means "no trustworthy LLM decision" -> local rules decide.
 */
async function moderateChat(text) {
  const { text: raw, provider } = await providerText(buildModerationPrompt(text));
  const parsed = parseModerationJson(raw);
  if (!parsed) {
    return { available: false, allowed: null, reason: null, provider: null };
  }
  return {
    available: true,
    allowed: parsed.allowed,
    reason: safeReason(parsed.reason, parsed.allowed),
    provider,
  };
}

module.exports = {
  askAI,
  moderateChat,
  buildPrompt,
  buildModerationPrompt,
  parseModerationJson,
  templateAnswer,
  configured,
};
