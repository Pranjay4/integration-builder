import type { Ctx, Integration, UsageWindow } from './types.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { listUsers } from './users.ts';
import { computeUsage } from './usage.ts';

export type {
  Ctx,
  ErrorCode,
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
  const client = createClient(ctx, logger);

  return {
    listUsers: () => listUsers(client, logger),
    listUsage: async (window: UsageWindow) => {
      // One row per current user, including users with no activity.
      const users = await listUsers(client, logger);
      return computeUsage(ctx, client, logger, users, window);
    },
  };
}
