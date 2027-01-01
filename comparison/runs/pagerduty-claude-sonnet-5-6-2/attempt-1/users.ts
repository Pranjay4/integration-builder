import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { readPages } from './pagination.ts';
import { isObject, isText } from './types.ts';
import type { User } from './types.ts';

export async function fetchUsers(client: Client, log: Logger): Promise<User[]> {
  const users = new Map<string, User>();

  const complete = await readPages(
    client,
    { path: '/users', field: 'users', params: {}, checkTotal: false },
    (record) => {
      if (!isObject(record) || !isText(record.id) || !isText(record.email)) {
        const id = isObject(record) && isText(record.id) ? record.id : null;
        log.warn('record_skipped', { kind: 'user', id });
        return;
      }
      users.set(record.id, {
        externalId: record.id,
        email: record.email,
        name: isText(record.name) ? record.name : null,
        role: isText(record.role) ? record.role : null,
      });
    },
  );

  if (!complete) {
    log.error('users_incomplete', { read: users.size });
    throw new IntegrationError('BAD_RESPONSE', 'Too many users to list completely (PagerDuty stops at 10000)');
  }
  return [...users.values()];
}
