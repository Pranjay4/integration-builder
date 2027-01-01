import type { Auth } from './auth.ts';
import { badResponse, IntegrationError } from './errors.ts';
import type { Logger } from './logger.ts';
import { isRecord } from './types.ts';
import type { Ctx, HttpResponse } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BACKOFF_MS = 1000;
const DEFAULT_RESET_MS = 60_000;

export interface Client {
  getJson(path: string, query?: Record<string, string>): Promise<Record<string, unknown>>;
}

function buildUrl(path: string, query: Record<string, string>): string {
  const search = Object.entries(query)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return search === '' ? `${BASE_URL}${path}` : `${BASE_URL}${path}?${search}`;
}

// X-RateLimit-Reset is the number of seconds until the limit resets.
function resetMs(response: HttpResponse): number | null {
  const header = response.headers['x-ratelimit-reset'];
  if (header === undefined || header.trim() === '') return null;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : null;
}

function parseBody(body: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw badResponse('Calendly returned a body that is not JSON.');
  }
  if (!isRecord(parsed)) throw badResponse('Calendly returned an unexpected JSON shape.');
  return parsed;
}

export function createClient(ctx: Ctx, auth: Auth, logger: Logger): Client {
  let pausedUntil = 0;

  async function throttle(): Promise<void> {
    const waitMs = pausedUntil - ctx.now();
    pausedUntil = 0;
    if (waitMs > 0) {
      logger.info('throttle', { waitMs });
      await ctx.sleep(waitMs);
    }
  }

  // Returns null when no HTTP response arrived at all.
  async function send(url: string, token: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({ method: 'GET', url, headers: { Authorization: `Bearer ${token}` } });
    } catch {
      return null;
    }
  }

  return {
    async getJson(path, query = {}) {
      const url = buildUrl(path, query);
      let token = await auth.token();
      let refreshed = false;
      let failures = 0;
      let rateLimits = 0;

      for (;;) {
        await throttle();
        logger.info('request', { method: 'GET', path, attempt: failures + 1 });
        const response = await send(url, token);
        const status = response?.status ?? 0;

        if (response && status !== 429 && response.headers['x-ratelimit-remaining'] === '0') {
          pausedUntil = ctx.now() + (resetMs(response) ?? 0);
        }
        if (response && status >= 200 && status < 300) return parseBody(response.body);

        if (status === 401) {
          if (refreshed) throw new IntegrationError('AUTH', 'Calendly rejected the access token.');
          logger.warn('retry', { path, status, reason: 'token_refresh' });
          token = await auth.refresh();
          refreshed = true;
          continue;
        }
        if (status === 403) {
          throw new IntegrationError('PERMISSION', `Calendly denied access to ${path}.`);
        }
        if (response && status !== 429 && status < 500) {
          throw new IntegrationError('UPSTREAM', `Calendly returned status ${status} for ${path}.`);
        }

        failures += 1;
        if (failures >= MAX_TRIES) {
          throw status === 429
            ? new IntegrationError('RATE_LIMIT', `Calendly rate limit persisted for ${path}.`)
            : new IntegrationError('UPSTREAM', `Calendly request to ${path} kept failing.`);
        }

        let waitMs = BACKOFF_MS * 2 ** (failures - 1);
        if (response && status === 429) {
          // Wait for the reset; add exponential backoff if the 429 repeats.
          rateLimits += 1;
          const extraMs = rateLimits > 1 ? BACKOFF_MS * 2 ** (rateLimits - 2) : 0;
          waitMs = Math.max(BACKOFF_MS, resetMs(response) ?? DEFAULT_RESET_MS) + extraMs;
        }
        logger.warn('retry', { path, status, waitMs });
        await ctx.sleep(waitMs);
      }
    },
  };
}
