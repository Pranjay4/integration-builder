import { fork } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HttpRequest, HttpResponse, LogEntry, Window } from '../contract.ts';

/** What the integration may reach. Approved by a person, enforced here, outside the sandbox. */
export interface Policy { hosts: string[]; paths: string[] }

/** The other side of the broker: a mock provider in tests, the real API in a live run. */
export interface Backend {
  now(): number;
  sleep(ms: number): Promise<void>;
  getToken(): string;
  refreshToken(): Promise<string>;
  send(req: HttpRequest): Promise<HttpResponse>;
}

export interface TraceEntry { method: string; url: string; status: number | 'BLOCKED'; at: number }
export interface RunResult {
  value?: any;
  error?: { name: string; message: string; code: string | null };
  trace: TraceEntry[];
  logs: LogEntry[];
  violations: string[];
  refreshes: number;
}

export function checkPolicy(req: HttpRequest, policy: Policy): string | null {
  let url: URL;
  try { url = new URL(req.url); } catch { return `invalid URL ${req.url}`; }
  if (req.method !== 'GET') return `${req.method} is not allowed, read-only access`;
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return `URL form not allowed: ${url.origin}`;
  if (!policy.hosts.includes(url.hostname)) return `host not allowed: ${url.hostname}`;
  const ok = policy.paths.some((p) =>
    new RegExp('^' + p.split(/\{[^}]+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+') + '$').test(url.pathname));
  return ok ? null : `path not allowed: ${url.pathname}`;
}

export function runInSandbox(
  dir: string, op: 'users' | 'usage', window: Window, policy: Policy, backend: Backend,
  { timeoutMs = 15_000, maxRequests = 300 } = {},
): Promise<RunResult> {
  const child = path.join(import.meta.dirname, 'child.ts');
  const root = realpathSync(dir);
  const proc = fork(child, [], {
    execArgv: ['--permission', `--allow-fs-read=${child}`, `--allow-fs-read=${root}/*`, '--max-old-space-size=128', '--disable-warning=ExperimentalWarning'],
    env: {}, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  const out: RunResult = { trace: [], logs: [], violations: [], refreshes: 0 };
  let stderr = '';
  proc.stderr!.on('data', (d) => { if (stderr.length < 4000) stderr += d; });

  const handle = async (op: string, arg: any): Promise<unknown> => {
    if (op === 'getToken') return backend.getToken();
    if (op === 'refreshToken') { out.refreshes++; return backend.refreshToken(); }
    if (op === 'sleep') return backend.sleep(Math.max(0, Number(arg) || 0));
    if (op !== 'request') throw new Error(`unknown operation ${op}`);
    const blocked = checkPolicy(arg, policy);
    if (blocked || out.trace.length >= maxRequests) {
      const why = blocked ?? `more than ${maxRequests} requests`;
      out.violations.push(why);
      out.trace.push({ method: String(arg?.method), url: String(arg?.url), status: 'BLOCKED', at: backend.now() });
      throw new Error(`Blocked by policy: ${why}`);
    }
    const entry: TraceEntry = { method: arg.method, url: arg.url, status: 0, at: backend.now() };
    out.trace.push(entry);
    const res = await backend.send(arg);
    entry.status = res.status;
    return res;
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: Pick<RunResult, 'value' | 'error'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill('SIGKILL');
      resolve({ ...out, ...r });
    };
    const fail = (message: string) => finish({ error: { name: 'SandboxError', message, code: null } });
    const timer = setTimeout(() => fail(`timed out after ${timeoutMs} ms`), timeoutMs);
    proc.on('error', (e) => fail(e.message));
    proc.on('exit', (c) => fail(`process exited (${c}) ${stderr}`));
    proc.on('message', async (m: any) => {
      if (settled) return;
      if (m.t === 'ready') proc.send({ t: 'run', entry: pathToFileURL(path.join(root, 'index.ts')).href, op, window, now: backend.now() });
      else if (m.t === 'log') { if (out.logs.length < 5000) out.logs.push(m.entry); }
      else if (m.t === 'done') finish(m.error ? { error: m.error } : { value: m.value });
      else if (m.t === 'call') {
        let reply: object;
        try { reply = { value: await handle(m.op, m.arg) }; } catch (e: any) { reply = { error: e.message }; }
        if (!settled) proc.send({ t: 'reply', id: m.id, now: backend.now(), ...reply });
      }
    });
  });
}
