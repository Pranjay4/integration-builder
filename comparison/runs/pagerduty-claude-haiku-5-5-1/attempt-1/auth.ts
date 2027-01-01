import type { Ctx } from './types.ts';
import { codedError } from './errors.ts';

export interface Auth {
  authorization(): Promise<string>;
  refresh(): Promise<void>;
}

// PagerDuty general access keys are sent as "Authorization: Token token=<API_KEY>".
// The key is never logged or placed in an error message.
export function createAuth(ctx: Ctx): Auth {
  return {
    async authorization() {
      let key: string;
      try {
        key = await ctx.auth.getAccessToken();
      } catch {
        throw codedError('AUTH', 'The PagerDuty API key could not be read');
      }
      if (typeof key !== 'string' || key === '') {
        throw codedError('AUTH', 'No PagerDuty API key is available');
      }
      return 'Token token=' + key;
    },
    async refresh() {
      try {
        await ctx.auth.refreshAccessToken();
      } catch {
        throw codedError('AUTH', 'The PagerDuty API key could not be refreshed');
      }
    },
  };
}
