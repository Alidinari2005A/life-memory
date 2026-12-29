-- LM-283: pgvector index, timeline pagination and media query benchmarks.
--
-- Run against a database with the migrations applied and pgvector installed:
--   psql "$DATABASE_URL" -v user_id=<uuid> -f backend/scripts/pgvector-benchmark.sql
-- If user_id is omitted, the oldest account in the database is used.
--
-- Expected plans:
--   * memory_embeddings_embedding_hnsw_idx for the cosine similarity query
--   * memories_user_id_memory_date_idx for the timeline query
--   * media_files_memory_id_idx for the media join

\if :{?user_id}
\else
  \set user_id ''
\endif

SELECT current_setting('server_version') AS postgres_version,
       extname AS extension
FROM pg_extension
WHERE extname IN ('vector', 'citext');

SELECT count(*) AS users,
       (SELECT count(*) FROM memories) AS memories,
       (SELECT count(*) FROM memory_embeddings) AS embeddings,
       (SELECT count(*) FROM media_files) AS media_files
FROM users;

\echo '\n--- 1. pgvector HNSW cosine similarity (semantic search, LM-258) ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT m.id AS "memoryId",
       1 - (e.embedding <=> (SELECT array_fill(0.01::real, ARRAY[1536])::vector)) AS score
FROM memory_embeddings AS e
JOIN memories AS m ON m.id = e.memory_id
WHERE m.user_id = COALESCE(NULLIF(:'user_id', '')::uuid, (SELECT id FROM users ORDER BY created_at LIMIT 1))
ORDER BY e.embedding <=> (SELECT array_fill(0.01::real, ARRAY[1536])::vector)
LIMIT 50;

\echo '\n--- 2. Timeline pagination (user_id + memory_date composite index) ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT m.id, m.title, m.memory_date, m.category_id
FROM memories AS m
WHERE m.user_id = COALESCE(NULLIF(:'user_id', '')::uuid, (SELECT id FROM users ORDER BY created_at LIMIT 1))
  AND m.memory_date IS NOT NULL
ORDER BY m.memory_date DESC, m.created_at DESC
LIMIT 20 OFFSET 0;

\echo '\n--- 3. Media type join (media_files_memory_id_idx) ---'
EXPLAIN (ANALYZE, BUFFERS)
SELECT m.id, f.mime_type
FROM memories AS m
JOIN media_files AS f ON f.memory_id = m.id
WHERE m.user_id = COALESCE(NULLIF(:'user_id', '')::uuid, (SELECT id FROM users ORDER BY created_at LIMIT 1))
  AND f.mime_type LIKE 'image/%'
LIMIT 20;

\echo '\n--- 4. Index inventory ---'
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE tablename IN ('memories', 'memory_embeddings', 'media_files', 'memory_tag')
ORDER BY tablename, indexname;
