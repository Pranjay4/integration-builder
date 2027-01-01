import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { JsonObject } from './types.ts';

const PAGE_SIZE = 100;
// PagerDuty answers 400 when offset + limit is above this.
export const MAX_RECORDS = 10_000;

export interface ReadResult {
  records: unknown[];
  /** False when PagerDuty has more records than its paging cap lets us reach. */
  complete: boolean;
}

export async function readAllPages(
  client: Client,
  path: string,
  listKey: string,
  params: Record<string, string> = {},
): Promise<ReadResult> {
  const all: unknown[] = [];
  const isRepeat = createRepeatDetector();
  let offset = 0;

  while (offset < MAX_RECORDS) {
    const requested = Math.min(PAGE_SIZE, MAX_RECORDS - offset);
    const body = await client.getJson(path, {
      ...params,
      limit: String(requested),
      offset: String(offset),
    });
    const { records, limit, more } = parsePage(path, listKey, body, offset, requested);

    if (records.length === 0 && more) {
      throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} sent an empty page but claims more`);
    }
    if (records.length > 0 && isRepeat(records)) {
      throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} sent the same page of records again`);
    }

    for (const record of records) all.push(record);
    if (!more) return { records: all, complete: true };
    offset += limit;
  }

  return { records: all, complete: false };
}

function parsePage(
  path: string,
  listKey: string,
  body: JsonObject,
  expectedOffset: number,
  requestedLimit: number,
): { records: unknown[]; limit: number; more: boolean } {
  const { [listKey]: records, limit, offset, more } = body;

  if (
    !Array.isArray(records) ||
    typeof more !== 'boolean' ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > requestedLimit
  ) {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} did not return the documented page shape`);
  }
  if (offset !== expectedOffset) {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} returned a page for a different offset`);
  }
  return { records, limit, more };
}

// A partial overlap is normal when data changes between pages, and callers de-duplicate by id.
// A page with nothing new means paging is stuck.
function createRepeatDetector(): (records: unknown[]) => boolean {
  const seenIds = new Set<string>();
  const seenPagesWithoutIds = new Set<string>();

  return (records) => {
    const ids: string[] = [];
    for (const record of records) {
      if (isObject(record) && isNonEmptyString(record.id)) ids.push(record.id);
    }

    if (ids.length === 0) {
      const page = JSON.stringify(records);
      if (seenPagesWithoutIds.has(page)) return true;
      seenPagesWithoutIds.add(page);
      return false;
    }

    const repeated = ids.every((id) => seenIds.has(id));
    for (const id of ids) seenIds.add(id);
    return repeated;
  };
}
