import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Returns a token to use instead of the one Calendly rejected. */
  refresh(rejectedToken: string): Promise<string>;
}

export function createAuth(ctx: Ctx): Auth {
  let inFlight: Promise<string> | null = null;

  // The original error is not attached, because it could contain credentials.
  async function getToken(): Promise<string> {
    try {
      return await ctx.auth.getAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not get a Calendly access token');
    }
  }

  async function renew(rejectedToken: string): Promise<string> {
    // A concurrent request may already have rotated the token.
    const current = await getToken();
    if (current !== rejectedToken) return current;
    try {
      return await ctx.auth.refreshAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not refresh the Calendly access token; reconnect the account');
    }
  }

  // Calendly refresh tokens are single-use, so concurrent callers share one refresh.
  function refresh(rejectedToken: string): Promise<string> {
    if (inFlight === null) {
      inFlight = renew(rejectedToken).finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  return { getToken, refresh };
}
