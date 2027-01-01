/**
 * After go-live. Watches a tested integration for an API change, using only what would be visible in production:
 * errors, the shape of the replies and the totals. It never sees the fake server's expected answers.
 */
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { HttpRequest, UsageRecord, User } from './contract.ts';
import { diffLines, type DiffLine } from './diff.ts';
import type { Page } from './docs.ts';
import type { Llm } from './llm.ts';
import { hashDir, loadPassed, prove, type Log, type Report } from './pipeline.ts';
import { afterChange, providerForApi, type Provider } from './providers.ts';
import { runInSandbox, type Policy } from './sandbox/run.ts';
import { extractSpec, policyFrom } from './spec.ts';

/** For each field: the share of records that had it, from 0 to 1. */
export type Shape = Record<string, number>;
export interface Reading { error: { code: string | null; message: string } | null; shape: Shape; users: number; active: number; requests: number }
export type State = 'healthy' | 'notice' | 'changed' | 'unusual' | 'access' | 'unavailable';
export interface Health { state: State; reasons: string[]; before: Reading; now: Reading }
export interface Change { from: string; title: string; health: Health; docs: DiffLine[]; after: Reading | null }

export type Row = User & { activityCount: number; lastActivityAt: string | null };
export interface Sample { rows: Row[]; requests: number; until: string; reading: Reading }

/** Runs the code on a made-up busy account. The same seed gives the same people, so two readings can be compared. */
export async function readSample(dir: string, policy: Policy, provider: Provider, seed = 7): Promise<Sample> {
  const mock = new provider.mock(seed, { busyAccount: true });
  const counts: Record<string, number> = {}, lists: Record<string, number> = {};
  const backend = {
    now: () => mock.now(), sleep: (ms: number) => mock.sleep(ms), getToken: () => mock.getToken(), refreshToken: () => mock.refreshToken(),
    async send(req: HttpRequest) { const res = await mock.send(req); tally(res.body, counts, lists); return res; },
  };
  const limits = { timeoutMs: 60_000, maxRequests: 2000 };
  const users = await runInSandbox(dir, 'users', provider.window, policy, backend, limits);
  const usage = users.error ? users : await runInSandbox(dir, 'usage', provider.window, policy, backend, limits);
  const people: User[] = users.error ? [] : users.value, by = new Map((usage.error ? [] : usage.value as UsageRecord[]).map((u) => [u.userExternalId, u]));
  const rows = people.map((u) => ({ ...u, activityCount: by.get(u.externalId)?.activityCount ?? 0, lastActivityAt: by.get(u.externalId)?.lastActivityAt ?? null }));
  const requests = users.trace.length + (usage === users ? 0 : usage.trace.length);
  const shape = Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, n / lists[k.split('[]')[0]!]!]));
  const error = usage.error ? { code: usage.error.code, message: usage.error.message } : null;
  return { rows, requests, until: provider.window.until, reading: { error, shape, users: rows.length, active: rows.filter((r) => r.activityCount).length, requests } };
}

/** Counts which fields each record has. Values are never kept. */
function tally(body: string, counts: Record<string, number>, lists: Record<string, number>) {
  let data: any;
  try { data = JSON.parse(body); } catch { return; }
  for (const [key, list] of Object.entries(data ?? {})) {
    if (!Array.isArray(list)) continue;
    lists[key] = (lists[key] ?? 0) + list.length;
    for (const record of list) {
      const seen = new Set<string>();
      const walk = (x: any, at: string) => {
        if (Array.isArray(x)) for (const y of x) walk(y, `${at}[]`);
        else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { seen.add(`${at}.${k}`); walk(v, `${at}.${k}`); }
      };
      walk(record, `${key}[]`);
      for (const f of seen) counts[f] = (counts[f] ?? 0) + 1;
    }
  }
}

const top = (fields: string[]) => fields.filter((f) => !fields.some((g) => f !== g && (f.startsWith(`${g}.`) || f.startsWith(`${g}[]`))));
const quoted = (fields: string[]) => fields.map((f) => `“${f.replaceAll('[]', '')}”`).join(', ');

/** Plain rules, no AI. Only "changed" may start a repair: an outage, a lost permission or a quiet month must not. */
export function judge(before: Reading, now: Reading): Health {
  const done = (state: State, ...reasons: string[]): Health => ({ state, reasons, before, now });
  const code = now.error?.code;
  if (code === 'UPSTREAM' || code === 'RATE_LIMIT') return done('unavailable', 'The service is down or limiting requests. Try again later.');
  if (code === 'AUTH' || code === 'PERMISSION') return done('access', 'The service refused access. The customer needs to reconnect it.');
  const gone = top(Object.keys(before.shape).filter((f) => before.shape[f] === 1 && !now.shape[f]));
  const added = top(Object.keys(now.shape).filter((f) => now.shape[f] === 1 && !before.shape[f]));
  const fields = [...(gone.length ? [`Every record used to have ${quoted(gone)}. Now none do.`] : []), ...(added.length ? [`New on every record: ${quoted(added)}.`] : [])];
  if (now.error) return gone.length || code === 'BAD_RESPONSE' ? done('changed', `The code stopped: ${now.error.message}`, ...fields) : done('unusual', `The code stopped: ${now.error.message}`);
  const drops = [now.users < before.users * 0.8 && `Users fell from ${before.users} to ${now.users}.`, now.active < before.active * 0.5 && `Active users fell from ${before.active} to ${now.active}.`].filter((x) => x !== false);
  if (drops.length) return done(gone.length ? 'changed' : 'unusual', ...drops, ...fields);
  return fields.length ? done('notice', ...fields) : done('healthy');
}

const world = (out: string, provider: Provider) => (existsSync(path.join(out, 'change.json')) ? afterChange(provider) : provider);

/** People and usage from a made-up account, so the results screen works without an access token. */
export async function sample(out: string): Promise<Sample> {
  const { dir, spec, report } = loadPassed(out);
  return readSample(dir, policyFrom(spec), world(out, providerForApi(report.policy.hosts[0]!)));
}

/** One scheduled check, on the fake server. `changed` rehearses the API change first. */
export async function checkHealth(out: string, changed: boolean): Promise<Health> {
  const { dir, spec, report } = loadPassed(out);
  const provider = world(out, providerForApi(report.policy.hosts[0]!)), policy = policyFrom(spec);
  const file = path.join(out, 'baseline.json');
  if (!existsSync(file)) writeFileSync(file, JSON.stringify((await readSample(dir, policy, provider)).reading, null, 2));
  const before: Reading = JSON.parse(readFileSync(file, 'utf8'));
  return judge(before, (await readSample(dir, policy, changed ? afterChange(provider) : provider)).reading);
}

/** Re-reads the docs, updates the plan, repairs the code and proves it against the changed API. The old version stays as it was. */
export async function adapt(from: string, out: string, llm: Llm, log: Log): Promise<Report> {
  const { report: old, dir } = loadPassed(from);
  const base = providerForApi(old.policy.hosts[0]!), provider = afterChange(base);
  const health = await checkHealth(from, true);
  if (health.state !== 'changed') throw new Error('The API has not changed in a way that needs a repair');
  log(`Syncing paused. ${health.reasons.join(' ')}`, 'docs');

  const oldPages: Page[] = JSON.parse(readFileSync(path.join(from, 'pages.json'), 'utf8')), pages = oldPages.map(base.change!.edit);
  const docs = pages.flatMap((p, i) => diffLines(oldPages[i]!.text, p.text));
  log(`Read the docs again: ${docs.filter((d) => d.t === '+').length} lines changed`, 'docs');
  log('Updating the facts and checking each quote', 'facts');
  const { spec, rejected } = await extractSpec(llm, pages, provider.decisions);
  const policy = policyFrom(spec), scopes = [...new Set(spec.endpoints.flatMap((e) => e.scopes))];
  const wider = [...policy.hosts.filter((h) => !old.policy.hosts.includes(h)), ...policy.paths.filter((p) => !old.policy.paths.includes(p)), ...scopes.filter((s) => !old.scopes.includes(s))];
  if (wider.length) throw new Error(`The new version would need more access than you approved (${wider.join(', ')}). An engineer needs to look at it.`);
  log(`Facts verified against the docs (${rejected.length} claims rejected). No new access needed`, 'facts');

  mkdirSync(out, { recursive: true });
  const save = (name: string, data: unknown) => writeFileSync(path.join(out, name), JSON.stringify(data, null, 2));
  save('pages.json', pages); save('spec.json', spec);
  const files = readdirSync(dir).sort().map((name) => ({ path: name, content: readFileSync(path.join(dir, name), 'utf8') }));
  log('Testing the live version against the changed API', 'checks');
  const { attempts, current } = await prove(llm, spec, policy, provider, out, { summary: old.summary, files }, log);
  const last = attempts.at(-1)!;
  const after = last.passed ? (await readSample(last.dir, policy, provider)).reading : null;
  const change: Change = { from: path.basename(from), title: base.change!.title, health, docs, after };
  save('change.json', change);
  const report: Report = { docsUrl: old.docsUrl, status: last.passed ? 'passed' : 'needs-engineer', app: old.app, summary: current.summary, policy, scopes, rejectedClaims: rejected, attempts, calls: llm.stats, codeHash: last.issues.length ? '' : hashDir(last.dir) };
  save('report.json', report);
  return report;
}
