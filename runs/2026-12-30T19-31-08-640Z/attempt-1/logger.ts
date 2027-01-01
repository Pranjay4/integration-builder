import type { Ctx } from './types.ts';

/**
 * The only place that writes logs. It accepts paths rather than URLs, because query strings
 * contain page tokens, and field names rather than values, because values may be personal data.
 */
export interface Logger {
  /** status is null when no HTTP response was received. */
  request(path: string, attempt: number, status: number | null): void;
  retry(path: string, attempt: number, reason: string, waitMs: number): void;
  skipped(recordType: string, invalidField: string): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request(path, attempt, status) {
      ctx.log({ level: 'info', event: 'calendly.request', method: 'GET', path, attempt, status });
    },
    retry(path, attempt, reason, waitMs) {
      ctx.log({ level: 'warn', event: 'calendly.retry', path, attempt, reason, waitMs });
    },
    skipped(recordType, invalidField) {
      ctx.log({ level: 'warn', event: 'calendly.record_skipped', recordType, invalidField });
    },
  };
}
