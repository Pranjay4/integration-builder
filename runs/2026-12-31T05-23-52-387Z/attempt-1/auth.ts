import { IntegrationError } from './errors.ts';
import { isNonEmptyString } from './types.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Returns a replacement for a token that Calendly rejected with a 401. */
  refresh(rejectedToken: string): Promise<string>;
}

export function createAuth(ctx: Ctx): Auth {
  // Calendly refresh tokens are single-use, so concurrent requests must share one refresh.
  let inFlight: Promise<string> | null = null;
  let lastRotation: { from: string; to: string } | null = null;

  async function rotate(rejectedToken: string): Promise<string> {
    const token = await obtain(
      () => ctx.auth.refreshAccessToken(),
      'Could not refresh the Calendly access token; the account may need to be reauthorized',
    );
    lastRotation = { from: rejectedToken, to: token };
    return token;
  }

  return {
    getToken() {
      return obtain(() => ctx.auth.getAccessToken(), 'No Calendly access token is available');
    },

    async refresh(rejectedToken) {
      // Another request already replaced this token while ours was still in progress.
      if (lastRotation?.from === rejectedToken && lastRotation.to !== rejectedToken) {
        return lastRotation.to;
      }
      inFlight ??= rotate(rejectedToken).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

/** The original error is dropped on purpose: its message could contain credentials. */
async function obtain(source: () => Promise<string>, failureMessage: string): Promise<string> {
  let token: unknown;
  try {
    token = await source();
  } catch {
    throw new IntegrationError('AUTH', failureMessage);
  }
  if (!isNonEmptyString(token)) {
    throw new IntegrationError('AUTH', failureMessage);
  }
  return token;
}
