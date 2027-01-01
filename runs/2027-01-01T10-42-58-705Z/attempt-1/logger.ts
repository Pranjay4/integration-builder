import type { Ctx } from './types.ts';

// Flat values only, so a whole user, request or response object cannot be logged by accident.
// Never pass tokens, emails or names.
export type LogFields = Record<string, string | number | boolean | null>;

export interface Logger {
  info(event: string, fields: LogFields): void;
  warn(event: string, fields: LogFields): void;
}

export function createLogger(ctx: Ctx): Logger {
  return {
    info: (event, fields) => ctx.log({ ...fields, level: 'info', event }),
    warn: (event, fields) => ctx.log({ ...fields, level: 'warn', event }),
  };
}
