import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { fetchOrganization, fetchUsers } from './users.ts';
import { fetchUsage } from './usage.ts';
import type { Ctx, Integration } from './types.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), log);

  return {
    async listUsers() {
      const organization = await fetchOrganization(client);
      return fetchUsers(client, log, organization);
    },

    async listUsage(window) {
      return fetchUsage(client, log, window, ctx.now());
    },
  };
}
