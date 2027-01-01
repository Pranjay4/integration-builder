import { isObject } from './types.ts';
import type { Ctx } from './types.ts';

/** Accepts only safe fields: paths without query strings, statuses, counters and record URIs. */
export interface Logger {
  /** A null status means that no HTTP response was received. */
  request(path: string, attempt: number, status: number | null): void;
  retry(path: string, attempt: number, status: number | null, waitMs: number): void;
  skipped(recordType: string, reason: string, record: unknown): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request(path, attempt, status) {
      ctx.log({ level: 'info', event: 'calendly.request', method: 'GET', path, attempt, status });
    },
    retry(path, attempt, status, waitMs) {
      ctx.log({ level: 'warn', event: 'calendly.retry', path, attempt, status, waitMs });
    },
    skipped(recordType, reason, record) {
      // Only the record's own URI is logged, because the rest can hold personal data.
      const recordUri = isObject(record) && typeof record.uri === 'string' ? record.uri : null;
      ctx.log({ level: 'warn', event: 'calendly.record_skipped', recordType, reason, recordUri });
    },
  };
}
