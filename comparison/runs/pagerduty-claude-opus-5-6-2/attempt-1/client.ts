import { createAuth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isJsonObject } from './types.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.pagerduty.com';
const ACCEPT = 'application/vnd.pagerduty+json;version=2';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1000;

export type Query = Record<string, string | number>;

export interface Client {
  getJson(path: string, query: Query): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, logger: Logger): Client {
  const auth = createAuth(ctx.auth);

  /** Returns null when the request failed without producing an HTTP response. */
  async function send(
    path: string,
    query: Query,
    token: string,
    attempt: number,
  ): Promise<HttpResponse | null> {
    logger.info('http.request', { method: 'GET', path, query, attempt });
    try {
      return await ctx.request({
        method: 'GET',
        url: buildUrl(path, query),
        headers: { Accept: ACCEPT, Authorization: `Token token=${token}` },
      });
    } catch {
      return null;
    }
  }

  async function getJson(path: string, query: Query): Promise<JsonObject> {
    let token = await auth.getToken();
    let refreshed = false;

    // Every send counts towards MAX_TRIES, whatever the reason for repeating it.
    for (let attempt = 1; ; attempt++) {
      const response = await send(path, query, token, attempt);
      const status = response === null ? null : response.status;
      const isLastTry = attempt >= MAX_TRIES;

      if (response === null || response.status >= 500) {
        if (isLastTry) {
          throw new IntegrationError('UPSTREAM', `PagerDuty failed ${attempt} times on ${path}`, status);
        }
        const waitMs = backoffMs(attempt);
        logger.warn('http.retry', { path, status, attempt, waitMs, reason: 'upstream_failure' });
        await ctx.sleep(waitMs);
        continue;
      }

      if (response.status === 429) {
        if (isLastTry) {
          throw new IntegrationError('RATE_LIMIT', `PagerDuty rate limit still exceeded on ${path}`, status);
        }
        const waitMs = rateLimitWaitMs(response, attempt);
        logger.warn('http.retry', { path, status, attempt, waitMs, reason: 'rate_limited' });
        await ctx.sleep(waitMs);
        continue;
      }

      if (response.status === 401) {
        if (refreshed || isLastTry) {
          throw new IntegrationError(
            'AUTH',
            'PagerDuty rejected the API key; check that it is active or replace it',
            status,
          );
        }
        logger.warn('http.retry', { path, status, attempt, waitMs: 0, reason: 'unauthorized' });
        token = await auth.refresh(token);
        refreshed = true;
        continue;
      }

      if (response.status === 403) {
        throw new IntegrationError('PERMISSION', `The API key is not allowed to read ${path}`, status);
      }

      if (response.status < 200 || response.status >= 300) {
        throw new IntegrationError(
          'BAD_RESPONSE',
          `PagerDuty returned unexpected status ${response.status} on ${path}`,
          status,
        );
      }

      return parseObject(response.body, path);
    }
  }

  return { getJson };
}

function buildUrl(path: string, query: Query): string {
  const search = Object.entries(query)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return `${BASE_URL}${path}?${search}`;
}

function backoffMs(attempt: number): number {
  return BASE_BACKOFF_MS * 2 ** (attempt - 1);
}

/** Some 429 responses lack the header, so the exponential backoff is always the minimum wait. */
function rateLimitWaitMs(response: HttpResponse, attempt: number): number {
  const seconds = Number(response.headers['ratelimit-reset'] ?? 0);
  const headerMs = Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : 0;
  return Math.max(headerMs, backoffMs(attempt));
}

function parseObject(body: string, path: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty returned invalid JSON on ${path}`);
  }
  if (!isJsonObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty did not return a JSON object on ${path}`);
  }
  return parsed;
}
