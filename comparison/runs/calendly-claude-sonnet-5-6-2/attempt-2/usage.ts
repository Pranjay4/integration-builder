import type { Client } from './client.ts';
import { badResponse, IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import type { UsageRecord } from './types.ts';
import { fetchContext, fetchMemberships } from './users.ts';

// Boundary inclusivity is undocumented: query wider, then filter to [since, until).
const QUERY_MARGIN_MS = 1000;

// Calendly's documented format has six fractional digits.
function formatTime(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '000Z');
}

function eventKey(item: unknown): unknown {
  return isRecord(item) ? item.uri : null;
}

export async function fetchUsage(
  client: Client,
  logger: Logger,
  window: { since: string; until: string },
): Promise<UsageRecord[]> {
  const sinceMs = Date.parse(window.since);
  const untilMs = Date.parse(window.until);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || sinceMs > untilMs) {
    throw badResponse('Invalid usage window.');
  }

  const { organizationUri, userUri } = await fetchContext(client);
  const { users, roles } = await fetchMemberships(client, logger, organizationUri);
  // Nobody to report on, so organization-wide events are not needed.
  if (users.length === 0) return [];

  // Reject only a role we can actually see. If it is unknown, Calendly still
  // enforces admin access on the events request with a 403.
  const role = roles.get(userUri);
  if (role === undefined) {
    logger.warn('role_unverified');
  } else if (role !== 'admin' && role !== 'owner') {
    throw new IntegrationError(
      'PERMISSION',
      'Usage needs a Calendly connection made by an organization admin or owner.',
    );
  }

  const events = await fetchAll(
    client,
    '/scheduled_events',
    {
      organization: organizationUri,
      min_start_time: formatTime(sinceMs - QUERY_MARGIN_MS),
      max_start_time: formatTime(untilMs + QUERY_MARGIN_MS),
      status: 'active',
      sort: 'start_time:asc',
    },
    eventKey,
  );

  const records = new Map<string, UsageRecord>(
    users.map((user) => [
      user.externalId,
      { userExternalId: user.externalId, activityCount: 0, lastActivityAt: null },
    ]),
  );
  const countedEvents = new Set<string>();
  const unmatchedHosts = new Set<string>();
  const unmatchedEvents = new Set<string>();

  for (const event of events) {
    if (
      !isRecord(event) ||
      !isNonEmptyString(event.uri) ||
      !isNonEmptyString(event.start_time) ||
      !Number.isFinite(Date.parse(event.start_time)) ||
      !isNonEmptyString(event.status) ||
      !Array.isArray(event.event_memberships)
    ) {
      logger.warn('record_skipped', { record: 'scheduled_event', reason: 'missing_field' });
      continue;
    }
    const startTime = event.start_time;
    const startMs = Date.parse(startTime);
    if (event.status !== 'active' || startMs < sinceMs || startMs >= untilMs) continue;
    if (countedEvents.has(event.uri)) continue;
    countedEvents.add(event.uri);

    const hosts = new Set<string>();
    for (const membership of event.event_memberships) {
      if (isRecord(membership) && isNonEmptyString(membership.user)) {
        hosts.add(membership.user);
      } else {
        logger.warn('record_skipped', { record: 'event_membership', reason: 'missing_user' });
      }
    }

    for (const host of hosts) {
      const record = records.get(host);
      if (!record) {
        unmatchedHosts.add(host);
        unmatchedEvents.add(event.uri);
        continue;
      }
      record.activityCount += 1;
      if (record.lastActivityAt === null || startMs > Date.parse(record.lastActivityAt)) {
        record.lastActivityAt = startTime;
      }
    }
  }

  if (unmatchedHosts.size > 0) {
    logger.info('unmatched_hosts', {
      hostCount: unmatchedHosts.size,
      eventCount: unmatchedEvents.size,
    });
  }
  return [...records.values()];
}
