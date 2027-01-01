import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';
import { IntegrationError } from './errors.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';

export async function listUsers(client: Client, log: Logger): Promise<User[]> {
  return fetchUsers(client, log, await fetchOrganization(client));
}

/** Returns the URI of the connected user's organization. */
export async function fetchOrganization(client: Client): Promise<string> {
  const { resource } = await client.get('/users/me');
  if (!isObject(resource) || !isNonEmptyString(resource.current_organization)) {
    throw new IntegrationError('BAD_RESPONSE', 'Response from /users/me has no current_organization');
  }
  return resource.current_organization;
}

export async function fetchUsers(client: Client, log: Logger, organization: string): Promise<User[]> {
  const memberships = await fetchAll(client, '/organization_memberships', { organization }, userUri);
  const users = new Map<string, User>();

  memberships.forEach((membership, index) => {
    const user = toUser(membership);
    if (user === null) {
      log.skipped({ recordType: 'organization_membership', index, reason: 'missing user, user.uri or user.email' });
    } else if (!users.has(user.externalId)) {
      users.set(user.externalId, user);
    }
  });

  return [...users.values()];
}

function userUri(membership: unknown): unknown {
  return isObject(membership) && isObject(membership.user) ? membership.user.uri : undefined;
}

function toUser(membership: unknown): User | null {
  if (!isObject(membership) || !isObject(membership.user)) return null;
  const { uri, email, name } = membership.user;
  if (!isNonEmptyString(uri) || !isNonEmptyString(email)) return null;
  return {
    externalId: uri,
    email,
    name: isNonEmptyString(name) ? name : null,
    role: isNonEmptyString(membership.role) ? membership.role : null,
  };
}
