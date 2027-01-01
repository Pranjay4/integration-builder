import type { Ctx } from './types.ts';

/** Callers must never pass tokens, emails, names or response bodies. */
export interface Logger {
  info(event: string, fields: Record<string, unknown>): void;
  warn(event: string, fields: Record<string, unknown>): void;
  skipped(resource: string, reason: string, recordId: string | null): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    info: (event, fields) => ctx.log({ ...fields, level: 'info', event }),
    warn: (event, fields) => ctx.log({ ...fields, level: 'warn', event }),
    skipped: (resource, reason, recordId) =>
      ctx.log({ level: 'warn', event: 'record.skipped', resource, reason, recordId }),
  };
}
