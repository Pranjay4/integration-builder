import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isObject, isText } from './types.ts';
import type { User } from './types.ts';

export async function fetchUsers(client: Client, logger: Logger): Promise<User[]> {
  const records = await fetchAll(client, { path: '/users', key: 'users', query: {} });
  if (records === null) {
    throw new IntegrationError('UPSTREAM', 'User list would be incomplete: over 10000 users');
  }

  // Keyed by ID, so a user that shifts between pages is listed once.
  const users = new Map<string, User>();
  for (const record of records) {
    if (!isObject(record) || !isText(record.id) || !isText(record.email)) {
      const id = isObject(record) && isText(record.id) ? record.id : null;
      logger.warn('pagerduty.record_skipped', { kind: 'user', id });
      continue;
    }
    users.set(record.id, {
      externalId: record.id,
      email: record.email,
      name: isText(record.name) ? record.name : null,
      role: isText(record.role) ? record.role : null,
    });
  }
  return [...users.values()];
}
