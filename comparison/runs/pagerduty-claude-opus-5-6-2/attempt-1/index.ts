import { createClient } from './client.ts';
import { createLogger } from './logger.ts';
import type { Ctx, Integration } from './types.ts';
import { listUsage } from './usage.ts';
import { listUsers } from './users.ts';

export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, logger);

  return {
    listUsers: () => listUsers(client, logger),
    listUsage: (window) => listUsage(client, logger, window),
  };
}
