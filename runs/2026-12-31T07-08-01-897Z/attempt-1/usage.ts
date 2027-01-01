import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { readAllPages } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { UsageRecord } from './types.ts';
import { listUsers } from './users.ts';

interface Activity {
  userId: string;
  createdAt: string;
  time: number;
}

interface Tally {
  count: number;
  latestTime: number;
  latestAt: string | null;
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
    tallies.set(user.externalId, { count: 0, latestTime: -Infinity, latestAt: null });
  }

  const seenIds = new Set<string>();
  let unmatched = 0;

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

    const tally = tallies.get(activity.userId);
    if (tally === undefined) {
      unmatched++;
      continue;
    }
    tally.count++;
    if (activity.time > tally.latestTime) {
      tally.latestTime = activity.time;
      tally.latestAt = activity.createdAt;
    }
  }

  if (unmatched > 0) log.info('usage.unmatched_agents', { entries: unmatched });

  return [...tallies].map(([userExternalId, tally]) => ({
    userExternalId,
    activityCount: tally.count,
    lastActivityAt: tally.latestAt,
  }));
}

// Reads one time window, halving it whenever it holds more entries than PagerDuty lets us page through.
async function* readLogEntries(
  client: Client,
  log: Logger,
  since: number,
  until: number,
): AsyncGenerator<unknown> {
  const range = { since: formatTime(since), until: formatTime(until) };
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

// Returns null for entries that are not a user's own action, and for malformed entries (logged).
function parseActivity(entry: Record<string, unknown>, id: string, log: Logger): Activity | null {
  const skip = (reason: string): null => {
    log.warn('record.skipped', { resource: 'log_entries', reason, id });
    return null;
  };

  if (!isNonEmptyString(entry.type)) return skip('missing type');
  if (entry.type === 'notify_log_entry') return null; // Being notified is not usage.

  const agent = entry.agent;
  if (!isObject(agent) || !isNonEmptyString(agent.type)) return skip('missing agent');
  if (agent.type !== 'user_reference') return null; // A service or integration acted.
  if (!isNonEmptyString(agent.id)) return skip('missing agent id');

  const time = parseTimestamp(entry.created_at);
  if (time === null) return skip('missing or invalid created_at');

  const raw = String(entry.created_at);
  return { userId: agent.id, createdAt: raw.endsWith('Z') ? raw : formatTime(time), time };
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T.+(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function formatTime(time: number): string {
  return new Date(time).toISOString().replace('.000Z', 'Z');
}
