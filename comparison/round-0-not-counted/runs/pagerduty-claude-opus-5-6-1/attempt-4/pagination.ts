import { IntegrationError } from './errors.ts';
import { isRecord } from './types.ts';
import type { Client, QueryParams } from './client.ts';
import type { JsonObject } from './types.ts';

const PAGE_SIZE = 100;
/** PagerDuty answers 400 when offset + limit is above this. */
const MAX_OFFSET_WINDOW = 10_000;

/** Classic pagination: raise the offset until `more` is false. */
export async function* readOffsetPages(
  client: Client,
  path: string,
  rowsField: string,
): AsyncGenerator<unknown> {
  const seenRows = new Set<string>();
  let offset = 0;

  for (;;) {
    const requested = Math.min(PAGE_SIZE, MAX_OFFSET_WINDOW - offset);
    const body = await client.getJson(path, { limit: requested, offset });
    const { more, limit } = body;
    if (typeof more !== 'boolean') {
      throw new IntegrationError('BAD_RESPONSE', `${path} returned no valid "more" field`);
    }

    yield* takeRows(body, path, rowsField, more, seenRows);
    if (!more) {
      return;
    }

    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
      throw new IntegrationError('BAD_RESPONSE', `${path} returned no valid "limit" field`);
    }
    // The API may apply a lower limit than requested. Never step further than was requested.
    offset += Math.min(limit, requested);

    if (offset >= MAX_OFFSET_WINDOW) {
      // No filter is documented that could split this list, so fail rather than return part of it.
      throw new IntegrationError(
        'BAD_RESPONSE',
        `${path} has more than ${MAX_OFFSET_WINDOW} records and cannot be read completely`,
      );
    }
  }
}

/** Cursor pagination: follow `next_cursor` until it is null. */
export async function* readCursorPages(
  client: Client,
  path: string,
  rowsField: string,
  params: QueryParams,
): AsyncGenerator<unknown> {
  const seenRows = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  for (;;) {
    const query: QueryParams = { ...params, limit: PAGE_SIZE };
    if (cursor !== null) {
      query.cursor = cursor;
    }
    const body = await client.getJson(path, query);
    const next = body.next_cursor;
    if (next !== null && (typeof next !== 'string' || next === '')) {
      throw new IntegrationError('BAD_RESPONSE', `${path} returned no valid "next_cursor" field`);
    }
    if (next !== null && seenCursors.has(next)) {
      throw new IntegrationError('BAD_RESPONSE', `${path} returned the same cursor twice`);
    }

    yield* takeRows(body, path, rowsField, next !== null, seenRows);
    if (next === null) {
      return;
    }
    seenCursors.add(next);
    cursor = next;
  }
}

/** Returns the rows of a page after checking that the page moves the listing forward. */
function takeRows(
  body: JsonObject,
  path: string,
  rowsField: string,
  hasMore: boolean,
  seenRows: Set<string>,
): unknown[] {
  const rows = body[rowsField];
  if (!Array.isArray(rows)) {
    throw new IntegrationError('BAD_RESPONSE', `${path} returned no "${rowsField}" array`);
  }
  if (rows.length === 0) {
    if (hasMore) {
      throw new IntegrationError('BAD_RESPONSE', `${path} returned an empty page but claims more`);
    }
    return rows;
  }

  const keys = rows.map(rowKey);
  if (keys.every((key) => seenRows.has(key))) {
    throw new IntegrationError('BAD_RESPONSE', `${path} returned a page it already sent`);
  }
  for (const key of keys) {
    seenRows.add(key);
  }
  return rows;
}

/** License allocations have no documented id of their own, so their full content identifies them. */
function rowKey(row: unknown): string {
  return isRecord(row) && typeof row.id === 'string' ? row.id : JSON.stringify(row);
}
