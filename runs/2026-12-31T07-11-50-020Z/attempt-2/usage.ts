import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { UsageRecord, UsageWindow } from './types.ts';
import { codedError } from './errors.ts';
import { MAX_OFFSET_PLUS_LIMIT, PAGE_LIMIT, isRecord, parsePage, readAllPages } from './pagination.ts';
import type { RawPage } from './pagination.ts';
import { listUsers } from './users.ts';

// Customer rule: being notified or assigned is not usage.
const EXCLUDED_ENTRY_TYPES: ReadonlySet<string> = new Set(['notify_log_entry', 'assign_log_entry']);

interface Span {
  sinceMs: number;
  untilMs: number;
}

interface Tally {
  externalId: string;
  count: number;
  lastMs: number | null;
}

interface Scan {
  client: Client;
  log: Logger;
  tallies: Map<string, Tally>;
  counted: Set<string>;
}

// Window is treated as [since, until). Entries are counted once by log entry id across all windows.
export async function listUsage(client: Client, log: Logger, window: UsageWindow): Promise<UsageRecord[]> {
  const sinceMs = Date.parse(window.since);
  const untilMs = Date.parse(window.until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) {
    throw codedError('UPSTREAM', 'Usage window since/until must be ISO 8601 date-times');
  }

  const users = await listUsers(client, log);
  const scan: Scan = { client, log, tallies: new Map<string, Tally>(), counted: new Set<string>() };
  for (const user of users) {
    scan.tallies.set(user.externalId, { externalId: user.externalId, count: 0, lastMs: null });
  }

  // An empty or inverted window has no entries, so every user still gets a zero record.
  if (sinceMs < untilMs) {
    await scanSpan(scan, { sinceMs, untilMs });
  }

  return Array.from(scan.tallies.values()).map((tally) => ({
    userExternalId: tally.externalId,
    activityCount: tally.count,
    lastActivityAt: tally.lastMs === null ? null : new Date(tally.lastMs).toISOString(),
  }));
}

// Loads the first page with total=true. If the window holds more than 10000 entries, it is split
// in half by time (whole seconds) and each half is scanned the same way.
async function scanSpan(scan: Scan, span: Span): Promise<void> {
  const first = await loadEntries(scan.client, span, 0, true);
  const total = first.meta.total;
  if (total === null) {
    throw codedError('BAD_RESPONSE', 'log_entries response has no total although total=true was sent');
  }

  if (total > MAX_OFFSET_PLUS_LIMIT) {
    const mid = splitPoint(span);
    if (mid === null) {
      throw codedError(
        'UPSTREAM',
        'More than 10000 log entries in a span of one second or less; the window cannot be split further',
      );
    }
    scan.log.info('window_split', {
      since: isoBound(span.sinceMs),
      until: isoBound(span.untilMs),
      total,
      splitAt: isoBound(mid),
    });
    await scanSpan(scan, { sinceMs: span.sinceMs, untilMs: mid });
    await scanSpan(scan, { sinceMs: mid, untilMs: span.untilMs });
    return;
  }

  const entries = await readAllPages(
    (offset) => loadEntries(scan.client, span, offset, false),
    readEntryId,
    first,
  );
  for (let index = 0; index < entries.length; index++) {
    countEntry(scan, span, entries[index], index);
  }
}

async function loadEntries(client: Client, span: Span, offset: number, withTotal: boolean): Promise<RawPage> {
  const query: Record<string, string> = {
    since: isoBound(span.sinceMs),
    until: isoBound(span.untilMs),
    is_overview: 'false',
    limit: String(PAGE_LIMIT),
    offset: String(offset),
  };
  if (withTotal) {
    query.total = 'true';
  }
  const body = await client.get('/log_entries', query);
  return parsePage(body, 'log_entries');
}

// Counts one entry if it is a user action, in the window, by a listed user, and not seen before.
function countEntry(scan: Scan, span: Span, raw: unknown, index: number): void {
  if (!isRecord(raw)) {
    skipEntry(scan.log, index, null, 'not_an_object');
    return;
  }
  const id = raw.id;
  const type = raw.type;
  const createdAt = raw.created_at;
  if (typeof id !== 'string' || id === '' || typeof type !== 'string' || typeof createdAt !== 'string') {
    skipEntry(scan.log, index, typeof id === 'string' ? id : null, 'missing_required_field');
    return;
  }

  // Entries with no agent, or with a service or integration agent, are not user activity.
  const agent = raw.agent;
  if (!isRecord(agent) || agent.type !== 'user_reference') {
    return;
  }
  const agentId = agent.id;
  if (typeof agentId !== 'string' || agentId === '') {
    skipEntry(scan.log, index, id, 'missing_agent_id');
    return;
  }

  if (EXCLUDED_ENTRY_TYPES.has(type)) {
    return;
  }

  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) {
    skipEntry(scan.log, index, id, 'invalid_created_at');
    return;
  }
  if (createdMs < span.sinceMs || createdMs >= span.untilMs) {
    return;
  }

  // Activity by people who are not in the current user list is ignored.
  const tally = scan.tallies.get(agentId);
  if (tally === undefined) {
    return;
  }

  if (scan.counted.has(id)) {
    return;
  }
  scan.counted.add(id);

  tally.count += 1;
  if (tally.lastMs === null || createdMs > tally.lastMs) {
    tally.lastMs = createdMs;
  }
}

// Returns a whole-second split point strictly inside the span, or null if none exists.
function splitPoint(span: Span): number | null {
  let mid = Math.floor((span.sinceMs + span.untilMs) / 2000) * 1000;
  if (mid <= span.sinceMs) {
    mid += 1000;
  }
  if (mid <= span.sinceMs || mid >= span.untilMs) {
    return null;
  }
  return mid;
}

// ISO 8601 UTC with a Z suffix, without a zero fraction (for example 2026-12-01T00:00:00Z).
function isoBound(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

function readEntryId(item: unknown): string | null {
  if (!isRecord(item)) {
    return null;
  }
  const id = item.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

function skipEntry(log: Logger, index: number, entryId: string | null, reason: string): void {
  log.warn('record_skipped', { entity: 'log_entry', index, entryId, reason });
}
