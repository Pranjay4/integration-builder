import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  /** Value of the Authorization header for the current API key. */
  header(): Promise<string>;
  refresh(): Promise<void>;
}

export function createAuth(ctx: Ctx): Auth {
  return {
    async header() {
      try {
        return `Token token=${await ctx.auth.getAccessToken()}`;
      } catch {
        throw new IntegrationError('AUTH', 'Could not read the PagerDuty API key');
      }
    },
    async refresh() {
      try {
        await ctx.auth.refreshAccessToken();
      } catch {
        throw new IntegrationError('AUTH', 'Could not refresh the PagerDuty API key');
      }
    },
  };
}
