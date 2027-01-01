import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { UsageRecord, UsageWindow } from './types.ts';
import { IntegrationError } from './errors.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import { fetchOrganization, fetchUsers } from './users.ts';

interface ScheduledEvent {
  uri: string;
  status: string;
  startMs: number;
  memberships: unknown[];
}

/**
 * Usage is the number of active scheduled events hosted by a user that start in the window.
 * The window includes `since` and excludes `until`, so adjacent windows never overlap.
 */
export async function listUsage(client: Client, log: Logger, window: UsageWindow): Promise<UsageRecord[]> {
  const sinceMs = Date.parse(window.since);
  const untilMs = Date.parse(window.until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs) || sinceMs > untilMs) {
    // The contract has no code for bad input; BAD_RESPONSE is the closest one.
    throw new IntegrationError('BAD_RESPONSE', 'Usage window must be two ISO 8601 times with since before until');
  }

  const organization = await fetchOrganization(client);
  const users = await fetchUsers(client, log, organization);
  const records = await fetchAll(
    client,
    '/scheduled_events',
    {
      organization,
      status: 'active',
      // The docs suggest an event starting exactly at min_start_time is left out.
      // Ask from 1 ms earlier and apply the exact window below.
      min_start_time: formatTime(sinceMs - 1),
      max_start_time: formatTime(untilMs),
    },
    (record) => (isObject(record) ? record.uri : undefined),
  );

  const totals = new Map(users.map((user) => [user.externalId, { count: 0, lastMs: -Infinity }]));
  const countedEvents = new Set<string>();

  records.forEach((record, index) => {
    const event = toEvent(record);
    if (event === null) {
      log.skipped({
        recordType: 'scheduled_event',
        index,
        reason: 'missing or invalid uri, status, start_time or event_memberships',
      });
      return;
    }
    if (event.status !== 'active' || event.startMs < sinceMs || event.startMs >= untilMs) return;
    if (countedEvents.has(event.uri)) return;
    countedEvents.add(event.uri);

    const hosts = new Set<string>();
    for (const membership of event.memberships) {
      if (isObject(membership) && isNonEmptyString(membership.user)) {
        hosts.add(membership.user);
      } else {
        log.skipped({ recordType: 'event_membership', index, reason: 'missing user' });
      }
    }

    for (const host of hosts) {
      const total = totals.get(host);
      if (total === undefined) continue; // No longer a user.
      total.count += 1;
      total.lastMs = Math.max(total.lastMs, event.startMs);
    }
  });

  return [...totals].map(([userExternalId, { count, lastMs }]) => ({
    userExternalId,
    activityCount: count,
    lastActivityAt: count === 0 ? null : new Date(lastMs).toISOString(),
  }));
}

function toEvent(record: unknown): ScheduledEvent | null {
  if (!isObject(record)) return null;
  const { uri, status, start_time: startTime, event_memberships: memberships } = record;
  if (!isNonEmptyString(uri) || !isNonEmptyString(status) || !isNonEmptyString(startTime)) return null;
  if (!Array.isArray(memberships)) return null;
  const startMs = Date.parse(startTime);
  if (Number.isNaN(startMs)) return null;
  return { uri, status, startMs, memberships };
}

/** Calendly documents times with six fractional digits, e.g. 2020-01-02T03:04:05.678123Z. */
function formatTime(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}
