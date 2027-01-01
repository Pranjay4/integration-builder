import type { Client } from './client.ts';
import { badResponse } from './errors.ts';
import { isNonEmptyString, isRecord } from './types.ts';

// No maximum is documented for count.
const PAGE_SIZE = 20;
// Backstop against a provider that never ends the list.
const MAX_PAGES = 100_000;

export async function fetchAll(
  client: Client,
  path: string,
  filters: Record<string, string>,
  keyOf: (item: unknown) => unknown,
): Promise<unknown[]> {
  const items: unknown[] = [];
  const seenTokens = new Set<string>();
  const seenKeys = new Set<string>();
  const seenUnkeyedPages = new Set<string>();
  let pageToken: string | null = null;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query: Record<string, string> = { ...filters, count: String(PAGE_SIZE) };
    if (pageToken !== null) query.page_token = pageToken;

    const body = await client.getJson(path, query);
    const { collection, pagination } = body;
    if (!Array.isArray(collection) || !isRecord(pagination)) {
      throw badResponse(`Unexpected list shape from ${path}.`);
    }
    const next: unknown = pagination.next_page_token;
    if (next !== null && !isNonEmptyString(next)) {
      throw badResponse(`Unexpected page token from ${path}.`);
    }
    if (collection.length === 0) {
      if (next !== null) throw badResponse(`Empty page claims more results on ${path}.`);
      return items;
    }

    const keys = collection.map(keyOf).filter(isNonEmptyString);
    const signature = keys.length === 0 ? JSON.stringify(collection) : null;
    const repeated =
      signature === null ? keys.every((key) => seenKeys.has(key)) : seenUnkeyedPages.has(signature);
    if (repeated) throw badResponse(`Repeated page from ${path}.`);
    for (const key of keys) seenKeys.add(key);
    if (signature !== null) seenUnkeyedPages.add(signature);

    for (const item of collection) items.push(item);

    if (next === null) return items;
    if (seenTokens.has(next)) throw badResponse(`Repeated page token from ${path}.`);
    seenTokens.add(next);
    pageToken = next;
  }
  throw badResponse(`Too many pages from ${path}.`);
}
