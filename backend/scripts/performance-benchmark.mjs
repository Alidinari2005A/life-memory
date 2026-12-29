import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';

/**
 * LM-283 performance benchmark for the JSON-store backed API.
 *
 * Seeds a deterministic 5,000-memory / 500-media dataset in a temporary store,
 * then measures pagination, search and private media delivery through the real
 * Express app. Run with: npm run bench -w @life-memory/backend
 */

const dir = await mkdtemp(join(tmpdir(), 'lm-perf-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.MEDIA_STORAGE_DIR = join(dir, 'media');
process.env.JWT_SECRET = 'life-memory-perf-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;
process.env.DATABASE_URL = '';

const MEMORY_COUNT = 5000;
const MEDIA_COUNT = 500;
const MEDIA_BYTES = 4096;
const SAMPLES = 20;

const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');

const userId = randomUUID();
const now = new Date().toISOString();
const categories = ['Travel', 'Work', 'Family', 'Health', 'Projects'].map((name) => ({
  id: randomUUID(),
  userId,
  name,
  color: '#3b82f6',
  createdAt: now,
  updatedAt: now,
}));
const tags = ['Summer', 'Friends', 'Photos', 'Music', 'Food', 'Books', 'Trips', 'Ideas', 'Home', 'Sport'].map(
  (name) => ({ id: randomUUID(), userId, name, createdAt: now, updatedAt: now }),
);

const memories = Array.from({ length: MEMORY_COUNT }, (_, index) => {
  const timestamp = new Date(Date.now() - index * 60000).toISOString();
  const featured = index % 17 === 0;
  return {
    id: randomUUID(),
    userId,
    title: featured
      ? `Lisbon beach trip #${index}`
      : `Ordinary day #${index}`,
    description: featured
      ? `Walked by the river and ate pastel de nata during trip #${index}`
      : `Routine notes for day #${index}`,
    date: new Date(Date.UTC(2020 + (index % 6), index % 12, (index % 28) + 1)).toISOString(),
    location: index % 10 === 0 ? 'Porto' : null,
    categoryId: categories[index % categories.length].id,
    tagIds: [tags[index % tags.length].id],
    isFavorite: index % 50 === 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
});

const mimeTypes = ['image/png', 'video/mp4', 'audio/mpeg'];
const mediaFiles = [];
const sampleBuffer = Buffer.alloc(MEDIA_BYTES, 7);
for (let index = 0; index < MEDIA_COUNT; index += 1) {
  const memory = memories[index];
  const mediaId = randomUUID();
  const mimeType = mimeTypes[index % mimeTypes.length];
  const extension = mimeType.split('/')[1] === 'mpeg' ? '.mp3' : `.${mimeType.split('/')[1]}`;
  const relativePath = `${userId}/${memory.id}/${mediaId}${extension}`;
  const absolutePath = join(dir, 'media', relativePath);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, sampleBuffer);
  mediaFiles.push({
    id: mediaId,
    userId,
    memoryId: memory.id,
    fileName: `attachment-${index}${extension}`,
    storagePath: relativePath,
    mimeType,
    sizeBytes: MEDIA_BYTES,
    createdAt: now,
  });
}

await writeFile(
  process.env.STORE_FILE,
  JSON.stringify({
    users: [
      {
        id: userId,
        email: 'perf@example.com',
        passwordHash: 'test-hash',
        displayName: 'Perf User',
        emailVerified: true,
        tokenVersion: 0,
        createdAt: now,
        updatedAt: now,
      },
    ],
    memories,
    categories,
    tags,
    mediaFiles,
    authTokens: [],
    refreshTokens: [],
    conversations: [],
    messages: [],
  }),
  'utf8',
);

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const headers = { Authorization: `Bearer ${signAccessToken({ id: userId, tokenVersion: 0 })}` };

async function timedGet(path, binary = false) {
  const start = performance.now();
  const response = await fetch(`${base}${path}`, { headers });
  const body = binary ? Buffer.from(await response.arrayBuffer()) : await response.json();
  const ms = performance.now() - start;
  assert.equal(response.status, 200, `${path} -> ${response.status}`);
  return { ms, body };
}

async function benchmark(label, path, { binary = false, check } = {}) {
  await timedGet(path, binary); // warm up
  const samples = [];
  let body;
  for (let i = 0; i < SAMPLES; i += 1) {
    const run = await timedGet(path, binary);
    samples.push(run.ms);
    body = run.body;
  }
  if (check) check(body);
  samples.sort((a, b) => a - b);
  const stats = {
    label,
    p50Ms: Math.round(samples[Math.floor(SAMPLES / 2)] * 100) / 100,
    p95Ms: Math.round(samples[Math.min(SAMPLES - 1, Math.ceil(SAMPLES * 0.95) - 1)] * 100) / 100,
    maxMs: Math.round(samples[SAMPLES - 1] * 100) / 100,
  };
  console.log('[bench]', JSON.stringify(stats));
  return stats;
}

const results = [];
results.push(
  await benchmark('pagination: first page (limit=20)', '/memories?page=1&limit=20', {
    check: (body) => {
      assert.equal(body.total, MEMORY_COUNT);
      assert.equal(body.memories.length, 20);
    },
  }),
);
results.push(
  await benchmark('pagination: deep page (page=250, limit=20)', '/memories?page=250&limit=20', {
    check: (body) => assert.equal(body.memories.length, 20),
  }),
);
results.push(
  await benchmark('search: keyword over 5k memories', '/search?mode=keyword&q=Lisbon+beach&limit=20', {
    check: (body) => assert.ok(body.total > 0),
  }),
);
results.push(
  await benchmark('search: lexical over 5k memories', '/search?mode=lexical&q=Lisbon+beach&limit=20', {
    check: (body) => assert.ok(body.total > 0),
  }),
);
results.push(
  await benchmark(
    'search: lexical with date/category/tag filters',
    `/search?mode=lexical&q=${encodeURIComponent('Lisbon beach')}&categoryId=${categories[0].id}&tagIds=${tags[0].id}&dateFrom=2024-07-01&dateTo=2024-07-31&limit=20`,
  ),
);
results.push(
  await benchmark('search: mediaType filter (single owner media read)', '/search?mediaType=image&limit=20', {
    check: (body) => assert.equal(body.total, Math.ceil(MEDIA_COUNT / 3)),
  }),
);

const mediaMemory = memories[0];
const imageFile = mediaFiles.find((file) => file.memoryId === mediaMemory.id);
results.push(
  await benchmark('media: list files for one memory', `/memories/${mediaMemory.id}/media`, {
    check: (body) => assert.equal(body.media.length, 1),
  }),
);
results.push(
  await benchmark('media: stream private file', `/memories/${mediaMemory.id}/media/${imageFile.id}/file`, {
    binary: true,
    check: (body) => assert.equal(body.length, MEDIA_BYTES),
  }),
);

const slowest = Math.max(...results.map((item) => item.p95Ms));
assert.ok(slowest < 1500, `p95 latency ${slowest}ms exceeded the 1500ms regression budget`);
console.log('[bench] summary:', JSON.stringify({ dataset: MEMORY_COUNT, media: MEDIA_COUNT, slowestP95Ms: slowest }));

await new Promise((resolve) => server.close(resolve));
await rm(dir, { recursive: true, force: true });
