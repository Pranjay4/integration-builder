import type { Ctx, HttpResponse } from './types.ts';
import type { Logger } from './logger.ts';
import { buildAuthorization, readAccessToken, rotateAccessToken } from './auth.ts';
import { makeError } from './errors.ts';

const API_BASE_URL = 'https://api.pagerduty.com';
const ACCEPT_HEADER = 'application/vnd.pagerduty+json;version=2';
// Total tries for one logical request when the provider keeps failing (429, 5xx, network).
const MAX_TRIES = 5;
const BACKOFF_BASE_MS = 500;

export type QueryValue = string | number;
export type Query = Record<string, QueryValue>;

export interface Client {
  get(path: string, query: Query): Promise<unknown>;
}

export interface ListPage {
  records: unknown[];
  more: boolean;
}

export function createClient(ctx: Ctx, logger: Logger): Client {
  return {
    get: (path, query) => sendGet(ctx, logger, path, query),
  };
}

// Checks the documented list-response shape: { <key>: [...], more: boolean }.
export function readListPage(body: unknown, key: string): ListPage {
  if (!isRecord(body)) {
    throw makeError('BAD_RESPONSE', 'Response body is not a JSON object');
  }
  const records = body[key];
  if (!Array.isArray(records)) {
    throw makeError('BAD_RESPONSE', `Response field "${key}" is not an array`);
  }
  const more = body.more;
  if (typeof more !== 'boolean') {
    throw makeError('BAD_RESPONSE', 'Response field "more" is not a boolean');
  }
  return { records, more };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

async function sendGet(ctx: Ctx, logger: Logger, path: string, query: Query): Promise<unknown> {
  const params = new URLSearchParams();
  for (const key of Object.keys(query)) {
    params.set(key, String(query[key]));
  }
  const url = `${API_BASE_URL}${path}?${params.toString()}`;

  let failures = 0; // retryable failures so far (429, 5xx, network)
  let refreshed = false; // a 401 triggers exactly one token refresh per request

  for (;;) {
    const token = await readAccessToken(ctx);
    logger.info('request', { method: 'GET', path, query });

    let response: HttpResponse;
    try {
      response = await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: buildAuthorization(token), Accept: ACCEPT_HEADER },
      });
    } catch {
      failures += 1;
      if (failures >= MAX_TRIES) {
        throw makeError('UPSTREAM', 'PagerDuty request failed with network errors after 5 tries');
      }
      const waitMs = backoffMs(failures);
      logger.warn('retry', { path, reason: 'network_error', attempt: failures, waitMs });
      await ctx.sleep(waitMs);
      continue;
    }

    const status = response.status;

    if (status === 401) {
      if (refreshed) {
        throw makeError('AUTH', 'PagerDuty rejected the access token after a refresh');
      }
      refreshed = true;
      logger.warn('retry', { path, reason: 'unauthorized', action: 'refresh_token' });
      await rotateAccessToken(ctx);
      continue;
    }

    if (status === 403) {
      throw makeError('PERMISSION', 'PagerDuty denied this request (HTTP 403); check the API token permissions');
    }

    if (status === 429) {
      failures += 1;
      if (failures >= MAX_TRIES) {
        throw makeError('RATE_LIMIT', 'PagerDuty rate limit still exceeded after 5 tries');
      }
      // Wait at least as long as ratelimit-reset says; fall back to backoff if the header is unusable.
      const waitMs = rateLimitWaitMs(response.headers) ?? backoffMs(failures);
      logger.warn('retry', { path, reason: 'rate_limited', status, attempt: failures, waitMs });
      await ctx.sleep(waitMs);
      continue;
    }

    if (status >= 500 && status <= 599) {
      failures += 1;
      if (failures >= MAX_TRIES) {
        throw makeError('UPSTREAM', `PagerDuty server error (HTTP ${status}) after 5 tries`);
      }
      const waitMs = backoffMs(failures);
      logger.warn('retry', { path, reason: 'server_error', status, attempt: failures, waitMs });
      await ctx.sleep(waitMs);
      continue;
    }

    // Other statuses are not part of the documented contract.
    if (status < 200 || status > 299) {
      throw makeError('UPSTREAM', `PagerDuty returned unexpected HTTP ${status}`);
    }

    return parseJson(response.body, path);
  }
}

function backoffMs(attempt: number): number {
  return BACKOFF_BASE_MS * 2 ** (attempt - 1);
}

// ratelimit-reset is documented in seconds. Returns null when the header is absent or not a number.
function rateLimitWaitMs(headers: Record<string, string>): number | null {
  const raw = readHeader(headers, 'ratelimit-reset');
  if (raw === undefined) {
    return null;
  }
  const text = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  return Math.ceil(Number(text) * 1000);
}

function readHeader(headers: Record<string, string>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      return headers[key];
    }
  }
  return undefined;
}

function parseJson(body: string, path: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw makeError('BAD_RESPONSE', `Response from ${path} is not valid JSON`);
  }
}
