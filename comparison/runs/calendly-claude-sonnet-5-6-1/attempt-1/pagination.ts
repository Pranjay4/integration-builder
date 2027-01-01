import type { Get } from './client.ts';
import { badResponse } from './errors.ts';
import { isNonEmptyString, isObject } from './types.ts';

// Reads every page of a Calendly list. Repeated records are returned as sent;
// callers deduplicate the valid ones.
export async function fetchAllPages(
  get: Get,
  path: string,
  query: Record<string, string>,
  idOf: (item: unknown) => unknown,
): Promise<unknown[]> {
  const items: unknown[] = [];
  const seenTokens = new Set<string>();
  const seenRecords = new Set<string>();
  let pageToken: string | null = null;

  do {
    const body = await get(path, pageToken === null ? query : { ...query, page_token: pageToken });
    const { collection, pagination } = body;
    if (!Array.isArray(collection) || !isObject(pagination)) {
      throw badResponse(`Calendly returned an unexpected list shape for ${path}`);
    }

    const next: unknown = pagination.next_page_token;
    if (next !== null && !isNonEmptyString(next)) {
      throw badResponse(`Calendly returned an invalid page token for ${path}`);
    }
    if (next !== null && collection.length === 0) {
      throw badResponse(`Calendly returned an empty page with more to follow for ${path}`);
    }
    if (next !== null && seenTokens.has(next as string)) {
      throw badResponse(`Calendly repeated a page token for ${path}`);
    }

    const keys: string[] = collection.map((item: unknown) => {
      const id = idOf(item);
      return isNonEmptyString(id) ? id : JSON.stringify(item);
    });
    if (keys.length > 0 && keys.every((key) => seenRecords.has(key))) {
      throw badResponse(`Calendly repeated a page of records for ${path}`);
    }

    for (const key of keys) seenRecords.add(key);
    for (const item of collection) items.push(item);
    if (next !== null) seenTokens.add(next as string);
    pageToken = next as string | null;
  } while (pageToken !== null);

  return items;
}
