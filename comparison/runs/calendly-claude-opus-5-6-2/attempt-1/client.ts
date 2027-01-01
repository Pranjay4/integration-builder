import type { Auth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isRecord } from './types.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1000;
const MIN_RATE_LIMIT_WAIT_MS = 1000;
// Used only when the reset header is missing or unreadable; 60 is Calendly's typical value.
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export type Query = Record<string, string>;

export interface Client {
  get(path: string, query?: Query): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, auth: Auth, logger: Logger): Client {
  // Returns null when the request failed without producing an HTTP response.
  async function send(path: string, url: string, token: string, attempt: number): Promise<HttpResponse | null> {
    const startedAt = ctx.now();
    let response: HttpResponse | null = null;
    try {
      response = await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // The error is not logged: its message could contain request headers.
    }
    logger.request(path, attempt, response === null ? null : response.status, ctx.now() - startedAt);
    return response;
  }

  async function get(path: string, query: Query = {}): Promise<JsonObject> {
    const url = buildUrl(path, query);
    let token = await auth.getToken();
    let renewed = false;

    for (let attempt = 1; ; attempt++) {
      const response = await send(path, url, token, attempt);

      if (response === null || response.status >= 500) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError('UPSTREAM', `Calendly is unavailable: GET ${path} failed ${attempt} times`);
        }
        const waitMs = BASE_BACKOFF_MS * 2 ** (attempt - 1);
        logger.retry(path, attempt, response === null ? 'network_error' : 'server_error', waitMs);
        await ctx.sleep(waitMs);
        continue;
      }

      if (response.status === 429) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError('RATE_LIMIT', `Calendly rate limit still exceeded after ${attempt} tries: GET ${path}`);
        }
        const waitMs = rateLimitWaitMs(response.headers['x-ratelimit-reset']);
        logger.retry(path, attempt, 'rate_limited', waitMs);
        await ctx.sleep(waitMs);
        continue;
      }

      if (response.status === 401) {
        if (renewed) {
          throw new IntegrationError('AUTH', `Calendly rejected the renewed access token: GET ${path}`);
        }
        renewed = true;
        logger.retry(path, attempt, 'unauthorized', 0);
        token = await auth.renewToken(token);
        continue;
      }

      if (response.status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied GET ${path}: connect an organization owner or admin with the required scopes`,
        );
      }

      if (response.status < 200 || response.status >= 300) {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected status ${response.status}: GET ${path}`);
      }

      return parseBody(path, response.body);
    }
  }

  return { get };
}

function buildUrl(path: string, query: Query): string {
  const search = Object.entries(query)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
  return search === '' ? `${BASE_URL}${path}` : `${BASE_URL}${path}?${search}`;
}

// X-RateLimit-Reset is a duration in seconds, not a timestamp.
function rateLimitWaitMs(header: string | undefined): number {
  if (header === undefined || header.trim() === '') return DEFAULT_RATE_LIMIT_WAIT_MS;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RATE_LIMIT_WAIT_MS;
  return Math.max(Math.ceil(seconds * 1000), MIN_RATE_LIMIT_WAIT_MS);
}

function parseBody(path: string, body: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `Response is not valid JSON: GET ${path}`);
  }
  if (!isRecord(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `Response is not a JSON object: GET ${path}`);
  }
  return parsed;
}
