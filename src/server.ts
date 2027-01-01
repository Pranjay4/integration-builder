/** Local web app. It listens on this computer only. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import path from 'node:path';
import { claudeCode } from './claude-code.ts';
import { MODEL, type Llm } from './llm.ts';
import { diffLines } from './diff.ts';
import { adapt, checkHealth, sample } from './monitor.ts';
import { build, loadPassed, type Log, type Report } from './pipeline.ts';
import { preview } from './preview.ts';
import { providerForApi, providerForDocs, PROVIDERS } from './providers.ts';

const ROOT = path.join(import.meta.dirname, '..');
const ASSETS: Record<string, [string, string]> = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/mistakes.json': ['mistakes.json', 'application/json'] };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

interface Job { id: string; docsUrl: string; startedAt: number; running: boolean; error: string | null; lines: { stage: string; text: string }[] }
export interface Options { port?: number; runs?: string; llm?: () => Llm; preview?: typeof preview; build?: typeof build; adapt?: typeof adapt }
class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export function start({ port = 4317, runs = path.join(ROOT, 'runs'), llm = claudeCode, preview: runPreview = preview, build: runBuild = build, adapt: runAdapt = adapt }: Options = {}): Promise<Server> {
  let job: Job | null = null;
  const previewed = new Set<string>(); // code hashes a person has seen real data from, this session
  const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
  const folder = (id: string) => {
    if (!/^[\dTZ-]{10,40}$/.test(id) || !existsSync(path.join(runs, id, 'report.json'))) throw new HttpError(404, 'No such run');
    return path.join(runs, id);
  };

  function summary(id: string) {
    const dir = folder(id), report: Report = json(path.join(dir, 'report.json'));
    const approval = existsSync(path.join(dir, 'approval.json')) ? json(path.join(dir, 'approval.json')) : null;
    return { id, update: existsSync(path.join(dir, 'change.json')), app: providerForApi(report.policy.hosts[0]!).app, status: report.status, attempts: report.attempts.length, checks: report.attempts.at(-1)!.tests.length, passed: report.attempts.at(-1)!.tests.filter((t) => t.pass).length, approvedAt: approval?.codeHash === report.codeHash ? approval.approvedAt : null };
  }
  function detail(id: string) {
    const dir = folder(id), report: Report = json(path.join(dir, 'report.json'));
    const provider = providerForApi(report.policy.hosts[0]!);
    const files = report.attempts.map((_, i) => {
      const d = path.join(dir, `attempt-${i + 1}`);
      return existsSync(d) ? readdirSync(d).sort().map((name) => ({ name, content: readFileSync(path.join(d, name), 'utf8') })) : [];
    });
    const change = existsSync(path.join(dir, 'change.json')) ? json(path.join(dir, 'change.json')) : null;
    const text = (list: { name: string; content: string }[], name: string) => list.find((f) => f.name === name)?.content ?? '';
    const first = files[0] ?? [], last = files.at(-1) ?? []; // after a change, attempt 1 is the version that was live
    const code = change && [...new Set([...first, ...last].map((f) => f.name))].map((name) => ({ name, lines: diffLines(text(first, name), text(last, name)) })).filter((f) => f.lines.length);
    return { ...summary(id), change: change && { ...change, code }, canChange: !change && !!provider.change && report.status === 'passed', activity: provider.activity, report: { ...report, app: provider.app }, spec: { ...json(path.join(dir, 'spec.json')), appName: provider.app }, // our name, not the AI's wording
      files, previewed: previewed.has(report.codeHash) };
  }

  function begin(docsUrl: string, work: (out: string, log: Log) => Promise<unknown>): Job {
    if (job?.running) throw new HttpError(409, 'A build is already running');
    const j: Job = (job = { id: new Date().toISOString().replace(/[:.]/g, '-'), docsUrl, startedAt: Date.now(), running: true, error: null, lines: [] });
    work(path.join(runs, j.id), (text, stage) => void j.lines.push({ stage, text })).catch((e) => (j.error = e.message)).finally(() => (j.running = false));
    return j;
  }

  async function route(method: string, url: string, body: any): Promise<unknown> {
    const [, api, kind, id, action] = url.split('/');
    if (api !== 'api') throw new HttpError(404, 'Not found');
    if (method === 'GET' && kind === 'runs' && !id) return { model: MODEL, job, apps: PROVIDERS.map(({ app, docsUrl }) => ({ app, docsUrl })), runs: existsSync(runs) ? readdirSync(runs).filter((r) => existsSync(path.join(runs, r, 'report.json'))).sort().reverse().map(summary) : [] };
    if (method === 'GET' && kind === 'runs' && id && !action) return detail(id);
    if (method === 'GET' && kind === 'build') return job;
    if (method === 'POST' && kind === 'build') {
      if (typeof body.docsUrl !== 'string' || !/^https:\/\//.test(body.docsUrl)) throw new HttpError(400, 'Enter a link that starts with https://');
      try { providerForDocs(body.docsUrl); } catch (e: any) { throw new HttpError(400, e.message); }
      return begin(body.docsUrl, (out, log) => runBuild(body.docsUrl, out, llm(), log));
    }
    if (method === 'POST' && kind === 'runs' && id && action === 'preview') {
      try {
        const result = await runPreview(folder(id), String(body.token ?? ''));
        previewed.add(result.codeHash);
        return result;
      } catch (e: any) { throw e instanceof HttpError ? e : new HttpError(422, e.message); }
    }
    if (method === 'POST' && kind === 'runs' && id && action === 'sample') return sample(folder(id));
    if (method === 'POST' && kind === 'runs' && id && action === 'health') return checkHealth(folder(id), body.changed === true);
    if (method === 'POST' && kind === 'runs' && id && action === 'adapt') return begin(providerForApi(json(path.join(folder(id), 'report.json')).policy.hosts[0]!).docsUrl, (out, log) => runAdapt(folder(id), out, llm(), log));
    if (method === 'POST' && kind === 'runs' && id && action === 'approve') {
      const { report } = loadPassed(folder(id)); // also refuses code edited since it was tested
      // A rehearsed update has no real account to preview: the real API never changed.
      if (!existsSync(path.join(folder(id), 'change.json')) && !previewed.has(report.codeHash)) throw new HttpError(409, 'Preview real data before approving');
      const approval = { approvedAt: new Date().toISOString(), codeHash: report.codeHash, policy: report.policy, scopes: report.scopes };
      writeFileSync(path.join(folder(id), 'approval.json'), JSON.stringify(approval, null, 2));
      return approval;
    }
    throw new HttpError(404, 'Not found');
  }

  async function readBody(req: IncomingMessage, origin: string) {
    // Stops other websites open in the same browser from driving this app.
    if (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) throw new HttpError(403, 'Request refused');
    let text = '';
    for await (const chunk of req) if ((text += chunk).length > 20_000) throw new HttpError(413, 'Too large');
    try { return JSON.parse(text || '{}') ?? {}; } catch { throw new HttpError(400, 'Invalid request'); }
  }

  const server = createServer(async (req, res) => {
    const send = (status: number, type: string, body: string) => res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }).end(body);
    try {
      const host = req.headers.host ?? '', { port: p } = server.address() as { port: number };
      if (host !== `localhost:${p}` && host !== `127.0.0.1:${p}`) throw new HttpError(403, 'Request refused');
      const url = (req.url ?? '/').split('?')[0]!;
      const asset = ASSETS[url];
      if (req.method === 'GET' && asset) return send(200, asset[1], readFileSync(path.join(ROOT, 'web', asset[0]), 'utf8'));
      const body = req.method === 'POST' ? await readBody(req, `http://${host}`) : null;
      send(200, 'application/json', JSON.stringify(await route(req.method ?? '', url, body)));
    } catch (e: any) {
      send(e instanceof HttpError ? e.status : 500, 'application/json', JSON.stringify({ error: e.message }));
    }
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
}

if (import.meta.main) start().then(() => console.log('Integration builder: http://localhost:4317'), (e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; });
