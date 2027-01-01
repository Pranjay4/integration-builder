import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

/** OAuth tokens start with "pd", a two-letter service region and "+", for example "pdus+". */
const OAUTH_TOKEN = /^pd[a-z]{2}\+/;

export interface Auth {
  current(): Promise<string>;
  /** Returns a token to use instead of the rejected one, refreshing it if necessary. */
  renew(rejected: string): Promise<string>;
}

/**
 * PagerDuty documents two credentials with different header formats: OAuth tokens use "Bearer", and
 * API tokens use "Token token=". The wrong format is answered with 401 even if the token is valid.
 */
export function authorizationHeader(token: string): string {
  return OAUTH_TOKEN.test(token) ? `Bearer ${token}` : `Token token=${token}`;
}

export function createAuth(ctx: Ctx): Auth {
  // PagerDuty rotates the refresh token on every refresh, so simultaneous calls share one refresh,
  // and a late 401 for a token that was already replaced does not trigger another.
  let pending: Promise<string> | null = null;
  let lastRotation: { rejected: string; fresh: string } | null = null;

  async function rotate(rejected: string): Promise<string> {
    let fresh: string;
    try {
      fresh = await ctx.auth.refreshAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'The PagerDuty access token could not be refreshed');
    }
    if (fresh !== rejected) {
      lastRotation = { rejected, fresh };
    }
    return fresh;
  }

  return {
    async current() {
      try {
        return await ctx.auth.getAccessToken();
      } catch {
        throw new IntegrationError('AUTH', 'No PagerDuty access token is available');
      }
    },

    async renew(rejected) {
      if (pending !== null) {
        return pending;
      }
      if (lastRotation !== null && lastRotation.rejected === rejected) {
        return lastRotation.fresh;
      }
      pending = rotate(rejected).finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
