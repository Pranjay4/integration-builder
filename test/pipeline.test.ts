/** Exercises the pipeline's plumbing with a scripted model. It says nothing about real model quality. */
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertPublic, parseIndex } from '../src/docs.ts';
import type { Llm } from '../src/llm.ts';
import { build, loadPassed, MAX_REPAIRS } from '../src/pipeline.ts';
import { checkEvidence, type Spec } from '../src/spec.ts';

const D = 'https://developer.calendly.com/';
const api = 'https://api.calendly.com';
const pages = [
  { url: `${D}me.md`, text: `GET ${api}/users/me\nReturns basic information about your user account.` },
  { url: `${D}members.md`, text: `GET ${api}/organization_memberships\nUse this to list the memberships for all users.\n- \`organization\` filter\n- \`count\` rows` },
  { url: `${D}events.md`, text: `GET ${api}/scheduled_events\nReturns a list of Events.\n- \`organization\` filter` },
];
const ev = (i: number, quote: string) => ({ sourceUrl: pages[i]!.url, quote });
const spec: Spec = {
  appName: 'Calendly', apiBaseUrl: api,
  auth: { headerName: 'Authorization', headerFormat: 'Bearer <token>', refreshNotes: '', evidence: ev(0, 'Returns basic information about your user account.') },
  requiredHeaders: [],
  endpoints: [
    { purpose: 'context', method: 'GET', path: '/users/me', parameters: [], responseNotes: '', scopes: ['users:read'], planRequirement: null, evidence: ev(0, 'Returns basic information') },
    { purpose: 'users', method: 'GET', path: '/organization_memberships', parameters: [{ name: 'organization', howToUse: '' }], responseNotes: '', scopes: ['organizations:read'], planRequirement: null, evidence: ev(1, 'list the memberships for all users') },
    { purpose: 'usage', method: 'GET', path: '/scheduled_events', parameters: [], responseNotes: '', scopes: ['scheduled_events:read'], planRequirement: null, evidence: ev(2, 'Returns a list of Events.') },
  ],
  pagination: { description: '', evidence: ev(1, 'list the memberships for all users') },
  rateLimit: { limit: '', waitHeader: '', waitUnit: '', evidence: ev(1, 'list the memberships for all users') },
  usage: { definition: '', limitations: [], evidence: ev(2, 'Returns a list of Events.') }, assumptions: [],
};
const good = readFileSync(path.join(import.meta.dirname, 'fixtures/reference/index.ts'), 'utf8');
const code = (content: string) => ({ summary: 's', files: [{ path: 'index.ts', content }] });
const docs = { readIndex: async () => pages.map((p) => ({ title: p.url, url: p.url, description: '' })), readPages: async () => pages };
const urls = { urls: pages.map((p) => p.url) };
const outDir = () => mkdtempSync(path.join(os.tmpdir(), 'build-'));

function scripted(answers: unknown[]) {
  const prompts: string[] = [];
  const llm: Llm = { stats: [], async ask(_s, _sys, prompt, schema) { prompts.push(prompt); assert.ok(answers.length, 'unexpected extra model call'); return schema.parse(answers.shift()); } };
  return { llm, prompts };
}

test('sends real failures back to the model, then passes', async () => {
  const { llm, prompts } = scripted([urls, spec, code(good.replace("Number(res.headers['x-ratelimit-reset'] ?? 60)", '1')), code(good)]);
  const out = outDir();
  const report = await build(D, out, llm, () => {}, docs);
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.attempts.map((a) => a.passed), [false, true]);
  assert.match(prompts.at(-1)!, /before the rate limit reset/);
  const { dir } = loadPassed(out);
  appendFileSync(path.join(dir, 'index.ts'), '\n// edited');
  assert.throws(() => loadPassed(out), /changed after it was tested/);
});

test('hands over to an engineer when repairs run out', async () => {
  const bad = code(good.replace("count: '100'", "count: '200'"));
  const out = outDir();
  const report = await build(D, out, scripted([urls, spec, bad, bad, bad, bad]).llm, () => {}, docs);
  assert.equal(report.status, 'needs-engineer');
  assert.equal(report.attempts.length, MAX_REPAIRS + 1);
  for (const a of report.attempts) assert.ok(a.tests.some((t) => t.problems.some((p) => p.includes('BAD_RESPONSE'))), 'should fail in the sandbox, not in the scan');
  assert.throws(() => loadPassed(out), /not passed/);
});

test('code that fails the scan is never executed', async () => {
  const { llm } = scripted([urls, spec, code(`process.exit()`), code(good)]);
  const report = await build(D, outDir(), llm, () => {}, docs);
  assert.deepEqual(report.attempts[0]!.tests, []);
  assert.equal(report.status, 'passed');
});

test('invented facts are rejected', () => {
  assert.deepEqual(checkEvidence(spec, pages), []);
  const edit = (f: (s: Spec) => void) => { const s = structuredClone(spec); f(s); return checkEvidence(s, pages).join('\n'); };
  assert.match(edit((s) => { s.endpoints[2]!.path = '/usage_stats'; }), /not defined/);
  assert.match(edit((s) => { s.rateLimit.evidence.quote = 'Limits reset every hour on the hour'; }), /not in/);
  assert.match(edit((s) => { s.endpoints[1]!.parameters.push({ name: 'include_inactive', howToUse: '' }); }), /include_inactive/);
  assert.match(edit((s) => { s.endpoints[1]!.method = 'DELETE'; }), /only GET/);
  assert.match(edit((s) => { s.requiredHeaders.push({ name: 'Accept', value: 'application/vnd.made-up' }); }), /made-up/);
  assert.match(edit((s) => { s.apiBaseUrl = 'https://evil.example'; }), /not defined/);
});

test('refuses an app it cannot test before calling the model', async () => {
  await assert.rejects(build('https://docs.example/', outDir(), scripted([]).llm, () => {}, docs), /No test provider for docs.example/);
});

test('reads every link in an index, with or without descriptions', () => {
  const index = '# Docs\n- [A](https://d.example/a.md): About A\n- [B](https://d.example/b.md)\n- [C](https://d.example/c.md)\n  - [D](https://d.example/d.md)\n- [Other](https://x.example/e.md)';
  assert.deepEqual(parseIndex(index, 'd.example').map((l) => [l.title, l.description]), [['A', 'About A'], ['B', ''], ['C', ''], ['D', '']]);
});

test('stops before writing code when the plan needs an endpoint we cannot test', async () => {
  const other = structuredClone(spec);
  other.endpoints[2]!.path = '/activity_log_entries';
  const withLog = { ...docs, readPages: async () => pages.map((p, i) => (i === 2 ? { ...p, text: `${p.text}\nGET ${api}/activity_log_entries` } : p)) };
  await assert.rejects(build(D, outDir(), scripted([urls, other]).llm, () => {}, withLog), /activity_log_entries, which the test server does not have/);
});

test('docs reader refuses internal addresses', async () => {
  for (const u of ['http://developer.calendly.com', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://localhost/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/']) await assert.rejects(assertPublic(u), Error, u);
});
