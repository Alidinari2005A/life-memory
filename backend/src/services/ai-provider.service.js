import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';

/**
 * AI provider boundary for LM-264/265.
 *
 * Every prompt is assembled by our own services from privacy-minimized memory
 * fields (see ai-privacy.service.js); a provider never reads the memory store
 * itself. With no API key configured the local provider produces deterministic
 * extractive answers, so development and tests never call a paid service.
 */

/**
 * Hard grounding rule sent as the system message on every chat completion.
 * Exported so tests can assert that no answer request omits it.
 */
export const GROUNDING_SYSTEM_PROMPT = [
  'You answer questions about the user\'s personal memories.',
  'Use only the memories supplied in the context. Never invent, guess or',
  'claim an experience that is not in the context. If the context does not',
  'contain the answer, say that you could not find it in the user\'s memories.',
  'Keep the answer short and write in the same language as the question.',
].join(' ');

const STOPWORDS = new Set([
  'a', 'an', 'and', 'at', 'about', 'did', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'into', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'that',
  'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'who', 'with',
  'you', 'your',
]);

function tokens(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token));
}

/** Render the only context a chat provider is allowed to see. */
export function buildGroundedPrompt(question, context) {
  const lines = context.map((memory, index) => {
    const detail = [memory.description, memory.date, memory.location].filter(Boolean).join(' · ');
    return `${index + 1}. ${memory.title}${detail ? ` — ${detail}` : ''}`;
  });
  return [
    'Memories (the only information you may use):',
    ...lines,
    '',
    `Question: ${question}`,
  ].join('\n');
}

/** Deterministic fallback used when no provider key is configured. */
export function createLocalAiProvider() {
  return {
    name: 'local-extractive',
    async embed(text) {
      // Stable 64-dimension hashing embedding. It is only used when a caller
      // explicitly asks for semantic mode with an injected embedding store;
      // real embeddings come from LM-262 via a configured provider.
      const vector = new Array(64).fill(0);
      for (const token of tokens(text)) {
        let hash = 0;
        for (const char of token) hash = (hash * 31 + char.codePointAt(0)) % vector.length;
        vector[hash] += 1;
      }
      const norm = Math.hypot(...vector) || 1;
      return vector.map((value) => value / norm);
    },
    async generateAnswer({ question, context }) {
      // Extractive: every sentence is copied from the supplied context, so the
      // fallback cannot fabricate an experience. `question` is accepted for
      // API symmetry and intentionally unused.
      void question;
      const lines = context.slice(0, 3).map((memory) => {
        const detail = [memory.description, memory.date, memory.location].filter(Boolean).join(' · ');
        return `- ${memory.title}${detail ? `: ${detail}` : ''}`;
      });
      return `Here is what I found in your memories:\n${lines.join('\n')}`;
    },
  };
}

/** OpenAI-compatible provider (verified against the live public API contract). */
export function createOpenAiProvider({
  apiKey = env.OPENAI_API_KEY,
  baseUrl = env.OPENAI_BASE_URL,
  embeddingModel = env.OPENAI_EMBEDDING_MODEL,
  chatModel = env.OPENAI_CHAT_MODEL,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) {
    throw new HttpError(503, 'AI provider is not configured', { code: 'AI_PROVIDER_UNAVAILABLE' });
  }

  async function call(path, body) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new HttpError(502, 'AI provider could not be reached', { code: 'AI_PROVIDER_ERROR' });
    }
    if (!response.ok) {
      throw new HttpError(502, 'AI provider rejected the request', { code: 'AI_PROVIDER_ERROR' });
    }
    return response.json();
  }

  return {
    name: 'openai',
    async embed(text) {
      const payload = await call('/embeddings', { input: text, model: embeddingModel });
      const vector = payload?.data?.[0]?.embedding;
      if (!Array.isArray(vector) || vector.length === 0) {
        throw new HttpError(502, 'AI provider returned no embedding', { code: 'AI_PROVIDER_ERROR' });
      }
      return vector;
    },
    async generateAnswer({ question, context }) {
      const payload = await call('/chat/completions', {
        model: chatModel,
        messages: [
          { role: 'system', content: GROUNDING_SYSTEM_PROMPT },
          { role: 'user', content: buildGroundedPrompt(question, context) },
        ],
        temperature: 0,
      });
      const answer = payload?.choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) {
        throw new HttpError(502, 'AI provider returned no answer', { code: 'AI_PROVIDER_ERROR' });
      }
      return answer.trim();
    },
  };
}

/** Select the configured provider; tests pass their own via service options. */
export function getAiProvider(override) {
  if (override) return override;
  return env.OPENAI_API_KEY ? createOpenAiProvider() : createLocalAiProvider();
}
