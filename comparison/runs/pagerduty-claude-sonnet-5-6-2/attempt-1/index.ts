import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration } from './types.ts';
import { fetchUsage } from './usage.ts';
import { fetchUsers } from './users.ts';

export type { Ctx, Integration, UsageRecord, User } from './types.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), log);
  const listUsers = () => fetchUsers(client, log);

  return {
    listUsers,
    async listUsage(window) {
      return fetchUsage(client, log, await listUsers(), window);
    },
  };
}
