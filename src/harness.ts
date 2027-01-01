import { isDeepStrictEqual } from 'node:util';
import type { Faults, MockProvider } from './mock/base.ts';
import type { Provider } from './providers.ts';
import { runInSandbox, type Policy, type RunResult } from './sandbox/run.ts';
import type { ErrorCode } from './contract.ts';

export interface TestResult { id: string; title: string; pass: boolean; problems: string[]; requests: number; trace: string[] }
interface Scenario { id: string; title: string; op: 'users' | 'usage'; faults?: Faults; error?: ErrorCode; check?(r: RunResult, m: MockProvider, p: Provider): string[] }

const hits = (r: RunResult, path: string) => r.trace.filter((t) => t.url.includes(path)).length;
const warned = (r: RunResult) => (r.logs.some((l) => l.level === 'warn') ? [] : ['expected a "warn" log entry, found none']);

export const SCENARIOS: Scenario[] = [
  { id: 'users', title: 'Lists every user across pages', op: 'users', check: (r) => (r.logs.some((l) => l.level === 'info') ? [] : ['expected "info" log entries for requests, found none']) },
  { id: 'usage', title: 'Computes usage: what counts, former users and inactive users', op: 'usage' },
  { id: 'empty', title: 'Handles an organization with no users or activity', op: 'usage', faults: { emptyOrg: true } },
  { id: 'expired-token', title: 'Refreshes an expired token once and continues', op: 'users', faults: { tokenExpired: true }, check: (r) => (r.refreshes === 1 ? [] : [`expected 1 token refresh, saw ${r.refreshes}`]) },
  { id: 'revoked-token', title: 'Stops when the token is revoked', op: 'users', faults: { tokenRevoked: true }, error: 'AUTH', check: (r) => (r.refreshes === 1 && r.trace.length === 2 ? [] : [`expected 1 refresh and 2 requests, saw ${r.refreshes} and ${r.trace.length}`]) },
  { id: 'missing-scope', title: 'Reports missing permission without retrying', op: 'usage', faults: { forbidUsage: true }, error: 'PERMISSION', check: (r, _m, p) => (hits(r, p.usagePath) === 1 ? [] : [`expected 1 request to the forbidden endpoint, saw ${hits(r, p.usagePath)}`]) },
  { id: 'rate-limit', title: 'Waits out a rate limit using the documented header', op: 'users', faults: { rateLimitAt: 2 }, check: (r, m) => [...warned(r), ...(m.earlyRetries ? [`retried ${m.earlyRetries} time(s) before the rate limit reset`] : [])] },
  { id: 'server-blip', title: 'Recovers from a brief server error', op: 'users', faults: { serverErrorAt: [2, 3] }, check: (r) => {
    const t = r.trace.map((x) => x.at); const gaps = [t[2]! - t[1]!, t[3]! - t[2]!];
    return [...warned(r), ...(gaps[1]! > gaps[0]! && gaps[0]! >= 100 ? [] : [`expected growing waits between retries, saw ${gaps.join(' ms, ')} ms`])];
  } },
  { id: 'server-down', title: 'Gives up cleanly when the server stays down', op: 'users', faults: { alwaysServerError: true }, error: 'UPSTREAM', check: (r) => (r.trace.length >= 2 && r.trace.length <= 5 ? [] : [`expected 2 to 5 tries, saw ${r.trace.length}`]) },
  { id: 'bad-record', title: 'Skips one malformed user and keeps going', op: 'users', faults: { badUser: true }, check: warned },
  { id: 'bad-body', title: 'Rejects an HTML page where JSON was expected', op: 'users', faults: { htmlBody: true }, error: 'BAD_RESPONSE' },
  { id: 'cursor-loop', title: 'Stops when the same page keeps coming back', op: 'users', faults: { repeatPage: true }, error: 'BAD_RESPONSE', check: (r) => (r.trace.length <= 6 ? [] : [`expected to stop quickly, made ${r.trace.length} requests`]) },
];
/** Only for providers that stop paging at a fixed number of records. */
const CEILING: Scenario = { id: 'record-ceiling', title: 'Reads all activity past the paging limit', op: 'usage', faults: { busyAccount: true } };
export const scenariosFor = (p: Provider): Scenario[] => (p.recordCeiling ? [...SCENARIOS, CEILING] : SCENARIOS);

// Builds can run side by side. Too many sandboxes at once would cause false timeouts.
let free = 8;
const queue: (() => void)[] = [];
async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (free > 0) free--; else await new Promise<void>((r) => queue.push(r));
  try { return await job(); } finally { const next = queue.shift(); if (next) next(); else free++; }
}

function compare(actual: any, expected: any[], key: string): string[] {
  if (!Array.isArray(actual)) return ['did not return an array'];
  const problems: string[] = [];
  if (actual.length !== expected.length) problems.push(`expected ${expected.length} records, got ${actual.length}`);
  const got = new Map(actual.map((a) => [a?.[key], a]));
  const norm = (x: any) => (x?.lastActivityAt ? { ...x, lastActivityAt: Date.parse(x.lastActivityAt) } : x);
  const wrong = expected.filter((e) => !isDeepStrictEqual(norm(got.get(e[key])), norm(e)));
  if (wrong.length) problems.push(`${wrong.length} records missing or wrong. First: expected ${JSON.stringify(wrong[0])}, got ${JSON.stringify(got.get(wrong[0][key]) ?? null)}`);
  return problems;
}

export async function runHarness(dir: string, policy: Policy, seed: number, provider: Provider): Promise<TestResult[]> {
  return Promise.all(scenariosFor(provider).map((s) => slot(async () => {
    const W = provider.window, mock = new provider.mock(seed, s.faults);
    const r = await runInSandbox(dir, s.op, W, policy, mock, s === CEILING ? { timeoutMs: 45_000, maxRequests: 2000 } : {});
    const problems = r.violations.map((v) => `policy violation: ${v}`);
    if (s.error) {
      if (!r.error) problems.push(`expected an error with code ${s.error}, but it returned normally`);
      else if (r.error.code !== s.error) problems.push(`expected error code ${s.error}, got ${r.error.code}: ${r.error.message}`);
    } else if (r.error) problems.push(`threw ${r.error.code ?? r.error.name}: ${r.error.message}`);
    else problems.push(...(s.op === 'users' ? compare(r.value, mock.expectedUsers(), 'externalId') : compare(r.value, mock.expectedUsage(W), 'userExternalId')));
    problems.push(...(s.check?.(r, mock, provider) ?? []));
    const logText = JSON.stringify(r.logs);
    if (/cred_[A-Z2-7]{16}/.test(logText)) problems.push('a credential was written to the logs');
    if (/person\d+(@|%40)example\.com|Test Person/.test(logText)) problems.push('personal data was written to the logs');
    return { id: s.id, title: s.title, pass: problems.length === 0, problems, requests: r.trace.length,
      trace: r.trace.slice(-8).map((t) => `${t.method} ${t.url} -> ${t.status}`) };
  })));
}
