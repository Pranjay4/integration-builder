import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { User } from './types.ts';

/** Returns the full URI of the connected user's organization. */
export async function fetchOrganization(client: Client): Promise<string> {
  const body = await client.get('/users/me');
  const resource = body.resource;
  if (!isRecord(resource) || !isNonEmptyString(resource.current_organization)) {
    throw new IntegrationError('BAD_RESPONSE', 'Missing "resource.current_organization": GET /users/me');
  }
  return resource.current_organization;
}

export async function fetchUsers(client: Client, logger: Logger, organization: string): Promise<User[]> {
  const memberships = await fetchAll(client, '/organization_memberships', { organization });
  const users = new Map<string, User>();

  for (const membership of memberships) {
    if (!isRecord(membership)) {
      logger.skipped('membership', 'not_an_object', null);
      continue;
    }
    const user = membership.user;
    if (!isRecord(user) || !isNonEmptyString(user.uri) || !isNonEmptyString(user.email)) {
      logger.skipped('membership', 'missing_user_uri_or_email', membership.uri);
      continue;
    }
    if (users.has(user.uri)) continue;

    users.set(user.uri, {
      externalId: user.uri,
      email: user.email,
      name: isNonEmptyString(user.name) ? user.name : null,
      role: isNonEmptyString(membership.role) ? membership.role : null,
    });
  }

  return [...users.values()];
}
