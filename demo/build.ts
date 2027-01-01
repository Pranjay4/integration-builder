/** Packs the app and recorded builds into a static site in demo/site. Run: node demo/build.ts */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { checkHealth, sample } from '../src/monitor.ts';
import { PROVIDERS } from '../src/providers.ts';
import { start } from '../src/server.ts';

const root = path.join(import.meta.dirname, '..'), site = path.join(import.meta.dirname, 'site'), runs = path.join(root, 'runs');
const UPDATE = '2027-01-01T10-42-58-705Z', HAIKU = '2026-12-31T07-11-50-020Z', OPUS = '2026-12-31T07-08-01-897Z', CALENDLY = '2026-12-30T19-31-08-640Z';
const server = await start({ port: 0 }), base = `http://localhost:${(server.address() as AddressInfo).port}/api/runs/`;
const details: any[] = await Promise.all([UPDATE, HAIKU, OPUS, CALENDLY].map(async (id) => (await fetch(base + id)).json()));
server.closeAllConnections(); server.close();

// The log is rebuilt from what each build saved. Only facts on record are shown.
const log = (r: any) => {
  const pages = JSON.parse(readFileSync(path.join(runs, r.id, 'pages.json'), 'utf8')).length, out: { stage: string; text: string }[] = [], say = (stage: string, text: string) => out.push({ stage, text });
  if (r.change) { say('docs', `Syncing paused. ${r.change.health.reasons.join(' ')}`); say('docs', `Read the docs again: ${r.change.docs.filter((d: any) => d.t === '+').length} lines changed`); }
  else say('docs', `Read ${pages} relevant pages`);
  say('facts', `Facts verified against the docs (${r.report.rejectedClaims.length} claims rejected on the way)`);
  say('code', r.change ? 'Testing the version that was live' : 'Writing the integration');
  r.report.attempts.forEach((a: any, i: number) => {
    if (i) say('code', `Repairing, round ${i} of 3`);
    const failed = a.tests.filter((t: any) => !t.pass);
    say('checks', `Attempt ${i + 1}: ${a.tests.length - failed.length}/${a.tests.length} checks passed`);
    for (const f of failed.slice(0, 2)) say('checks', `Failed: ${f.title}`);
  });
  return out;
};
const entries = async <T>(ids: string[], f: (dir: string) => Promise<T>) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await f(path.join(runs, id))])));
const data = {
  // PagerDuty first: it is the build that can also rehearse an API change
  apps: PROVIDERS.toSorted((a, b) => Number(!!b.change) - Number(!!a.change)).map((p) => ({ app: p.app, docsUrl: p.docsUrl, run: p.app === 'PagerDuty' ? OPUS : CALENDLY })), update: UPDATE, rehearsal: OPUS,
  runs: details.map(({ previewed: _, ...r }) => ({ ...r, report: { ...r.report, attempts: r.report.attempts.map(({ dir: _d, ...a }: any) => a) } })), // no local paths
  logs: Object.fromEntries(details.map((r) => [r.id, log(r)])),
  samples: await entries([HAIKU, OPUS, CALENDLY], async (d) => { const { rows, requests, until } = await sample(d); return { rows, requests, until }; }),
  healths: await entries([HAIKU, OPUS], async (d) => ({ normal: await checkHealth(d, false), changed: await checkHealth(d, true) })),
  mistakes: JSON.parse(readFileSync(path.join(root, 'web/mistakes.json'), 'utf8')),
};
for (const h of Object.values(data.healths) as any[]) for (const k of Object.values(h) as any[]) { delete k.before.shape; delete k.now.shape; } // not shown
mkdirSync(site, { recursive: true });
const text = JSON.stringify(data);
if (/\/Users\/|Bearer ey|@(?!example\.com|types)[a-z]+\.(com|io)/.test(text)) console.warn('Check data.json: it may contain a local path, a token or a real email');
writeFileSync(path.join(site, 'data.json'), text);
for (const f of ['app.js', 'style.css']) cpSync(path.join(root, 'web', f), path.join(site, f));
cpSync(path.join(import.meta.dirname, 'demo.js'), path.join(site, 'demo.js'));
cpSync(path.join(root, 'docs/seats.png'), path.join(site, 'seats.png'));
const video = path.join(root, 'video/demo.mp4'), links = [['writeup.html', 'Write-up'], ...(existsSync(video) ? [['video.html', 'Video']] : [])];
if (existsSync(video)) cpSync(video, path.join(site, 'demo.mp4'));
const head = (title: string, about: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta name="claude:search" content="${about}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;700;800&display=swap"><link rel="stylesheet" href="style.css">`;
const bar = `<header class="top"><a href="index.html" class="brand">Integration builder</a><nav class="links">${links.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav></header>`;
writeFileSync(path.join(site, 'index.html'), `${head('Integration builder', 'A clickable demo of an AI integration builder. It replays recorded builds that read API docs for Calendly and PagerDuty, write a read-only integration, test it, repair it and show unused seats.')}</head><body>
${bar.replace('index.html', '#')}
<main id="main" tabindex="-1"><p class="wrap">Loading the recorded builds</p></main>
<div id="status" role="status" class="sr"></div>
<script src="demo.js"></script><script src="app.js" type="module"></script>
</body></html>`);
if (existsSync(video)) writeFileSync(path.join(site, 'video.html'), `${head('Integration builder video', 'A three-minute narrated walkthrough of the integration builder demo.')}</head><body>${bar}<main class="wrap stack"><h1>Three-minute walkthrough</h1><video controls preload="metadata" src="demo.mp4" style="width:100%;border-radius:12px"></video></main></body></html>`);
const writeup = path.join(root, 'docs/writeup.html');
if (existsSync(writeup)) writeFileSync(path.join(site, 'writeup.html'), readFileSync(writeup, 'utf8').replace('<!--BAR-->', bar));
console.log(`demo/site: ${(text.length / 1e6).toFixed(2)} MB of data`);
process.exit();
