import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  token(): Promise<string>;
  refresh(): Promise<string>;
  headers(token: string): Record<string, string>;
}

async function orAuthError(read: () => Promise<string>): Promise<string> {
  try {
    return await read();
  } catch {
    throw new IntegrationError('AUTH', 'No usable PagerDuty API key is available');
  }
}

export function createAuth(ctx: Ctx): Auth {
  return {
    token: () => orAuthError(() => ctx.auth.getAccessToken()),
    refresh: () => orAuthError(() => ctx.auth.refreshAccessToken()),
    headers: (token) => ({
      Authorization: `Token token=${token}`,
      Accept: 'application/vnd.pagerduty+json;version=2',
    }),
  };
}
