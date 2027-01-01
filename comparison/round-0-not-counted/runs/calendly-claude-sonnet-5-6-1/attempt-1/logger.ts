import type { Ctx, Logger } from './types.ts';

// Callers must never pass tokens, emails or names in fields.
export function createLogger(ctx: Ctx): Logger {
  return {
    info: (event, fields = {}) => ctx.log({ ...fields, level: 'info', event }),
    warn: (event, fields = {}) => ctx.log({ ...fields, level: 'warn', event }),
  };
}
