import type { Ctx } from './types.ts';

/**
 * The only place that writes logs. Fields are limited to values that cannot hold tokens,
 * emails or names; `path` never includes the query string.
 */
export interface Logger {
  /** `status` is 0 when no response arrived. */
  request(fields: { path: string; attempt: number; status: number; durationMs: number }): void;
  retry(fields: { path: string; attempt: number; status: number; waitMs: number }): void;
  /** `index` is the record's position across all pages of the collection. */
  skipped(fields: { recordType: string; index: number; reason: string }): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request: (fields) => ctx.log({ level: 'info', event: 'calendly.request', method: 'GET', ...fields }),
    retry: (fields) => ctx.log({ level: 'warn', event: 'calendly.retry', ...fields }),
    skipped: (fields) => ctx.log({ level: 'warn', event: 'calendly.record_skipped', ...fields }),
  };
}
