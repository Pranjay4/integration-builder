import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  token(): Promise<string>;
  refresh(): Promise<string>;
}

async function guard(action: () => Promise<string>): Promise<string> {
  try {
    return await action();
  } catch {
    // The original error is dropped on purpose: it could contain token material.
    throw new IntegrationError('AUTH', 'Could not get a Calendly access token. Reconnect Calendly.');
  }
}

export function createAuth(ctx: Ctx): Auth {
  let pending: Promise<string> | null = null;

  return {
    token() {
      return guard(() => ctx.auth.getAccessToken());
    },
    // Calendly refresh tokens are single-use, so concurrent callers share one refresh.
    refresh() {
      pending ??= guard(() => ctx.auth.refreshAccessToken()).finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
