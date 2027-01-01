import type { Client, Query } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isJsonObject, nonEmptyString } from './types.ts';

const PAGE_SIZE = 100;
/** PagerDuty rejects requests where offset + limit exceeds this. */
const MAX_RECORDS = 10_000;

export interface PagedResult {
  /** Records in provider order, de-duplicated by id. */
  records: unknown[];
  /** True when PagerDuty has more records than one query can page through. */
  truncated: boolean;
}

export async function fetchAllPages(
  client: Client,
  path: string,
  arrayKey: string,
  query: Query = {},
): Promise<PagedResult> {
  const records: unknown[] = [];
  const seenIds = new Set<string>();

  for (let offset = 0; offset + PAGE_SIZE <= MAX_RECORDS; offset += PAGE_SIZE) {
    const body = await client.getJson(path, { ...query, limit: PAGE_SIZE, offset });
    const page = body[arrayKey];
    const more = body['more'];

    if (!Array.isArray(page) || typeof more !== 'boolean') {
      throw new IntegrationError('BAD_RESPONSE', `Unexpected page shape on ${path}`);
    }
    if (page.length === 0 && more) {
      throw new IntegrationError('BAD_RESPONSE', `Empty page claims there is more on ${path}`);
    }

    let newIds = 0;
    let repeatedIds = 0;
    for (const record of page as unknown[]) {
      const id = isJsonObject(record) ? nonEmptyString(record['id']) : null;
      if (id !== null) {
        // Pages can overlap slightly when records are added during a run.
        if (seenIds.has(id)) {
          repeatedIds++;
          continue;
        }
        seenIds.add(id);
        newIds++;
      }
      records.push(record);
    }
    if (repeatedIds > 0 && newIds === 0) {
      throw new IntegrationError('BAD_RESPONSE', `PagerDuty repeated a page on ${path}`);
    }

    if (!more) return { records, truncated: false };
  }

  return { records, truncated: true };
}
