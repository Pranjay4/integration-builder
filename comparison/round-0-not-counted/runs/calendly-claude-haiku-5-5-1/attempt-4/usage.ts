import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { Parsed, SyncWindow, UsageRecord, User } from './types.ts';
import { badResponse } from './errors.ts';
import { isNonEmptyString, isObject, parsedFail, parsedOk, readAllPages } from './pagination.ts';

// When the provider reports exceeds_max_total_count, the window is split in half by time and each
// half is read again. Halves are never narrower than this many milliseconds.
const MIN_SPLIT_SPAN_MS = 1000;

interface Bounds {
  sinceMs: number;
  untilMs: number;
}

// Raw records that fall inside one window, plus how many returned records lay outside it.
interface WindowRead {
  records: unknown[];
  outsideWindow: number;
}

interface ActivityEntry {
  uri: string | null;
  occurredMs: number;
  namespaceName: string;
  action: string;
  actorUri: string | null;
}

interface Tally {
  count: number;
  lastMs: number | null;
}

// Counts activity-log entries per member for the window [since, until).
// Every member gets a record, including members with zero matches.
// Each entry has one actor, so it counts at most once. An entry is attributed only when its
// actor.uri equals a member's user.uri.
// Counting uses every page: total_count is not used.
export async function computeUsage(
  client: Client,
  logger: Logger,
  organization: string,
  users: User[],
  range: SyncWindow,
): Promise<UsageRecord[]> {
  const sinceMs = parseInstant(range.since, 'since');
  const untilMs = parseInstant(range.until, 'until');
  if (sinceMs >= untilMs) throw badResponse('invalid window: since must be before until');

  const read = await readWindow(client, logger, organization, { sinceMs, untilMs });
  const raws = read.records;

  const tallies = new Map<string, Tally>();
  for (const user of users) tallies.set(user.externalId, { count: 0, lastMs: null });

  const seenUris = new Set<string>();
  // Namespace and action are tallied for logging only. UsageRecord has no field for them.
  const breakdown = new Map<string, number>();
  const stats = {
    entriesRead: raws.length + read.outsideWindow,
    outsideWindow: read.outsideWindow,
    skipped: 0,
    duplicates: 0,
    unattributed: 0,
    notMembers: 0,
    cancelled: 0,
    matched: 0,
  };

  raws.forEach((raw, index) => {
    const parsed = parseEntry(raw);
    if (!parsed.ok) {
      stats.skipped += 1;
      logger.warn('skip_record', { kind: 'activity_entry', index, reason: parsed.reason });
      return;
    }
    const entry = parsed.value;

    if (entry.uri !== null) {
      if (seenUris.has(entry.uri)) {
        stats.duplicates += 1;
        logger.warn('skip_record', { kind: 'activity_entry', index, reason: 'duplicate entry' });
        return;
      }
      seenUris.add(entry.uri);
    }

    if (entry.actorUri === null) {
      stats.unattributed += 1;
      return;
    }

    const tally = tallies.get(entry.actorUri);
    if (tally === undefined) {
      // Actor is not a current member (left, removed, or a system or support actor).
      stats.notMembers += 1;
      return;
    }

    // Heuristic: the docs do not define a cancelled flag, so an action named *cancel* is excluded.
    if (/cancel/i.test(entry.action)) {
      stats.cancelled += 1;
      return;
    }

    tally.count += 1;
    if (tally.lastMs === null || entry.occurredMs > tally.lastMs) tally.lastMs = entry.occurredMs;
    stats.matched += 1;
    const key = `${entry.namespaceName}/${entry.action}`;
    breakdown.set(key, (breakdown.get(key) ?? 0) + 1);
  });

  logger.info('usage_summary', {
    members: users.length,
    ...stats,
    byNamespaceAction: Object.fromEntries(breakdown),
  });

  return users.map((user) => {
    const tally = tallies.get(user.externalId);
    const count = tally ? tally.count : 0;
    const lastMs = tally ? tally.lastMs : null;
    return {
      userExternalId: user.externalId,
      activityCount: count,
      lastActivityAt: lastMs === null ? null : toIso(lastMs),
    };
  });
}

// Reads every entry for the window [sinceMs, untilMs). The bounds are sent exactly as the window
// states them: min_occurred_at is the window start and max_occurred_at is the window end, both in
// the UTC format the docs show. The docs do not say whether the bounds are inclusive, so the
// results are then kept only if they fall in the half-open window [sinceMs, untilMs). Each entry
// therefore lands in exactly one window.
// `count` is not sent on this endpoint. The docs give no maximum for it, and the explicit value was
// refused here, so the provider's default page size is used and every page is still read.
// If the provider reports that the result set is too large to page through, the window is split
// in half by time and both halves are read again. Splitting only ever uses the half-open rule,
// so nothing is missed or counted twice.
async function readWindow(
  client: Client,
  logger: Logger,
  organization: string,
  bounds: Bounds,
): Promise<WindowRead> {
  const page = await readAllPages('activity_log_entries', (pageToken) =>
    client.getJson('/activity_log_entries', {
      organization,
      min_occurred_at: toIso(bounds.sinceMs),
      max_occurred_at: toIso(bounds.untilMs),
      page_token: pageToken,
    }),
  );

  if (!page.exceedsMaxTotalCount) return keepInWindow(page.records, bounds);

  const spanMs = bounds.untilMs - bounds.sinceMs;
  if (spanMs < 2 * MIN_SPLIT_SPAN_MS) {
    throw badResponse('activity window still exceeds the provider maximum and cannot be split further');
  }
  const midMs = bounds.sinceMs + Math.floor(spanMs / 2);
  logger.warn('window_split', { spanMs, reason: 'exceeds_max_total_count' });

  const first = await readWindow(client, logger, organization, { sinceMs: bounds.sinceMs, untilMs: midMs });
  const second = await readWindow(client, logger, organization, { sinceMs: midMs, untilMs: bounds.untilMs });
  return {
    records: first.records.concat(second.records),
    outsideWindow: first.outsideWindow + second.outsideWindow,
  };
}

function keepInWindow(records: unknown[], bounds: Bounds): WindowRead {
  const kept: unknown[] = [];
  let outsideWindow = 0;
  for (const raw of records) {
    const ms = occurredMsOf(raw);
    // Records without a readable occurred_at are kept so that parseEntry can report and skip them.
    if (ms !== null && (ms < bounds.sinceMs || ms >= bounds.untilMs)) {
      outsideWindow += 1;
    } else {
      kept.push(raw);
    }
  }
  return { records: kept, outsideWindow };
}

function occurredMsOf(raw: unknown): number | null {
  if (!isObject(raw) || !isNonEmptyString(raw.occurred_at)) return null;
  const ms = Date.parse(raw.occurred_at);
  return Number.isNaN(ms) ? null : ms;
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function parseInstant(value: string, label: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw badResponse(`invalid window: ${label} is not an ISO 8601 date`);
  return ms;
}

// Required: occurred_at, namespace, action. A missing or invalid one means the record is skipped.
// Actor problems are not skips: the entry is simply unattributed.
function parseEntry(raw: unknown): Parsed<ActivityEntry> {
  if (!isObject(raw)) return parsedFail('entry is not an object');

  const occurredAt = raw.occurred_at;
  if (!isNonEmptyString(occurredAt)) return parsedFail('occurred_at is missing');
  const occurredMs = Date.parse(occurredAt);
  if (Number.isNaN(occurredMs)) return parsedFail('occurred_at is not a date');

  const namespaceName = raw.namespace;
  if (!isNonEmptyString(namespaceName)) return parsedFail('namespace is missing');

  const action = raw.action;
  if (!isNonEmptyString(action)) return parsedFail('action is missing');

  const entryUri = raw.uri;
  const uri = isNonEmptyString(entryUri) ? entryUri : null;

  const actor = raw.actor;
  const actorUri = isObject(actor) && isNonEmptyString(actor.uri) ? actor.uri : null;

  return parsedOk({ uri, occurredMs, namespaceName, action, actorUri });
}
