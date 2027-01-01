import { createAuth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';
import type { Logger } from './logger.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const INITIAL_BACKOFF_MS = 1_000;
const RATE_LIMIT_HEADER = 'x-ratelimit-reset';
// Calendly documents the reset as "typically 60 seconds"; used when the header is unusable.
const DEFAULT_RATE_LIMIT_WAIT_SECONDS = 60;

export type Query = Record<string, string>;

export interface Client {
  get(path: string, query?: Query): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, logger: Logger): Client {
  const auth = createAuth(ctx);

  /** Returns null when the request failed without producing an HTTP response. */
  async function send(url: string, token: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      });
    } catch {
      return null;
    }
  }

  async function get(path: string, query: Query = {}): Promise<JsonObject> {
    const url = buildUrl(path, query);
    let token = await auth.getToken();
    let refreshed = false;
    let backoffMs = INITIAL_BACKOFF_MS;

    for (let attempt = 1; ; attempt++) {
      logger.request(path, attempt);
      const response = await send(url, token);

      // Network failures are treated like a 5xx: every request is a GET, so repeating is safe.
      if (response === null || response.status >= 500) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError('UPSTREAM', `Calendly ${path} failed after ${attempt} tries`);
        }
        logger.retry(path, attempt, response === null ? 'network_error' : 'server_error', backoffMs);
        await ctx.sleep(backoffMs);
        backoffMs *= 2;
        continue;
      }

      if (response.status === 429) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError(
            'RATE_LIMIT',
            `Calendly ${path} was still rate limited after ${attempt} tries`,
          );
        }
        const waitMs = rateLimitWaitMs(response);
        logger.retry(path, attempt, 'rate_limited', waitMs);
        await ctx.sleep(waitMs);
        continue;
      }

      if (response.status === 401) {
        if (refreshed) {
          throw new IntegrationError('AUTH', 'Calendly rejected the refreshed access token');
        }
        logger.retry(path, attempt, 'unauthorized', 0);
        token = await auth.refresh(token);
        refreshed = true;
        continue;
      }

      if (response.status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied access to ${path}: the connected user must be an organization admin or owner, ` +
            'and the token needs the users:read, organizations:read and scheduled_events:read scopes',
        );
      }

      if (response.status < 200 || response.status >= 300) {
        throw new IntegrationError(
          'BAD_RESPONSE',
          `Calendly ${path} returned unexpected status ${response.status}`,
        );
      }

      return parseObject(path, response.body);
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

function rateLimitWaitMs(response: HttpResponse): number {
  const header = response.headers[RATE_LIMIT_HEADER]?.trim();
  const seconds = header ? Number(header) : NaN;
  const usable = Number.isFinite(seconds) && seconds >= 0;
  // Wait at least one second so that a reset of 0 does not use up every try at once.
  return Math.ceil(Math.max(usable ? seconds : DEFAULT_RATE_LIMIT_WAIT_SECONDS, 1) * 1_000);
}

function parseObject(path: string, body: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `Calendly ${path} returned invalid JSON`);
  }
  if (!isObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `Calendly ${path} did not return a JSON object`);
  }
  return parsed;
}
