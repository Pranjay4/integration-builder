import type { Ctx } from './types.ts';

// Callers must never pass tokens, emails or names as fields.
type Fields = Record<string, string | number>;

export interface Logger {
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    info(event, fields = {}) {
      ctx.log({ ...fields, level: 'info', event });
    },
    warn(event, fields = {}) {
      ctx.log({ ...fields, level: 'warn', event });
    },
  };
}
