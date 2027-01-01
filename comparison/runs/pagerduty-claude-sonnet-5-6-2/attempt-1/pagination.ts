import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';

const PAGE_SIZE = 100;
/** PagerDuty rejects any request where offset + limit is above this. */
const MAX_RECORDS = 10000;

export interface PageSource {
  path: string;
  field: string;
  params: Record<string, string>;
  /** Ask for `total` on the first page, to detect an oversized result early. */
  checkTotal: boolean;
}

function recordKey(record: unknown): string {
  return isObject(record) && typeof record.id === 'string' ? record.id : JSON.stringify(record);
}

/**
 * Reads offset/limit pages, passing each record to `onRecord`.
 * Returns false when the result holds more records than can be paged through.
 */
export async function readPages(
  client: Client,
  source: PageSource,
  onRecord: (record: unknown) => void,
): Promise<boolean> {
  const seen = new Set<string>();
  let offset = 0;

  while (offset < MAX_RECORDS) {
    const limit = Math.min(PAGE_SIZE, MAX_RECORDS - offset);
    const askTotal = source.checkTotal && offset === 0;
    const body = await client.getJson(source.path, {
      ...source.params,
      limit: String(limit),
      offset: String(offset),
      ...(askTotal ? { total: 'true' } : {}),
    });

    const records = body[source.field];
    const more = body.more;
    if (!Array.isArray(records) || typeof more !== 'boolean') {
      throw new IntegrationError('BAD_RESPONSE', `Unexpected response shape from ${source.path}`);
    }

    if (askTotal && body.total !== null && body.total !== undefined) {
      if (typeof body.total !== 'number') {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected total from ${source.path}`);
      }
      if (body.total > MAX_RECORDS) return false;
    }

    if (records.length === 0) {
      if (more) throw new IntegrationError('BAD_RESPONSE', `Empty page claims more data from ${source.path}`);
      return true;
    }

    const keys = records.map(recordKey);
    if (keys.every((key) => seen.has(key))) {
      throw new IntegrationError('BAD_RESPONSE', `Repeated page from ${source.path}`);
    }
    for (const key of keys) seen.add(key);
    for (const record of records) onRecord(record);

    if (!more) return true;

    // Step by the page size, or by the server's page size if it applied a smaller one.
    const served = body.limit;
    offset += typeof served === 'number' && Number.isInteger(served) && served > 0 && served < limit ? served : limit;
  }

  return false;
}
