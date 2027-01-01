import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { readPages } from './pagination.ts';
import { isObject, isText } from './types.ts';
import type { UsageRecord, User } from './types.ts';

function toIso(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

export async function fetchUsage(
  client: Client,
  log: Logger,
  users: User[],
  window: { since: string; until: string },
): Promise<UsageRecord[]> {
  const start = Date.parse(window.since);
  const end = Date.parse(window.until);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    throw new IntegrationError('BAD_RESPONSE', 'The usage window is not a valid ISO 8601 range');
  }

  const usage = new Map<string, UsageRecord>(
    users.map((user) => [
      user.externalId,
      { userExternalId: user.externalId, activityCount: 0, lastActivityAt: null },
    ]),
  );
  const seen = new Set<string>();

  const skip = (id: string | null, field: string): void => {
    log.warn('record_skipped', { kind: 'log_entry', id, field });
  };

  const count = (entry: unknown): void => {
    if (!isObject(entry) || !isText(entry.id)) return skip(null, 'id');
    const { id, type, created_at: createdAt, agent } = entry;
    if (!isText(type)) return skip(id, 'type');
    if (type === 'notify_log_entry') return;
    if (!isText(createdAt) || Number.isNaN(Date.parse(createdAt))) return skip(id, 'created_at');
    if (!isObject(agent) || !isText(agent.type)) return skip(id, 'agent.type');
    if (agent.type !== 'user_reference') return;
    if (!isText(agent.id)) return skip(id, 'agent.id');

    const at = Date.parse(createdAt);
    if (at < start || at >= end || seen.has(id)) return;
    seen.add(id);

    const record = usage.get(agent.id);
    if (!record) return;
    record.activityCount += 1;
    if (record.lastActivityAt === null || at > Date.parse(record.lastActivityAt)) {
      record.lastActivityAt = createdAt;
    }
  };

  // Bounds are whole seconds. Halves overlap by one second so that no entry can fall
  // between them, whether or not PagerDuty treats bounds as inclusive.
  const readRange = async (from: number, to: number): Promise<void> => {
    const complete = await readPages(
      client,
      {
        path: '/log_entries',
        field: 'log_entries',
        params: { since: toIso(from), until: toIso(to), is_overview: 'false', time_zone: 'Etc/UTC' },
        checkTotal: true,
      },
      count,
    );
    if (complete) return;

    if (to - from <= 2) {
      log.error('usage_incomplete', { since: toIso(from), until: toIso(to) });
      throw new IntegrationError('BAD_RESPONSE', 'Too many log entries in a very short time to read completely');
    }
    const middle = from + Math.floor((to - from) / 2);
    await readRange(from, middle + 1);
    await readRange(middle, to);
  };

  // Ask for one extra second on each side; `count` filters to the exact window.
  if (start < end) await readRange(Math.floor(start / 1000) - 1, Math.ceil(end / 1000) + 1);

  return [...usage.values()];
}
