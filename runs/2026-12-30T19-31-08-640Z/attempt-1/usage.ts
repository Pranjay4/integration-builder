import { IntegrationError } from './errors.ts';
import { paginate } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import { fetchOrganization, fetchUsers } from './users.ts';
import type { Logger } from './logger.ts';
import type { Client, UsageRecord, UsageWindow } from './types.ts';

interface MeetingEvent {
  uri: string;
  startTime: string;
  startMs: number;
  userUris: Set<string>;
}

interface Tally {
  count: number;
  lastMs: number;
  lastAt: string | null;
}

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Counts active scheduled events per user, where since <= start_time < until.
 * The window is cut off at the current time so that future meetings are not counted.
 */
export async function fetchUsage(
  client: Client,
  logger: Logger,
  window: UsageWindow,
  nowMs: number,
): Promise<UsageRecord[]> {
  const sinceMs = parseWindowBound(window.since, 'since');
  const untilMs = Math.min(parseWindowBound(window.until, 'until'), nowMs);

  const organization = await fetchOrganization(client);
  const users = await fetchUsers(client, logger, organization);
  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, { count: 0, lastMs: -Infinity, lastAt: null });
  }

  if (tallies.size > 0 && sinceMs < untilMs) {
    const records = paginate(client, '/scheduled_events', {
      organization,
      // Calendly returns events "after" this time. Asking from 1 ms earlier keeps an event that
      // starts exactly at the window start; the check below removes anything too early.
      min_start_time: formatUtc(sinceMs - 1),
      max_start_time: formatUtc(untilMs),
      status: 'active',
    });
    const seenEvents = new Set<string>();

    for await (const record of records) {
      if (isObject(record) && record.status === 'canceled') continue;
      const event = parseEvent(record, logger);
      if (event === null || seenEvents.has(event.uri)) continue;
      seenEvents.add(event.uri);
      if (event.startMs < sinceMs || event.startMs >= untilMs) continue;

      for (const userUri of event.userUris) {
        const tally = tallies.get(userUri);
        if (tally === undefined) continue; // no longer a member
        tally.count += 1;
        if (event.startMs > tally.lastMs) {
          tally.lastMs = event.startMs;
          tally.lastAt = event.startTime;
        }
      }
    }
  }

  return Array.from(tallies, ([userExternalId, tally]) => ({
    userExternalId,
    activityCount: tally.count,
    lastActivityAt: tally.lastAt,
  }));
}

function parseEvent(record: unknown, logger: Logger): MeetingEvent | null {
  if (!isObject(record)) {
    logger.skipped('event', 'event');
    return null;
  }
  const { uri, start_time: startTime, event_memberships: memberships } = record;
  if (!isNonEmptyString(uri)) {
    logger.skipped('event', 'uri');
    return null;
  }
  const startMs =
    typeof startTime === 'string' && ISO_WITH_ZONE.test(startTime) ? Date.parse(startTime) : NaN;
  if (typeof startTime !== 'string' || Number.isNaN(startMs)) {
    logger.skipped('event', 'start_time');
    return null;
  }
  if (!Array.isArray(memberships)) {
    logger.skipped('event', 'event_memberships');
    return null;
  }

  const userUris = new Set<string>();
  for (const membership of memberships) {
    if (isObject(membership) && isNonEmptyString(membership.user)) {
      userUris.add(membership.user);
    } else {
      // The event's other participants are still credited.
      logger.skipped('event_membership', 'user');
    }
  }

  return {
    uri,
    startTime: startTime.endsWith('Z') ? startTime : new Date(startMs).toISOString(),
    startMs,
    userUris,
  };
}

function parseWindowBound(value: string, name: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    // The contract has no code for invalid input; BAD_RESPONSE is the closest one it allows.
    throw new IntegrationError('BAD_RESPONSE', `Usage window "${name}" is not an ISO 8601 date`);
  }
  return ms;
}

// Calendly documents microsecond precision, for example 2020-01-02T03:04:05.678123Z.
function formatUtc(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}
