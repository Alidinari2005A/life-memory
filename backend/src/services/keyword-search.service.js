/**
 * Keyword search over a memory's title and description (LM-255).
 *
 * Every query term must appear as a case- and accent-insensitive substring in
 * the title or description — date, location, category and tag names never make
 * a memory match. Title hits weigh more than description hits so relevance
 * sorting still puts direct title matches first.
 */

const TERM_SPLIT = /[^\p{L}\p{N}]+/u;

function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function keywordTerms(query) {
  return normalize(query).split(TERM_SPLIT).filter(Boolean);
}

/** Deterministic 0..1 score; 0 means the memory did not match every term. */
export function scoreKeyword(query, memory) {
  const terms = keywordTerms(query);
  if (terms.length === 0) return 0;

  const title = normalize(memory?.title);
  const description = normalize(memory?.description);
  let weight = 0;

  for (const term of terms) {
    if (title.includes(term)) weight += 1;
    else if (description.includes(term)) weight += 0.6;
    else return 0;
  }

  return Math.min(1, weight / terms.length);
}
