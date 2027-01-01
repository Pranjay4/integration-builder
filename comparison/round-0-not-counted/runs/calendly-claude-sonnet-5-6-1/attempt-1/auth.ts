import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  token(): Promise<string>;
  /** Returns a token to use in place of the rejected one. */
  refresh(rejected: string): Promise<string>;
}

export function createAuth(ctx: Ctx): Auth {
  let pending: Promise<string> | null = null;

  async function guard(work: Promise<string>): Promise<string> {
    try {
      return await work;
    } catch {
      throw new IntegrationError('AUTH', 'Could not get a Calendly access token. Reconnect Calendly.');
    }
  }

  // Calendly refresh tokens are single-use, so only one refresh runs at a time.
  async function rotate(rejected: string): Promise<string> {
    const current = await ctx.auth.getAccessToken();
    return current !== rejected ? current : ctx.auth.refreshAccessToken();
  }

  return {
    token: () => guard(ctx.auth.getAccessToken()),
    refresh(rejected) {
      pending ??= rotate(rejected).finally(() => {
        pending = null;
      });
      return guard(pending);
    },
  };
}
