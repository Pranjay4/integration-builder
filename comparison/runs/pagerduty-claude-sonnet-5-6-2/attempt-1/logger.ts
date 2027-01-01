import type { Ctx, LogEntry } from './types.ts';

type Fields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
}

/** Callers must never pass tokens, emails or names. */
export function createLogger(ctx: Ctx): Logger {
  const write = (level: LogEntry['level'], event: string, fields: Fields = {}): void => {
    ctx.log({ ...fields, level, event });
  };
  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  };
}
