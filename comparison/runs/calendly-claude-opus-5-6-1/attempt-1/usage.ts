import { IntegrationError } from './errors.ts';
import { paginate } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import { fetchOrganization, fetchUsers } from './users.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { UsageRecord, UsageWindow } from './types.ts';

interface ScheduledEvent {
  uri: string;
  status: 'active' | 'canceled';
  startTime: string;
  startMs: number;
  memberships: unknown[];
}

interface Tally {
  count: number;
  latestMs: number;
  latestAt: string | null;
}

/**
 * Counts, per current member, the distinct active events that start in the window.
 * The window includes `since` and excludes `until`, so adjacent windows never count an event twice.
 */
export async function fetchUsage(
  client: Client,
  log: Logger,
  window: UsageWindow,
  nowMs: number,
): Promise<UsageRecord[]> {
  const sinceMs = parseWindowTime(window.since, 'since');
  const requestedUntilMs = parseWindowTime(window.until, 'until');
  if (sinceMs > requestedUntilMs) {
    throw new IntegrationError('BAD_RESPONSE', 'Invalid usage window: since is later than until');
  }
  // Meetings that have not started yet are not activity.
  const untilMs = Math.min(requestedUntilMs, nowMs);

  const organization = await fetchOrganization(client);
  const users = await fetchUsers(client, log, organization);
  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, { count: 0, latestMs: -Infinity, latestAt: null });
  }

  if (sinceMs < untilMs) {
    const events = paginate(client, '/scheduled_events', {
      organization,
      status: 'active',
      // Calendly returns events "after" this time, so ask from 1 ms earlier to include `since`
      // itself. The exact window is enforced below.
      min_start_time: toCalendlyTime(sinceMs - 1),
      max_start_time: toCalendlyTime(untilMs),
    });
    const counted = new Set<string>();

    for await (const record of events) {
      const event = toEvent(record);
      if (event === null) {
        log.skipped('scheduled_event', 'missing or invalid required field', record);
        continue;
      }
      if (event.status === 'canceled' || event.startMs < sinceMs || event.startMs >= untilMs) continue;
      if (counted.has(event.uri)) continue;
      counted.add(event.uri);
      creditMembers(event, record, tallies, log);
    }
  }

  return [...tallies].map(([userExternalId, tally]) => ({
    userExternalId,
    activityCount: tally.count,
    lastActivityAt: tally.latestAt,
  }));
}

function creditMembers(event: ScheduledEvent, record: unknown, tallies: Map<string, Tally>, log: Logger): void {
  const participants = new Set<string>();
  for (const membership of event.memberships) {
    if (isObject(membership) && isNonEmptyString(membership.user)) {
      participants.add(membership.user);
    } else {
      log.skipped('event_membership', 'missing user uri', record);
    }
  }

  for (const participant of participants) {
    const tally = tallies.get(participant);
    if (tally === undefined) continue; // no longer a member
    tally.count += 1;
    if (event.startMs > tally.latestMs) {
      tally.latestMs = event.startMs;
      tally.latestAt = event.startTime;
    }
  }
}

function toEvent(record: unknown): ScheduledEvent | null {
  if (!isObject(record)) return null;
  const { uri, status, start_time: startTime, event_memberships: memberships } = record;
  if (!isNonEmptyString(uri) || !isNonEmptyString(startTime) || !Array.isArray(memberships)) return null;
  if (status !== 'active' && status !== 'canceled') return null;
  const startMs = Date.parse(startTime);
  if (Number.isNaN(startMs)) return null;
  return { uri, status, startTime, startMs, memberships };
}

function parseWindowTime(value: string, field: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new IntegrationError('BAD_RESPONSE', `Invalid usage window: ${field} is not an ISO 8601 time`);
  }
  return ms;
}

// Calendly documents UTC times with microseconds, e.g. 2020-01-02T03:04:05.678123Z.
function toCalendlyTime(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}
