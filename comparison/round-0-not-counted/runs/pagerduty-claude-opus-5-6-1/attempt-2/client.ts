import { authorizationHeader } from './auth.ts';
import { IntegrationError } from './errors.ts';
import { isRecord } from './types.ts';
import type { Auth } from './auth.ts';
import type { Logger } from './logger.ts';
import type { Ctx, HttpResponse, JsonObject } from './types.ts';

const BASE_URL = 'https://api.pagerduty.com';
const ACCEPT = 'application/vnd.pagerduty+json;version=2';
const MAX_TRIES = 5;
const BASE_BACKOFF_MS = 1000;

export type QueryParams = Record<string, string | number>;

export interface Client {
  getJson(path: string, params: QueryParams): Promise<JsonObject>;
}

export function createClient(ctx: Ctx, auth: Auth, logger: Logger): Client {
  /** Sends one request. Returns null when no HTTP response arrived at all. */
  async function send(
    path: string,
    url: string,
    token: string,
    attempt: number,
  ): Promise<HttpResponse | null> {
    const startedAt = ctx.now();
    let response: HttpResponse | null = null;
    try {
      response = await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: authorizationHeader(token), Accept: ACCEPT },
      });
    } catch {
      // Handled like a 5xx by the caller. The original error is dropped because it could quote the
      // request headers, which contain the token.
    }
    logger.request({
      path,
      attempt,
      status: response === null ? null : response.status,
      durationMs: ctx.now() - startedAt,
    });
    return response;
  }

  async function getJson(path: string, params: QueryParams): Promise<JsonObject> {
    const url = buildUrl(path, params);
    let token = await auth.current();
    let renewed = false;

    // Every try counts towards MAX_TRIES, whatever made the previous one fail.
    for (let attempt = 1; ; attempt++) {
      const response = await send(path, url, token, attempt);
      const isLastTry = attempt >= MAX_TRIES;

      if (response !== null && response.status >= 200 && response.status < 300) {
        return parseObject(response.body, path);
      }

      const status = response === null ? null : response.status;

      if (status === 401) {
        if (renewed || isLastTry) {
          throw new IntegrationError('AUTH', `PagerDuty rejected the access token for ${path}`);
        }
        logger.retry({ path, attempt, status, waitMs: 0 });
        token = await auth.renew(token);
        renewed = true;
        continue;
      }

      if (status === 403) {
        throw new IntegrationError('PERMISSION', `PagerDuty denied access to ${path}`);
      }
      if (status === 402) {
        // Documented for accounts without the required ability, such as Audit Trail.
        throw new IntegrationError(
          'PERMISSION',
          `The PagerDuty account's plan does not include the feature needed for ${path}`,
        );
      }

      let waitMs = BASE_BACKOFF_MS * 2 ** (attempt - 1);
      if (response !== null && status === 429) {
        if (isLastTry) {
          throw new IntegrationError(
            'RATE_LIMIT',
            `PagerDuty still rate limits ${path} after ${MAX_TRIES} tries`,
          );
        }
        waitMs = Math.max(waitMs, rateLimitResetMs(response));
      } else if (status === null || status >= 500) {
        if (isLastTry) {
          const reason = status === null ? 'no response' : `HTTP ${status}`;
          throw new IntegrationError(
            'UPSTREAM',
            `PagerDuty failed for ${path} after ${MAX_TRIES} tries (${reason})`,
          );
        }
      } else {
        throw new IntegrationError('BAD_RESPONSE', `Unexpected HTTP ${status} from ${path}`);
      }

      logger.retry({ path, attempt, status, waitMs });
      await ctx.sleep(waitMs);
    }
  }

  return { getJson };
}

function buildUrl(path: string, params: QueryParams): string {
  const query = Object.entries(params)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${BASE_URL}${path}?${query}`;
}

/** ratelimit-reset is in seconds. It can be missing, in which case the normal backoff applies. */
function rateLimitResetMs(response: HttpResponse): number {
  const seconds = Number(response.headers['ratelimit-reset']);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 0;
}

function parseObject(body: string, path: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `The body from ${path} is not valid JSON`);
  }
  if (!isRecord(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `The body from ${path} is not a JSON object`);
  }
  return parsed;
}
