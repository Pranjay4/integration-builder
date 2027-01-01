import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAllPages } from './pagination.ts';
import { isJsonObject, nonEmptyString } from './types.ts';
import type { UsageRecord, UsageWindow } from './types.ts';
import { listUsers } from './users.ts';

const SECOND_MS = 1000;
/** A range rejected with a 400 is split no further than this before the error is reported. */
const MIN_REJECTED_RANGE_MS = 60 * 60 * SECOND_MS;

interface Activity {
  id: string;
  userId: string;
  createdAtMs: number;
}

interface Tally {
  count: number;
  lastMs: number;
}

export async function listUsage(
  client: Client,
  logger: Logger,
  window: UsageWindow,
): Promise<UsageRecord[]> {
  const sinceMs = Date.parse(window.since);
  const untilMs = Date.parse(window.until);
  if (!(sinceMs <= untilMs)) {
    throw new IntegrationError('BAD_RESPONSE', 'The usage window is not a valid ISO 8601 range');
  }

  const users = await listUsers(client, logger);
  const tallies = new Map<string, Tally>();
  for (const user of users) tallies.set(user.externalId, { count: 0, lastMs: -Infinity });

  const seenIds = new Set<string>();
  let unmatchedEntries = 0;

  await visitLogEntries(client, logger, sinceMs, untilMs, (record) => {
    const activity = parseActivity(record, logger);
    // Neighbouring slices share a boundary, so the same entry can arrive twice.
    if (activity === null || seenIds.has(activity.id)) return;
    seenIds.add(activity.id);

    const tally = tallies.get(activity.userId);
    if (tally === undefined) {
      unmatchedEntries++;
      return;
    }
    tally.count++;
    tally.lastMs = Math.max(tally.lastMs, activity.createdAtMs);
  });

  if (unmatchedEntries > 0) {
    logger.info('usage.unmatched_entries', { count: unmatchedEntries });
  }

  return Array.from(tallies, ([userExternalId, { count, lastMs }]) => ({
    userExternalId,
    activityCount: count,
    lastActivityAt: count > 0 ? new Date(lastMs).toISOString() : null,
  }));
}

/** Visits every log entry in the range, halving the range whenever it is too large for one query. */
async function visitLogEntries(
  client: Client,
  logger: Logger,
  sinceMs: number,
  untilMs: number,
  visit: (record: unknown) => void,
): Promise<void> {
  const records = await fetchSlice(client, sinceMs, untilMs);
  if (records !== null) {
    records.forEach((record) => visit(record));
    return;
  }

  // Split on whole seconds, the precision PagerDuty uses for created_at.
  const middleMs = Math.floor((sinceMs + untilMs) / 2 / SECOND_MS) * SECOND_MS;
  if (middleMs <= sinceMs || middleMs >= untilMs) {
    throw new IntegrationError(
      'BAD_RESPONSE',
      'PagerDuty has more log entries in one second than its API can list',
    );
  }
  logger.info('usage.split_range', {
    since: new Date(sinceMs).toISOString(),
    until: new Date(untilMs).toISOString(),
  });
  await visitLogEntries(client, logger, sinceMs, middleMs, visit);
  await visitLogEntries(client, logger, middleMs, untilMs, visit);
}

/** Returns null when the range has to be split into smaller ones. */
async function fetchSlice(
  client: Client,
  sinceMs: number,
  untilMs: number,
): Promise<unknown[] | null> {
  try {
    const { records, truncated } = await fetchAllPages(client, '/log_entries', 'log_entries', {
      since: new Date(sinceMs).toISOString(),
      until: new Date(untilMs).toISOString(),
    });
    return truncated ? null : records;
  } catch (error) {
    // The maximum date range is undocumented; a 400 may mean this one is too long.
    const rejected = error instanceof IntegrationError && error.status === 400;
    if (rejected && untilMs - sinceMs > MIN_REJECTED_RANGE_MS) return null;
    throw error;
  }
}

/** Returns null for entries that are malformed or that are not an action taken by a user. */
function parseActivity(record: unknown, logger: Logger): Activity | null {
  const skip = (reason: string, id: string | null): null => {
    logger.skipped('log_entry', reason, id);
    return null;
  };

  if (!isJsonObject(record)) return skip('not_an_object', null);
  const id = nonEmptyString(record['id']);
  if (id === null) return skip('missing_id', null);

  const type = nonEmptyString(record['type']);
  if (type === null) return skip('missing_type', id);
  // Being notified is not something the user did.
  if (type === 'notify_log_entry') return null;

  const agent = record['agent'];
  if (!isJsonObject(agent)) return skip('missing_agent', id);
  const agentType = nonEmptyString(agent['type']);
  if (agentType === null) return skip('missing_agent_type', id);
  if (agentType !== 'user_reference') return null;
  const userId = nonEmptyString(agent['id']);
  if (userId === null) return skip('missing_agent_id', id);

  // created_at uses the account time zone, so compare instants rather than strings.
  const createdAtMs = Date.parse(nonEmptyString(record['created_at']) ?? '');
  if (Number.isNaN(createdAtMs)) return skip('invalid_created_at', id);

  return { id, userId, createdAtMs };
}
