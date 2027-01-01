import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAllPages } from './pagination.ts';
import { isJsonObject, nonEmptyString } from './types.ts';
import type { User } from './types.ts';

export async function listUsers(client: Client, logger: Logger): Promise<User[]> {
  const { records, truncated } = await fetchAllPages(client, '/users', 'users');
  if (truncated) {
    // /users has no filter that could split the list, and a partial list would be misleading.
    throw new IntegrationError(
      'BAD_RESPONSE',
      'PagerDuty has more users than its API can list (10000)',
    );
  }

  const users: User[] = [];
  for (const record of records) {
    if (!isJsonObject(record)) {
      logger.skipped('user', 'not_an_object', null);
      continue;
    }
    const externalId = nonEmptyString(record['id']);
    if (externalId === null) {
      logger.skipped('user', 'missing_id', null);
      continue;
    }
    const email = nonEmptyString(record['email']);
    if (email === null) {
      logger.skipped('user', 'missing_email', externalId);
      continue;
    }
    users.push({
      externalId,
      email,
      name: nonEmptyString(record['name']),
      role: nonEmptyString(record['role']),
    });
  }
  return users;
}
