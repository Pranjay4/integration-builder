import type { Ctx, LogEntry } from './types.ts';

export interface Logger {
  info(event: string, fields: Record<string, unknown>): void;
  warn(event: string, fields: Record<string, unknown>): void;
}

// Fields that must never reach the platform log, even if a caller passes them.
const BLOCKED_FIELDS: ReadonlySet<string> = new Set([
  'email',
  'name',
  'role',
  'token',
  'access_token',
  'authorization',
  'level',
  'event',
]);

export function createLogger(ctx: Ctx): Logger {
  return {
    info(event, fields) {
      emit(ctx, 'info', event, fields);
    },
    warn(event, fields) {
      emit(ctx, 'warn', event, fields);
    },
  };
}

function emit(ctx: Ctx, level: 'info' | 'warn', event: string, fields: Record<string, unknown>): void {
  const entry: LogEntry = { level, event };
  for (const key of Object.keys(fields)) {
    if (!BLOCKED_FIELDS.has(key.toLowerCase())) {
      entry[key] = fields[key];
    }
  }
  ctx.log(entry);
}
