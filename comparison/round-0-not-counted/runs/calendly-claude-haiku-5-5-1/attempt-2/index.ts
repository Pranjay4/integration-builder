import type { Ctx, Integration, SyncWindow, User, UsageRecord } from './types.ts';
import { createLogger } from './logger.ts';
import { createClient } from './client.ts';
import { fetchOrganizationUri, listMembers } from './users.ts';
import { computeUsage } from './usage.ts';

export type {
  Ctx,
  ErrorCode,
  HttpRequest,
  HttpResponse,
  Integration,
  LogEntry,
  SyncWindow,
  User,
  UsageRecord,
} from './types.ts';

// Read-only Calendly API v2 integration: organization members and per-member activity counts.
// One instance per run. /users/me is called once and its organization URI is reused.
export function createIntegration(ctx: Ctx): Integration {
  const logger = createLogger(ctx);
  const client = createClient(ctx, logger);
  let organization: Promise<string> | null = null;

  function getOrganization(): Promise<string> {
    if (organization === null) {
      organization = fetchOrganizationUri(client).catch((error: unknown) => {
        organization = null; // allow a later call to retry
        throw error;
      });
    }
    return organization;
  }

  async function listUsers(): Promise<User[]> {
    const org = await getOrganization();
    return listMembers(client, logger, org);
  }

  async function listUsage(range: SyncWindow): Promise<UsageRecord[]> {
    const org = await getOrganization();
    const users = await listMembers(client, logger, org);
    return computeUsage(client, logger, org, users, range);
  }

  return { listUsers, listUsage };
}
