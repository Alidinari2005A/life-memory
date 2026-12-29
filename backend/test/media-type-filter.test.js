import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'lm-media-filter-'));
process.env.STORE_FILE = join(dir, 'db.json');
process.env.JWT_SECRET = 'life-memory-media-filter-test-secret-2026';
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

async function attachMedia(user, memory, mimeType) {
  return db.createMediaFile({
    id: randomUUID(),
    userId: user.id,
    memoryId: memory.id,
    fileName: 'attachment',
    storagePath: `attachments/${memory.id}/${randomUUID()}`,
    mimeType,
    sizeBytes: 128,
    createdAt: new Date().toISOString(),
  });
}

test('mediaType filters memories by attached MIME group and finds text-only memories', async () => {
  const alice = await makeUser('media-alice');
  const bob = await makeUser('media-bob');
  const travel = await db.createCategory({
    id: randomUUID(),
    userId: alice.id,
    name: 'Travel',
    color: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const summer = await db.createTag({
    id: randomUUID(),
    userId: alice.id,
    name: 'Summer',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const photo = await addMemory(alice, {
    title: 'Beach photo',
    date: '2024-07-14T00:00:00.000Z',
    categoryId: travel.id,
    tagIds: [summer.id],
  });
  await attachMedia(alice, photo, 'image/JPEG');
  await attachMedia(alice, photo, 'audio/mpeg');
  const clip = await addMemory(alice, {
    title: 'Beach clip',
    date: '2024-07-15T00:00:00.000Z',
    categoryId: travel.id,
    tagIds: [summer.id],
  });
  await attachMedia(alice, clip, 'video/mp4');
  const textOnly = await addMemory(alice, { title: 'Beach journal' });
  const foreign = await addMemory(bob, { title: 'Foreign photo' });
  await attachMedia(bob, foreign, 'image/png');

  const images = await searchMemories(alice, { mediaType: 'image', sort: 'newest' });
  assert.deepEqual(images.results.map((memory) => memory.id), [photo.id]);

  const videos = await searchMemories(alice, { mediaType: 'video' });
  assert.deepEqual(videos.results.map((memory) => memory.id), [clip.id]);

  const audio = await searchMemories(alice, { mediaType: 'audio' });
  assert.deepEqual(audio.results.map((memory) => memory.id), [photo.id]);

  const none = await searchMemories(alice, { mediaType: 'none' });
  assert.deepEqual(none.results.map((memory) => memory.id), [textOnly.id]);

  const combined = await searchMemories(alice, {
    q: 'Beach',
    mode: 'lexical',
    categoryId: travel.id,
    tagIds: [summer.id],
    dateFrom: '2024-07-01',
    dateTo: '2024-07-31',
    mediaType: 'video',
  });
  assert.deepEqual(combined.results.map((hit) => hit.id), [clip.id]);

  const noneWithCategory = await searchMemories(alice, {
    mediaType: 'none',
    categoryId: travel.id,
  });
  assert.deepEqual(noneWithCategory.results, []);
  assert.equal(noneWithCategory.total, 0);
});

test('listMediaByUser returns only the owner media rows in one read', async () => {
  const alice = await makeUser('media-list-alice');
  const bob = await makeUser('media-list-bob');
  const photo = await addMemory(alice);
  await attachMedia(alice, photo, 'image/png');
  const foreign = await addMemory(bob);
  await attachMedia(bob, foreign, 'image/jpeg');

  const aliceMedia = await db.listMediaByUser(alice.id);
  assert.equal(aliceMedia.length, 1);
  assert.equal(aliceMedia[0].memoryId, photo.id);
  assert.equal(aliceMedia[0].userId, alice.id);
});

test('searchQuerySchema validates mediaType and HTTP filters results', async () => {
  assert.equal(searchQuerySchema.parse({ mediaType: 'image' }).mediaType, 'image');
  assert.equal(searchQuerySchema.safeParse({ mediaType: 'pdf' }).success, false);

  const alice = await makeUser('media-http');
  const withPhoto = await addMemory(alice, { title: 'With photo' });
  await attachMedia(alice, withPhoto, 'image/png');
  const note = await addMemory(alice, { title: 'Just words' });
  const headers = { Authorization: `Bearer ${signAccessToken(alice)}` };

  const bad = await fetch(`${base}/search?mediaType=pdf`, { headers });
  assert.equal(bad.status, 400);

  const images = await fetch(`${base}/search?mediaType=image`, { headers });
  assert.equal(images.status, 200);
  const imageBody = await images.json();
  assert.equal(imageBody.total, 1);
  assert.equal(imageBody.results[0].id, withPhoto.id);

  const none = await fetch(`${base}/search?mediaType=none`, { headers });
  assert.equal(none.status, 200);
  const body = await none.json();
  assert.equal(body.total, 1);
  assert.equal(body.results[0].id, note.id);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});
