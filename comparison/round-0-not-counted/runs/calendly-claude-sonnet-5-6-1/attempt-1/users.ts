import { IntegrationError } from './errors.ts';
import { fetchAll } from './pagination.ts';
import { isRecord, isText } from './types.ts';
import type { Client, Logger, User } from './types.ts';

export async function fetchOrganization(client: Client): Promise<string> {
  const body = await client.get('/users/me');
  const resource = body.resource;
  if (!isRecord(resource) || !isText(resource.current_organization)) {
    throw new IntegrationError('BAD_RESPONSE', '/users/me: missing resource.current_organization');
  }
  return resource.current_organization;
}

function memberKey(item: unknown): string | null {
  return isRecord(item) && isRecord(item.user) && isText(item.user.uri) ? item.user.uri : null;
}

function toUser(item: unknown): User | null {
  if (!isRecord(item) || !isRecord(item.user)) return null;
  const { uri, email, name } = item.user;
  if (!isText(uri) || !isText(email)) return null;
  return {
    externalId: uri,
    email,
    name: isText(name) ? name : null,
    role: isText(item.role) ? item.role : null,
  };
}

export async function fetchUsers(client: Client, log: Logger, organization: string): Promise<User[]> {
  const items = await fetchAll(client, '/organization_memberships', { organization }, memberKey);
  const users = new Map<string, User>();
  for (const item of items) {
    const user = toUser(item);
    if (user) users.set(user.externalId, user);
    else log.warn('record.skipped', { record: 'organization_membership' });
  }
  return [...users.values()];
}
