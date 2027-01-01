import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { fetchUsage } from './usage.ts';
import { fetchOrganization, fetchUsers } from './users.ts';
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
  const client = createClient(ctx, logger);

  return {
    async listUsers() {
      const organization = await fetchOrganization(client);
      return fetchUsers(client, logger, organization);
    },

    async listUsage(window) {
      const organization = await fetchOrganization(client);
      const users = await fetchUsers(client, logger, organization);
      return fetchUsage({ client, logger, organization, users, window, now: ctx.now() });
    },
  };
}
