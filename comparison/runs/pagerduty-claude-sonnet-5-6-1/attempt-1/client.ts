import type { Auth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isObject } from './types.ts';
import type { Ctx, HttpResponse } from './types.ts';

// US service region.
const BASE_URL = 'https://api.pagerduty.com';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1000;
const LOW_REMAINING = 5;

export interface Client {
  get(path: string, query: Record<string, string>): Promise<Record<string, unknown>>;
}

function headerNumber(response: HttpResponse, name: string): number | null {
  const value = response.headers[name]?.trim();
  return value !== undefined && /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

function parseBody(body: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', 'PagerDuty returned a body that is not JSON');
  }
  if (!isObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', 'PagerDuty returned an unexpected JSON shape');
  }
  return parsed;
}

export function createClient(ctx: Ctx, auth: Auth, logger: Logger): Client {
  // Set when the rate limit is nearly used up; waited out before the next request.
  let pauseMs = 0;

  async function send(url: string, token: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({ method: 'GET', url, headers: auth.headers(token) });
    } catch {
      return null; // Network failure: retried like a 5xx.
    }
  }

  function notePacing(response: HttpResponse): void {
    const remaining = headerNumber(response, 'ratelimit-remaining');
    const reset = headerNumber(response, 'ratelimit-reset');
    if (remaining !== null && reset !== null && remaining <= LOW_REMAINING) {
      pauseMs = reset * 1000;
    }
  }

  return {
    async get(path, query) {
      const url = `${BASE_URL}${path}?${new URLSearchParams(query).toString()}`;
      let token = await auth.token();
      let refreshed = false;
      let failures = 0;

      for (;;) {
        if (pauseMs > 0) {
          logger.info('pagerduty.throttle', { waitMs: pauseMs });
          await ctx.sleep(pauseMs);
          pauseMs = 0;
        }
        logger.info('pagerduty.request', { path, offset: query.offset });
        const response = await send(url, token);
        const status = response?.status ?? null;

        if (response && response.status >= 200 && response.status < 300) {
          notePacing(response);
          return parseBody(response.body);
        }
        if (status === 401) {
          if (refreshed) throw new IntegrationError('AUTH', 'PagerDuty rejected the API key');
          refreshed = true;
          logger.warn('pagerduty.retry', { path, status });
          token = await auth.refresh();
          continue;
        }
        if (status === 402 || status === 403) {
          throw new IntegrationError('PERMISSION', `PagerDuty denied access (HTTP ${status})`);
        }
        if (status !== null && status !== 429 && status < 500) {
          throw new IntegrationError('UPSTREAM', `Unexpected PagerDuty status ${status}`);
        }

        failures += 1;
        if (failures >= MAX_TRIES) {
          if (status === 429) {
            throw new IntegrationError('RATE_LIMIT', 'PagerDuty rate limit did not clear');
          }
          throw new IntegrationError('UPSTREAM', 'PagerDuty request kept failing');
        }
        const backoffMs = BASE_BACKOFF_MS * 2 ** (failures - 1);
        const reset = response && status === 429 ? headerNumber(response, 'ratelimit-reset') : null;
        const waitMs = reset === null ? backoffMs : Math.max(reset * 1000, BASE_BACKOFF_MS);
        logger.warn('pagerduty.retry', { path, status, attempt: failures, waitMs });
        await ctx.sleep(waitMs);
      }
    },
  };
}
