import type { Get } from './client.ts';
import { badResponse } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAllPages } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { User } from './types.ts';

export async function getOrganizationUri(get: Get): Promise<string> {
  const { resource } = await get('/users/me');
  if (!isObject(resource) || !isNonEmptyString(resource.current_organization)) {
    throw badResponse('Calendly did not return the current organization');
  }
  return resource.current_organization;
}

function parseUser(membership: unknown): User | null {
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

export async function fetchUsers(get: Get, log: Logger, organization: string): Promise<User[]> {
  const memberships = await fetchAllPages(get, '/organization_memberships', { organization }, (item) =>
    isObject(item) && isObject(item.user) ? item.user.uri : undefined,
  );

  const users = new Map<string, User>();
  for (const membership of memberships) {
    const user = parseUser(membership);
    if (user === null) log.warn('record_skipped', { record: 'organization_membership' });
    else users.set(user.externalId, user);
  }
  return [...users.values()];
}
