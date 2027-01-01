import { IntegrationError } from './errors.ts';
import { isObject } from './types.ts';
import type { Auth } from './auth.ts';
import type { Logger } from './logger.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BACKOFF_BASE_MS = 1_000;
const RATE_LIMIT_HEADER = 'x-ratelimit-reset';
// Calendly documents the reset as "typically 60" seconds; used if the header is unusable.
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export interface Client {
  get(path: string, params?: Record<string, string>): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, auth: Auth, log: Logger): Client {
  // Returns null when no HTTP response was received (for example a dropped connection).
  async function send(url: string, token: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
    } catch {
      return null;
    }
  }

  async function get(path: string, params: Record<string, string> = {}): Promise<JsonObject> {
    const query = new URLSearchParams(params).toString();
    const url = `${BASE_URL}${path}${query === '' ? '' : `?${query}`}`;

    let token = await auth.getToken();
    let refreshed = false;

    for (let attempt = 1; ; attempt++) {
      const response = await send(url, token);
      const status = response === null ? null : response.status;
      log.request(path, attempt, status);

      if (response !== null && response.status >= 200 && response.status < 300) {
        return parseBody(response.body, path);
      }

      if (status === 401) {
        if (refreshed) {
          throw new IntegrationError('AUTH', 'Calendly rejected the access token after a refresh');
        }
        refreshed = true;
        log.retry(path, attempt, status, 0);
        token = await auth.refresh(token);
        continue;
      }

      if (status === 403) {
        throw new IntegrationError(
          'PERMISSION',
          `Calendly denied access to ${path}: the connected user must be an organization admin or owner, ` +
            'with scopes users:read, organizations:read and scheduled_events:read',
        );
      }

      let waitMs: number;
      if (response !== null && response.status === 429) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError('RATE_LIMIT', `Calendly rate limit still exceeded on ${path} after ${attempt} tries`);
        }
        waitMs = rateLimitWaitMs(response.headers[RATE_LIMIT_HEADER]);
      } else if (status === null || status >= 500) {
        if (attempt >= MAX_TRIES) {
          throw new IntegrationError('UPSTREAM', `Calendly was unavailable on ${path} after ${attempt} tries`);
        }
        waitMs = BACKOFF_BASE_MS * 2 ** (attempt - 1);
      } else {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected HTTP status ${status} from ${path}`);
      }

      log.retry(path, attempt, status, waitMs);
      await ctx.sleep(waitMs);
    }
  }

  return { get };
}

// The header holds the number of seconds until the limit resets, not a timestamp.
function rateLimitWaitMs(header: string | undefined): number {
  const seconds = Number.parseFloat(header ?? '');
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RATE_LIMIT_WAIT_MS;
  return Math.max(1_000, Math.ceil(seconds * 1_000));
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
