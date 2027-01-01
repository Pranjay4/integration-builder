import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Returns a token to use instead of `rejected`, refreshing only if nobody else has already. */
  renewToken(rejected: string): Promise<string>;
}

export function createAuth(ctx: Ctx): Auth {
  // Calendly refresh tokens are single-use, so concurrent callers must share one refresh.
  let renewal: Promise<string> | null = null;

  async function readToken(): Promise<string> {
    try {
      return await ctx.auth.getAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not read the Calendly access token');
    }
  }

  async function replaceToken(rejected: string): Promise<string> {
    const current = await readToken();
    if (current !== rejected) return current;
    try {
      return await ctx.auth.refreshAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not refresh the Calendly access token; reconnect the account');
    }
  }

  return {
    async getToken(): Promise<string> {
      return renewal ?? readToken();
    },

    async renewToken(rejected: string): Promise<string> {
      renewal ??= replaceToken(rejected).finally(() => {
        renewal = null;
      });
      return renewal;
    },
  };
}
