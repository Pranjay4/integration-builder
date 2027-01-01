import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { fetchUsage, parseWindow } from './usage.ts';
import { fetchOrganization, fetchUsers } from './users.ts';
import type { Ctx, Integration } from './types.ts';

export type { Ctx, HttpRequest, HttpResponse, Integration, LogEntry, UsageRecord, User } from './types.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const client = createClient(ctx, log);
  let organization: Promise<string> | null = null;

  // GET /users/me runs once; a failed lookup is not cached.
  function getOrganization(): Promise<string> {
    organization ??= fetchOrganization(client).catch((error: unknown) => {
      organization = null;
      throw error;
    });
    return organization;
  }

  return {
    async listUsers() {
      return fetchUsers(client, log, await getOrganization());
    },
    async listUsage(window) {
      const range = parseWindow(window);
      const uri = await getOrganization();
      const users = await fetchUsers(client, log, uri);
      return fetchUsage(client, log, uri, users, range);
    },
  };
}
