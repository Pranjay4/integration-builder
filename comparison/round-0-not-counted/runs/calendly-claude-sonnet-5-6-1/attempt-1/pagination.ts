import { IntegrationError } from './errors.ts';
import { isRecord } from './types.ts';
import type { Client } from './types.ts';

/**
 * Reads every page of a Calendly collection.
 * keyOf identifies a record so that replayed pages can be detected.
 */
export async function fetchAll(
  client: Client,
  path: string,
  query: Record<string, string>,
  keyOf: (item: unknown) => string | null,
): Promise<unknown[]> {
  const items: unknown[] = [];
  const seenTokens = new Set<string>();
  const seenKeys = new Set<string>();
  let pageToken: string | null = null;

  const fail = (reason: string) => new IntegrationError('BAD_RESPONSE', `${path}: ${reason}`);

  do {
    const params: Record<string, string> = pageToken === null ? query : { ...query, page_token: pageToken };
    const body: Record<string, unknown> = await client.get(path, params);
    const collection: unknown = body.collection;
    const pagination: unknown = body.pagination;
    if (!Array.isArray(collection) || !isRecord(pagination)) throw fail('unexpected response shape');

    const next: unknown = pagination.next_page_token;
    if (next !== null && (typeof next !== 'string' || next === '')) throw fail('invalid next_page_token');
    if (next !== null && collection.length === 0) throw fail('empty page claims there is more');
    if (next !== null && seenTokens.has(next)) throw fail('repeated page token');

    const keys = collection.map((item: unknown) => keyOf(item) ?? JSON.stringify(item));
    if (keys.length > 0 && keys.every((key) => seenKeys.has(key))) throw fail('repeated page of records');
    for (const key of keys) seenKeys.add(key);
    for (const item of collection) items.push(item);

    if (next !== null) seenTokens.add(next);
    pageToken = next;
  } while (pageToken !== null);

  return items;
}
