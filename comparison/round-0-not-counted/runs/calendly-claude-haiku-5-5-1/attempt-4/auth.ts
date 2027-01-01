import type { Ctx } from './types.ts';
import type { Logger } from './logger.ts';
import { makeError } from './errors.ts';

export interface Auth {
  authorizationHeader(): Promise<string>;
  refresh(): Promise<void>;
}

// The platform owns the tokens. This module reads the current access token and asks for a
// rotation after a 401. Refresh tokens are single-use, so this module never calls
// auth.calendly.com itself. ctx.auth.refreshAccessToken() must store the new token it rotates.
// Refreshes happen only on 401, which keeps the token endpoint's per-minute limit safe.
export function createAuth(ctx: Ctx, logger: Logger): Auth {
  return {
    async authorizationHeader(): Promise<string> {
      let token: string;
      try {
        token = await ctx.auth.getAccessToken();
      } catch {
        throw makeError('AUTH', 'could not read the access token');
      }
      if (!token) throw makeError('AUTH', 'access token is empty');
      return `Bearer ${token}`;
    },

    async refresh(): Promise<void> {
      try {
        await ctx.auth.refreshAccessToken();
      } catch {
        throw makeError('AUTH', 'access token refresh failed');
      }
      logger.info('access_token_refreshed');
    },
  };
}
