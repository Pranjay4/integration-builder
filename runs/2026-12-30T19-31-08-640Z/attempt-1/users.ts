import { IntegrationError } from './errors.ts';
import { paginate } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { Logger } from './logger.ts';
import type { Client, User } from './types.ts';

/** Returns the URI of the connected user's organization. */
export async function fetchOrganization(client: Client): Promise<string> {
  const path = '/users/me';
  const body = await client.get(path);
  const resource = isObject(body) ? body.resource : null;
  const organization = isObject(resource) ? resource.current_organization : null;
  if (!isNonEmptyString(organization)) {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} has no current organization`);
  }
  return organization;
}

export async function fetchUsers(
  client: Client,
  logger: Logger,
  organization: string,
): Promise<User[]> {
  const users = new Map<string, User>();

  for await (const membership of paginate(client, '/organization_memberships', { organization })) {
    if (!isObject(membership) || !isObject(membership.user)) {
      logger.skipped('membership', 'user');
      continue;
    }
    // The membership has its own uri; only user.uri identifies the user.
    const { uri, email, name } = membership.user;
    if (!isNonEmptyString(uri)) {
      logger.skipped('membership', 'user.uri');
      continue;
    }
    if (!isNonEmptyString(email)) {
      logger.skipped('membership', 'user.email');
      continue;
    }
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
