import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration } from './types.ts';
import { fetchUsage } from './usage.ts';
import { fetchUsers } from './users.ts';

export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), logger);

  return {
    listUsers: () => fetchUsers(client, logger),
    async listUsage(window) {
      // Captured before any request, so the log query has a fixed upper bound.
      const startedAt = ctx.now();
      const users = await fetchUsers(client, logger);
      return fetchUsage(client, logger, users, window, startedAt);
    },
  };
}
