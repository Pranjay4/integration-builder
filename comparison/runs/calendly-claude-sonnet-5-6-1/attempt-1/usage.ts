import type { Get } from './client.ts';
import type { Logger } from './logger.ts';
import { fetchAllPages } from './pagination.ts';
import { isNonEmptyString, isObject } from './types.ts';
import type { UsageRecord, UsageWindow } from './types.ts';
import { fetchUsers, getOrganizationUri } from './users.ts';

interface Meeting {
  uri: string;
  startTime: string;
  hosts: Set<string>;
}

// Calendly documents times with six fractional digits, e.g. 2020-01-02T03:04:05.678123Z.
function toCalendlyTime(iso: string): string {
  const ms = Date.parse(iso);
  // An unparseable value is sent unchanged so that Calendly rejects it.
  return Number.isNaN(ms) ? iso : new Date(ms).toISOString().replace('Z', '000Z');
}

function parseMeeting(event: unknown, log: Logger): Meeting | null {
  if (!isObject(event)) return null;
  const { uri, start_time: startTime, event_memberships: memberships } = event;
  if (!isNonEmptyString(uri) || !isNonEmptyString(startTime) || Number.isNaN(Date.parse(startTime))) return null;
  if (!Array.isArray(memberships)) return null;

  const hosts = new Set<string>();
  for (const membership of memberships) {
    if (isObject(membership) && isNonEmptyString(membership.user)) hosts.add(membership.user);
    else log.warn('record_skipped', { record: 'event_membership' });
  }
  return { uri, startTime, hosts };
}

export async function fetchUsage(get: Get, log: Logger, window: UsageWindow): Promise<UsageRecord[]> {
  const organization = await getOrganizationUri(get);
  const users = await fetchUsers(get, log, organization);
  const records = new Map<string, UsageRecord>(
    users.map((user) => [user.externalId, { userExternalId: user.externalId, activityCount: 0, lastActivityAt: null }]),
  );

  const events = await fetchAllPages(
    get,
    '/scheduled_events',
    {
      organization,
      min_start_time: toCalendlyTime(window.since),
      max_start_time: toCalendlyTime(window.until),
      status: 'active',
    },
    (item) => (isObject(item) ? item.uri : undefined),
  );

  const counted = new Set<string>();
  const unmatched = new Set<string>();
  for (const event of events) {
    if (isObject(event) && event.status === 'canceled') continue;
    const meeting = parseMeeting(event, log);
    if (meeting === null) {
      log.warn('record_skipped', { record: 'scheduled_event' });
      continue;
    }
    if (counted.has(meeting.uri)) continue;
    counted.add(meeting.uri);

    for (const host of meeting.hosts) {
      const record = records.get(host);
      if (record === undefined) {
        unmatched.add(host);
        continue;
      }
      record.activityCount++;
      if (record.lastActivityAt === null || Date.parse(meeting.startTime) > Date.parse(record.lastActivityAt)) {
        record.lastActivityAt = meeting.startTime;
      }
    }
  }

  if (unmatched.size > 0) {
    log.info('unmatched_event_hosts', { count: unmatched.size, userUris: [...unmatched] });
  }
  return [...records.values()];
}
