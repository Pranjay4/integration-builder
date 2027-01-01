import type { Ctx } from './types.ts';

export type RetryReason = 'network_error' | 'server_error' | 'rate_limited' | 'unauthorized';

/**
 * The only place that writes logs. Callers pass endpoint paths and fixed reasons, never query
 * strings, headers or record contents, so tokens, emails and names cannot be logged.
 */
export interface Logger {
  request(path: string, attempt: number): void;
  retry(path: string, attempt: number, reason: RetryReason, waitMs: number): void;
  skipped(recordType: string, reason: string): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request(path, attempt) {
      ctx.log({ level: 'info', event: 'calendly.request', method: 'GET', path, attempt });
    },
    retry(path, attempt, reason, waitMs) {
      ctx.log({ level: 'warn', event: 'calendly.retry', path, attempt, reason, waitMs });
    },
    skipped(recordType, reason) {
      ctx.log({ level: 'warn', event: 'calendly.record_skipped', recordType, reason });
    },
  };
}
