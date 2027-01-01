import { createAuth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import type { Client, Ctx, HttpResponse } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1_000;
const MIN_RATE_LIMIT_WAIT_MS = 1_000;
// Calendly documents the reset as "typically 60" seconds; used when the header is unusable.
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export function createClient(ctx: Ctx, logger: Logger): Client {
  const auth = createAuth(ctx);

  // Returns null when no HTTP response was received (for example, a dropped connection).
  async function send(
    path: string,
    url: string,
    token: string,
    attempt: number,
  ): Promise<HttpResponse | null> {
    let response: HttpResponse | null = null;
    try {
      response = await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
    } catch {
      // Treated like a 5xx by the caller. The original error may contain the URL or headers.
    }
    logger.request(path, attempt, response === null ? null : response.status);
    return response;
  }

  async function get(path: string, params: Record<string, string> = {}): Promise<unknown> {
    const url = buildUrl(path, params);
    let token = await auth.getToken();
    let refreshed = false;

    // All tries share one counter, so mixed 429 and 5xx responses are bounded too.
    for (let attempt = 1; ; attempt++) {
      const response = await send(path, url, token, attempt);
      const status = response === null ? null : response.status;

      if (response !== null && response.status >= 200 && response.status < 300) {
        return parseJson(response.body, path);
      }

      if (status === 401) {
        if (refreshed) {
          throw new IntegrationError('AUTH', `Calendly rejected the refreshed token on ${path}`);
        }
        logger.retry(path, attempt, 'unauthorized', 0);
        token = await auth.refresh(token);
        refreshed = true;
        continue;
      }

      if (status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied access to ${path}; check the token's scopes and organization role`,
        );
      }

      let reason: string;
      let waitMs: number;
      if (response !== null && status === 429) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError(
            'RATE_LIMIT',
            `Calendly is still rate limiting ${path} after ${attempt} tries`,
          );
        }
        reason = 'rate_limited';
        waitMs = rateLimitWaitMs(response.headers['x-ratelimit-reset']);
      } else if (status === null || status >= 500) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError(
            'UPSTREAM',
            `Calendly is unavailable on ${path} after ${attempt} tries`,
          );
        }
        reason = status === null ? 'network_error' : 'server_error';
        waitMs = BASE_BACKOFF_MS * 2 ** (attempt - 1);
      } else {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected HTTP status ${status} from ${path}`);
      }

      logger.retry(path, attempt, reason, waitMs);
      await ctx.sleep(waitMs);
    }
  }

  return { get };
}

function buildUrl(path: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
  return query === '' ? `${BASE_URL}${path}` : `${BASE_URL}${path}?${query}`;
}

// X-RateLimit-Reset is the number of seconds until the limit resets.
function rateLimitWaitMs(header: string | undefined): number {
  const value = (header ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return DEFAULT_RATE_LIMIT_WAIT_MS;
  return Math.max(MIN_RATE_LIMIT_WAIT_MS, Math.ceil(Number(value) * 1_000));
}

function parseJson(body: string, path: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} is not valid JSON`);
  }
}
