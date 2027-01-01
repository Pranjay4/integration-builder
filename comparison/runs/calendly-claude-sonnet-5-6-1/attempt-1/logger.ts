import type { Ctx, LogEntry } from './types.ts';

// Callers must never pass tokens, emails or names as fields.
export function createLogger(ctx: Ctx) {
  const write = (level: LogEntry['level']) => (event: string, fields: Record<string, unknown> = {}) =>
    ctx.log({ ...fields, level, event });

  return { info: write('info'), warn: write('warn') };
}

export type Logger = ReturnType<typeof createLogger>;
