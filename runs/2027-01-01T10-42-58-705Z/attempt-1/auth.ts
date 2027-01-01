import { IntegrationError } from './errors.ts';
import type { Ctx } from './types.ts';

export interface Auth {
  getHeader(): Promise<string>;
  refreshHeader(): Promise<string>;
}

// PagerDuty API keys are static, so the platform may be unable to refresh one.
// That failure is reported as AUTH, like a rejected key.
export function createAuth(ctx: Ctx): Auth {
  return {
    getHeader: () =>
      toHeader(() => ctx.auth.getAccessToken(), 'The PagerDuty API key is not available'),
    refreshHeader: () =>
      toHeader(
        () => ctx.auth.refreshAccessToken(),
        'PagerDuty rejected the API key and it could not be refreshed; check or replace it',
      ),
  };
}

async function toHeader(getToken: () => Promise<string>, failure: string): Promise<string> {
  let token: string;
  try {
    token = await getToken();
  } catch {
    // The original error is dropped on purpose: it could contain the key.
    throw new IntegrationError('AUTH', failure);
  }
  if (!token) throw new IntegrationError('AUTH', failure);
  return `Token token=${token}`;
}
