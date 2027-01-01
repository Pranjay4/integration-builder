import { createAuth } from './auth.ts';
import { IntegrationError } from './errors.ts';
import { isRecord } from './types.ts';
import type { Client, Ctx, HttpResponse, Logger } from './types.ts';

const BASE_URL = 'https://api.calendly.com';
const MAX_TRIES = 5;
const BACKOFF_MS = 1000;
const DEFAULT_RESET_SECONDS = 60;

function toQueryString(query: Record<string, string>): string {
  const pairs = Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

function resetMs(headers: Record<string, string>): number {
  const raw = headers['x-ratelimit-reset'];
  const seconds = raw ? Number(raw) : NaN;
  const valid = Number.isFinite(seconds) && seconds >= 0;
  return Math.ceil((valid ? seconds : DEFAULT_RESET_SECONDS) * 1000);
}

function parseBody(body: string, path: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new IntegrationError('BAD_RESPONSE', `${path} did not return JSON`);
  }
  if (!isRecord(parsed)) {
    throw new IntegrationError('BAD_RESPONSE', `${path} did not return a JSON object`);
  }
  return parsed;
}

export function createClient(ctx: Ctx, log: Logger): Client {
  const auth = createAuth(ctx);
  let resumeAt = 0;

  // Waits if the last response said the rate limit allowance was used up.
  async function pace(): Promise<void> {
    const waitMs = resumeAt - ctx.now();
    resumeAt = 0;
    if (waitMs > 0) {
      log.info('http.throttle', { waitMs });
      await ctx.sleep(waitMs);
    }
  }

  // Returns null when no HTTP response arrived (network failure).
  async function send(url: string, token: string): Promise<HttpResponse | null> {
    try {
      return await ctx.request({
        method: 'GET',
        url,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      return null;
    }
  }

  async function get(path: string, query: Record<string, string> = {}): Promise<Record<string, unknown>> {
    const url = BASE_URL + path + toQueryString(query);
    let token = await auth.token();
    let refreshed = false;

    for (let attempt = 1; ; attempt++) {
      await pace();
      // Log the path only: query strings carry cursors.
      log.info('http.request', { method: 'GET', path, attempt });
      const response = await send(url, token);
      const status = response?.status ?? null;

      if (response && response.status >= 200 && response.status < 300) {
        if (response.headers['x-ratelimit-remaining'] === '0') {
          resumeAt = ctx.now() + resetMs(response.headers);
        }
        return parseBody(response.body, path);
      }

      if (status === 401) {
        if (refreshed) throw new IntegrationError('AUTH', 'Calendly rejected the access token. Reconnect Calendly.');
        refreshed = true;
        log.warn('http.retry', { path, status, attempt });
        token = await auth.refresh(token);
        continue;
      }
      if (status === 403) {
        throw new IntegrationError('PERMISSION', `Calendly denied access to ${path}. Check the account role and scopes.`);
      }
      if (status !== null && status !== 429 && status < 500) {
        throw new IntegrationError('UPSTREAM', `${path} failed with status ${status}`);
      }
      if (attempt >= MAX_TRIES) {
        const code = status === 429 ? 'RATE_LIMIT' : 'UPSTREAM';
        throw new IntegrationError(code, `${path} still failing after ${attempt} tries`);
      }

      // 429: the documented reset time, plus exponential backoff if it repeats.
      const waitMs =
        response && status === 429
          ? resetMs(response.headers) + (attempt > 1 ? BACKOFF_MS * 2 ** (attempt - 2) : 0)
          : BACKOFF_MS * 2 ** (attempt - 1);
      log.warn('http.retry', { path, status, attempt, waitMs });
      await ctx.sleep(waitMs);
      token = await auth.token();
    }
  }

  return { get };
}
