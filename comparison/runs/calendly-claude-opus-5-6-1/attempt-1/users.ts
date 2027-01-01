import { IntegrationError } from './errors.ts';
import { paginate } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';

/** Returns the full URI of the connected user's current organization. */
export async function fetchOrganization(client: Client): Promise<string> {
  const { resource } = await client.get('/users/me');
  if (!isObject(resource) || !isNonEmptyString(resource.current_organization)) {
    throw new IntegrationError('BAD_RESPONSE', 'Response from /users/me has no current_organization');
  }
  return resource.current_organization;
}

export async function fetchUsers(client: Client, log: Logger, organization: string): Promise<User[]> {
  const users = new Map<string, User>();

  for await (const membership of paginate(client, '/organization_memberships', { organization })) {
    const user = toUser(membership);
    if (user === null) {
      log.skipped('organization_membership', 'missing user uri or email', membership);
    } else if (!users.has(user.externalId)) {
      users.set(user.externalId, user);
    }
  }

  return [...users.values()];
}

function toUser(membership: unknown): User | null {
  if (!isObject(membership) || !isObject(membership.user)) return null;
  // membership.uri identifies the membership; the person is membership.user.uri.
  const { uri, email, name } = membership.user;
  if (!isNonEmptyString(uri) || !isNonEmptyString(email)) return null;
  return {
    externalId: uri,
    email,
    name: isNonEmptyString(name) ? name : null,
    role: isNonEmptyString(membership.role) ? membership.role : null,
  };
}
