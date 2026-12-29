import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildSearchParams } from '../src/lib/search.js';

test('buildSearchParams trims q, joins tagIds, omits empties and keeps defaults', () => {
  const tagA = randomUUID();
  const tagB = randomUUID();

  assert.deepEqual(
    buildSearchParams({
      q: '  Lisbon trip  ',
      categoryId: '',
      tagIds: [tagA, tagB],
      dateFrom: '',
      dateTo: '',
      sort: 'newest',
      page: 2,
      limit: 10,
    }),
    {
      status: 'valid',
      params: {
        q: 'Lisbon trip',
        tagIds: `${tagA},${tagB}`,
        sort: 'newest',
        page: 2,
        limit: 10,
      },
    },
  );

  assert.deepEqual(buildSearchParams({}), {
    status: 'valid',
    params: { sort: 'relevance', page: 1, limit: 10 },
  });

  const categoryId = randomUUID();
  assert.deepEqual(
    buildSearchParams({
      q: '   ',
      categoryId,
      tagIds: [tagA, tagA],
      dateFrom: '2024-07-01',
      dateTo: '2024-07-31',
    }),
    {
      status: 'valid',
      params: {
        categoryId,
        tagIds: tagA,
        dateFrom: '2024-07-01',
        dateTo: '2024-07-31',
        sort: 'relevance',
        page: 1,
        limit: 10,
      },
    },
  );
});

test('buildSearchParams reports invalid date ranges on dateTo', () => {
  const result = buildSearchParams({ dateFrom: '2024-05-10', dateTo: '2024-05-01' });
  assert.equal(result.status, 'invalid');
  assert.match(result.errors.dateTo, /on or after/);
});

test('buildSearchParams rejects invalid uuid filters', () => {
  const badCategory = buildSearchParams({ categoryId: 'not-a-uuid' });
  assert.equal(badCategory.status, 'invalid');
  assert.ok(badCategory.errors.categoryId);

  const badTag = buildSearchParams({ tagIds: ['not-a-uuid'] });
  assert.equal(badTag.status, 'invalid');
  assert.ok(badTag.errors.tagIds);
});

test('buildSearchParams carries a valid search mode and rejects unknown ones', () => {
  assert.deepEqual(buildSearchParams({ mode: 'natural', q: 'last summer' }), {
    status: 'valid',
    params: { mode: 'natural', q: 'last summer', sort: 'relevance', page: 1, limit: 10 },
  });

  const invalid = buildSearchParams({ mode: 'magic' });
  assert.equal(invalid.status, 'invalid');
  assert.ok(invalid.errors.mode);
});

test('buildSearchParams carries a valid mediaType and rejects unknown ones', () => {
  assert.deepEqual(buildSearchParams({ mediaType: 'image' }), {
    status: 'valid',
    params: { sort: 'relevance', page: 1, limit: 10, mediaType: 'image' },
  });

  assert.deepEqual(buildSearchParams({ mediaType: '' }), {
    status: 'valid',
    params: { sort: 'relevance', page: 1, limit: 10 },
  });

  const invalid = buildSearchParams({ mediaType: 'pdf' });
  assert.equal(invalid.status, 'invalid');
  assert.ok(invalid.errors.mediaType);
});

test('buildSearchParams rejects overlong queries and invalid sorts', () => {
  const longQuery = buildSearchParams({ q: 'x'.repeat(2001) });
  assert.equal(longQuery.status, 'invalid');
  assert.match(longQuery.errors.q, /2000/);

  const badSort = buildSearchParams({ sort: 'random' });
  assert.equal(badSort.status, 'invalid');
  assert.ok(badSort.errors.sort);
});
