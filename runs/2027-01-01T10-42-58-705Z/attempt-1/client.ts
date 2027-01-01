import type { Auth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isObject } from './types.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

// US service region. EU accounts use https://api.eu.pagerduty.com instead.
const API_BASE_URL = 'https://api.pagerduty.com';
const ACCEPT = 'application/vnd.pagerduty+json;version=2';

const MAX_TRIES = 5;
const SERVER_ERROR_BACKOFF_MS = 1_000;
// Used when a 429 has no usable header. The waits add up to more than the one-minute limit window.
const RATE_LIMIT_BACKOFF_MS = 5_000;
const MIN_RATE_LIMIT_WAIT_MS = 1_000;

export interface Client {
  getJson(path: string, params: Record<string, string>): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, auth: Auth, log: Logger): Client {
  let queue: Promise<unknown> = Promise.resolve();

  async function tryRequest(url: string, authorization: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: authorization, Accept: ACCEPT },
      });
    } catch {
      return null; // No HTTP response at all: handled like a 5xx.
    }
  }

  async function send(path: string, params: Record<string, string>): Promise<JsonObject> {
    const url = `${API_BASE_URL}${path}?${new URLSearchParams(params).toString()}`;
    let authorization = await auth.getHeader();
    let refreshed = false;

    for (let attempt = 1; ; attempt++) {
      log.info('http.request', { method: 'GET', path, offset: params.offset ?? null, attempt });
      const response = await tryRequest(url, authorization);

      if (response === null || response.status >= 500) {
        const status = response === null ? null : response.status;
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError(
            'UPSTREAM',
            `PagerDuty request to ${path} failed after ${attempt} tries (status ${status ?? 'none'})`,
          );
        }
        const waitMs = backoff(SERVER_ERROR_BACKOFF_MS, attempt);
        log.warn('http.retry', { path, status, attempt, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      const { status } = response;
      if (status >= 200 && status < 300) return parseBody(path, response.body);

      if (status === 401) {
        if (refreshed) {
          throw new IntegrationError('AUTH', 'PagerDuty rejected the API key; check or replace it');
        }
        refreshed = true;
        log.warn('http.retry', { path, status, attempt, waitMs: 0 });
        authorization = await auth.refreshHeader();
        continue;
      }

      if (status === 403) {
        throw new IntegrationError('PERMISSION', `The PagerDuty API key may not read ${path}`);
      }

      if (status === 429) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError(
            'RATE_LIMIT',
            `PagerDuty still rate limits ${path} after ${attempt} tries`,
          );
        }
        const waitMs = rateLimitWait(response.headers['ratelimit-reset'], attempt);
        log.warn('http.retry', { path, status, attempt, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      throw new IntegrationError('BAD_RESPONSE', `Unexpected status ${status} from PagerDuty ${path}`);
    }
  }

  return {
    // PagerDuty asks for serial requests per key, so concurrent callers wait their turn.
    // This also stops two requests from refreshing the key at the same time.
    getJson(path, params) {
      const result = queue.then(() => send(path, params));
      queue = result.catch(() => undefined);
      return result;
    },
  };
}

function backoff(baseMs: number, attempt: number): number {
  return baseMs * 2 ** (attempt - 1);
}

function rateLimitWait(header: string | undefined, attempt: number): number {
  const value = header?.trim() ?? '';
  if (!/^\d+(\.\d+)?$/.test(value)) return backoff(RATE_LIMIT_BACKOFF_MS, attempt);
  return Math.max(Math.ceil(Number(value) * 1_000), MIN_RATE_LIMIT_WAIT_MS);
}

function parseBody(path: string, body: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} did not return valid JSON`);
  }
  if (!isObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `PagerDuty ${path} did not return a JSON object`);
  }
  return parsed;
}
