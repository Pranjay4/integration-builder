import { makeError } from './errors.ts';

export interface PageItem<T> {
  key: string;
  value: T;
}

export interface PageResult<T> {
  rawCount: number; // records in the response, valid or not
  items: PageItem<T>[]; // valid records only
  more: boolean;
}

export interface ScanOptions<T> {
  limit: number;
  maxEnd: number; // offset + limit must never exceed this
  maxPages?: number;
  fetchPage: (offset: number, limit: number) => Promise<PageResult<T>>;
}

export interface ScanResult<T> {
  items: Map<string, T>;
  // false when the next page would exceed maxEnd while the provider still says more exist
  complete: boolean;
}

// Classic offset pagination. Offsets advance by the limit actually sent.
export async function scanOffsetPages<T>(options: ScanOptions<T>): Promise<ScanResult<T>> {
  const found = new Map<string, T>();
  const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY;
  let offset = 0;
  let pages = 0;

  for (;;) {
    if (offset + options.limit > options.maxEnd) {
      return { items: found, complete: false };
    }
    if (pages >= maxPages) {
      throw makeError('BAD_RESPONSE', 'Pagination exceeded the page safety cap');
    }
    pages += 1;

    const page = await options.fetchPage(offset, options.limit);

    if (page.rawCount === 0 && page.more) {
      throw makeError('BAD_RESPONSE', 'Provider returned an empty page while claiming more results');
    }
    if (page.items.length > 0 && page.items.every((item) => found.has(item.key))) {
      throw makeError('BAD_RESPONSE', 'Provider repeated a page of records it already sent');
    }

    for (const item of page.items) {
      if (!found.has(item.key)) {
        found.set(item.key, item.value);
      }
    }

    if (!page.more) {
      return { items: found, complete: true };
    }
    offset += options.limit;
  }
}
