import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { MAX_RECORDS, readAllPages } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { User } from './types.ts';

export async function listUsers(client: Client, log: Logger): Promise<User[]> {
  const { records, complete } = await readAllPages(client, '/users', 'users');
  if (!complete) {
    // No documented filter is guaranteed to cover every user, so fail instead of returning a partial list.
    throw new IntegrationError(
      'BAD_RESPONSE',
      `This account has more than ${MAX_RECORDS} users, which PagerDuty cannot list in full`,
    );
  }

  const users = new Map<string, User>();
  for (const record of records) {
    if (!isObject(record) || !isNonEmptyString(record.id)) {
      log.warn('record.skipped', { resource: 'users', reason: 'missing id' });
      continue;
    }
    if (users.has(record.id)) continue;
    if (!isNonEmptyString(record.email)) {
      log.warn('record.skipped', { resource: 'users', reason: 'missing email', id: record.id });
      continue;
    }
    users.set(record.id, {
      externalId: record.id,
      email: record.email,
      name: isNonEmptyString(record.name) ? record.name : null,
      role: isNonEmptyString(record.role) ? record.role : null,
    });
  }
  return [...users.values()];
}
