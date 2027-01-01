import type { Ctx, LogEntry } from './types.ts';

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
}

// Fields that could carry personal data or credentials are dropped before anything is logged.
const DROPPED_FIELDS = new Set([
  'email',
  'name',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'password',
  'secret',
]);
const RESERVED_FIELDS = new Set(['level', 'event']);

export function createLogger(ctx: Ctx): Logger {
  function emit(level: 'info' | 'warn', event: string, fields: Record<string, unknown> = {}): void {
    const entry: LogEntry = { level, event };
    for (const key of Object.keys(fields)) {
      const lower = key.toLowerCase();
      if (DROPPED_FIELDS.has(lower) || RESERVED_FIELDS.has(lower)) continue;
      entry[key] = fields[key];
    }
    ctx.log(entry);
  }

  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
  };
}
