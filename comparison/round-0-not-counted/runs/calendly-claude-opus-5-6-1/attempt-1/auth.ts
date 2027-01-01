import type { Ctx } from './types.ts';
import { IntegrationError } from './errors.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Returns a token to use in place of the one Calendly rejected. */
  refresh(rejectedToken: string): Promise<string>;
}

/**
 * Calendly refresh tokens are single-use, so concurrent requests that fail with the same
 * access token must share one refresh instead of each starting their own.
 */
export function createAuth(ctx: Ctx): Auth {
  let pending: Promise<string> | null = null;
  let lastRotation: { from: string; to: string } | null = null;

  async function getToken(): Promise<string> {
    try {
      return await ctx.auth.getAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'No Calendly access token is available');
    }
  }

  async function rotate(from: string): Promise<string> {
    let to: string;
    try {
      to = await ctx.auth.refreshAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not refresh the Calendly access token');
    }
    if (to !== from) lastRotation = { from, to };
    return to;
  }

  async function refresh(rejectedToken: string): Promise<string> {
    if (pending !== null) return pending;
    // Another request already replaced this token while ours was in flight.
    if (lastRotation !== null && lastRotation.from === rejectedToken) return lastRotation.to;

    pending = rotate(rejectedToken).finally(() => {
      pending = null;
    });
    return pending;
  }

  return { getToken, refresh };
}
