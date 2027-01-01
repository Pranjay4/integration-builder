/** Drives the installed Chromium over its debugging port. No dependencies. */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
const find = (dir: string): string | undefined => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = find(p); if (r) return r; } else if (e.name === 'chrome-headless-shell' || e.name === 'headless_shell') return p; } };

export async function open(width: number, height: number, scale = 1) {
  const bin = find(path.join(cache, readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().at(-1)!))!;
  const proc = spawn(bin, ['--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(path.join(os.tmpdir(), 'chrome-'))}`, '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const base = await new Promise<string>((ok) => { let s = ''; proc.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/([^/]+)\//); if (m) ok(`http://${m[1]}`); }); });
  const [tab] = (await (await fetch(`${base}/json`)).json() as any[]).filter((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let n = 0;
  const waiting = new Map<number, [(v: any) => void, (e: Error) => void]>(), problems: string[] = [];
  ws.addEventListener('message', ({ data }) => {
    const m = JSON.parse(String(data));
    if (m.id) { const [ok, no] = waiting.get(m.id)!; waiting.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text);
  });
  const send = (method: string, params: object = {}) => new Promise<any>((ok, no) => { waiting.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method, params })); });
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable'), send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })]);
  const js = async (expression: string) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const until = async (expression: string, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await js(expression).catch(() => false)) return; throw new Error(`never true: ${expression}`); };
  return { send, js, until, problems, goto: async (url: string) => { await send('Page.navigate', { url }); await until('document.readyState === "complete"'); await js('document.fonts.ready.then(() => 1)'); },
    shot: async (full = false) => Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full })).data, 'base64'), close: () => { ws.close(); proc.kill(); } };
}
