import { env } from '../config/env.js';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { buildAiContext } from './ai-privacy.service.js';
import { getAiProvider } from './ai-provider.service.js';

/**
 * Semantic memory retrieval (LM-264).
 *
 * The candidate set is ALWAYS the signed-in user's memories passed through
 * buildAiContext(), so a forgotten filter cannot leak another account's rows.
 * With stored embeddings (LM-262) and semantic mode, ranking is a pgvector
 * cosine query scoped by user_id. Until then, deterministic term-overlap
 * scoring keeps the assistant useful without writing or faking embeddings.
 * This module only reads memory_embeddings; generation/backfill is LM-262.
 */

const STOPWORDS = new Set([
  'a', 'an', 'and', 'at', 'about', 'did', 'do', 'does', 'for', 'from', 'how',
  'i', 'in', 'into', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'that',
  'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'who', 'with',
  'you', 'your',
]);

const MAX_CANDIDATES = 50;

function tokens(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token && !STOPWORDS.has(token));
}

/** Deterministic 0..1 overlap score; title matches count more than body matches. */
export function scoreLexical(question, memory) {
  const terms = new Set(tokens(question));
  if (terms.size === 0) return 0;

  const title = new Set(tokens(memory.title));
  const body = new Set(tokens([memory.description, memory.date, memory.location].join(' ')));
  let weight = 0;
  for (const term of terms) {
    if (title.has(term)) weight += 1;
    else if (body.has(term)) weight += 0.6;
  }
  return Math.min(1, weight / terms.size);
}

/**
 * pgvector ranking adapter. Prisma is injected so the query can be exercised
 * with a fake client in tests and swapped in when the data layer moves to
 * PostgreSQL. It never writes embeddings (LM-262 owns that).
 */
export function createPgvectorRetriever(prisma) {
  return {
    async findCandidates({ userId, embedding, topK }) {
      const vector = `[${embedding.join(',')}]`;
      const rows = await prisma.$queryRaw`
        SELECT m.id AS "memoryId", 1 - (e.embedding <=> ${vector}::vector) AS score
        FROM memory_embeddings AS e
        JOIN memories AS m ON m.id = e.memory_id
        WHERE m.user_id = ${userId}::uuid
        ORDER BY e.embedding <=> ${vector}::vector
        LIMIT ${topK}
      `;
      return rows.map((row) => ({ memoryId: row.memoryId, score: Number(row.score) }));
    },
  };
}

/** Score the user's memories against a question and return ranked, minimized hits. */
export async function retrieveMemoriesForQuestion(user, question, options = {}) {
  if (!user?.id) {
    throw new HttpError(401, 'Authentication required');
  }
  if (typeof question !== 'string' || !question.trim()) {
    throw new HttpError(400, 'A question is required');
  }

  const topK = options.topK ?? env.AI_RETRIEVAL_TOP_K;
  const minSimilarity = options.minSimilarity ?? env.AI_RETRIEVAL_MIN_SIMILARITY;
  const mode = options.mode ?? env.AI_RETRIEVAL_MODE;
  const provider = options.provider ?? getAiProvider();

  // Ownership filter + field minimization happen before any scoring.
  const memories = buildAiContext(user, await db.listMemoriesByUser(user.id), {
    limit: MAX_CANDIDATES,
  });

  let scored;
  if (mode === 'semantic') {
    if (!options.retriever) {
      throw new HttpError(503, 'Semantic retrieval is not configured', {
        code: 'AI_RETRIEVAL_UNAVAILABLE',
      });
    }
    const embedding = await provider.embed(question);
    const candidates = await options.retriever.findCandidates({ userId: user.id, embedding, topK });
    const byId = new Map(memories.map((memory) => [memory.id, memory]));
    scored = candidates
      .filter((candidate) => byId.has(candidate.memoryId))
      .map((candidate) => ({
        memory: byId.get(candidate.memoryId),
        score: candidate.score,
        source: 'semantic',
      }));
  } else {
    scored = memories.map((memory) => ({
      memory,
      score: scoreLexical(question, memory),
      source: 'lexical',
    }));
  }

  return scored
    .filter((hit) => Number.isFinite(hit.score) && hit.score >= minSimilarity)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
