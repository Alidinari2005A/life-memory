# Performance testing (LM-283)

Reproducible baseline for pagination, search response times and private media delivery, plus a
SQL benchmark for PostgreSQL/pgvector query plans.

## API benchmark (JSON store)

```bash
npm install
npm run bench -w @life-memory/backend
```

`backend/scripts/performance-benchmark.mjs` seeds a temporary store with **5,000 memories**,
**5 categories**, **10 tags** and **500 media files** (4 KiB each, ~2 MiB on disk), boots the real
Express app on an ephemeral port and measures 20 authenticated HTTP requests per endpoint after one
warm-up. It fails if any p95 exceeds 1500 ms.

Measured on this machine (Node 24, Windows, 2026-12-29):

| Endpoint / scenario | p50 | p95 | max |
| --- | ---: | ---: | ---: |
| `GET /api/memories?page=1&limit=20` | 4.42 ms | 8.80 ms | 8.80 ms |
| `GET /api/memories?page=250&limit=20` (deep pagination) | 3.60 ms | 7.57 ms | 7.57 ms |
| `GET /api/search?mode=keyword&q=Lisbon+beach` | 8.95 ms | 17.21 ms | 17.21 ms |
| `GET /api/search?mode=lexical&q=Lisbon+beach` | 33.82 ms | 36.23 ms | 36.23 ms |
| `GET /api/search?mode=lexical` + date/category/tag filters | 3.35 ms | 3.69 ms | 3.69 ms |
| `GET /api/search?mediaType=image` | 3.73 ms | 4.76 ms | 4.76 ms |
| `GET /api/memories/:id/media` (list) | 1.36 ms | 1.74 ms | 1.74 ms |
| `GET /api/memories/:id/media/:mediaId/file` (4 KiB stream) | 2.48 ms | 2.77 ms | 2.77 ms |

Observations:

- Timing is dominated by `scoreLexical` tokenization over all candidate memories; the 5k row
  lexical query is the slowest endpoint at ~36 ms p95, well inside the 1500 ms budget.
- Pagination cost does not grow with page depth (`page=250` is as fast as `page=1`) because the
  store already loads and sorts the user's rows in one read.
- Media streaming reads the file directly by its generated storage path after an owner-scoped
  metadata lookup; serving a 4 KiB file adds under 3 ms p95.

### Optimization applied

`searchMemories` used to call `db.listMediaByMemory(memory.id, user.id)` once per candidate memory
when `mediaType` was set (N+1 scans of `mediaFiles`). It now calls a single owner-scoped
`db.listMediaByUser(user.id)` and groups the rows in memory. With 5,000 memories and 500 media
rows the filtered search completes in 4.76 ms p95.

## PostgreSQL + pgvector query plans

When a PostgreSQL database with `pgvector` is available (migrations applied), run:

```bash
psql "$DATABASE_URL" -v user_id=<uuid> -f backend/scripts/pgvector-benchmark.sql
```

The script runs `EXPLAIN (ANALYZE, BUFFERS)` on:

1. The HNSW cosine-similarity query used by `createPgvectorRetriever` (semantic search, LM-258).
2. The timeline pagination query on `(user_id, memory_date)`.
3. The media-type join on `media_files(memory_id)`.
4. An index inventory for `memories`, `memory_embeddings`, `media_files` and `memory_tag`.

**Local limitation:** `backend/.env` points `DATABASE_URL` at `localhost:5432`, and no PostgreSQL
server was running on the author's machine when these timings were recorded, so live pgvector index
timings could not be recorded there. The schema defines `memory_embeddings_embedding_hnsw_idx`
(HNSW/cosine) and `memories_user_id_memory_date_idx`; run the SQL script against the deployed
database to capture actual plan nodes and execution times.
If the semantic query falls back to a sequential scan, confirm the HNSW index still exists after
migrations and that `ORDER BY e.embedding <=> <vector>` uses the same distance operator the index
was built with.
