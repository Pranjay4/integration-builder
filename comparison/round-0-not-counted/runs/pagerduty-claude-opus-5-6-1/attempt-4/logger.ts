import type { Ctx } from './types.ts';

/**
 * The only way this integration writes logs. The fields are fixed so that tokens, emails, names and
 * query strings have no place to go. `status` is null when no HTTP response arrived.
 */
export interface Logger {
  request(fields: {
    path: string;
    attempt: number;
    status: number | null;
    durationMs: number;
  }): void;
  retry(fields: { path: string; attempt: number; status: number | null; waitMs: number }): void;
  skipped(fields: { path: string; reason: string; recordId?: string }): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request: (fields) => ctx.log({ level: 'info', event: 'pagerduty.request', ...fields }),
    retry: (fields) => ctx.log({ level: 'warn', event: 'pagerduty.retry', ...fields }),
    skipped: (fields) => ctx.log({ level: 'warn', event: 'pagerduty.record_skipped', ...fields }),
  };
}
