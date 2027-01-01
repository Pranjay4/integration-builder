import type { Ctx } from './types.ts';

// Only paths are logged, never query strings, headers, bodies, emails or names.
export interface Logger {
  request(path: string, attempt: number, status: number | null, durationMs: number): void;
  retry(path: string, attempt: number, reason: string, waitMs: number): void;
  skipped(recordType: string, reason: string, recordUri: unknown): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    request(path, attempt, status, durationMs) {
      ctx.log({ level: 'info', event: 'calendly.request', method: 'GET', path, attempt, status, durationMs });
    },

    retry(path, attempt, reason, waitMs) {
      ctx.log({ level: 'warn', event: 'calendly.retry', path, attempt, reason, waitMs });
    },

    skipped(recordType, reason, recordUri) {
      ctx.log({
        level: 'warn',
        event: 'calendly.record_skipped',
        recordType,
        reason,
        recordUri: typeof recordUri === 'string' ? recordUri : null,
      });
    },
  };
}
