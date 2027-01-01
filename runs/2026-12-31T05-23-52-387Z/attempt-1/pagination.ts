import { IntegrationError } from './errors.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { Client, Query } from './client.ts';
import type { JsonObject } from './types.ts';

/**
 * Yields every record of a Calendly list endpoint, following next_page_token until it is null.
 * `count` is not sent because Calendly's documentation states no maximum; the default is 20.
 */
export async function* listRecords(
  client: Client,
  path: string,
  query: Query,
): AsyncGenerator<unknown, void, undefined> {
  const seenTokens = new Set<string>();
  let pageQuery = query;

  while (true) {
    const page = parsePage(path, await client.get(path, pageQuery));
    if (page.nextToken !== null && seenTokens.has(page.nextToken)) {
      throw new IntegrationError('BAD_RESPONSE', `Calendly ${path} repeated a page token`);
    }

    yield* page.records;

    if (page.nextToken === null) return;
    seenTokens.add(page.nextToken);
    pageQuery = { ...query, page_token: page.nextToken };
  }
}

function parsePage(
  path: string,
  body: JsonObject,
): { records: unknown[]; nextToken: string | null } {
  const { collection, pagination } = body;
  if (!Array.isArray(collection) || !isObject(pagination)) {
    throw new IntegrationError('BAD_RESPONSE', `Calendly ${path} returned an unexpected page shape`);
  }
  // A missing token is an error rather than the last page, so data is never silently cut short.
  const nextToken = pagination.next_page_token;
  if (nextToken !== null && !isNonEmptyString(nextToken)) {
    throw new IntegrationError('BAD_RESPONSE', `Calendly ${path} returned an invalid page token`);
  }
  return { records: collection, nextToken };
}
