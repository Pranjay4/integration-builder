import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { listUsage } from './usage.ts';
import { listUsers } from './users.ts';
import type { Ctx, Integration } from './types.ts';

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

export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), logger);

  return {
    listUsers: () => listUsers(client, logger),
    listUsage: (window) => listUsage(client, logger, window),
  };
}
