const DEFAULT_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 8000;
const DEFAULT_MAX_TOKENS = 180;
const DEFAULT_TEMPERATURE = 0.4;

const ENV_KEYS = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

function configured(name) {
  const value = process.env[name];
  if (!value) return false;
  // .env.example ships obvious placeholders - treat them as unconfigured.
  if (/^your[-_]/i.test(value) || /^(changeme|replace[-_]?me)$/i.test(value)) return false;
  return value.length > 12;
}

function providerOrder(order) {
  const source = order || process.env.AI_PROVIDER_ORDER || 'gemini,groq,openrouter';
  return String(source)
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => ENV_KEYS[part]);
}

async function postJson(url, body, headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 1));
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function generateGemini(prompt, options = {}) {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: Number(options.maxTokens) || DEFAULT_MAX_TOKENS,
        temperature: Number.isFinite(options.temperature) ? options.temperature : DEFAULT_TEMPERATURE,
      },
    },
    {},
    options.timeoutMs
  );
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || '')
    .join('')
    .trim();
  if (!text) throw new Error('Empty Gemini response');
  return text;
}

async function generateOpenAiCompatible({ url, key, model, prompt, options = {}, extraHeaders = {} }) {
  const data = await postJson(
    url,
    {
      model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: Number(options.maxTokens) || DEFAULT_MAX_TOKENS,
      temperature: Number.isFinite(options.temperature) ? options.temperature : DEFAULT_TEMPERATURE,
    },
    { Authorization: `Bearer ${key}`, ...extraHeaders },
    options.timeoutMs
  );
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Empty response');
  return text;
}

async function generateGroq(prompt, options = {}) {
  return generateOpenAiCompatible({
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    prompt,
    options,
  });
}

async function generateOpenRouter(prompt, options = {}) {
  return generateOpenAiCompatible({
    url: 'https://openrouter.ai/api/v1/chat/completions',
    key: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    prompt,
    options,
    extraHeaders: {
      'HTTP-Referer': process.env.APP_URL || 'http://localhost:5173',
      'X-Title': 'Krikbuzz Live',
    },
  });
}

const adapters = {
  gemini: generateGemini,
  groq: generateGroq,
  openrouter: generateOpenRouter,
};

/**
 * Try each configured provider in order.
 * @returns {Promise<{text: string|null, provider: string|null, errors: string[]}>}
 */
async function generate(prompt, options = {}) {
  const order = providerOrder(options.order);
  const errors = [];

  for (const name of order) {
    if (!configured(ENV_KEYS[name])) continue;
    try {
      const text = await adapters[name](prompt, options);
      if (!text || !String(text).trim()) throw new Error('Empty response');
      return { text: String(text).trim(), provider: name, errors };
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
      console.warn(`AI provider ${name} unavailable: ${err.message}`);
    }
  }

  return { text: null, provider: null, errors };
}

module.exports = {
  generate,
  adapters,
  configured,
  providerOrder,
  postJson,
};
