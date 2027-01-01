import { codedError } from './errors.ts';

// Offset pagination limits from the PagerDuty docs.
export const PAGE_LIMIT = 100;
export const MAX_OFFSET_PLUS_LIMIT = 10000;

export interface PageMeta {
  more: boolean;
  offset: number;
  limit: number;
  total: number | null;
}

export interface RawPage {
  items: unknown[];
  meta: PageMeta;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

// Validates the documented envelope: <itemsKey>[], more, offset, limit, total.
export function parsePage(body: unknown, itemsKey: string): RawPage {
  if (!isRecord(body)) {
    throw codedError('BAD_RESPONSE', 'Response body is not a JSON object');
  }
  const items = body[itemsKey];
  if (!Array.isArray(items)) {
    throw codedError('BAD_RESPONSE', `Response has no "${itemsKey}" array`);
  }
  const { more, offset, limit, total } = body;
  if (typeof more !== 'boolean') {
    throw codedError('BAD_RESPONSE', 'Response "more" is not a boolean');
  }
  if (!isInteger(offset)) {
    throw codedError('BAD_RESPONSE', 'Response "offset" is not an integer');
  }
  if (!isInteger(limit)) {
    throw codedError('BAD_RESPONSE', 'Response "limit" is not an integer');
  }
  if (total !== undefined && total !== null && !isInteger(total)) {
    throw codedError('BAD_RESPONSE', 'Response "total" is not an integer or null');
  }
  return {
    items,
    meta: { more, offset, limit, total: isInteger(total) ? total : null },
  };
}

// Reads every page of one offset-paginated listing.
// - firstPage, if given, is the already-loaded offset-0 page (so the caller can send total=true on it).
// - Throws BAD_RESPONSE on an empty page that claims more, a page with a wrong offset or limit,
//   or a page whose records were all received before. Never loops forever.
// - Throws UPSTREAM if the next request would exceed the offset+limit cap of 10000.
export async function readAllPages(
  loadPage: (offset: number) => Promise<RawPage>,
  idOf: (item: unknown) => string | null,
  firstPage?: RawPage,
): Promise<unknown[]> {
  const items: unknown[] = [];
  const seenIds = new Set<string>();
  let offset = 0;
  let page = firstPage ?? (await loadPage(0));

  for (;;) {
    checkPage(page, offset);

    const ids: string[] = [];
    for (const item of page.items) {
      const id = idOf(item);
      if (id !== null) {
        ids.push(id);
      }
    }
    if (ids.length > 0 && ids.every((id) => seenIds.has(id))) {
      throw codedError('BAD_RESPONSE', 'Page repeats records already received');
    }
    for (const id of ids) {
      seenIds.add(id);
    }
    for (const item of page.items) {
      items.push(item);
    }

    if (!page.meta.more) {
      return items;
    }

    const nextOffset = offset + PAGE_LIMIT;
    if (nextOffset + PAGE_LIMIT > MAX_OFFSET_PLUS_LIMIT) {
      throw codedError('UPSTREAM', 'PagerDuty offset limit (10000) reached while more records remain');
    }
    offset = nextOffset;
    page = await loadPage(offset);
  }
}

function checkPage(page: RawPage, offset: number): void {
  if (page.meta.offset !== offset) {
    throw codedError('BAD_RESPONSE', `Page offset ${page.meta.offset} does not match requested ${offset}`);
  }
  if (page.meta.limit !== PAGE_LIMIT) {
    throw codedError('BAD_RESPONSE', `Page limit ${page.meta.limit} differs from requested ${PAGE_LIMIT}`);
  }
  if (page.meta.more && page.items.length === 0) {
    throw codedError('BAD_RESPONSE', 'Empty page claims more records');
  }
}
