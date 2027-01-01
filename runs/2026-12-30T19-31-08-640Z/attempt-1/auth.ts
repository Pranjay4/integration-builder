import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Returns a token to use in place of the one Calendly just rejected. */
  refresh(rejectedToken: string): Promise<string>;
}

export function createAuth(ctx: Ctx): Auth {
  let pending: Promise<string> | null = null;

  async function getToken(): Promise<string> {
    try {
      return await ctx.auth.getAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'No Calendly access token is available');
    }
  }

  async function rotate(rejectedToken: string): Promise<string> {
    // Another request may already have replaced the rejected token.
    const current = await getToken();
    if (current !== rejectedToken) return current;
    try {
      return await ctx.auth.refreshAccessToken();
    } catch {
      throw new IntegrationError(
        'AUTH',
        'The Calendly access token could not be refreshed; the account may need reconnecting',
      );
    }
  }

  // Calendly refresh tokens are single-use, so concurrent requests must share one refresh.
  function refresh(rejectedToken: string): Promise<string> {
    if (pending === null) {
      pending = rotate(rejectedToken).finally(() => {
        pending = null;
      });
    }
    return pending;
  }

  return { getToken, refresh };
}
