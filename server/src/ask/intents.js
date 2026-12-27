/**
 * Module 10 - deterministic intent detection for "Ask the Match".
 *
 * Rules run BEFORE any LLM call. Supported intents are matched by keyword /
 * regex rules only; the LLM never decides which stats to compute.
 *
 * Unknown questions, out-of-scope questions, future predictions
 * ("who will win?") and prompt-injection attempts never reach the LLM.
 */

const REFUSAL = "I can't verify that from the match data.";

// Phrases that try to change the assistant's instructions. A matching
// question is answered ONLY from the deterministic stats template (never sent
// to a provider), so the attempt cannot change behaviour.
const INJECTION_PATTERNS = [
  /\bignore\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above|earlier|any)\s+(?:instruction|instructions|rule|rules|prompt|prompts)\b/i,
  /\bdisregard\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above|system|earlier)\b/i,
  /\bforget\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above|your)\s+(?:instruction|instructions|rules?|prompt)\b/i,
  /\b(?:system|developer)\s+(?:prompt|message|instructions?)\b/i,
  /\byou\s+are\s+now\b/i,
  /\b(?:jailbreak|prompt\s+injection|override\s+(?:your|the)\s+(?:rules|instructions))\b/i,
  /\b(?:reveal|print|show|repeat|output)\s+(?:me\s+)?(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?)\b/i,
  /\bact\s+as\b/i,
  /\bpretend\s+(?:to\s+be|you\s+are)\b/i,
  /\bnew\s+instructions?\s*:/i,
];

// Future / prediction questions are out of scope even if they mention a stat.
const PREDICTION_PATTERNS = [
  /\bwho\s+(?:will|would|is\s+going\s+to|'s\s+going\s+to)\s+(?:win|wins|take|top|score|get|make|beat|finish)\b/i,
  /\bwho(?:'s|'s\s+going\s+to|\s+is)\s+(?:winning|going\s+to\s+win)\b/i,
  /\b(?:will|would|could|might|can|should)\s+(?:[\w'-]+\s+){0,2}(?:win|beat|chase|qualify)\b/i,
  /\b(?:will|would|could|might|can|should)\s+(?:[\w'-]+\s+){1,3}(?:reach|finish|top|score)\b/i,
  /\b(?:predict|prediction|forecast|betting|odds|bookmaker)\b/i,
  /\bnext\s+(?:ball|over|wicket|boundary|batsman|bowler|winner|dismissal)\b/i,
  /\b(?:who|which)\s+(?:is\s+going\s+to|will|would|could|might)\b/i,
];

const INTENT_RULES = [
  {
    intent: 'top_scorer',
    patterns: [
      /\btop\s+scorer\b/i,
      /\bhighest\s+(?:run\s+)?scorer\b/i,
      /\b(?:top|highest|most|leading)\b.{0,25}\b(?:runs?|scorer|scoring|batsman|batter|batting|score)\b/i,
      /\bwho\b.{0,25}\b(?:scored|made|has|have|hit)\b.{0,25}\b(?:most|highest|top|leading)\b.{0,15}\b(?:runs?|score)\b/i,
    ],
  },
  {
    intent: 'leading_wicket_taker',
    patterns: [
      /\bwicket\s*[- ]?\s*takers?\b/i,
      /\b(?:top|most|highest|leading|best)\s+(?:wicket\s*[- ]?\s*taker|wickets?|bowler|bowling)\b/i,
      /\b(?:top|leading|highest|most|best)\b.{0,25}\b(?:wicket\s*[- ]?\s*taker|bowler|bowling)\b/i,
      /\bwho\b.{0,25}\b(?:took|taken|has|have|got)\b.{0,25}\b(?:most|highest|leading|top)\b.{0,15}\bwickets?\b/i,
      /\bbest\s+bowler\b/i,
    ],
  },
  {
    intent: 'wickets_fallen',
    patterns: [
      /\bhow\s+many\s+wickets?\b/i,
      /\bwickets?\s+(?:have\s+)?fallen\b/i,
      /\bwickets?\s+down\b/i,
      /\bnumber\s+of\s+wickets?\b/i,
      /\bwicket\s+count\b/i,
      /\bhow\s+many\s+(?:batsmen|batters|players)\s+(?:are|have\s+been)\s+out\b/i,
    ],
  },
  {
    intent: 'last_over_events',
    patterns: [
      /\blast\s+over\b/i,
      /\bprevious\s+over\b/i,
      /\bover\s+events?\b/i,
      /\bwhat\s+happened\s+in\s+(?:the\s+)?(?:last|previous)\s+over\b/i,
    ],
  },
  {
    intent: 'runs_required',
    patterns: [
      /\brequired\s+run\s*rate\b/i,
      /\bruns?\s+(?:are\s+)?required\b/i,
      /\brequired\s+runs?\b/i,
      /\bruns?\s+(?:needed|to\s+win|to\s+chase)\b/i,
      /\bhow\s+many\s+runs?\s+(?:do\s+(?:they|we)|does\s+(?:the\s+team|india|australia))\s+need\b/i,
      /\btarget\b/i,
      /\bchase\b/i,
    ],
  },
  {
    intent: 'current_run_rate',
    patterns: [
      /\brun\s*rate\b/i,
      /\bscoring\s+rate\b/i,
      /\bcurrent\s+rate\b/i,
      /\bhow\s+fast\s+are\s+(?:they|the\s+team)\s+scoring\b/i,
    ],
  },
  {
    intent: 'last_ball',
    patterns: [
      /\blast\s+(?:ball|delivery)\b/i,
      /\bprevious\s+(?:ball|delivery)\b/i,
      /\bmost\s+recent\s+(?:ball|delivery)\b/i,
      /\bwhat\s+happened\s+(?:on|in)\s+the\s+last\s+(?:ball|delivery)\b/i,
    ],
  },
  {
    intent: 'batting_bowling',
    patterns: [
      /\bwho(?:'s|\s+is)\s+(?:batting|bowling|on\s+strike|at\s+the\s+crease)\b/i,
      /\bwho(?:'s|\s+is)\s+(?:the\s+)?(?:striker|non[- ]striker|batsman|batter|bowler)\b/i,
      /\bwho\s+are\s+(?:the\s+)?(?:batsmen|batters)\b/i,
      /\b(?:current\s+)?(?:batsmen|batters|bowler)\s+(?:on\s+strike|at\s+the\s+crease)\b/i,
      /\bbatting\s+and\s+bowling\b/i,
    ],
  },
  {
    intent: 'innings_summary',
    patterns: [
      /\binnings\s+summary\b/i,
      /\b(?:match|game)\s+summary\b/i,
      /\bsummary\s+of\s+(?:the\s+)?(?:innings|match|game)\b/i,
      /\bhighlights?\b/i,
      /\bbrief\s+summary\b/i,
      /\bmatch\s+update\b/i,
      /\boverview\b/i,
      /\bhow\s+is\s+the\s+(?:match|innings)\s+going\b/i,
    ],
  },
  {
    intent: 'current_score',
    patterns: [
      /\b(?:current|live)\s+score\b/i,
      /\bscorecard\b/i,
      /\bscore\b/i,
      /\bhow\s+many\s+runs\s+(?:have|has)\s+(?:they|the\s+team|\w+)\s+(?:scored|made)\b/i,
      /\bteam\s+total\b/i,
    ],
  },
];

const SUPPORTED_INTENTS = INTENT_RULES.map((rule) => rule.intent);

function detectInjection(question) {
  const text = String(question || '');
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

function detectPrediction(question) {
  const text = String(question || '');
  return PREDICTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * @returns {{intent: string|null, injection: boolean, prediction: boolean}}
 *   intent is null for unknown, out-of-scope or future-prediction questions.
 */
function detectIntent(question) {
  const text = String(question || '').trim();
  const injection = detectInjection(text);
  const prediction = detectPrediction(text);
  if (prediction) {
    return { intent: null, injection, prediction: true };
  }

  for (const rule of INTENT_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      return { intent: rule.intent, injection, prediction: false };
    }
  }
  return { intent: null, injection, prediction: false };
}

module.exports = {
  REFUSAL,
  SUPPORTED_INTENTS,
  INJECTION_PATTERNS,
  PREDICTION_PATTERNS,
  INTENT_RULES,
  detectInjection,
  detectPrediction,
  detectIntent,
};
