import type { PagedRead, Parsed, RawPage } from './types.ts';
import { badResponse } from './errors.ts';

// Safety cap so a provider that keeps issuing fresh cursors cannot loop forever.
const MAX_PAGES = 10000;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function parsedOk<T>(value: T): Parsed<T> {
  return { ok: true, value };
}

export function parsedFail<T>(reason: string): Parsed<T> {
  return { ok: false, reason };
}

function readPage(body: unknown, label: string): RawPage {
  if (!isObject(body)) throw badResponse(`${label}: body is not an object`);
  const collection = body.collection;
  if (!Array.isArray(collection)) throw badResponse(`${label}: collection is missing`);
  const pagination = body.pagination;
  if (!isObject(pagination)) throw badResponse(`${label}: pagination is missing`);

  // Optional flag: absent or null means false.
  const flag = body.exceeds_max_total_count;
  if (flag !== undefined && flag !== null && typeof flag !== 'boolean') {
    throw badResponse(`${label}: exceeds_max_total_count is not a boolean`);
  }
  const exceedsMaxTotalCount = flag === true;

  const token = pagination.next_page_token;
  if (token === null) return { records: collection, nextPageToken: null, exceedsMaxTotalCount };
  if (!isNonEmptyString(token)) throw badResponse(`${label}: next_page_token is invalid`);
  return { records: collection, nextPageToken: token, exceedsMaxTotalCount };
}

// Reads every page of a keyset-paginated collection.
// Fails with BAD_RESPONSE on: a repeated cursor, a page that repeats an earlier page,
// an empty page that still claims more, or a malformed envelope.
// The returned flag is true if any page reported exceeds_max_total_count.
export async function readAllPages(
  label: string,
  fetchPage: (pageToken: string | undefined) => Promise<unknown>,
): Promise<PagedRead> {
  const records: unknown[] = [];
  const seenCursors = new Set<string>();
  const seenPages = new Set<string>();
  let exceedsMaxTotalCount = false;
  let cursor: string | undefined = undefined;

  for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
    const page = readPage(await fetchPage(cursor), label);
    if (page.exceedsMaxTotalCount) exceedsMaxTotalCount = true;

    if (page.records.length > 0) {
      const fingerprint = JSON.stringify(page.records);
      if (seenPages.has(fingerprint)) {
        throw badResponse(`${label}: page ${pageNumber} repeats an earlier page`);
      }
      seenPages.add(fingerprint);
    } else if (page.nextPageToken !== null) {
      throw badResponse(`${label}: empty page claims more results`);
    }

    for (const record of page.records) records.push(record);

    if (page.nextPageToken === null) return { records, exceedsMaxTotalCount };

    const next = page.nextPageToken;
    if (next === cursor || seenCursors.has(next)) {
      throw badResponse(`${label}: pagination cursor repeats`);
    }
    seenCursors.add(next);
    cursor = next;
  }

  throw badResponse(`${label}: more than ${MAX_PAGES} pages`);
}
