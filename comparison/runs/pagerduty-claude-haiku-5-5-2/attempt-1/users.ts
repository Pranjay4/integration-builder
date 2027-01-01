import type { Client } from './client.ts';
import { isNonEmptyString, isRecord, readListPage } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';
import { scanOffsetPages } from './pagination.ts';
import type { PageItem, PageResult } from './pagination.ts';

const USER_PAGE_LIMIT = 100;
// Safety cap on pages. Far above any real account; guarantees termination.
const MAX_USER_PAGES = 10000;

export async function listUsers(client: Client, logger: Logger): Promise<User[]> {
  const scan = await scanOffsetPages<User>({
    limit: USER_PAGE_LIMIT,
    maxEnd: Number.POSITIVE_INFINITY,
    maxPages: MAX_USER_PAGES,
    fetchPage: async (offset, limit): Promise<PageResult<User>> => {
      const body = await client.get('/users', { limit, offset });
      const page = readListPage(body, 'users');
      const items: PageItem<User>[] = [];
      page.records.forEach((raw, index) => {
        const user = parseUser(raw);
        if (user === null) {
          logger.warn('skip_record', {
            entity: 'user',
            position: offset + index,
            reason: 'missing_or_invalid_field',
          });
          return;
        }
        items.push({ key: user.externalId, value: user });
      });
      return { rawCount: page.records.length, items, more: page.more };
    },
  });
  return Array.from(scan.items.values());
}

// externalId is kept exactly as returned. id, email are required; name and role may be null.
function parseUser(raw: unknown): User | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = raw.id;
  const email = raw.email;
  if (!isNonEmptyString(id) || !isNonEmptyString(email)) {
    return null;
  }
  return {
    externalId: id,
    email,
    name: typeof raw.name === 'string' ? raw.name : null,
    role: typeof raw.role === 'string' ? raw.role : null,
  };
}
