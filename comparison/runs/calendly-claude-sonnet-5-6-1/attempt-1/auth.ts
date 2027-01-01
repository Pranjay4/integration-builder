import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export function createAuth(ctx: Ctx) {
  // Calendly refresh tokens are single-use, so concurrent requests must share one refresh.
  let pending: Promise<string> | null = null;

  async function rotate(rejected: string): Promise<string> {
    const current = await ctx.auth.getAccessToken();
    // Another request may already have replaced the rejected token.
    return current !== rejected ? current : ctx.auth.refreshAccessToken();
  }

  return {
    headers(token: string): Record<string, string> {
      return { Authorization: `Bearer ${token}` };
    },

    async getToken(): Promise<string> {
      try {
        return await ctx.auth.getAccessToken();
      } catch {
        throw new IntegrationError('AUTH', 'No Calendly access token is available. Reconnect Calendly.');
      }
    },

    async refresh(rejected: string): Promise<string> {
      pending ??= rotate(rejected).finally(() => {
        pending = null;
      });
      try {
        return await pending;
      } catch {
        throw new IntegrationError('AUTH', 'Calendly token refresh failed. Reconnect Calendly.');
      }
    },
  };
}
