import { IntegrationError } from './errors.ts';
import { readCursorPages } from './pagination.ts';
import { isNonEmptyString, isRecord } from './types.ts';
import { listUsers } from './users.ts';
import type { Client } from './client.ts';
import type { Logger } from './logger.ts';
import type { JsonObject, UsageRecord, UsageWindow } from './types.ts';

const PATH = '/audit/records';
/** PagerDuty accepts at most 31 days between since and until. */
const MAX_CHUNK_MS = 31 * 24 * 60 * 60 * 1000;

interface TimeRange {
  start: number;
  end: number;
}

interface Tally {
  count: number;
  lastMs: number;
  lastAt: string | null;
}

/**
 * Counts CONFIGURATION CHANGES per user, taken from the audit trail.
 *
 * This is a stand-in. It is not the number of incident log entries, because the supplied spec has no
 * endpoint for those. Do not present it as incident activity.
 */
export async function listUsage(
  client: Client,
  logger: Logger,
  window: UsageWindow,
): Promise<UsageRecord[]> {
  const range = parseWindow(window);
  const users = await listUsers(client, logger);
  const tallies = new Map<string, Tally>();
  for (const user of users) {
    tallies.set(user.externalId, { count: 0, lastMs: -Infinity, lastAt: null });
  }

  // Shared by all chunks, because a record on a boundary can be returned by both neighbours.
  const seenRecords = new Set<string>();

  for (const chunk of splitRange(range)) {
    const params = {
      since: new Date(chunk.start).toISOString(),
      until: new Date(chunk.end).toISOString(),
      actor_type: 'user_reference',
    };
    for await (const row of readCursorPages(client, PATH, 'records', params)) {
      if (!isRecord(row) || !isNonEmptyString(row.id)) {
        logger.skipped({ path: PATH, reason: 'missing id' });
        continue;
      }
      if (seenRecords.has(row.id)) {
        continue;
      }
      seenRecords.add(row.id);
      countRecord(row, row.id, range, tallies, logger);
    }
  }

  return [...tallies].map(([userExternalId, tally]) => ({
    userExternalId,
    activityCount: tally.count,
    lastActivityAt: tally.lastAt,
  }));
}

function countRecord(
  record: JsonObject,
  recordId: string,
  range: TimeRange,
  tallies: Map<string, Tally>,
  logger: Logger,
): void {
  const executedAt = record.execution_time;
  const executedMs = isNonEmptyString(executedAt) ? Date.parse(executedAt) : NaN;
  if (!isNonEmptyString(executedAt) || Number.isNaN(executedMs)) {
    logger.skipped({ path: PATH, reason: 'missing or invalid execution_time', recordId });
    return;
  }
  if (executedMs < range.start || executedMs > range.end) {
    return;
  }
  // An identity provider acted on the user's behalf, so this is not the user's own activity.
  if (isRecord(record.method) && record.method.type === 'identity_provider') {
    return;
  }

  for (const userId of userActorIds(record.actors, recordId, logger)) {
    const tally = tallies.get(userId);
    if (tally === undefined) {
      continue; // No longer a user.
    }
    tally.count += 1;
    if (executedMs > tally.lastMs) {
      tally.lastMs = executedMs;
      tally.lastAt = toUtc(executedAt, executedMs);
    }
  }
}

/** The distinct users who acted. PagerDuty documents that actors can be null or missing. */
function userActorIds(actors: unknown, recordId: string, logger: Logger): Set<string> {
  const ids = new Set<string>();
  if (actors === null || actors === undefined) {
    return ids;
  }
  if (!Array.isArray(actors)) {
    logger.skipped({ path: PATH, reason: 'invalid actors', recordId });
    return ids;
  }
  for (const actor of actors) {
    if (!isRecord(actor)) {
      logger.skipped({ path: PATH, reason: 'invalid actor', recordId });
    } else if (actor.type === 'user_reference') {
      if (isNonEmptyString(actor.id)) {
        ids.add(actor.id);
      } else {
        logger.skipped({ path: PATH, reason: 'missing actor id', recordId });
      }
    }
  }
  return ids;
}

function parseWindow(window: UsageWindow): TimeRange {
  const start = Date.parse(window.since);
  const end = Date.parse(window.until);
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) {
    // The contract has no code for invalid input. BAD_RESPONSE is the closest one.
    throw new IntegrationError(
      'BAD_RESPONSE',
      'The usage window needs valid ISO 8601 times, with since not later than until',
    );
  }
  return { start, end };
}

function splitRange(range: TimeRange): TimeRange[] {
  const chunks: TimeRange[] = [];
  for (let start = range.start; start < range.end; start += MAX_CHUNK_MS) {
    chunks.push({ start, end: Math.min(start + MAX_CHUNK_MS, range.end) });
  }
  return chunks;
}

/** Keeps the provider's own text when it is already UTC, and converts other offsets. */
function toUtc(text: string, ms: number): string {
  return text.endsWith('Z') ? text : new Date(ms).toISOString();
}
