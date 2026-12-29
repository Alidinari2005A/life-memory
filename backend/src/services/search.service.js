import { sanitizeSingleLineText } from '@life-memory/shared';
import { env } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { db } from '../db/store.js';
import { HttpError } from '../lib/http-error.js';
import { getAiProvider } from './ai-provider.service.js';
import { scoreKeyword } from './keyword-search.service.js';
import { createPgvectorRetriever, scoreLexical } from './memory-retrieval.service.js';
import { parseQuestionIntent, scoreDateMatch } from './query-intent.service.js';

/**
 * Memory search for the Explore screen (LM-256, LM-257, LM-258).
 *
 * Always owner-scoped: candidates come from db.listMemoriesByUser() re-filtered
 * by userId, and semantic candidates are intersected with that same set. Only
 * the question text is sent to the embedding provider; memory rows stay local.
 */

const MAX_SEMANTIC_CANDIDATES = 50;
const MEDIA_MIME_PREFIX = Object.freeze({
  image: 'image/',
  video: 'video/',
  audio: 'audio/',
});

function roundScore(score) {
  return Math.round(score * 100) / 100;
}

function memoryDay(memory) {
  return typeof memory?.date === 'string' && memory.date ? memory.date.slice(0, 10) : null;
}

/** Match a memory's saved media rows by broad MIME group, or text-only memories. */
function matchesMediaType(files, mediaType) {
  const media = Array.isArray(files) ? files : [];
  if (mediaType === 'none') return media.length === 0;
  const prefix = MEDIA_MIME_PREFIX[mediaType];
  if (!prefix) return true;
  return media.some((file) =>
    String(file?.mimeType ?? '')
      .trim()
      .toLowerCase()
      .startsWith(prefix),
  );
}

async function ownedLabelText(user, memories) {
  const categories = await db.listCategoriesByUser(user.id);
  const tags = await db.listTagsByUser(user.id);
  const categoryNames = new Map(
    categories.filter((c) => c && c.userId === user.id).map((c) => [c.id, c.name]),
  );
  const tagNames = new Map(
    tags.filter((t) => t && t.userId === user.id).map((t) => [t.id, t.name]),
  );
  return new Map(
    memories.map((memory) => [
      memory.id,
      [
        categoryNames.get(memory.categoryId) ?? '',
        ...(Array.isArray(memory.tagIds) ? memory.tagIds : []).map((id) => tagNames.get(id) ?? ''),
      ]
        .filter(Boolean)
        .join(' '),
    ]),
  );
}

function compareNewest(a, b) {
  const da = memoryDay(a.memory);
  const dbDay = memoryDay(b.memory);
  if (da && dbDay && da !== dbDay) return dbDay.localeCompare(da);
  if (da && !dbDay) return -1;
  if (!da && dbDay) return 1;
  return String(b.memory.createdAt ?? '').localeCompare(String(a.memory.createdAt ?? ''));
}

function compareOldest(a, b) {
  const da = memoryDay(a.memory);
  const dbDay = memoryDay(b.memory);
  if (da && dbDay && da !== dbDay) return da.localeCompare(dbDay);
  if (da && !dbDay) return -1;
  if (!da && dbDay) return 1;
  return String(a.memory.createdAt ?? '').localeCompare(String(b.memory.createdAt ?? ''));
}

function compareTitle(a, b) {
  const diff = String(a.memory.title ?? '')
    .toLowerCase()
    .localeCompare(String(b.memory.title ?? '').toLowerCase());
  if (diff !== 0) return diff;
  return String(b.memory.createdAt ?? '').localeCompare(String(a.memory.createdAt ?? ''));
}

function toResult({ memory, score, source }) {
  return {
    id: memory.id,
    userId: memory.userId,
    title: memory.title,
    description: memory.description,
    date: memory.date,
    location: memory.location,
    categoryId: memory.categoryId,
    tagIds: memory.tagIds,
    isFavorite: memory.isFavorite,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: typeof score === 'number' ? roundScore(score) : null,
    source: source ?? null,
  };
}

export async function searchMemories(user, options = {}) {
  if (!user?.id || typeof user.id !== 'string' || !user.id.trim()) {
    throw new HttpError(401, 'Authentication required');
  }

  const q = typeof options.q === 'string' ? sanitizeSingleLineText(options.q).trim() : '';
  const mode = options.mode ?? env.AI_RETRIEVAL_MODE;
  const sort = options.sort ?? 'relevance';
  const page = options.page ?? 1;
  const limit = options.limit ?? 10;

  // LM-257: parse owner-scoped dates, category/tag names and keywords from a
  // natural-language question. The parser never reads another account's labels.
  const intent =
    mode === 'natural' && q ? await parseQuestionIntent(user, q, { now: options.now }) : null;
  const effectiveCategoryId = options.categoryId ?? intent?.filters.categoryId ?? null;
  const explicitTagIds = Array.isArray(options.tagIds) ? options.tagIds : [];
  const effectiveTagIds = explicitTagIds.length ? explicitTagIds : (intent?.filters.tagIds ?? []);
  const tagFilters = [...new Set(Array.isArray(effectiveTagIds) ? effectiveTagIds : [])];

  const empty = { results: [], total: 0, page, limit, query: q, mode, sort };

  let memories = (await db.listMemoriesByUser(user.id)).filter(
    (memory) => memory && memory.userId === user.id,
  );

  if (effectiveCategoryId) {
    const category = await db.findCategoryForUser(effectiveCategoryId, user.id);
    if (!category || category.userId !== user.id) return empty;
    memories = memories.filter((memory) => memory.categoryId === effectiveCategoryId);
  }

  if (tagFilters.length) {
    for (const tagId of tagFilters) {
      const tag = await db.findTagForUser(tagId, user.id);
      if (!tag || tag.userId !== user.id) return empty;
    }
    memories = memories.filter(
      (memory) =>
        Array.isArray(memory.tagIds) && tagFilters.every((tagId) => memory.tagIds.includes(tagId)),
    );
  }

  if (options.dateFrom || options.dateTo) {
    memories = memories.filter((memory) => {
      const day = memoryDay(memory);
      if (!day) return false;
      if (options.dateFrom && day < options.dateFrom) return false;
      if (options.dateTo && day > options.dateTo) return false;
      return true;
    });
  } else if (intent?.dates?.length) {
    memories = memories.filter((memory) => scoreDateMatch(memory, intent.dates) > 0);
  }

  if (options.mediaType) {
    const mediaByMemory = new Map(
      await Promise.all(
        memories.map(async (memory) => [
          memory.id,
          await db.listMediaByMemory(memory.id, user.id),
        ]),
      ),
    );
    memories = memories.filter((memory) =>
      matchesMediaType(mediaByMemory.get(memory.id), options.mediaType),
    );
  }

  let hits;
  if (!q) {
    hits = memories.map((memory) => ({ memory, score: null, source: null }));
  } else if (mode === 'keyword') {
    // LM-255: literal title/description matching, never via labels or metadata.
    hits = memories
      .map((memory) => ({
        memory,
        score: scoreKeyword(q, memory),
        source: 'keyword',
      }))
      .filter((hit) => hit.score > 0);
  } else if (intent) {
    // Natural-language mode ranks by the extracted keywords plus a date boost;
    // category/tag/date filters were already applied to the candidate set.
    const keywords = intent.keywords.join(' ');
    const labels = await ownedLabelText(user, memories);
    hits = memories
      .map((memory) => {
        const keywordScore = keywords
          ? scoreLexical(keywords, memory, labels.get(memory.id))
          : 1;
        const score = Math.min(1, keywordScore + scoreDateMatch(memory, intent.dates) * 0.5);
        return { memory, score, source: 'natural' };
      })
      .filter((hit) => Number.isFinite(hit.score) && hit.score >= env.AI_RETRIEVAL_MIN_SIMILARITY);
  } else if (mode === 'semantic') {
    const prisma = options.retriever ? null : getPrisma();
    const retriever = options.retriever ?? (prisma ? createPgvectorRetriever(prisma) : null);
    const provider = options.provider ?? getAiProvider();
    if (
      !retriever ||
      typeof retriever.findCandidates !== 'function' ||
      typeof provider?.embed !== 'function' ||
      provider.name === 'local-extractive'
    ) {
      throw new HttpError(503, 'Semantic search is not configured', {
        code: 'AI_RETRIEVAL_UNAVAILABLE',
      });
    }

    const embedding = await provider.embed(q);
    const candidates = await retriever.findCandidates({
      userId: user.id,
      embedding,
      topK: MAX_SEMANTIC_CANDIDATES,
    });
    const byId = new Map(memories.map((memory) => [memory.id, memory]));
    hits = (Array.isArray(candidates) ? candidates : [])
      .filter((candidate) => candidate && byId.has(candidate.memoryId))
      .map((candidate) => ({
        memory: byId.get(candidate.memoryId),
        score: candidate.score,
        source: 'semantic',
      }))
      .filter(
        (hit) =>
          Number.isFinite(hit.score) && hit.score >= env.AI_RETRIEVAL_MIN_SIMILARITY,
      );
  } else {
    const labels = await ownedLabelText(user, memories);
    hits = memories
      .map((memory) => ({
        memory,
        score: scoreLexical(q, memory, labels.get(memory.id)),
        source: 'lexical',
      }))
      .filter(
        (hit) =>
          Number.isFinite(hit.score) && hit.score >= env.AI_RETRIEVAL_MIN_SIMILARITY,
      );
  }

  hits.sort((a, b) => {
    let result;
    if (sort === 'newest') result = compareNewest(a, b);
    else if (sort === 'oldest') result = compareOldest(a, b);
    else if (sort === 'title') result = compareTitle(a, b);
    else if (q) result = (b.score ?? -Infinity) - (a.score ?? -Infinity);
    else result = compareNewest(a, b);
    return result !== 0 ? result : String(a.memory.id).localeCompare(String(b.memory.id));
  });

  const total = hits.length;
  const start = (page - 1) * limit;
  const response = {
    results: hits.slice(start, start + limit).map(toResult),
    total,
    page,
    limit,
    query: q,
    mode,
    sort,
  };
  if (intent) response.intent = intent;
  return response;
}
