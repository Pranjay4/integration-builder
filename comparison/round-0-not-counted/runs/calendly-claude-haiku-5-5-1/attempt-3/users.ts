import type { Client } from './client.ts';
import { PAGE_SIZE } from './client.ts';
import type { Logger } from './logger.ts';
import type { Parsed, User } from './types.ts';
import { badResponse } from './errors.ts';
import { isNonEmptyString, isObject, parsedFail, parsedOk, readAllPages } from './pagination.ts';

// GET /users/me, read once per integration instance. Returns the organization URI.
export async function fetchOrganizationUri(client: Client): Promise<string> {
  const body = await client.getJson('/users/me');
  if (!isObject(body)) throw badResponse('/users/me: body is not an object');
  // The account object may be wrapped in "resource". Accept both forms.
  const account = isObject(body.resource) ? body.resource : body;
  const organization = account.current_organization;
  if (!isNonEmptyString(organization)) {
    throw badResponse('/users/me: no current_organization; the token user may belong to no organization');
  }
  return organization;
}

// Lists every organization membership, all roles included. Duplicate users are skipped.
// externalId is user.uri exactly as returned.
export async function listMembers(client: Client, logger: Logger, organization: string): Promise<User[]> {
  // The membership list is not split by time, so every page must be read. Its paging flag is not used.
  const { records: raws } = await readAllPages('organization_memberships', (pageToken) =>
    client.getJson('/organization_memberships', {
      organization,
      count: String(PAGE_SIZE),
      page_token: pageToken,
    }),
  );

  const users: User[] = [];
  const seen = new Set<string>();
  raws.forEach((raw, index) => {
    const parsed = parseMembership(raw);
    if (!parsed.ok) {
      logger.warn('skip_record', { kind: 'membership', index, reason: parsed.reason });
      return;
    }
    if (seen.has(parsed.value.externalId)) {
      logger.warn('skip_record', { kind: 'membership', index, reason: 'duplicate user' });
      return;
    }
    seen.add(parsed.value.externalId);
    users.push(parsed.value);
  });

  logger.info('members_listed', { members: users.length });
  return users;
}

function parseMembership(raw: unknown): Parsed<User> {
  if (!isObject(raw)) return parsedFail('membership is not an object');
  const person = raw.user;
  if (!isObject(person)) return parsedFail('user is missing');
  const uri = person.uri;
  if (!isNonEmptyString(uri)) return parsedFail('user.uri is missing');
  const email = person.email;
  if (!isNonEmptyString(email)) return parsedFail('user.email is missing');
  const name = person.name;
  const role = raw.role;
  return parsedOk({
    externalId: uri,
    email,
    name: isNonEmptyString(name) ? name : null,
    role: isNonEmptyString(role) ? role : null,
  });
}
