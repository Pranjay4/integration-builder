export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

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

export interface Integration {
  listUsers(): Promise<User[]>;
  listUsage(window: { since: string; until: string }): Promise<UsageRecord[]>;
}

export interface Client {
  get(path: string, query?: Record<string, string>): Promise<Record<string, unknown>>;
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}
