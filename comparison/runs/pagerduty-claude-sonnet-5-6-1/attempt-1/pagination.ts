import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import { isObject, isText } from './types.ts';

const PAGE_SIZE = 100;
// PagerDuty rejects requests where offset + limit exceeds this.
const MAX_RECORDS = 10000;

export interface PageRequest {
  path: string;
  key: string;
  query: Record<string, string>;
  requestTotal?: boolean;
}

function recordKey(record: unknown): string {
  return isObject(record) && isText(record.id) ? record.id : JSON.stringify(record);
}

/** Reads every page. Returns null if there are too many records to page through. */
export async function fetchAll(client: Client, request: PageRequest): Promise<unknown[] | null> {
  const records: unknown[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (;;) {
    const query: Record<string, string> = {
      ...request.query,
      limit: String(Math.min(PAGE_SIZE, MAX_RECORDS - offset)),
      offset: String(offset),
    };
    if (request.requestTotal && offset === 0) query.total = 'true';

    const body = await client.get(request.path, query);
    const page = body[request.key];
    const more = body.more;
    if (!Array.isArray(page) || typeof more !== 'boolean') {
      throw new IntegrationError('BAD_RESPONSE', `Unexpected response shape from ${request.path}`);
    }
    if (typeof body.total === 'number' && body.total > MAX_RECORDS) return null;
    if (page.length === 0) {
      if (more) {
        throw new IntegrationError('BAD_RESPONSE', `Empty page claims more from ${request.path}`);
      }
      return records;
    }

    const keys = page.map(recordKey);
    if (keys.every((key) => seen.has(key))) {
      throw new IntegrationError('BAD_RESPONSE', `Repeated page from ${request.path}`);
    }
    for (const key of keys) seen.add(key);
    records.push(...page);

    if (!more) return records;
    offset += page.length;
    if (offset >= MAX_RECORDS) return null;
  }
}
