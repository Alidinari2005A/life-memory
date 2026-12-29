import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-natural-search-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-natural-test-secret-2026';
process.env.MAIL_TRANSPORT = 'console';
process.env.DEV_MAIL_LINKS = 'false';
process.env.AI_RETRIEVAL_MODE = 'lexical';
process.env.AI_RETRIEVAL_MIN_SIMILARITY = '0.15';
delete process.env.OPENAI_API_KEY;
process.env.DATABASE_URL = '';

const { db } = await import('../src/db/store.js');
const { signAccessToken } = await import('../src/lib/tokens.js');
const { default: app } = await import('../src/app.js');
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
    location: null,
    categoryId: fields.categoryId ?? null,
    tagIds: fields.tagIds ?? [],
    isFavorite: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

async function addCategory(user, name) {
  const timestamp = new Date().toISOString();
  return db.createCategory({
    id: randomUUID(),
    userId: user.id,
    name,
    color: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

async function addTag(user, name) {
  const timestamp = new Date().toISOString();
  return db.createTag({
    id: randomUUID(),
    userId: user.id,
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

test('natural mode extracts owner dates, category/tag labels and keywords from a question', async () => {
  const alice = await makeUser('natural-alice');
  const bob = await makeUser('natural-bob');
  const travel = await addCategory(alice, 'Travel');
  const work = await addCategory(alice, 'Work');
  const family = await addTag(alice, 'Family');
  const bobTravel = await addCategory(bob, 'Travel');

  const lisbonBeach = await addMemory(alice, {
    title: 'Lisbon beach day',
    description: 'Waves and sand',
    date: '2024-07-14T00:00:00.000Z',
    categoryId: travel.id,
    tagIds: [family.id],
  });
  const portoBeach = await addMemory(alice, {
    title: 'Porto beach day',
    description: 'Surf with friends',
    date: '2024-07-20T00:00:00.000Z',
    categoryId: travel.id,
  });
  await addMemory(alice, {
    title: 'Lisbon winter walk',
    description: 'Cold river',
    date: '2024-01-10T00:00:00.000Z',
    categoryId: travel.id,
  });
  await addMemory(alice, {
    title: 'Lisbon beach memory',
    description: 'Not in the Travel category',
    date: '2024-07-15T00:00:00.000Z',
  });
  const foreign = await addMemory(bob, {
    title: 'Lisbon beach secret',
    description: 'Bob only',
    date: '2024-07-14T00:00:00.000Z',
    categoryId: bobTravel.id,
  });

  const result = await searchMemories(alice, {
    q: 'Travel memories in July 2024 Lisbon beach',
    mode: 'natural',
  });

  assert.equal(result.mode, 'natural');
  assert.equal(result.results[0].source, 'natural');
  assert.equal(result.results[0].id, lisbonBeach.id);
  assert.ok(result.intent.categories.some((category) => category.id === travel.id));
  assert.ok(result.intent.dates.some((date) => date.from === '2024-07-01' && date.to === '2024-07-31'));
  assert.ok(result.intent.keywords.includes('lisbon'));
  assert.ok(result.intent.keywords.includes('beach'));
  assert.ok(result.results.some((hit) => hit.id === portoBeach.id));
  assert.equal(JSON.stringify(result).includes(foreign.title), false);

  // Explicit filters take precedence over the parsed intent.
  const overridden = await searchMemories(alice, {
    q: 'Travel memories in July 2024 Lisbon beach',
    mode: 'natural',
    categoryId: work.id,
  });
  assert.deepEqual(overridden.results, []);
});

test('natural mode handles relative dates and date-only questions without keywords', async () => {
  const user = await makeUser('natural-dates');
  const summer = await addMemory(user, {
    title: 'Summer picnic',
    date: '2026-07-04T00:00:00.000Z',
  });
  await addMemory(user, { title: 'Spring hike', date: '2026-04-04T00:00:00.000Z' });
  const now = new Date('2026-12-29T12:00:00.000Z');

  const result = await searchMemories(user, {
    q: 'What did I do last summer?',
    mode: 'natural',
    now,
  });

  assert.deepEqual(result.results.map((hit) => hit.id), [summer.id]);
  assert.equal(result.intent.dates[0].label, 'last summer');
  assert.deepEqual(result.intent.keywords, []);
  assert.equal(result.results[0].source, 'natural');
  assert.equal(result.results[0].score, 1);
});

test('searchQuerySchema accepts natural mode and HTTP returns parsed intent', async () => {
  assert.equal(searchQuerySchema.parse({ mode: 'natural', q: 'last month' }).mode, 'natural');

  const alice = await makeUser('natural-http');
  await addMemory(alice, { title: 'Coffee in Paris', date: '2024-05-10T00:00:00.000Z' });
  const headers = { Authorization: `Bearer ${signAccessToken(alice)}` };

  const response = await fetch(
    `${base}/search?mode=natural&q=${encodeURIComponent('Show my coffee memories in May 2024')}`,
    { headers },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, 'natural');
  assert.equal(body.total, 1);
  assert.equal(body.results[0].source, 'natural');
  assert.ok(body.intent.dates.some((date) => date.from === '2024-05-01'));
  assert.ok(body.intent.keywords.includes('coffee'));
});

test('natural mode applies parsed tag filters over HTTP and explicit tagIds still override', async () => {
  const alice = await makeUser('natural-http-tags');
  const family = await addTag(alice, 'Family');
  const work = await addTag(alice, 'Work');
  const familyBeach = await addMemory(alice, {
    title: 'Beach picnic',
    description: 'With the family',
    tagIds: [family.id],
  });
  const workBeach = await addMemory(alice, {
    title: 'Beach conference',
    description: 'Work offsite',
    tagIds: [work.id],
  });
  const headers = { Authorization: `Bearer ${signAccessToken(alice)}` };

  const response = await fetch(
    `${base}/search?mode=natural&q=${encodeURIComponent('Show my beach memories with Family')}`,
    { headers },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.total, 1);
  assert.deepEqual(body.results.map((hit) => hit.id), [familyBeach.id]);
  assert.ok(body.intent.tags.some((tag) => tag.id === family.id));

  const overridden = await fetch(
    `${base}/search?mode=natural&q=${encodeURIComponent('Show my beach memories with Family')}&tagIds=${work.id}`,
    { headers },
  );
  assert.equal(overridden.status, 200);
  const overriddenBody = await overridden.json();
  assert.equal(overriddenBody.total, 1);
  assert.deepEqual(overriddenBody.results.map((hit) => hit.id), [workBeach.id]);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
