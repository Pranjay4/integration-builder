import type { Ctx, LogEntry } from './types.ts';

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
}

// Defence in depth: drop any field whose name suggests a secret or personal data.
const SENSITIVE_KEY = /token|auth|secret|password|email|name|summary/i;

function clean(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) {
    if (!SENSITIVE_KEY.test(key)) {
      out[key] = fields[key];
    }
  }
  return out;
}

export function createLogger(ctx: Ctx): Logger {
  function emit(level: 'info' | 'warn', event: string, fields: Record<string, unknown> = {}): void {
    const entry: LogEntry = { ...clean(fields), level, event };
    ctx.log(entry);
  }
  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
  };
}
