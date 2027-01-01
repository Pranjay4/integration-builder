import { readOffsetPages } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';

const PATH = '/license_allocations';

/** Lists every user with a license allocated. A user with several allocations is returned once. */
export async function listUsers(client: Client, logger: Logger): Promise<User[]> {
  const users = new Map<string, User>();

  for await (const row of readOffsetPages(client, PATH, 'license_allocations')) {
    const user = isRecord(row) ? row.user : null;
    if (!isRecord(row) || !isRecord(user) || !isNonEmptyString(user.id)) {
      logger.skipped({ path: PATH, reason: 'missing user.id' });
      continue;
    }
    if (users.has(user.id)) {
      continue;
    }

    const license = isRecord(row.license) ? row.license : {};
    users.set(user.id, {
      externalId: user.id,
      // PagerDuty documents no email on this endpoint. An empty string means "not available".
      email: '',
      name: isNonEmptyString(user.summary) ? user.summary : null,
      // The license group (FullUser or Stakeholder), the closest documented value to a role.
      role: isNonEmptyString(license.role_group) ? license.role_group : null,
    });
  }

  return [...users.values()];
}
