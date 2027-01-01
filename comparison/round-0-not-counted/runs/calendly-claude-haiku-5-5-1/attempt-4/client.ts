import type { Ctx, HttpResponse } from './types.ts';
import type { Logger } from './logger.ts';
import { badResponse, makeError } from './errors.ts';
import { createAuth } from './auth.ts';

const API_BASE_URL = 'https://api.calendly.com';

const MAX_TRIES = 5;
const BACKOFF_BASE_MS = 1000;
const RATE_LIMIT_FALLBACK_MS = 60000;

export type Query = Record<string, string | undefined>;

export interface Client {
  getJson(path: string, query?: Query): Promise<unknown>;
}

// Only GET requests are made here. Status handling:
//   2xx          parse the JSON body (invalid JSON -> BAD_RESPONSE)
//   401          refresh the token once and repeat; still 401 -> AUTH
//   403          PERMISSION, no retry
//   400 / 422    when the request sent `count`, the provider has rejected the page size. The same
//                request is resent once without `count` (provider default). Remembered per path.
//   429          wait the X-RateLimit-Reset seconds, retry; 5th try fails -> RATE_LIMIT
//   5xx          exponential backoff, 5 tries in total -> UPSTREAM
//   other        UPSTREAM, no retry
// Network errors thrown by ctx.request count as 5xx-type failures.
export function createClient(ctx: Ctx, logger: Logger): Client {
  const auth = createAuth(ctx, logger);
  // Paths for which the provider rejected an explicit `count`. Those paths are read without it.
  const countRejectedFor = new Set<string>();

  async function getJson(path: string, query: Query = {}): Promise<unknown> {
    const params: Query = { ...query };
    if (countRejectedFor.has(path)) delete params.count;
    let url = buildUrl(path, params);
    let failures = 0; // retryable failures so far: 429, 5xx, network
    let refreshed = false;
    let attempt = 0;

    for (;;) {
      attempt += 1;
      const headers = { Authorization: await auth.authorizationHeader() };
      logger.info('request', { method: 'GET', path, attempt });

      let res: HttpResponse;
      try {
        res = await ctx.request({ method: 'GET', url, headers });
      } catch {
        failures += 1;
        if (failures >= MAX_TRIES) {
          throw makeError('UPSTREAM', `GET ${path}: network failure, gave up after ${MAX_TRIES} tries`);
        }
        const waitMs = backoffMs(failures);
        logger.warn('retry', { path, reason: 'network_error', attempt, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      const status = res.status;
      if (status >= 200 && status < 300) return parseJson(res.body, path);

      if (status === 401) {
        if (refreshed) throw makeError('AUTH', `GET ${path}: still unauthorized after a token refresh`);
        refreshed = true;
        logger.warn('retry', { path, reason: 'unauthorized', attempt });
        await auth.refresh();
        continue;
      }

      if (status === 403) throw makeError('PERMISSION', `GET ${path}: forbidden`);

      if ((status === 400 || status === 422) && params.count !== undefined) {
        const requestedCount = params.count;
        countRejectedFor.add(path);
        delete params.count;
        url = buildUrl(path, params);
        logger.warn('count_rejected', { path, status, requestedCount });
        continue;
      }

      if (status === 429) {
        failures += 1;
        if (failures >= MAX_TRIES) {
          throw makeError('RATE_LIMIT', `GET ${path}: still rate limited after ${MAX_TRIES} tries`);
        }
        const waitMs = rateLimitWaitMs(res.headers);
        logger.warn('retry', { path, reason: 'rate_limited', status, attempt, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      if (status >= 500 && status <= 599) {
        failures += 1;
        if (failures >= MAX_TRIES) {
          throw makeError('UPSTREAM', `GET ${path}: server error ${status}, gave up after ${MAX_TRIES} tries`);
        }
        const waitMs = backoffMs(failures);
        logger.warn('retry', { path, reason: 'server_error', status, attempt, waitMs });
        await ctx.sleep(waitMs);
        continue;
      }

      throw makeError('UPSTREAM', `GET ${path}: unexpected status ${status}`);
    }
  }

  return { getJson };
}

function buildUrl(path: string, query: Query): string {
  const url = new URL(path, API_BASE_URL);
  for (const key of Object.keys(query)) {
    const value = query[key];
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

function parseJson(body: string, path: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw badResponse(`GET ${path}: body is not valid JSON`);
  }
}

// X-RateLimit-Reset is documented in seconds. Wait at least that long.
function rateLimitWaitMs(headers: Record<string, string>): number {
  const raw = headers['x-ratelimit-reset'];
  if (raw === undefined || raw.trim() === '') return RATE_LIMIT_FALLBACK_MS;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return RATE_LIMIT_FALLBACK_MS;
  return Math.ceil(seconds * 1000);
}

function backoffMs(failures: number): number {
  return BACKOFF_BASE_MS * 2 ** (failures - 1);
}
