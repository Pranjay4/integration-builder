import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getToken(): Promise<string>;
  /** Replaces a rejected token. Concurrent callers share a single rotation. */
  refresh(rejectedToken: string): Promise<string>;
}

export function createAuth(source: Ctx['auth']): Auth {
  let pending: Promise<string> | null = null;
  let lastRotation: { from: string; to: string } | null = null;

  async function getToken(): Promise<string> {
    try {
      return await source.getAccessToken();
    } catch {
      throw new IntegrationError('AUTH', 'Could not read the PagerDuty API key');
    }
  }

  async function rotate(rejectedToken: string): Promise<string> {
    try {
      const token = await source.refreshAccessToken();
      lastRotation = { from: rejectedToken, to: token };
      return token;
    } catch {
      throw new IntegrationError('AUTH', 'Could not refresh the PagerDuty API key');
    } finally {
      pending = null;
    }
  }

  async function refresh(rejectedToken: string): Promise<string> {
    if (pending !== null) return pending;
    // A slower parallel request may report a token that has already been replaced.
    if (
      lastRotation !== null &&
      lastRotation.from === rejectedToken &&
      lastRotation.to !== rejectedToken
    ) {
      return lastRotation.to;
    }
    pending = rotate(rejectedToken);
    return pending;
  }

  return { getToken, refresh };
}
