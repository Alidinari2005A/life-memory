import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Isolate this suite's store and force the offline lexical default before
// importing modules that read env at load time.
const dir = await mkdtemp(join(tmpdir(), 'lm-keyword-search-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-keyword-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;
process.env.DATABASE_URL = '';

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');
const { keywordTerms, scoreKeyword } = await import(
  '../src/services/keyword-search.service.js'
);
const { searchMemories } = await import('../src/services/search.service.js');
const { searchQuerySchema } = await import('@life-memory/shared');

const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function makeUser(label) {
  const timestamp = new Date().toISOString();
  return db.createUser({
    id: randomUUID(),
    email: `${label}-${randomUUID().slice(0, 8)}@example.com`,
    passwordHash: 'test-hash',
    displayName: label,
    emailVerified: true,
    tokenVersion: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

async function addMemory(user, fields = {}) {
  const timestamp = new Date().toISOString();
  return db.createMemory({
    id: randomUUID(),
    userId: user.id,
    title: fields.title ?? 'Untitled',
    description: fields.description ?? '',
    date: fields.date ?? null,
    location: fields.location ?? null,
    categoryId: fields.categoryId ?? null,
    tagIds: fields.tagIds ?? [],
    isFavorite: fields.isFavorite ?? false,
    createdAt: fields.createdAt ?? timestamp,
    updatedAt: timestamp,
  });
}

test('scoreKeyword matches every term in title/description, ignoring accents and case', () => {
  assert.deepEqual(keywordTerms('  Café,  Lisboa! '), ['cafe', 'lisboa']);
  assert.deepEqual(keywordTerms('   !!! '), []);

  const memory = {
    title: 'Café in Lisboa',
    description: 'Morning coffee by the river',
    location: 'Porto',
    date: '2024-07-14T00:00:00.000Z',
  };

  assert.equal(scoreKeyword('cafe lisboa', memory), 1);
  assert.equal(scoreKeyword('morning RIVER', memory), 0.6);
  assert.equal(scoreKeyword('cafe coffee', memory), 0.8);
  assert.equal(scoreKeyword('cafe missing', memory), 0);
  assert.equal(scoreKeyword('', memory), 0);
  // Only title and description are searchable.
  assert.equal(scoreKeyword('Porto', memory), 0);
  assert.equal(scoreKeyword('2024', memory), 0);
});

test('keyword mode searches only the owner title/description and combines filters', async () => {
  const alice = await makeUser('keyword-alice');
  const bob = await makeUser('keyword-bob');
  const travel = await db.createCategory({
    id: randomUUID(),
    userId: alice.id,
    name: 'Travel',
    color: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const family = await db.createTag({
    id: randomUUID(),
    userId: alice.id,
    name: 'Family',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const cafe = await addMemory(alice, {
    title: 'Café in Lisboa',
    description: 'Warm pastel de nata',
    date: '2024-07-14T00:00:00.000Z',
    location: 'Lisboa',
    categoryId: travel.id,
    tagIds: [family.id],
  });
  const note = await addMemory(alice, {
    title: 'A quiet note',
    description: 'Mentioned cafe in passing',
    date: '2024-08-02T00:00:00.000Z',
  });
  const locationOnly = await addMemory(alice, {
    title: 'River walk',
    description: 'A lovely afternoon',
    location: 'Café district',
  });
  await addMemory(bob, { title: 'Private café memory', description: 'Bob only' });

  const hits = await searchMemories(alice, { q: 'cafe', mode: 'keyword' });
  assert.equal(hits.total, 2);
  assert.deepEqual(
    hits.results.map((hit) => hit.id),
    [cafe.id, note.id],
  );
  assert.equal(hits.results[0].source, 'keyword');
  assert.equal(hits.results[0].score, 1);
  assert.equal(hits.results[1].score, 0.6);
  assert.equal(hits.mode, 'keyword');
  assert.equal(JSON.stringify(hits).includes('Private café memory'), false);
  assert.equal(hits.results.some((hit) => hit.id === locationOnly.id), false);

  const filtered = await searchMemories(alice, {
    q: 'cafe',
    mode: 'keyword',
    categoryId: travel.id,
    tagIds: [family.id],
    dateFrom: '2024-07-01',
    dateTo: '2024-07-31',
  });
  assert.deepEqual(filtered.results.map((hit) => hit.id), [cafe.id]);

  const browse = await searchMemories(alice, { mode: 'keyword' });
  assert.equal(browse.total, 3);
  assert.equal(browse.results.every((hit) => hit.score === null && hit.source === null), true);
});

test('searchQuerySchema accepts keyword mode and HTTP rejects unknown modes', async () => {
  assert.equal(searchQuerySchema.parse({ mode: 'keyword', q: 'Lisbon' }).mode, 'keyword');

  const alice = await makeUser('keyword-http');
  await addMemory(alice, { title: 'Lisbon trip', description: 'River walk' });
  const headers = { Authorization: `Bearer ${signAccessToken(alice)}` };

  const badMode = await fetch(`${base}/search?mode=unknown&q=Lisbon`, { headers });
  assert.equal(badMode.status, 400);

  const ok = await fetch(`${base}/search?mode=keyword&q=lisbon+river`, { headers });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.mode, 'keyword');
  assert.equal(body.total, 1);
  assert.equal(body.results[0].source, 'keyword');
  assert.equal(body.results[0].score, 0.8);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
