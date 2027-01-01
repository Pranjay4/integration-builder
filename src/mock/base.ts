import type { HttpRequest, HttpResponse, UsageRecord, User, Window } from '../contract.ts';
import type { Backend } from '../sandbox/run.ts';

export interface Faults {
  tokenExpired?: boolean; tokenRevoked?: boolean;
  rateLimitAt?: number; serverErrorAt?: number[]; alwaysServerError?: boolean;
  forbidUsage?: boolean; badUser?: boolean; htmlBody?: boolean; repeatPage?: boolean; emptyOrg?: boolean; busyAccount?: boolean;
  /** A simulated breaking change: log entries list `actors` in place of a single `agent`. */
  actorsList?: boolean;
}

function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

/**
 * What every fake provider shares: a clock, a token and planned failures. Providers are written
 * by hand from the docs, not during a build. If the same run wrote both the integration and its test server,
 * a misreading would pass its own test. They are strict: undocumented paths and parameters are rejected.
 */
export abstract class MockProvider implements Backend {
  protected clock = Date.parse('2026-12-01T09:00:00Z');
  protected faults: Faults;
  protected rand: () => number;
  protected token: string;
  protected abstract resetSeconds: number;
  private n = 0;
  private limitedUntil = 0;
  /** Requests that arrived while the rate limit was still active. */
  earlyRetries = 0;

  constructor(seed: number, faults: Faults = {}) {
    this.faults = { ...faults };
    this.rand = rng(seed);
    this.token = `cred_${this.id()}`;
  }

  abstract expectedUsers(): User[];
  abstract expectedUsage(w: Window): UsageRecord[];
  protected abstract authorization(): string;
  protected abstract route(url: URL, headers: Record<string, string>): HttpResponse;
  /** The provider's own error shape. `reset` is set for 429 only. */
  protected abstract failure(status: 401 | 429 | 500, reset?: number): HttpResponse;

  now() { return this.clock; }
  async sleep(ms: number) { this.clock += ms; }
  getToken() { return this.token; }
  async refreshToken() { this.faults.tokenExpired = false; return (this.token = `cred_${this.id()}`); }

  async send(req: HttpRequest): Promise<HttpResponse> {
    const n = ++this.n, f = this.faults;
    this.clock += 20;
    const headers = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (headers.authorization !== this.authorization() || f.tokenExpired || f.tokenRevoked) return this.failure(401);
    const limited = () => this.failure(429, Math.ceil((this.limitedUntil - this.clock) / 1000));
    if (this.clock < this.limitedUntil) { this.earlyRetries++; return limited(); }
    if (f.rateLimitAt === n) { this.limitedUntil = this.clock + this.resetSeconds * 1000; return limited(); }
    if (f.alwaysServerError || f.serverErrorAt?.includes(n)) return this.failure(500);
    if (f.htmlBody) return { status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><h1>Scheduled maintenance</h1>' };
    return this.route(new URL(req.url), headers);
  }

  protected id(length = 16) { return Array.from({ length }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[Math.floor(this.rand() * 32)]).join(''); }
  protected pick<T>(list: T[]): T { return list[Math.floor(this.rand() * list.length)]!; }
}
