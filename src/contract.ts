/** The fixed shape every generated integration must have, whatever the SaaS app. */
export type ErrorCode = 'AUTH' | 'PERMISSION' | 'RATE_LIMIT' | 'UPSTREAM' | 'BAD_RESPONSE';

export interface HttpRequest { method: string; url: string; headers: Record<string, string> }
/** Header names are lower-case. Body is the raw text. */
export interface HttpResponse { status: number; headers: Record<string, string>; body: string }
export interface LogEntry { level: 'info' | 'warn' | 'error'; event: string; [field: string]: unknown }

export interface Ctx {
  request(req: HttpRequest): Promise<HttpResponse>;
  auth: { getAccessToken(): Promise<string>; refreshAccessToken(): Promise<string> };
  log(entry: LogEntry): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export interface User { externalId: string; email: string; name: string | null; role: string | null }
export interface UsageRecord { userExternalId: string; activityCount: number; lastActivityAt: string | null }
export interface Window { since: string; until: string }
export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: Window): Promise<UsageRecord[]>;
}

/** Given verbatim to the model. Keep in step with the types above. */
export const CONTRACT = `
Write TypeScript ES modules that run directly in Node with type stripping (no enums, no namespaces,
no parameter properties, use "import type" for types). index.ts must export:

  export function createIntegration(ctx: Ctx): Integration

interface HttpRequest { method: string; url: string; headers: Record<string, string> }
interface HttpResponse { status: number; headers: Record<string, string>; body: string } // header names lower-case, body is raw text
interface LogEntry { level: 'info' | 'warn' | 'error'; event: string; [field: string]: unknown }
interface Ctx {
  request(req: HttpRequest): Promise<HttpResponse>;      // the ONLY way to reach the network; does not retry or throw on HTTP errors
  auth: {
    getAccessToken(): Promise<string>;                   // current access token
    refreshAccessToken(): Promise<string>;               // rotates it; the platform stores the new one
  };
  log(entry: LogEntry): void;
  sleep(ms: number): Promise<void>;                      // use instead of setTimeout
  now(): number;                                         // use instead of Date.now()
}
interface User { externalId: string; email: string; name: string | null; role: string | null }
interface UsageRecord { userExternalId: string; activityCount: number; lastActivityAt: string | null }
interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: { since: string; until: string }): Promise<UsageRecord[]>;   // ISO 8601 UTC
}

Rules:
- externalId is the provider's canonical user identifier, exactly as returned.
- listUsage returns exactly one record per user that listUsers returns, including users with no activity
  (activityCount 0, lastActivityAt null). Ignore activity by people who are no longer users. Do not count
  cancelled activity. An activity with several participating users counts once for each of them.
  lastActivityAt is the latest counted activity in the window.
- Read every page. If the provider sends a cursor or a page of records it already sent, or an empty page
  that claims there is more, throw BAD_RESPONSE; never loop forever. If the provider limits how many records can be
  paged through, split the request (for example by time) so that nothing is missed or counted twice.
- 401: refresh once, then repeat the request. If it is still 401, throw AUTH.
- 403: throw PERMISSION without retrying.
- 429: wait at least as long as the provider's documented header says, then retry. Throw RATE_LIMIT after 5 tries.
- 5xx: retry with exponential backoff, at most 5 tries in total for a request, then throw UPSTREAM.
- A body that is not the documented JSON shape: throw BAD_RESPONSE.
- One bad record in a good page (required field missing or null): skip it and log a "warn". Do not fail the sync.
- Every thrown error is an Error with a "code" property: AUTH | PERMISSION | RATE_LIMIT | UPSTREAM | BAD_RESPONSE.
- Log each request at "info" and each retry or skipped record at "warn". Never log tokens, emails or names.
- Only GET requests. No imports except relative ones between your own files, written with the .ts extension.
  Do not use fetch, process, globalThis, eval, Function, require, dynamic import, or timers.
`.trim();
