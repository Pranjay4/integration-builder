/** Records the walkthrough from demo/site. Run: node video/record.ts [scene ...]. Uses the Mac's built-in voice; set VOICE to change it. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { open } from './browser.ts';
import { SCENES, type Scene } from './script.ts';

const here = import.meta.dirname, site = path.join(here, '../demo/site'), tmp = path.join(here, 'tmp'), only = process.argv.slice(2);
const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
mkdirSync(tmp, { recursive: true });
const server = createServer((req, res) => {
  const f = path.basename(req.url!.split('?')[0]!) || 'index.html';
  try { res.writeHead(200, { 'content-type': types[f.split('.').pop()!] ?? 'application/octet-stream' }).end(readFileSync(f === 'stage.html' ? path.join(here, f) : path.join(site, f))); } catch { res.writeHead(404).end(); }
}).listen(4331, '127.0.0.1');
const run = (bin: string, ...args: string[]) => execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GAP = 0.35, TAIL = 0.5;

async function record(s: Scene) {
  const f = (x: string) => path.join(tmp, `${s.name}${x}`);
  const secs = s.lines.map(([text], i) => {
    run('say', '-v', process.env.VOICE ?? 'Samantha', '-r', '176', '-o', f(`-${i}.aiff`), text);
    return Number(run('ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f(`-${i}.aiff`))) + GAP;
  });
  const total = secs.reduce((a, b) => a + b, 0) + TAIL;
  const b = await open(1280, 720, 1.5);
  await b.goto('http://127.0.0.1:4331/stage.html');
  await b.js(`setup(${JSON.stringify(s)})`);
  const frames: { at: number; file: string }[] = [], started = Date.now();
  // Screenshots back to back: sharper than a screencast, and each has a known time.
  let going = true;
  const camera = (async () => { while (going) { const at = (Date.now() - started) / 1000; const { data } = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 }); const file = f(`-f${String(frames.length).padStart(4, '0')}.jpg`); writeFileSync(file, Buffer.from(data, 'base64')); frames.push({ at, file }); } })();
  let due = 0;
  for (const [i, [text, act]] of s.lines.entries()) {
    await b.js(`line(${JSON.stringify(text)}, ${JSON.stringify(act ?? '')})`);
    due += secs[i]!; await sleep(Math.max(0, started + due * 1000 - Date.now()));
  }
  await sleep(TAIL * 1000); going = false; await camera;
  const failed = await b.js('window.failed');
  b.close();
  if (failed || b.problems.length) throw new Error(`${s.name}: ${failed} ${b.problems}`);
  writeFileSync(f('.txt'), frames.map((x, i) => `file '${x.file}'\nduration ${((frames[i + 1]?.at ?? Math.max(total, x.at + 0.04)) - x.at).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1)!.file}'`);
  const inputs = s.lines.flatMap((_, i) => ['-i', f(`-${i}.aiff`)]);
  const audio = s.lines.map((_, i) => `[${i + 1}:a]aresample=48000,apad=whole_dur=${secs[i]}[a${i}]`).join(';') + `;${s.lines.map((_, i) => `[a${i}]`).join('')}concat=n=${s.lines.length}:v=0:a=1,apad=whole_dur=${total}[a]`;
  run('ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', f('.txt'), ...inputs, '-filter_complex', `[0:v]fps=30,scale=1920:1080,format=yuv420p[v];${audio}`, '-map', '[v]', '-map', '[a]', '-t', String(total), '-c:v', 'libx264', '-crf', '20', '-preset', 'fast', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1', f('.mp4'));
  return { name: s.name, secs: total, fps: Math.round(frames.length / total), starts: s.lines.map((_, i) => secs.slice(0, i).reduce((a, c) => a + c, 0)) };
}

const todo = SCENES.filter((s) => !only.length || only.includes(s.name)), queue = [...todo], done = new Map<string, Awaited<ReturnType<typeof record>>>();
await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = queue.shift()); ) done.set(s.name, await record(s)); }));
server.close();
for (const s of todo) { const d = done.get(s.name)!; console.log(`${d.name} ${d.secs.toFixed(1)} s, ${d.fps} frames a second`); }
if (!only.length) {
  writeFileSync(path.join(tmp, 'all.txt'), SCENES.map((s) => `file '${path.join(tmp, `${s.name}.mp4`)}'`).join('\n'));
  run('ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'all.txt'), '-c', 'copy', '-movflags', '+faststart', path.join(here, 'demo.mp4'));
  let t = 0; const clock = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
  const rows = SCENES.map((s) => { const d = done.get(s.name)!, out = s.lines.map(([text], i) => `- **${clock(t + d.starts[i]!)}** ${text}`).join('\n'); t += d.secs; return out; });
  writeFileSync(path.join(here, 'script.md'), `# Video script\n\nTo use your own voice, play the video muted and read each line at its time.\n\n${rows.join('\n\n')}\n`);
  console.log(`video/demo.mp4, ${clock(t)}`);
}
process.exit();
