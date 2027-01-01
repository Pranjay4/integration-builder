// Shared types only. Nothing here exists at runtime.

export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>; // header names lower-case
  body: string; // raw text
}

export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  event: string;
  [field: string]: unknown;
}

export interface Ctx {
  request(req: HttpRequest): Promise<HttpResponse>;
  auth: {
    getAccessToken(): Promise<string>;
    refreshAccessToken(): Promise<string>;
  };
  log(entry: LogEntry): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export interface User {
  externalId: string;
  email: string;
  name: string | null;
  role: string | null;
}

export interface UsageRecord {
  userExternalId: string;
  activityCount: number;
  lastActivityAt: string | null;
}

export interface SyncWindow {
  since: string; // ISO 8601 UTC
  until: string; // ISO 8601 UTC
}

export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: SyncWindow): Promise<UsageRecord[]>;
}

export type ErrorCode = 'AUTH' | 'PERMISSION' | 'RATE_LIMIT' | 'UPSTREAM' | 'BAD_RESPONSE';

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

// One page of a collection: the raw records plus the cursor for the next page (null = last page).
// exceedsMaxTotalCount is true when the provider reports that the full result set is larger than it
// will return through paging.
export interface RawPage {
  records: unknown[];
  nextPageToken: string | null;
  exceedsMaxTotalCount: boolean;
}

// Every record of a collection, read across all of its pages.
export interface PagedRead {
  records: unknown[];
  exceedsMaxTotalCount: boolean;
}
