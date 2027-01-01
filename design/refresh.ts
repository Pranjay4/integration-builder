/** Captures every screen without opening a browser window. Run: node design/refresh.ts */
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { open } from '../video/browser.ts';
await import('./server.ts');
await new Promise((r) => setTimeout(r, 500));
for (const f of readdirSync(path.join(import.meta.dirname, 'svg'))) rmSync(path.join(import.meta.dirname, 'svg', f));
const b = await open(1500, 1100);
await b.goto('http://localhost:4320/capture');
await b.js(`document.getElementById('go').click()`);
try { await b.until(`/^Saved/.test(document.getElementById('go').textContent)`, 90_000); console.log(await b.js(`document.getElementById('go').textContent`)); } catch (e) { console.log(e, b.problems); process.exitCode = 1; }
b.close(); process.exit();
