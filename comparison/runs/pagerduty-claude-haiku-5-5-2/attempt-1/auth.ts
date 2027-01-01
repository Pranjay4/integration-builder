import type { Ctx } from './types.ts';
import { makeError } from './errors.ts';

// Account API token, sent as: Authorization: Token token=<API_KEY>
export function buildAuthorization(token: string): string {
  return `Token token=${token}`;
}

export async function readAccessToken(ctx: Ctx): Promise<string> {
  let token: unknown;
  try {
    token = await ctx.auth.getAccessToken();
  } catch {
    throw makeError('AUTH', 'Could not read the PagerDuty access token');
  }
  if (typeof token !== 'string' || token.length === 0) {
    throw makeError('AUTH', 'PagerDuty access token is missing');
  }
  return token;
}

// The spec documents no refresh flow for account API tokens; this only calls the platform hook.
export async function rotateAccessToken(ctx: Ctx): Promise<void> {
  try {
    await ctx.auth.refreshAccessToken();
  } catch {
    throw makeError('AUTH', 'PagerDuty access token refresh failed');
  }
}
