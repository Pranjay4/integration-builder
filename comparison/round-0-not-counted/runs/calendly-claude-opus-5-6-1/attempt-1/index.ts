import type { Ctx, Integration } from './types.ts';
import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import { listUsage } from './usage.ts';
import { listUsers } from './users.ts';

export function createIntegration(ctx: Ctx): Integration {
  const log = createLogger(ctx);
  const client = createClient(ctx, log);

  return {
    listUsers: () => listUsers(client, log),
    listUsage: (window) => listUsage(client, log, window),
  };
}
