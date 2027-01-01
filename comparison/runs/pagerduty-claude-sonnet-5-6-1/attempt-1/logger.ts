import type { Ctx } from './types.ts';

/** Callers must pass only non-sensitive fields: never tokens, emails or names. */
export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    info: (event, fields = {}) => ctx.log({ ...fields, level: 'info', event }),
    warn: (event, fields = {}) => ctx.log({ ...fields, level: 'warn', event }),
  };
}
