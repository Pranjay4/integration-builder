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

export interface UsageWindow {
  since: string;
  until: string;
}

export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: UsageWindow): Promise<UsageRecord[]>;
}

export interface Client {
  /** Sends a GET request, with retries, and returns the parsed JSON body. */
  get(path: string, params?: Record<string, string>): Promise<unknown>;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}
