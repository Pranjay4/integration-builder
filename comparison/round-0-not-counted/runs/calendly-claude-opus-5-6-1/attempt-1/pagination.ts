import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isNonEmptyString, isObject } from './types.ts';

/**
 * Reads every page of a collection endpoint. `idOf` returns a record's identifier and is used
 * to notice a page that was already sent. Callers still deduplicate individual records.
 *
 * `count` is not sent: Calendly's docs state a default of 20 but no maximum.
 */
export async function fetchAll(
  client: Client,
  path: string,
  params: Record<string, string>,
  idOf: (record: unknown) => unknown,
): Promise<unknown[]> {
  const records: unknown[] = [];
  const seenKeys = new Set<string>();
  const seenTokens = new Set<string>();
  let pageToken: string | null = null;

  do {
    const page = await client.get(path, pageToken === null ? params : { ...params, page_token: pageToken });
    const collection: unknown = page.collection;
    if (!Array.isArray(collection)) {
      throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has no collection array`);
    }

    const nextToken = readNextToken(page.pagination, path);
    if (nextToken !== null) {
      if (collection.length === 0) {
        throw new IntegrationError('BAD_RESPONSE', `Empty page from ${path} claims there is more`);
      }
      if (seenTokens.has(nextToken)) {
        throw new IntegrationError('BAD_RESPONSE', `Repeated page token from ${path}`);
      }
      seenTokens.add(nextToken);
    }

    const keys = collection.map((record: unknown) => {
      const id = idOf(record);
      return isNonEmptyString(id) ? id : JSON.stringify(record);
    });
    if (keys.length > 0 && keys.every((key) => seenKeys.has(key))) {
      throw new IntegrationError('BAD_RESPONSE', `Repeated page of records from ${path}`);
    }

    for (const key of keys) seenKeys.add(key);
    for (const record of collection) records.push(record);
    pageToken = nextToken;
  } while (pageToken !== null);

  return records;
}

/** Returns the next token, or null on the last page. Throws rather than silently stopping early. */
function readNextToken(pagination: unknown, path: string): string | null {
  if (isObject(pagination)) {
    const token = pagination.next_page_token;
    const nextPage = pagination.next_page;
    if (isNonEmptyString(token)) return token;
    if (token === null && (nextPage === null || nextPage === undefined)) return null;
    if (token === undefined && nextPage === null) return null;
  }
  throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has invalid pagination`);
}
