import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration } from './types.ts';
import { fetchUsage } from './usage.ts';
import { fetchUsers, getOrganizationUri } from './users.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const get = createClient(ctx, log);

  return {
    async listUsers() {
      return fetchUsers(get, log, await getOrganizationUri(get));
    },
    listUsage(window) {
      return fetchUsage(get, log, window);
    },
  };
}
