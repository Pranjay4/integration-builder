import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { User } from './types.ts';
import { PAGE_LIMIT, isRecord, parsePage, readAllPages } from './pagination.ts';
import type { RawPage } from './pagination.ts';

// Lists every user returned by GET /users. Only limit and offset are sent.
export async function listUsers(client: Client, log: Logger): Promise<User[]> {
  const records = await readAllPages((offset) => loadUsersPage(client, offset), readUserId);

  const users: User[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < records.length; index++) {
    const user = toUser(records[index]);
    if (user === null) {
      log.warn('record_skipped', { entity: 'user', index, reason: 'missing_required_field' });
      continue;
    }
    if (seen.has(user.externalId)) {
      log.warn('record_skipped', { entity: 'user', index, reason: 'duplicate' });
      continue;
    }
    seen.add(user.externalId);
    users.push(user);
  }
  return users;
}

async function loadUsersPage(client: Client, offset: number): Promise<RawPage> {
  const body = await client.get('/users', { limit: String(PAGE_LIMIT), offset: String(offset) });
  return parsePage(body, 'users');
}

function readUserId(item: unknown): string | null {
  if (!isRecord(item)) {
    return null;
  }
  const id = item.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

// Keeps id (as externalId), email and name. role is not in the agreed field list, so it is null.
function toUser(item: unknown): User | null {
  if (!isRecord(item)) {
    return null;
  }
  const id = item.id;
  const email = item.email;
  const name = item.name;
  if (typeof id !== 'string' || id === '') {
    return null;
  }
  if (typeof email !== 'string' || email === '') {
    return null;
  }
  if (name !== null && name !== undefined && typeof name !== 'string') {
    return null;
  }
  return {
    externalId: id,
    email,
    name: typeof name === 'string' ? name : null,
    role: null,
  };
}
