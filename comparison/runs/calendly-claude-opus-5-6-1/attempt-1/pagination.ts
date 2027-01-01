import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';
import type { Client } from './client.ts';
import type { JsonObject } from './types.ts';

// Calendly documents a default of 20 and no maximum.
const PAGE_SIZE = '20';

/**
 * Yields every raw record of a collection endpoint. Pages may overlap, so callers deduplicate.
 * Calendly documents no limit on how many records can be paged through, so requests are not split.
 */
export async function* paginate(
  client: Client,
  path: string,
  params: Record<string, string>,
): AsyncGenerator<unknown, void, undefined> {
  const seenCursors = new Set<string>();
  const seenRecords = new Set<string>();
  let cursor: string | null = null;

  do {
    const query: Record<string, string> = { ...params, count: PAGE_SIZE };
    if (cursor !== null) query.page_token = cursor;

    const page: JsonObject = await client.get(path, query);
    const records: unknown = page.collection;
    if (!Array.isArray(records)) {
      throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has no collection array`);
    }

    const next: string | null = readNextCursor(page.pagination, path);
    if (next !== null) {
      if (records.length === 0) {
        throw new IntegrationError('BAD_RESPONSE', `Empty page from ${path} claims there are more records`);
      }
      if (seenCursors.has(next)) {
        throw new IntegrationError('BAD_RESPONSE', `Repeated page cursor from ${path}`);
      }
      seenCursors.add(next);
    }

    const keys = records.map(recordKey);
    if (keys.length > 0 && keys.every((key) => seenRecords.has(key))) {
      throw new IntegrationError('BAD_RESPONSE', `Repeated page of records from ${path}`);
    }
    for (const key of keys) seenRecords.add(key);

    yield* records;
    cursor = next;
  } while (cursor !== null);
}

// Uses the token rather than the next_page URL, so credentials only ever go to the known API host.
function readNextCursor(pagination: unknown, path: string): string | null {
  if (isObject(pagination)) {
    const { next_page_token: token, next_page: nextPage } = pagination;
    if (typeof token === 'string' && token !== '') return token;

    const noToken = token === null || token === undefined;
    const noNextPage = nextPage === null || nextPage === undefined;
    const saysLastPage = token === null || nextPage === null;
    if (noToken && noNextPage && saysLastPage) return null;
  }
  throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has invalid pagination data`);
}

function recordKey(record: unknown): string {
  return isObject(record) && typeof record.uri === 'string' ? record.uri : JSON.stringify(record);
}
