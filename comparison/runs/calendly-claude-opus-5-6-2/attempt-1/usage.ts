import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { UsageRecord, UsageWindow, User } from './types.ts';

const BOUNDARY_MARGIN_MS = 1000;

interface Meeting {
  startTime: string;
  startMs: number;
  hosts: Set<string>;
}

interface Tally {
  count: number;
  lastMs: number;
  lastStartTime: string | null;
}

/** Counts active meetings per user that start in the window: since <= start < until. */
export async function fetchUsage(
  client: Client,
  logger: Logger,
  organization: string,
  users: User[],
  window: UsageWindow,
  nowMs: number,
): Promise<UsageRecord[]> {
  const sinceMs = parseWindowTime(window.since);
  // Meetings that have not started yet are not activity.
  const untilMs = Math.min(parseWindowTime(window.until), nowMs);

  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, { count: 0, lastMs: -Infinity, lastStartTime: null });
  }

  if (users.length > 0 && sinceMs < untilMs) {
    const events = await fetchAll(client, '/scheduled_events', {
      organization,
      // Calendly does not say whether the boundary is included, so ask for slightly more
      // and apply the exact window below.
      min_start_time: formatTime(sinceMs - BOUNDARY_MARGIN_MS),
      max_start_time: formatTime(untilMs),
      status: 'active',
      sort: 'start_time:asc',
    });

    for (const event of events) {
      const meeting = readMeeting(event, logger);
      if (meeting === null || meeting.startMs < sinceMs || meeting.startMs >= untilMs) continue;

      for (const host of meeting.hosts) {
        const tally = tallies.get(host);
        if (tally === undefined) continue; // no longer a user
        tally.count += 1;
        if (meeting.startMs >= tally.lastMs) {
          tally.lastMs = meeting.startMs;
          tally.lastStartTime = meeting.startTime;
        }
      }
    }
  }

  return [...tallies].map(([userExternalId, tally]) => ({
    userExternalId,
    activityCount: tally.count,
    lastActivityAt: tally.lastStartTime,
  }));
}

/** Returns null for canceled events and, after logging, for unusable ones. */
function readMeeting(event: unknown, logger: Logger): Meeting | null {
  if (!isRecord(event)) {
    logger.skipped('event', 'not_an_object', null);
    return null;
  }
  if (event.status === 'canceled') return null;
  if (!isNonEmptyString(event.uri)) {
    logger.skipped('event', 'missing_uri', null);
    return null;
  }
  const startTime = event.start_time;
  const startMs = isNonEmptyString(startTime) ? Date.parse(startTime) : NaN;
  if (!isNonEmptyString(startTime) || Number.isNaN(startMs)) {
    logger.skipped('event', 'missing_or_invalid_start_time', event.uri);
    return null;
  }
  if (!Array.isArray(event.event_memberships)) {
    logger.skipped('event', 'missing_event_memberships', event.uri);
    return null;
  }

  const hosts = new Set<string>();
  for (const membership of event.event_memberships) {
    if (isRecord(membership) && isNonEmptyString(membership.user)) {
      hosts.add(membership.user);
    } else {
      // The other hosts of this event are still credited.
      logger.skipped('event_membership', 'missing_user', event.uri);
    }
  }
  return { startTime, startMs, hosts };
}

function parseWindowTime(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new IntegrationError('BAD_RESPONSE', 'The usage window must use ISO 8601 UTC times');
  }
  return ms;
}

// Calendly documents microsecond precision: 2020-01-02T03:04:05.678123Z
function formatTime(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}
