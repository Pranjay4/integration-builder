/** Captures the app's screens for Figma. Run: node design/server.ts, open http://localhost:4320, press the button. */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { start } from '../src/server.ts';
import { svg } from './svg.ts';

const here = import.meta.dirname, root = path.join(here, '..'), RUN = '2026-12-30T19-31-08-640Z';
const runs = mkdtempSync(path.join(os.tmpdir(), 'design-runs-'));
const copy = (id: string, edit: (r: any) => void) => {
  cpSync(path.join(root, 'runs', RUN), path.join(runs, id), { recursive: true, filter: (f) => !f.endsWith('approval.json') });
  const f = path.join(runs, id, 'report.json'), r = JSON.parse(readFileSync(f, 'utf8'));
  edit(r); writeFileSync(f, JSON.stringify(r)); return r;
};
const fail = (a: any) => { const b = structuredClone(a), t = b.tests.find((x: any) => x.id === 'rate-limit'); t.pass = b.passed = false; t.problems = ['retried 4 time(s) before the rate limit reset']; return b; };
const real = copy(RUN, () => {});
for (const id of ['2026-12-31T07-08-01-897Z', '2026-12-31T07-11-50-020Z', '2027-01-01T10-42-58-705Z']) cpSync(path.join(root, 'runs', id), path.join(runs, id), { recursive: true, filter: (f) => !f.endsWith('approval.json') });
copy('2026-01-03T10-00-00-000Z', (r) => { r.attempts = Array.from({ length: 4 }, () => fail(r.attempts[0])); r.status = 'needs-engineer'; });
const people: [string, string, number, string | null][] = [['Asha Example', 'user', 0, null], ['Ben Example', 'user', 0, null], ['Chloe Example', 'user', 0, null], ['Dev Example', 'user', 3, '2026-11-20'], ['Ella Example', 'admin', 14, '2026-12-18'], ['Farid Example', 'user', 22, '2026-12-22'], ['Grace Example', 'user', 31, '2026-12-23'], ['Hugo Example', 'owner', 37, '2026-12-24']];
const inner = await start({
  port: 0, runs, llm: () => ({ stats: [], ask: async () => { throw new Error('unused'); } }),
  preview: async () => ({ codeHash: real.codeHash, requests: 5, until: '2026-12-28T00:00:00Z', rows: people.map(([name, role, activityCount, d], i) => ({ externalId: `u${i}`, name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, role, activityCount, lastActivityAt: d && `${d}T10:00:00Z` })) }),
  build: (_u, _o, _l, log) => { log('Found 122 documentation pages', 'docs'); log('Read 12 relevant pages', 'docs'); log('Spec verified against the docs (0 claims rejected on the way)', 'facts'); log('Writing the integration', 'code'); return new Promise(() => {}); },
});
const api = `http://localhost:${(inner.address() as AddressInfo).port}`;
const files: Record<string, [string, string]> = { '/': ['web/index.html', 'text/html'], '/app.js': ['web/app.js', 'text/javascript'], '/style.css': ['web/style.css', 'text/css'], '/mistakes.json': ['web/mistakes.json', 'application/json'], '/concepts.html': ['design/concepts.html', 'text/html'], '/screens.js': ['design/screens.js', 'text/javascript'], '/capture.js': ['design/capture.js', 'text/javascript'] };

createServer(async (req, res) => {
  const url = req.url!.split('?')[0]!, send = (type: string, body: string, status = 200) => res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }).end(body);
  let body = ''; for await (const c of req) body += c;
  if (url === '/capture') return send('text/html', '<!doctype html><title>Capture screens</title><button id="go">Capture screens</button><script type="module" src="/capture.js"></script>');
  if (url === '/captured' && req.method === 'POST' && req.headers.origin === 'http://localhost:4320') {
    const screens = JSON.parse(body);
    screens.forEach((s: any, i: number) => writeFileSync(path.join(here, 'svg', `${String(i + 1).padStart(2, '0')}-${s.id}.svg`), svg(s)));
    writeFileSync(path.join(here, 'figma-plugin/code.js'), `const SCREENS = ${JSON.stringify(screens, (k, v) => (k === 'lines' ? undefined : v))};\n${readFileSync(path.join(here, 'plugin.js'), 'utf8')}`);
    return send('text/plain', `Saved ${screens.length} screens`);
  }
  if (url.startsWith('/api/')) { const r = await fetch(api + url, { method: req.method!, headers: { 'content-type': 'application/json', origin: api }, ...(req.method === 'POST' ? { body } : {}) }); return send('application/json', await r.text(), r.status); }
  const f = files[url];
  return f ? send(f[1], readFileSync(path.join(root, f[0]), 'utf8')) : send('text/plain', 'Not found', 404);
}).listen(4320, '127.0.0.1', () => console.log('Open http://localhost:4320/capture'));
