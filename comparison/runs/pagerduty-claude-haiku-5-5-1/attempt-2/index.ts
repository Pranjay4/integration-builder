import type { Ctx, Integration, UsageWindow } from './types.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { listUsers } from './users.ts';
import { listUsage } from './usage.ts';

export type {
  Ctx,
  HttpRequest,
  HttpResponse,
  Integration,
  LogEntry,
  UsageRecord,
  UsageWindow,
  User,
} from './types.ts';
export type { CodedError, ErrorCode } from './errors.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const client = createClient(ctx, log);
  return {
    listUsers: () => listUsers(client, log),
    listUsage: (window: UsageWindow) => listUsage(client, log, window),
  };
}
