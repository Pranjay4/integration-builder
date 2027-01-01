import type { Ctx, HttpResponse, JsonObject } from './types.ts';
import type { Logger } from './logger.ts';
import { createAuth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';

const API_BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1_000;
const MIN_RATE_LIMIT_WAIT_MS = 1_000;
// Calendly documents 60 seconds as the typical reset; used if the header is missing or unreadable.
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;
// Status used when no HTTP response arrived at all. Handled like a 5xx.
const NO_RESPONSE = 0;

export interface Client {
  get(path: string, params?: Record<string, string>): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, log: Logger): Client {
  const auth = createAuth(ctx);

  async function send(url: string, path: string, token: string, attempt: number): Promise<HttpResponse> {
    const startedAt = ctx.now();
    let response: HttpResponse;
    try {
      response = await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      response = { status: NO_RESPONSE, headers: {}, body: '' };
    }
    log.request({ path, attempt, status: response.status, durationMs: ctx.now() - startedAt });
    return response;
  }

  async function get(path: string, params: Record<string, string> = {}): Promise<JsonObject> {
    const query = new URLSearchParams(params).toString();
    const url = `${API_BASE_URL}${path}${query === '' ? '' : `?${query}`}`;
    let token = await auth.getToken();
    let refreshed = false;

    for (let attempt = 1; ; attempt++) {
      const response = await send(url, path, token, attempt);
      const { status } = response;

      if (status >= 200 && status < 300) {
        return parseBody(response.body, path);
      }

      if (status === 401) {
        if (refreshed) {
          throw new IntegrationError('AUTH', `Calendly rejected the refreshed access token on ${path}`);
        }
        refreshed = true;
        log.retry({ path, attempt, status, waitMs: 0 });
        token = await auth.refresh(token);
        continue;
      }

      if (status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied access to ${path}; check the scopes and that the connected user is an admin or owner`,
        );
      }

      const rateLimited = status === 429;
      const serverFailed = status === NO_RESPONSE || status >= 500;
      if (!rateLimited && !serverFailed) {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected status ${status} from ${path}`);
      }

      if (attempt >= MAX_TRIES) {
        throw rateLimited
          ? new IntegrationError('RATE_LIMIT', `Still rate limited on ${path} after ${attempt} tries`)
          : new IntegrationError('UPSTREAM', `Calendly failed on ${path} after ${attempt} tries`);
      }

      const waitMs = rateLimited ? rateLimitWaitMs(response.headers) : BASE_BACKOFF_MS * 2 ** (attempt - 1);
      log.retry({ path, attempt, status, waitMs });
      await ctx.sleep(waitMs);
    }
  }

  return { get };
}

/** X-RateLimit-Reset is the number of seconds until the limit resets. */
function rateLimitWaitMs(headers: Record<string, string>): number {
  const value = (headers['x-ratelimit-reset'] ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return DEFAULT_RATE_LIMIT_WAIT_MS;
  return Math.max(Math.ceil(Number(value) * 1_000), MIN_RATE_LIMIT_WAIT_MS);
}

function parseBody(body: string, path: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} is not valid JSON`);
  }
  if (!isObject(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `Response from ${path} is not a JSON object`);
  }
  return parsed;
}
