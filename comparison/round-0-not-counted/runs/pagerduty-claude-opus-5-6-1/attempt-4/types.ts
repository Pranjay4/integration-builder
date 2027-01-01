export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

/** Header names are lower-case and body is raw text. */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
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

/** ISO 8601 UTC times. */
export interface UsageWindow {
  since: string;
  until: string;
}

export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: UsageWindow): Promise<UsageRecord[]>;
}

export type JsonObject = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}
