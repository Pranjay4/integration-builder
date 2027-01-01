import { IntegrationError } from './errors.ts';
import { listRecords } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { UsageRecord, UsageWindow, User } from './types.ts';

interface UsageInput {
  client: Client;
  logger: Logger;
  organization: string;
  users: User[];
  window: UsageWindow;
  now: number;
}

interface ScheduledEvent {
  uri: string;
  startTime: string;
  startMs: number;
  /** Distinct user URIs. */
  participants: Set<string>;
}

/** Counts active events per user whose start time is in [since, until), never later than now. */
export async function fetchUsage(input: UsageInput): Promise<UsageRecord[]> {
  const { client, logger, organization, users, window, now } = input;
  const sinceMs = parseWindowTime(window.since, 'since');
  // Upcoming meetings are not activity yet.
  const untilMs = Math.min(parseWindowTime(window.until, 'until'), now);

  const usage = new Map<string, UsageRecord>();
  for (const { externalId } of users) {
    usage.set(externalId, { userExternalId: externalId, activityCount: 0, lastActivityAt: null });
  }
  if (usage.size === 0 || sinceMs >= untilMs) return [...usage.values()];

  const query = {
    organization,
    status: 'active',
    // Calendly returns events "after" this time. Asking from 1 ms earlier keeps events that start
    // exactly at `since`; the check below enforces the real window.
    min_start_time: new Date(sinceMs - 1).toISOString(),
    max_start_time: new Date(untilMs).toISOString(),
  };
  const seenEvents = new Set<string>();
  const latestMs = new Map<string, number>();

  for await (const record of listRecords(client, '/scheduled_events', query)) {
    const event = parseEvent(record, logger);
    if (event === null || seenEvents.has(event.uri)) continue;
    seenEvents.add(event.uri);
    if (event.startMs < sinceMs || event.startMs >= untilMs) continue;

    for (const userUri of event.participants) {
      const entry = usage.get(userUri);
      if (entry === undefined) continue; // no longer a member of the organization
      entry.activityCount += 1;
      if (event.startMs > (latestMs.get(userUri) ?? -Infinity)) {
        latestMs.set(userUri, event.startMs);
        entry.lastActivityAt = event.startTime;
      }
    }
  }

  return [...usage.values()];
}

/** Returns null for events that must not be counted: canceled or malformed ones. */
function parseEvent(record: unknown, logger: Logger): ScheduledEvent | null {
  if (!isObject(record)) {
    logger.skipped('scheduled_event', 'not an object');
    return null;
  }
  if (record.status === 'canceled') return null;

  const { uri, start_time: startTime, event_memberships: memberships } = record;
  if (!isNonEmptyString(uri)) {
    logger.skipped('scheduled_event', 'missing uri');
    return null;
  }
  const startMs = isNonEmptyString(startTime) ? Date.parse(startTime) : NaN;
  if (!isNonEmptyString(startTime) || Number.isNaN(startMs)) {
    logger.skipped('scheduled_event', 'missing or invalid start_time');
    return null;
  }
  if (!Array.isArray(memberships)) {
    logger.skipped('scheduled_event', 'missing event_memberships');
    return null;
  }

  const participants = new Set<string>();
  for (const membership of memberships as unknown[]) {
    if (isObject(membership) && isNonEmptyString(membership.user)) {
      participants.add(membership.user);
    } else {
      logger.skipped('event_membership', 'missing user');
    }
  }
  return { uri, startTime, startMs, participants };
}

function parseWindowTime(value: string, field: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    // The contract has no code for invalid input; BAD_RESPONSE is the closest one.
    throw new IntegrationError('BAD_RESPONSE', `Usage window "${field}" is not a valid ISO 8601 time`);
  }
  return ms;
}
