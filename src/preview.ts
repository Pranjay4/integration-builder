import type { UsageRecord, User } from './contract.ts';
import type { Row } from './monitor.ts';
import { loadPassed } from './pipeline.ts';
import { providerForApi } from './providers.ts';
import { cleanToken, liveBackend, tokenProblem } from './sandbox/live.ts';
import { runInSandbox } from './sandbox/run.ts';
import { policyFrom } from './spec.ts';

export const PREVIEW_DAYS = 90;
export interface Preview { codeHash: string; requests: number; until: string; rows: Row[] }

/** Runs tested code on the real account, read-only. The token is used once and never stored. */
export async function preview(out: string, rawToken: string): Promise<Preview> {
  const { report, spec, dir } = loadPassed(out);
  const token = cleanToken(rawToken);
  const problem = !token ? 'No token was pasted.' : providerForApi(report.policy.hosts[0]!).tokenIsJwt ? tokenProblem(token, report.scopes) : null;
  if (problem) throw new Error(`${problem} Nothing was sent to ${report.app}.`);
  let refused = '';
  const until = new Date(), since = new Date(until.getTime() - PREVIEW_DAYS * 86_400_000);
  const window = { since: since.toISOString(), until: until.toISOString() };
  let requests = 0;
  const run = async (op: 'users' | 'usage') => {
    const r = await runInSandbox(dir, op, window, policyFrom(spec), liveBackend(token, (s, why) => (refused = `${report.app} refused the request (${s}). ${why}`)), { timeoutMs: 300_000 });
    requests += r.trace.length;
    if (r.error) throw new Error(refused || `${r.error.code ?? r.error.name}: ${r.error.message}`);
    return r.value;
  };
  const users: User[] = await run('users');
  const usage = new Map(((await run('usage')) as UsageRecord[]).map((u) => [u.userExternalId, u]));
  return { codeHash: report.codeHash, requests, until: window.until, rows: users.map((u) => ({ ...u, activityCount: usage.get(u.externalId)?.activityCount ?? 0, lastActivityAt: usage.get(u.externalId)?.lastActivityAt ?? null })) };
}
