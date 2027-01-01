export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

export interface HttpResponse {
  status: number;
  /** Header names are lower-case. */
  headers: Record<string, string>;
  /** Raw text. */
  body: string;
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

/** ISO 8601 UTC timestamps. */
export interface UsageWindow {
  since: string;
  until: string;
}

export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: UsageWindow): Promise<UsageRecord[]>;
}

export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
