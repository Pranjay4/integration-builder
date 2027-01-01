import type { Auth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isObject } from './types.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.pagerduty.com';
const ACCEPT = 'application/vnd.pagerduty+json;version=2';
const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 1000;

export interface Client {
  getJson(path: string, query: Record<string, string>): Promise<JsonObject>;
}

function backoffMs(attempt: number): number {
  return BASE_BACKOFF_MS * 2 ** (attempt - 1);
}

/** `ratelimit-reset` is in seconds. PagerDuty documents that it can be missing. */
function rateLimitWaitMs(response: HttpResponse | null, attempt: number): number {
  const header = response?.headers['ratelimit-reset']?.trim();
  const seconds = header ? Number(header) : Number.NaN;
  if (!Number.isFinite(seconds) || seconds < 0) return backoffMs(attempt);
  return Math.max(Math.ceil(seconds * 1000), BASE_BACKOFF_MS);
}

function parseObject(body: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', 'PagerDuty returned a body that is not JSON');
  }
  if (!isObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', 'PagerDuty returned JSON that is not an object');
  }
  return parsed;
}

export function createClient(ctx: Ctx, auth: Auth, log: Logger): Client {
  async function send(url: string): Promise<HttpResponse | null> {
    const authorization = await auth.header();
    try {
      return await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: authorization, Accept: ACCEPT },
      });
    } catch {
      return null; // Network failure: retried like a 5xx.
    }
  }

  async function getJson(path: string, query: Record<string, string>): Promise<JsonObject> {
    const url = `${BASE_URL}${path}?${new URLSearchParams(query).toString()}`;
    let refreshed = false;

    for (let attempt = 1; ; attempt += 1) {
      log.info('request', { method: 'GET', path, ...query, attempt });
      const response = await send(url);
      const status = response?.status ?? 0;

      if (response && status >= 200 && status < 300) return parseObject(response.body);

      if (status === 401) {
        if (refreshed) throw new IntegrationError('AUTH', 'PagerDuty rejected the API key: check or replace it');
        refreshed = true;
        log.warn('retry', { path, status, attempt });
        await auth.refresh();
        continue;
      }
      if (status === 403) {
        throw new IntegrationError('PERMISSION', 'The API key is not allowed to read this data');
      }

      const rateLimited = status === 429;
      const transient = status === 0 || status === 408 || status >= 500;
      if (!rateLimited && !transient) {
        throw new IntegrationError('UPSTREAM', `PagerDuty returned status ${status}`);
      }
      if (attempt >= MAX_ATTEMPTS) {
        throw rateLimited
          ? new IntegrationError('RATE_LIMIT', 'PagerDuty rate limit still exceeded after retries')
          : new IntegrationError('UPSTREAM', `PagerDuty request failed after retries (status ${status})`);
      }

      const waitMs = rateLimited ? rateLimitWaitMs(response, attempt) : backoffMs(attempt);
      log.warn('retry', { path, status, attempt, waitMs });
      await ctx.sleep(waitMs);
    }
  }

  return { getJson };
}
