/** What happens after go-live: which signals pause a sync, and which may start a repair. */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Llm } from '../src/llm.ts';
import { adapt, checkHealth, judge, sample, type Reading } from '../src/monitor.ts';
import { hashDir, loadPassed } from '../src/pipeline.ts';
import { afterChange, PROVIDERS } from '../src/providers.ts';
import { runChecks, SUITES } from './mistakes.ts';

const before: Reading = { error: null, shape: { 'e[].id': 1, 'e[].agent': 1, 'e[].agent.id': 1, 'e[].note': 0.4 }, users: 100, active: 80, requests: 3 };
const state = (now: Partial<Reading>) => judge(before, { ...before, ...now }).state;
const moved = { 'e[].id': 1, 'e[].actors': 1, 'e[].note': 0.4 }, err = (code: string) => ({ error: { code, message: 'm' }, users: 0, active: 0, shape: {} });

test('only an API change may start a repair', () => {
  assert.equal(state({}), 'healthy');
  assert.equal(state({ shape: { ...before.shape, 'e[].note': 0 } }), 'healthy', 'an optional field was simply not used');
  assert.equal(state({ shape: moved }), 'notice');
  assert.equal(state({ shape: moved, active: 0 }), 'changed');
  assert.equal(state({ active: 10 }), 'unusual');
  assert.equal(state(err('BAD_RESPONSE')), 'changed');
  assert.equal(state(err('UPSTREAM')), 'unavailable');
  assert.equal(state(err('RATE_LIMIT')), 'unavailable');
  assert.equal(state(err('AUTH')), 'access');
  assert.equal(state(err('PERMISSION')), 'access');
});

const { good, paths } = SUITES[1]!, pd = PROVIDERS[1]!;
const adapted = good.replace("const u = e.agent?.type === 'user_reference' ? usage.get(e.agent.id) : undefined;\n        if (!u || seen.has(e.id)) continue;\n        seen.add(e.id);",
  "if (seen.has(e.id)) continue;\n        seen.add(e.id);\n        for (const a of e.actors) { const u = a.type === 'user_reference' ? usage.get(a.id) : undefined;\n        if (!u) continue;").replace('u.lastActivityAt = e.created_at;', 'u.lastActivityAt = e.created_at; }');

test('the changed fake server fails the old code and passes correct new code', async () => {
  const [old, now, firstOnly] = await Promise.all([good, adapted, adapted.replace('of e.actors)', 'of e.actors.slice(0, 1))')].map((c) => runChecks(c, afterChange(pd), paths)));
  assert.notEqual(adapted, good);
  assert.ok(old!.some((t) => t.id === 'usage' && !t.pass));
  assert.deepEqual(now!.filter((t) => !t.pass), []);
  assert.ok(firstOnly!.some((t) => t.id === 'usage' && !t.pass), 'reading only the first person must be caught');
});

const url = 'https://docs.pagerduty.com/developer/api/reference/rest/log-entries/list-log-entries.md', e = (quote: string) => ({ sourceUrl: url, quote });
const spec = { appName: 'PagerDuty', apiBaseUrl: 'https://api.pagerduty.com', requiredHeaders: [], assumptions: [],
  auth: { headerName: 'a', headerFormat: 'b', refreshNotes: '', evidence: e('List all of the incident log') }, pagination: { description: '', evidence: e('List all of the incident log') },
  rateLimit: { limit: '', waitHeader: '', waitUnit: '', evidence: e('List all of the incident log') }, usage: { definition: '', limitations: [], evidence: e('List all of the incident log') },
  endpoints: [['users', '/users'], ['usage', '/log_entries']].map(([purpose, p]) => ({ purpose, method: 'GET', path: p, parameters: [], responseNotes: '', scopes: [], planRequirement: null, evidence: e('List all of the incident log') })) };
function liveRun() {
  const out = path.join(mkdtempSync(path.join(os.tmpdir(), 'live-')), 'run');
  mkdirSync(out); cpSync(path.join(import.meta.dirname, 'fixtures/reference-pagerduty'), path.join(out, 'attempt-1'), { recursive: true });
  const save = (n: string, d: unknown) => writeFileSync(path.join(out, n), JSON.stringify(d));
  save('spec.json', spec);
  save('pages.json', [{ url, text: 'GET https://api.pagerduty.com/users\nGET https://api.pagerduty.com/log_entries\nList all of the incident log entries across the entire account.\n| `log_entries[].agent` | object | x' }]);
  save('report.json', { status: 'passed', app: 'PagerDuty', summary: '', policy: { hosts: ['api.pagerduty.com'], paths }, scopes: [], attempts: [{}], codeHash: hashDir(path.join(out, 'attempt-1')) });
  return out;
}
const llm = (answers: unknown[]): Llm => ({ stats: [], ask: async (_s, _y, _p, schema) => { assert.ok(answers.length, 'unexpected model call'); return schema.parse(answers.shift()); } });

test('a silent change is noticed, repaired and proved, and the old version is untouched', async () => {
  const from = liveRun(), out = `${from}-2`;
  assert.equal((await checkHealth(from, false)).state, 'healthy');
  const h = await checkHealth(from, true);
  assert.deepEqual([h.state, h.now.error, h.now.active], ['changed', null, 0]);
  const report = await adapt(from, out, llm([spec, { summary: 's', files: [{ path: 'index.ts', content: adapted }] }]), () => {});
  assert.deepEqual([report.status, report.attempts.map((a) => a.passed)], ['passed', [false, true]]);
  const change = JSON.parse(readFileSync(path.join(out, 'change.json'), 'utf8'));
  assert.ok(change.after.active >= h.before.active);
  assert.ok(change.docs.some((d: any) => d.t === '+' && d.s.includes('actors')));
  loadPassed(from); loadPassed(out);
  const people = await sample(out);
  assert.equal(people.rows.length, h.before.users);
});

test('an update that needs more access is refused before any code is written', async () => {
  const from = liveRun(), wider = structuredClone(spec);
  wider.endpoints[1]!.scopes = ['incidents.read'] as never[];
  await assert.rejects(adapt(from, `${from}-2`, llm([wider]), () => {}), /more access than you approved \(incidents.read\)/);
  assert.ok(!existsSync(`${from}-2`));
});
