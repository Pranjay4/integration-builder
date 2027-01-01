import type { Client } from './client.ts';
import { isNonEmptyString, isRecord, readListPage } from './client.ts';
import type { Logger } from './logger.ts';
import type { Ctx, User, UsageRecord, UsageWindow } from './types.ts';
import { makeError } from './errors.ts';
import { scanOffsetPages } from './pagination.ts';
import type { PageItem, PageResult } from './pagination.ts';

const LOG_PAGE_LIMIT = 100;
// Classic pagination: offset + limit must stay at or below 10000.
const MAX_OFFSET_END = 10000;
// Split windows overlap by this much so that an entry sitting on a split point is never missed,
// whichever way the (undocumented) inclusivity of since/until falls. Duplicates are removed by id.
const SPLIT_OVERLAP_MS = 1000;
// Windows at or below this span are not split further.
const MIN_SPLIT_SPAN_MS = 4000;
// Entry types that are not usage, per the customer's rule.
const EXCLUDED_TYPES: string[] = ['assign_log_entry', 'notify_log_entry'];

// Only entries that can count are kept; null marks an entry that is seen but never counted.
interface CountedEntry {
  userId: string;
  createdAt: string;
  createdMs: number;
}
type EntryValue = CountedEntry | null;

interface Tally {
  count: number;
  lastMs: number;
  lastAt: string | null;
}

export async function computeUsage(
  ctx: Ctx,
  client: Client,
  logger: Logger,
  users: User[],
  window: UsageWindow,
): Promise<UsageRecord[]> {
  const sinceMs = parseBound(window.since, 'since');
  let untilMs = parseBound(window.until, 'until');

  // An end time in the past keeps the result set stable during the scan.
  const nowMs = ctx.now();
  if (untilMs > nowMs) {
    logger.info('until_clamped', { reason: 'until_in_future' });
    untilMs = nowMs;
  }

  const entries = new Map<string, EntryValue>();
  if (untilMs > sinceMs) {
    await collectWindow(client, logger, sinceMs, untilMs, entries);
  }

  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, { count: 0, lastMs: 0, lastAt: null });
  }

  for (const entry of entries.values()) {
    if (entry === null) {
      continue;
    }
    const tally = tallies.get(entry.userId);
    if (tally === undefined) {
      continue; // not a current user
    }
    tally.count += 1;
    if (tally.lastAt === null || entry.createdMs > tally.lastMs) {
      tally.lastMs = entry.createdMs;
      tally.lastAt = entry.createdAt;
    }
  }

  return users.map((user) => {
    const tally = tallies.get(user.externalId);
    return {
      userExternalId: user.externalId,
      activityCount: tally ? tally.count : 0,
      lastActivityAt: tally ? tally.lastAt : null,
    };
  });
}

// Scans [sinceMs, untilMs]. If the window holds more than 10000 entries, it is split in two
// overlapping halves and each half is scanned again. Partial results of a split window are discarded.
async function collectWindow(
  client: Client,
  logger: Logger,
  sinceMs: number,
  untilMs: number,
  out: Map<string, EntryValue>,
): Promise<void> {
  const since = formatIso(sinceMs);
  const until = formatIso(untilMs);

  const scan = await scanOffsetPages<EntryValue>({
    limit: LOG_PAGE_LIMIT,
    maxEnd: MAX_OFFSET_END,
    fetchPage: (offset, limit) => fetchLogPage(client, logger, since, until, offset, limit),
  });

  if (scan.complete) {
    for (const [key, value] of scan.items) {
      if (!out.has(key)) {
        out.set(key, value);
      }
    }
    return;
  }

  const span = untilMs - sinceMs;
  if (span <= MIN_SPLIT_SPAN_MS) {
    throw makeError('BAD_RESPONSE', 'More than 10000 log entries fall in a window too small to split');
  }
  const mid = sinceMs + Math.floor(span / 2);
  logger.info('split_window', { span_ms: span });
  await collectWindow(client, logger, sinceMs, mid + SPLIT_OVERLAP_MS, out);
  await collectWindow(client, logger, mid - SPLIT_OVERLAP_MS, untilMs, out);
}

async function fetchLogPage(
  client: Client,
  logger: Logger,
  since: string,
  until: string,
  offset: number,
  limit: number,
): Promise<PageResult<EntryValue>> {
  const body = await client.get('/log_entries', { since, until, limit, offset });
  const page = readListPage(body, 'log_entries');
  const items: PageItem<EntryValue>[] = [];
  page.records.forEach((raw, index) => {
    const parsed = parseLogEntry(raw);
    if (parsed === null) {
      logger.warn('skip_record', {
        entity: 'log_entry',
        position: offset + index,
        reason: 'missing_or_invalid_field',
      });
      return;
    }
    items.push(parsed);
  });
  return { rawCount: page.records.length, items, more: page.more };
}

// Required: id, type, created_at, agent. agent.id is required when agent.type is user_reference.
function parseLogEntry(raw: unknown): PageItem<EntryValue> | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = raw.id;
  const type = raw.type;
  const createdAt = raw.created_at;
  const agent = raw.agent;
  if (!isNonEmptyString(id) || !isNonEmptyString(type) || !isNonEmptyString(createdAt)) {
    return null;
  }
  if (!isRecord(agent) || !isNonEmptyString(agent.type)) {
    return null;
  }
  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) {
    return null;
  }

  const agentId = agent.id;
  if (agent.type === 'user_reference') {
    if (!isNonEmptyString(agentId)) {
      return null;
    }
    if (!isExcludedType(type)) {
      return { key: id, value: { userId: agentId, createdAt, createdMs } };
    }
  }
  // Service and integration actions are not attributed to a user.
  return { key: id, value: null };
}

function isExcludedType(type: string): boolean {
  // /cancel/ is a conservative reading of the customer's "do not count cancelled activity" rule.
  return EXCLUDED_TYPES.includes(type) || /cancel/i.test(type);
}

function parseBound(value: string, name: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    // Closest documented code for an invalid input window.
    throw makeError('BAD_RESPONSE', `Window bound "${name}" is not a valid ISO 8601 date-time`);
  }
  return ms;
}

// ISO 8601 UTC. Whole seconds use the documented form without milliseconds.
function formatIso(ms: number): string {
  const iso = new Date(ms).toISOString();
  return iso.endsWith('.000Z') ? `${iso.slice(0, -5)}Z` : iso;
}
