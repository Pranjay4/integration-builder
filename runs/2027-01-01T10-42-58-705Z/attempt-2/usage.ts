import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { readAllPages } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { JsonObject, UsageRecord } from './types.ts';
import { listUsers } from './users.ts';

interface Activity {
  /** Every user who took the action together, each listed once. */
  userIds: Set<string>;
  time: number;
}

interface Tally {
  count: number;
  latestTime: number | null;
}

export async function listUsage(
  client: Client,
  log: Logger,
  window: { since: string; until: string },
): Promise<UsageRecord[]> {
  const since = Date.parse(window.since);
  const until = Date.parse(window.until);
  if (Number.isNaN(since) || Number.isNaN(until) || since > until) {
    // The contract has no code for invalid input; BAD_RESPONSE is the closest one.
    throw new IntegrationError('BAD_RESPONSE', 'The usage window is not a valid ISO 8601 range');
  }

  const tallies = new Map<string, Tally>();
  for (const user of await listUsers(client, log)) {
    tallies.set(user.externalId, { count: 0, latestTime: null });
  }

  const seenIds = new Set<string>();
  const unmatchedUserIds = new Set<string>();

  for await (const entry of readLogEntries(client, log, since, until)) {
    if (!isObject(entry) || !isNonEmptyString(entry.id)) {
      log.warn('record.skipped', { resource: 'log_entries', reason: 'missing id' });
      continue;
    }
    // Split windows overlap slightly, so the same entry can arrive twice.
    if (seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);

    const activity = parseActivity(entry, entry.id, log);
    if (activity === null || activity.time < since || activity.time > until) continue;

    for (const userId of activity.userIds) {
      const tally = tallies.get(userId);
      if (tally === undefined) {
        unmatchedUserIds.add(userId);
        continue;
      }
      tally.count++;
      if (tally.latestTime === null || activity.time > tally.latestTime) {
        tally.latestTime = activity.time;
      }
    }
  }

  // People who acted in the window but are not in the user list, such as former users.
  if (unmatchedUserIds.size > 0) {
    log.info('usage.unmatched_actors', { users: unmatchedUserIds.size });
  }

  return [...tallies].map(([userExternalId, { count, latestTime }]) => ({
    userExternalId,
    activityCount: count,
    lastActivityAt: latestTime === null ? null : new Date(latestTime).toISOString(),
  }));
}

// Reads one time window, halving it whenever it holds more entries than PagerDuty lets us page through.
async function* readLogEntries(
  client: Client,
  log: Logger,
  since: number,
  until: number,
): AsyncGenerator<unknown> {
  const range = { since: formatParam(since), until: formatParam(until) };
  const { records, complete } = await readAllPages(client, '/log_entries', 'log_entries', range);
  if (complete) {
    yield* records;
    return;
  }

  // Split on a whole second. The halves overlap by 1 ms because the docs do not say whether
  // since and until are inclusive.
  const middle = Math.round((since + until) / 2_000) * 1_000;
  const laterSince = middle - 1;
  if (laterSince <= since || middle >= until) {
    throw new IntegrationError('BAD_RESPONSE', 'Too many PagerDuty log entries in a window too short to split');
  }
  log.info('usage.window_split', range);
  yield* readLogEntries(client, log, since, middle);
  yield* readLogEntries(client, log, laterSince, until);
}

// Returns null for notifications, which are not usage, and for malformed entries (logged).
function parseActivity(entry: JsonObject, id: string, log: Logger): Activity | null {
  const warnSkipped = (resource: string, reason: string): void => {
    log.warn('record.skipped', { resource, reason, id });
  };

  if (!isNonEmptyString(entry.type)) {
    warnSkipped('log_entries', 'missing type');
    return null;
  }
  if (entry.type === 'notify_log_entry') return null;

  const time = parseTimestamp(entry.created_at);
  if (time === null) {
    warnSkipped('log_entries', 'missing or invalid created_at');
    return null;
  }
  if (!Array.isArray(entry.actors)) {
    warnSkipped('log_entries', 'missing actors');
    return null;
  }

  const userIds = new Set<string>();
  for (const actor of entry.actors as unknown[]) {
    // One malformed actor must not cost the other participants their credit.
    if (!isObject(actor) || !isNonEmptyString(actor.type)) {
      warnSkipped('log_entries.actors', 'missing actor type');
      continue;
    }
    if (actor.type !== 'user_reference') continue; // A service or integration acted.
    if (!isNonEmptyString(actor.id)) {
      warnSkipped('log_entries.actors', 'missing actor id');
      continue;
    }
    userIds.add(actor.id);
  }
  return { userIds, time };
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T.+(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function formatParam(time: number): string {
  return new Date(time).toISOString().replace('.000Z', 'Z');
}
