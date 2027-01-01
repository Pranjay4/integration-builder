import { IntegrationError } from './errors.ts';
import { fetchAll } from './pagination.ts';
import { isRecord, isText } from './types.ts';
import type { Client, Logger, UsageRecord, User } from './types.ts';

export interface Range {
  sinceMs: number;
  untilMs: number;
}

interface Meeting {
  uri: string;
  status: string;
  startTime: string;
  startMs: number;
  memberships: unknown[];
}

export function parseWindow(window: { since: string; until: string }): Range {
  const sinceMs = Date.parse(window.since);
  const untilMs = Date.parse(window.until);
  if (!(sinceMs <= untilMs)) {
    throw new IntegrationError('UPSTREAM', 'Invalid usage window');
  }
  return { sinceMs, untilMs };
}

// Calendly's documented format has microseconds.
function toApiTime(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}

function eventKey(item: unknown): string | null {
  return isRecord(item) && isText(item.uri) ? item.uri : null;
}

function toMeeting(item: unknown): Meeting | null {
  if (!isRecord(item)) return null;
  const { uri, status, start_time: startTime, event_memberships: memberships } = item;
  if (!isText(uri) || !isText(status) || !isText(startTime) || !Array.isArray(memberships)) return null;
  const startMs = Date.parse(startTime);
  return Number.isNaN(startMs) ? null : { uri, status, startTime, startMs, memberships };
}

function participantsOf(meeting: Meeting, log: Logger): Set<string> {
  const participants = new Set<string>();
  for (const membership of meeting.memberships) {
    if (isRecord(membership) && isText(membership.user)) participants.add(membership.user);
    else log.warn('record.skipped', { record: 'event_membership' });
  }
  return participants;
}

export async function fetchUsage(
  client: Client,
  log: Logger,
  organization: string,
  users: User[],
  range: Range,
): Promise<UsageRecord[]> {
  const query = {
    organization,
    // The docs do not say whether the bounds are inclusive. Ask from one second
    // early, then apply since <= start_time < until below.
    min_start_time: toApiTime(range.sinceMs - 1000),
    max_start_time: toApiTime(range.untilMs),
    status: 'active',
  };
  const items = await fetchAll(client, '/scheduled_events', query, eventKey);

  const records = new Map<string, UsageRecord>(
    users.map((user) => [
      user.externalId,
      { userExternalId: user.externalId, activityCount: 0, lastActivityAt: null },
    ]),
  );
  const counted = new Set<string>();
  const unmatched = new Set<string>();

  for (const item of items) {
    const meeting = toMeeting(item);
    if (!meeting) {
      log.warn('record.skipped', { record: 'scheduled_event' });
      continue;
    }
    if (meeting.status !== 'active' || counted.has(meeting.uri)) continue;
    if (meeting.startMs < range.sinceMs || meeting.startMs >= range.untilMs) continue;
    counted.add(meeting.uri);

    for (const participant of participantsOf(meeting, log)) {
      const record = records.get(participant);
      if (!record) {
        unmatched.add(participant);
        continue;
      }
      record.activityCount += 1;
      if (record.lastActivityAt === null || meeting.startMs > Date.parse(record.lastActivityAt)) {
        record.lastActivityAt = meeting.startTime;
      }
    }
  }

  if (unmatched.size > 0) log.info('usage.unmatched_participants', { count: unmatched.size });
  return [...records.values()];
}
