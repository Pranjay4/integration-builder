import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { hashDir } from '../src/pipeline.ts';
import { start } from '../src/server.ts';

const ID = '2026-01-01T00-00-00-000Z', SECRET = 'secret-token-value';
const runs = mkdtempSync(path.join(os.tmpdir(), 'runs-')), dir = path.join(runs, ID);
let server: Awaited<ReturnType<typeof start>>, base = '', hash = '', finish = () => {};

before(async () => {
  mkdirSync(path.join(dir, 'attempt-1'), { recursive: true });
  cpSync(path.join(import.meta.dirname, 'fixtures/reference'), path.join(dir, 'attempt-1'), { recursive: true });
  hash = hashDir(path.join(dir, 'attempt-1'));
  const e = { sourceUrl: 'https://d.example/a.md', quote: 'a quote long enough' };
  const endpoint = (purpose: string, p: string) => ({ purpose, method: 'GET', path: p, parameters: [], responseNotes: '', scopes: [], planRequirement: null, evidence: e });
  writeFileSync(path.join(dir, 'spec.json'), JSON.stringify({ appName: 'Calendly', apiBaseUrl: 'https://api.calendly.com', auth: { evidence: e }, pagination: { evidence: e }, rateLimit: { evidence: e }, usage: { evidence: e }, endpoints: [endpoint('users', '/u'), endpoint('usage', '/e')], assumptions: [] }));
  writeFileSync(path.join(dir, 'pages.json'), JSON.stringify([{ url: e.sourceUrl, text: 'a quote long enough\nGET https://api.calendly.com/u\nGET https://api.calendly.com/e' }]));
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ app: 'Calendly', status: 'passed', attempts: [{ tests: [{ pass: true }] }], codeHash: hash, policy: { hosts: ['api.calendly.com'], paths: ['/u', '/e'] }, scopes: [], calls: [] }));
  server = await start({ port: 0, runs, llm: () => ({ stats: [], ask: async () => { throw new Error('unused'); } }),
    preview: async (_d, token) => { if (token !== SECRET) throw new Error('bad token'); return { codeHash: hash, requests: 1, until: '2026-12-01T00:00:00Z', rows: [] }; },
    adapt: async () => { throw new Error('no change'); },
    build: (_u, _o, _l, log) => { log('working', 'docs'); return new Promise((_r, reject) => (finish = () => reject(new Error('stopped')))); } });
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
const post = (p: string, body: unknown, headers: Record<string, string> = { origin: base }) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('approval needs a preview of real data first, and the token is never saved', async () => {
  const run = `/api/runs/${ID}`;
  assert.equal((await post(`${run}/approve`, {})).status, 409);
  assert.equal((await post(`${run}/preview`, { token: 'x' })).status, 422);
  assert.equal((await post(`${run}/approve`, {})).status, 409);
  assert.equal((await post(`${run}/preview`, { token: SECRET })).status, 200);
  assert.equal((await post(`${run}/approve`, {})).status, 200);
  assert.ok(existsSync(path.join(dir, 'approval.json')));
  const text = await (await fetch(base + run)).text();
  assert.ok(!text.includes(SECRET));
  assert.ok(JSON.parse(text).approvedAt);
});
test('only a rehearsed update can be approved without a preview, and repairs run through the one build slot', async () => {
  const other = '2026-01-02T00-00-00-000Z', copy = path.join(runs, other);
  cpSync(dir, copy, { recursive: true, filter: (f) => !f.endsWith('approval.json') });
  const report = JSON.parse(readFileSync(path.join(copy, 'report.json'), 'utf8'));
  writeFileSync(path.join(copy, 'attempt-1/note.ts'), '// other version');
  writeFileSync(path.join(copy, 'report.json'), JSON.stringify({ ...report, codeHash: hashDir(path.join(copy, 'attempt-1')) }));
  assert.equal((await post(`/api/runs/${other}/approve`, {})).status, 409);
  writeFileSync(path.join(copy, 'change.json'), '{}');
  assert.equal((await post(`/api/runs/${other}/approve`, {})).status, 200);
  assert.equal((await post(`/api/runs/${ID}/adapt`, {})).status, 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await (await fetch(`${base}/api/build`)).json() as any).error, 'no change');
});
test('edited code cannot be approved', async () => {
  const f = path.join(dir, 'attempt-1/extra.ts');
  writeFileSync(f, '// edited');
  const r = await post(`/api/runs/${ID}/approve`, {});
  assert.match((await r.json() as any).error, /changed after it was tested/);
});
test('refuses other sites, other hosts and path tricks', async () => {
  assert.equal((await post('/api/build', { docsUrl: 'https://x.example' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/build', { docsUrl: 'https://x.example' }, {})).status, 403);
  for (const p of ['/api/runs/..%2f..', '/../package.json', '/src/server.ts', '/api/runs/2026-01-01T00-00-00-999Z']) assert.equal((await fetch(base + p)).status, 404, p);
  const status = await new Promise((resolve) => request(base, { headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).end());
  assert.equal(status, 403);
});
test('runs one build at a time and reports its failure', async () => {
  assert.equal((await post('/api/build', { docsUrl: 'http://x.example' })).status, 400);
  assert.match((await (await post('/api/build', { docsUrl: 'https://x.example' })).json() as any).error, /can test Calendly and PagerDuty/);
  assert.equal((await post('/api/build', { docsUrl: 'https://docs.pagerduty.com/' })).status, 200);
  assert.equal((await post('/api/build', { docsUrl: 'https://docs.pagerduty.com/' })).status, 409);
  finish();
  await new Promise((r) => setTimeout(r, 20));
  const job: any = await (await fetch(`${base}/api/build`)).json();
  assert.deepEqual([job.running, job.error, job.lines.length], [false, 'stopped', 1]);
});
