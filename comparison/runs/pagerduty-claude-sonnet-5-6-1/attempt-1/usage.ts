import type { Client } from './client.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { fetchAll } from './pagination.ts';
import { isObject, isText } from './types.ts';
import type { UsageRecord, UsageWindow, User } from './types.ts';

// Split windows overlap, because whether since/until are inclusive is undocumented.
// Entries are de-duplicated by ID, so the overlap is never counted twice.
const OVERLAP_MS = 1000;

interface Tally {
  record: UsageRecord;
  lastMs: number;
}

async function readWindow(
  client: Client,
  fromMs: number,
  toMs: number,
  visit: (entry: unknown) => void,
): Promise<void> {
  const entries = await fetchAll(client, {
    path: '/log_entries',
    key: 'log_entries',
    query: {
      since: new Date(fromMs).toISOString(),
      until: new Date(toMs).toISOString(),
      is_overview: 'false',
      time_zone: 'Etc/UTC',
    },
    requestTotal: true,
  });
  if (entries !== null) {
    for (const entry of entries) visit(entry);
    return;
  }

  const middleMs = Math.floor((fromMs + toMs) / 2000) * 1000;
  if (middleMs - OVERLAP_MS <= fromMs || middleMs >= toMs) {
    throw new IntegrationError('UPSTREAM', 'Usage would be incomplete: window cannot be split');
  }
  await readWindow(client, fromMs, middleMs, visit);
  await readWindow(client, middleMs - OVERLAP_MS, toMs, visit);
}

export async function fetchUsage(
  client: Client,
  logger: Logger,
  users: User[],
  window: UsageWindow,
  startedAt: number,
): Promise<UsageRecord[]> {
  const sinceMs = Date.parse(window.since);
  const requestedUntilMs = Date.parse(window.until);
  if (Number.isNaN(sinceMs) || Number.isNaN(requestedUntilMs)) {
    throw new IntegrationError('BAD_RESPONSE', 'Invalid usage window');
  }
  const untilMs = Math.min(requestedUntilMs, startedAt);

  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, {
      record: { userExternalId: user.externalId, activityCount: 0, lastActivityAt: null },
      lastMs: -Infinity,
    });
  }
  const seen = new Set<string>();
  const unmatched = new Set<string>();

  function skip(id: string | null): void {
    logger.warn('pagerduty.record_skipped', { kind: 'log_entry', id });
  }

  function count(entry: unknown): void {
    if (!isObject(entry) || !isText(entry.id)) return skip(null);
    if (seen.has(entry.id)) return;
    seen.add(entry.id);

    const { id, type, created_at: createdAt, agent } = entry;
    if (!isText(type) || !isText(createdAt)) return skip(id);
    const createdMs = Date.parse(createdAt);
    if (Number.isNaN(createdMs)) return skip(id);
    if (createdMs < sinceMs || createdMs >= untilMs) return;
    // Being notified is not usage, and agent is optional.
    if (type === 'notify_log_entry' || agent === undefined || agent === null) return;
    if (!isObject(agent) || !isText(agent.type) || !isText(agent.id)) return skip(id);
    if (agent.type !== 'user_reference') return;

    const tally = tallies.get(agent.id);
    if (!tally) {
      unmatched.add(agent.id);
      return;
    }
    tally.record.activityCount += 1;
    if (createdMs > tally.lastMs) {
      tally.lastMs = createdMs;
      tally.record.lastActivityAt = createdAt;
    }
  }

  if (sinceMs < untilMs) await readWindow(client, sinceMs, untilMs, count);

  if (unmatched.size > 0) {
    logger.info('pagerduty.unmatched_agents', { agentIds: [...unmatched] });
  }
  return [...tallies.values()].map((tally) => tally.record);
}
