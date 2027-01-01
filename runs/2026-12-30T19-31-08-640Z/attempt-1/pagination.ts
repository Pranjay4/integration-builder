import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';
import type { Client } from './types.ts';

// The documented default. No maximum is documented, so a larger page is not assumed to work.
const PAGE_SIZE = '20';

/** Yields every raw record of a collection endpoint, across all pages. */
export async function* paginate(
  client: Client,
  path: string,
  filters: Record<string, string>,
): AsyncGenerator<unknown, void, undefined> {
  const seenTokens = new Set<string>();
  let params: Record<string, string> = { ...filters, count: PAGE_SIZE };

  for (;;) {
    const { records, nextToken } = parsePage(await client.get(path, params), path);
    yield* records;

    if (nextToken === null) return;
    if (seenTokens.has(nextToken)) {
      throw new IntegrationError('BAD_RESPONSE', `Calendly repeated a page cursor on ${path}`);
    }
    seenTokens.add(nextToken);
    params = { ...params, page_token: nextToken };
  }
}

function parsePage(body: unknown, path: string): { records: unknown[]; nextToken: string | null } {
  if (!isObject(body) || !Array.isArray(body.collection) || !isObject(body.pagination)) {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} is not a collection page`);
  }
  const nextToken = body.pagination.next_page_token;
  // The field is documented as required. If it is absent, we cannot tell whether data is missing.
  if (nextToken !== null && (typeof nextToken !== 'string' || nextToken === '')) {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has no valid page cursor`);
  }
  return { records: body.collection, nextToken };
}
