import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration, UsageRecord, UsageWindow, User } from './types.ts';
import { fetchUsage } from './usage.ts';
import { fetchOrganization, fetchUsers } from './users.ts';

export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), logger);

  return {
    async listUsers(): Promise<User[]> {
      const organization = await fetchOrganization(client);
      return fetchUsers(client, logger, organization);
    },

    async listUsage(window: UsageWindow): Promise<UsageRecord[]> {
      const organization = await fetchOrganization(client);
      const users = await fetchUsers(client, logger, organization);
      return fetchUsage(client, logger, organization, users, window, ctx.now());
    },
  };
}
