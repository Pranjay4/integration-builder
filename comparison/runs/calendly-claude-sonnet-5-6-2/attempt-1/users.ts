import type { Client } from './client.ts';
import { badResponse } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { User } from './types.ts';

export interface Context {
  organizationUri: string;
  userUri: string;
}

export interface Memberships {
  users: User[];
  // Kept for every member with a URI, so a skipped record can still prove the caller's role.
  roles: Map<string, string>;
}

export async function fetchContext(client: Client): Promise<Context> {
  const { resource } = await client.getJson('/users/me');
  if (
    !isRecord(resource) ||
    !isNonEmptyString(resource.uri) ||
    !isNonEmptyString(resource.current_organization)
  ) {
    throw badResponse('Unexpected shape from /users/me.');
  }
  return { organizationUri: resource.current_organization, userUri: resource.uri };
}

function membershipKey(item: unknown): unknown {
  return isRecord(item) && isRecord(item.user) ? item.user.uri : null;
}

export async function fetchMemberships(
  client: Client,
  logger: Logger,
  organizationUri: string,
): Promise<Memberships> {
  const items = await fetchAll(
    client,
    '/organization_memberships',
    { organization: organizationUri },
    membershipKey,
  );
  const users = new Map<string, User>();
  const roles = new Map<string, string>();

  for (const item of items) {
    if (!isRecord(item) || !isRecord(item.user) || !isNonEmptyString(item.user.uri)) {
      logger.warn('record_skipped', { record: 'membership', reason: 'missing_user_uri' });
      continue;
    }
    const { uri, email, name } = item.user;
    const role = isNonEmptyString(item.role) ? item.role : null;
    if (role !== null) roles.set(uri, role);
    if (!isNonEmptyString(email)) {
      logger.warn('record_skipped', { record: 'membership', reason: 'missing_email' });
      continue;
    }
    users.set(uri, { externalId: uri, email, name: isNonEmptyString(name) ? name : null, role });
  }
  return { users: [...users.values()], roles };
}
