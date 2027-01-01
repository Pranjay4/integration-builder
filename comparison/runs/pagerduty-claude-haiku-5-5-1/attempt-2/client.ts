import type { Ctx, HttpResponse } from './types.ts';
import type { Logger } from './logger.ts';
import { createAuth } from './auth.ts';
import { codedError } from './errors.ts';

const BASE_URL = 'https://api.pagerduty.com';
const ACCEPT_HEADER = 'application/vnd.pagerduty+json;version=2';
const MAX_TRIES = 5;
const BACKOFF_BASE_MS = 500;

export interface Client {
  get(path: string, query: Record<string, string>): Promise<unknown>;
}

// The only place that talks to the network. Every request is a GET, sent one at a time.
export function createClient(ctx: Ctx, log: Logger): Client {
  const auth = createAuth(ctx);

  async function get(path: string, query: Record<string, string>): Promise<unknown> {
    const url = BASE_URL + path + buildQuery(query);
    let tries = 0;
    let refreshed = false;

    for (;;) {
      tries += 1;
      const authorization = await auth.authorization();
      log.info('request', { method: 'GET', path, query, attempt: tries });

      let res: HttpResponse;
      try {
        res = await ctx.request({
          method: 'GET',
          url,
          headers: { Authorization: authorization, Accept: ACCEPT_HEADER },
        });
      } catch {
        if (tries >= MAX_TRIES) {
          throw codedError('UPSTREAM', `PagerDuty request to ${path} failed after ${MAX_TRIES} tries`);
        }
        const waitMs = backoffMs(tries);
        log.warn('retry', { path, attempt: tries, reason: 'transport_error', waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      const status = res.status;
      if (status >= 200 && status <= 299) {
        return parseBody(res.body, path);
      }

      if (status === 401) {
        if (refreshed) {
          throw codedError('AUTH', 'PagerDuty rejected the API key after a refresh');
        }
        refreshed = true;
        log.warn('retry', { path, attempt: tries, reason: 'unauthorized', status });
        await auth.refresh();
        continue;
      }

      if (status === 403) {
        throw codedError('PERMISSION', `PagerDuty denied access to ${path} (HTTP 403)`);
      }

      if (status === 429) {
        if (tries >= MAX_TRIES) {
          throw codedError('RATE_LIMIT', `PagerDuty rate limit still exceeded after ${MAX_TRIES} tries`);
        }
        const waitMs = rateLimitWaitMs(res.headers, tries);
        log.warn('retry', { path, attempt: tries, reason: 'rate_limited', status, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      if (status >= 500 && status <= 599) {
        if (tries >= MAX_TRIES) {
          throw codedError('UPSTREAM', `PagerDuty server errors on ${path} after ${MAX_TRIES} tries`);
        }
        const waitMs = backoffMs(tries);
        log.warn('retry', { path, attempt: tries, reason: 'server_error', status, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      // Other statuses, including 400 (invalid arguments), are not retryable.
      throw codedError('UPSTREAM', `PagerDuty returned HTTP ${status} for ${path}`);
    }
  }

  return { get };
}

function parseBody(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('BAD_RESPONSE', `Response from ${path} is not valid JSON`);
  }
}

// Waits at least the number of seconds given by ratelimit-reset; falls back to backoff if absent.
function rateLimitWaitMs(headers: Record<string, string>, tries: number): number {
  const raw = headerValue(headers, 'ratelimit-reset');
  if (raw !== undefined && raw.trim() !== '') {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }
  }
  return backoffMs(tries);
}

function headerValue(headers: Record<string, string>, name: string): string | undefined {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) {
      return headers[key];
    }
  }
  return undefined;
}

function backoffMs(tries: number): number {
  return BACKOFF_BASE_MS * 2 ** (tries - 1);
}

function buildQuery(query: Record<string, string>): string {
  const parts: string[] = [];
  for (const key of Object.keys(query)) {
    parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(query[key]));
  }
  return parts.length === 0 ? '' : '?' + parts.join('&');
}
