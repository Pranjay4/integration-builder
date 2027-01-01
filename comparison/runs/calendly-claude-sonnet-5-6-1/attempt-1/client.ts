import { createAuth } from './auth.ts';
import { IntegrationError, badResponse } from './errors.ts';
import type { ErrorCode } from './errors.ts';
import type { Logger } from './logger.ts';
import { isObject } from './types.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BACKOFF_MS = 1000;
// Used only if a 429 lacks a usable header; Calendly says the reset is typically 60 seconds.
const DEFAULT_RESET_SECONDS = 60;

export type Get = (path: string, query?: Record<string, string>) => Promise<JsonObject>;

// X-RateLimit-Reset is the number of seconds until the limit resets.
// Repeated 429s add an exponential delay on top of it.
function rateLimitWaitMs(response: HttpResponse, timesLimited: number): number {
  const header = response.headers['x-ratelimit-reset'];
  const seconds = header === undefined || header.trim() === '' ? NaN : Number(header);
  const resetMs = (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_RESET_SECONDS) * 1000;
  const extraMs = timesLimited > 1 ? BACKOFF_MS * 2 ** (timesLimited - 1) : 0;
  return Math.ceil(resetMs) + extraMs;
}

function parseBody(body: string, path: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw badResponse(`Calendly returned invalid JSON for ${path}`);
  }
  if (!isObject(parsed)) throw badResponse(`Calendly returned an unexpected body for ${path}`);
  return parsed;
}

export function createClient(ctx: Ctx, log: Logger): Get {
  const auth = createAuth(ctx);

  return async function get(path, query = {}) {
    const search = new URLSearchParams(query).toString();
    const url = `${BASE_URL}${path}${search ? `?${search}` : ''}`;
    let token = await auth.getToken();
    let refreshed = false;
    let timesLimited = 0;

    for (let attempt = 1; ; attempt++) {
      log.info('request', { method: 'GET', path, attempt });

      let response: HttpResponse | null = null;
      try {
        response = await ctx.request({ method: 'GET', url, headers: auth.headers(token) });
      } catch {
        // A network failure is retried like a 5xx. The cause is not logged, as it may hold request headers.
      }
      const status = response === null ? null : response.status;

      if (response !== null && status === 200) return parseBody(response.body, path);

      if (status === 401) {
        if (refreshed) throw new IntegrationError('AUTH', `Calendly rejected the access token for ${path}`);
        refreshed = true;
        log.warn('retry', { path, status, reason: 'token_refresh' });
        token = await auth.refresh(token);
        continue;
      }

      if (status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied access to ${path}. Check the scopes and that the token belongs to an owner or admin.`,
        );
      }

      let code: ErrorCode;
      let waitMs: number;
      if (response !== null && status === 429) {
        code = 'RATE_LIMIT';
        timesLimited++;
        waitMs = rateLimitWaitMs(response, timesLimited);
      } else if (status === null || status >= 500) {
        code = 'UPSTREAM';
        waitMs = BACKOFF_MS * 2 ** (attempt - 1);
      } else {
        throw new IntegrationError('UPSTREAM', `Calendly returned status ${status} for ${path}`);
      }

      if (attempt >= MAX_TRIES) {
        throw new IntegrationError(code, `Calendly request for ${path} failed after ${attempt} tries`);
      }
      log.warn('retry', { path, status, attempt, waitMs });
      await ctx.sleep(waitMs);
    }
  };
}
