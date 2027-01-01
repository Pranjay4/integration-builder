import type { Client, Query } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { JsonObject } from './types.ts';

// Calendly documents 20 as the default and states no maximum.
const PAGE_SIZE = '20';

/** Reads every page of a list endpoint and returns each distinct record once. */
export async function fetchAll(client: Client, path: string, filters: Query): Promise<unknown[]> {
  const records: unknown[] = [];
  const seenRecords = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  do {
    const query: Query = { ...filters, count: PAGE_SIZE };
    if (cursor !== null) query.page_token = cursor;

    const body = await client.get(path, query);
    const page = body.collection;
    if (!Array.isArray(page)) {
      throw new IntegrationError('BAD_RESPONSE', `Missing "collection" list: GET ${path}`);
    }
    cursor = readNextCursor(path, body);

    const countBefore = records.length;
    for (const record of page) {
      const key = recordKey(record);
      if (seenRecords.has(key)) continue;
      seenRecords.add(key);
      records.push(record);
    }

    if (page.length > 0 && records.length === countBefore) {
      throw new IntegrationError('BAD_RESPONSE', `Page of records was sent twice: GET ${path}`);
    }
    if (cursor !== null) {
      if (page.length === 0) {
        throw new IntegrationError('BAD_RESPONSE', `Empty page claims there are more records: GET ${path}`);
      }
      if (seenCursors.has(cursor)) {
        throw new IntegrationError('BAD_RESPONSE', `Page cursor was sent twice: GET ${path}`);
      }
      seenCursors.add(cursor);
    }
  } while (cursor !== null);

  return records;
}

// Anything ambiguous is an error, because stopping early would silently lose records.
function readNextCursor(path: string, body: JsonObject): string | null {
  const pagination = body.pagination;
  if (isRecord(pagination)) {
    const token = pagination.next_page_token;
    const nextPage = pagination.next_page;
    if (isNonEmptyString(token)) return token;
    const saysLastPage = token === null || nextPage === null;
    if (saysLastPage && (token ?? null) === null && (nextPage ?? null) === null) return null;
  }
  throw new IntegrationError('BAD_RESPONSE', `Missing or contradictory "pagination" object: GET ${path}`);
}

function recordKey(record: unknown): string {
  return isRecord(record) && isNonEmptyString(record.uri) ? record.uri : JSON.stringify(record);
}
