# Search (LM-255, LM-256, LM-257, LM-258, LM-259)

LM-255 adds title/description keyword search (`mode=keyword`). LM-256 adds date, category, tag and
media-type filtering. LM-257 adds natural-language search (`mode=natural`). LM-258 adds the backend
`/api/search` endpoint (pgvector semantic search plus deterministic lexical fallback). LM-259 adds
the `/explore` screen that drives it with filters, sorting and pagination.

## Contract

`GET /api/search` requires a Bearer access token. Query params are validated by
`searchQuerySchema` (`shared/src/schemas/search.js`):

- `q` — trimmed string, max 2000 chars, default `''`. Empty query browses memories with no ranking
  (`score: null`, `source: null`).
- `mode` — optional `natural`, `keyword`, `lexical` or `semantic`; defaults to `AI_RETRIEVAL_MODE`.
- `categoryId` — owned category UUID. A missing or foreign category yields an empty result set.
- `tagIds` — comma-separated UUID string (max 20, de-duplicated). Every tag must be owned and the
  memory must carry all of them; a foreign tag yields an empty result set.
- `dateFrom` / `dateTo` — inclusive `YYYY-MM-DD` on the memory's UTC day (`date.slice(0, 10)`).
  Undated memories are excluded whenever a date filter is set. `dateTo` cannot precede `dateFrom`.
- `mediaType` — optional `image`, `video`, `audio` (matches attached media MIME group) or `none`
  (memories with no media). Memories without media metadata are treated as text-only.
- `sort` — `relevance` (default), `newest`, `oldest`, `title`. Relevance with an empty query falls
  back to newest. Ties break deterministically by memory id.
- `page` (min 1, default 1) and `limit` (1..50, default 10).

Response:

```json
{
  "results": [
    {
      "id": "…", "userId": "…", "title": "…", "description": "…", "date": "…",
      "location": "…", "categoryId": "…", "tagIds": [], "isFavorite": false,
      "createdAt": "…", "updatedAt": "…",
      "score": 0.91, "source": "lexical"
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 10,
  "query": "Lisbon",
  "mode": "lexical",
  "sort": "relevance"
}
```

`total` is the number of scored hits before pagination. In `natural` mode the response also carries
`intent` (`{ question, dates, categories, tags, keywords, filters }`) so clients can show what was
understood. Extracted labels come only from the signed-in user's own rows.

## Modes

- **natural** (LM-257) — `parseQuestionIntent` from `query-intent.service.js` extracts owner-scoped
  dates (explicit and relative, e.g. `July 2024`, `last summer`), category/tag names and remaining
  keywords from a question. Explicit `categoryId`, `tagIds`, `dateFrom`/`dateTo` query params take
  precedence over the parsed intent. Extracted dates and labels filter the candidate set; keywords
  are ranked with `scoreLexical` plus a 0.5 date-match boost, `source` is `'natural'`. Fully
  deterministic and offline; no provider call.
- **keyword** (LM-255) — `scoreKeyword` from `keyword-search.service.js` requires every query term
  to appear as a case- and accent-insensitive substring in the memory's `title` or `description`.
  Date, location, category and tag names never make a memory match; title hits rank above
  description hits. `source` is `'keyword'`.
- **lexical** — reuses `scoreLexical` from `memory-retrieval.service.js`, adding the owner's
  category/tag names to the searchable text. Hits below `AI_RETRIEVAL_MIN_SIMILARITY` are dropped;
  `source` is `'lexical'`.
- **semantic** — embeds only the question text with the configured provider and calls the pgvector
  retriever (`createPgvectorRetriever`), which scopes SQL by `m.user_id = $userId`. Candidate ids
  are intersected with the owner's filtered memories, so a bad SQL row cannot leak another
  account's memory. Hits below `AI_RETRIEVAL_MIN_SIMILARITY` are dropped; `source` is
  `'semantic'`.

Semantic mode fails closed with `503` (`code: AI_RETRIEVAL_UNAVAILABLE`) when no database/retriever
is configured, the provider lacks `embed`, or only the offline `local-extractive` provider (64-dim
hash vectors) is available. No memory rows are sent to the AI provider — only the query string is
embedded. See [ai-privacy.md](./ai-privacy.md).

## Frontend

`frontend/src/lib/search.js` exposes `buildSearchParams(pageState)`, which validates page state with
the shared `searchQuerySchema` and returns `{ status: 'valid', params }` or
`{ status: 'invalid', errors }`. `frontend/src/pages/ExplorePage.jsx` uses it to call
`GET /api/search` and renders a search-mode selector (natural language by default), category/tag/
date/media-type filters, sort options, parsed-intent hints, match badges, a semantic match label,
an empty state and Previous/Next pagination.

Media-type filtering reads the owner's saved media rows (LM-245) through `listMediaByMemory`:
`image`, `video` and `audio` match when at least one attached file has that MIME group, and `none`
matches memories with no attached media. The date, category and tag filters shipped with LM-259.
