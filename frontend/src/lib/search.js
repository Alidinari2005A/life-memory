import { searchQuerySchema } from '@life-memory/shared';

/** Map Zod issues to one message per field, including form-level issues. */
function mapSearchErrors(issues) {
  const errors = {};
  for (const issue of issues ?? []) {
    const field = issue.path?.length ? issue.path.join('.') : 'form';
    if (!errors[field]) errors[field] = issue.message;
  }
  return errors;
}

/**
 * Turn Explore page state into GET /api/search query params (LM-258/259).
 * Returns { status: 'valid', params } or { status: 'invalid', errors }.
 */
export function buildSearchParams(input = {}) {
  const tagIds = Array.isArray(input.tagIds)
    ? input.tagIds.filter(Boolean).join(',')
    : String(input.tagIds ?? '').trim();

  const candidate = {
    q: String(input.q ?? '').trim(),
    sort: input.sort ?? 'relevance',
    page: input.page ?? 1,
    limit: input.limit ?? 10,
  };
  if (input.mode) candidate.mode = input.mode;
  if (input.categoryId) candidate.categoryId = input.categoryId;
  if (tagIds) candidate.tagIds = tagIds;
  if (input.dateFrom) candidate.dateFrom = input.dateFrom;
  if (input.dateTo) candidate.dateTo = input.dateTo;
  if (input.mediaType) candidate.mediaType = input.mediaType;

  const parsed = searchQuerySchema.safeParse(candidate);
  if (!parsed.success) {
    return { status: 'invalid', errors: mapSearchErrors(parsed.error.issues) };
  }

  const params = {
    sort: parsed.data.sort,
    page: parsed.data.page,
    limit: parsed.data.limit,
  };
  if (parsed.data.q) params.q = parsed.data.q;
  if (parsed.data.mode) params.mode = parsed.data.mode;
  if (parsed.data.categoryId) params.categoryId = parsed.data.categoryId;
  if (parsed.data.tagIds.length) params.tagIds = parsed.data.tagIds.join(',');
  if (parsed.data.dateFrom) params.dateFrom = parsed.data.dateFrom;
  if (parsed.data.dateTo) params.dateTo = parsed.data.dateTo;
  if (parsed.data.mediaType) params.mediaType = parsed.data.mediaType;
  return { status: 'valid', params };
}
