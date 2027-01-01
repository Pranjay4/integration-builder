import { createAuth } from './auth.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration } from './types.ts';
import { fetchUsage } from './usage.ts';
import { fetchContext, fetchMemberships } from './users.ts';

export type { Ctx, HttpRequest, HttpResponse, Integration, LogEntry, UsageRecord, User } from './types.ts';

export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, createAuth(ctx), logger);

  return {
    async listUsers() {
      const { organizationUri } = await fetchContext(client);
      const { users } = await fetchMemberships(client, logger, organizationUri);
      return users;
    },
    listUsage(window) {
      return fetchUsage(client, logger, window);
    },
  };
}
