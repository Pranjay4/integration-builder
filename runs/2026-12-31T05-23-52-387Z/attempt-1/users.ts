import { IntegrationError } from './errors.ts';
import { listRecords } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';

/** Returns the full URI of the connected user's organization. */
export async function fetchOrganization(client: Client): Promise<string> {
  const { resource } = await client.get('/users/me');
  if (!isObject(resource) || !isNonEmptyString(resource.current_organization)) {
    throw new IntegrationError('BAD_RESPONSE', 'Calendly /users/me returned no current organization');
  }
  return resource.current_organization;
}

export async function fetchUsers(
  client: Client,
  logger: Logger,
  organization: string,
): Promise<User[]> {
  const users = new Map<string, User>();

  for await (const membership of listRecords(client, '/organization_memberships', { organization })) {
    if (!isObject(membership) || !isObject(membership.user)) {
      logger.skipped('organization_membership', 'missing user');
      continue;
    }
    const { uri, email, name } = membership.user;
    if (!isNonEmptyString(uri)) {
      logger.skipped('organization_membership', 'missing user.uri');
      continue;
    }
    if (!isNonEmptyString(email)) {
      logger.skipped('organization_membership', 'missing user.email');
      continue;
    }
    // The same membership can reappear if the list changes while it is being paged.
    if (users.has(uri)) continue;

    users.set(uri, {
      externalId: uri,
      email,
      name: isNonEmptyString(name) ? name : null,
      role: isNonEmptyString(membership.role) ? membership.role : null,
    });
  }

  return [...users.values()];
}
