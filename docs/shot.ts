/** Takes the screenshot used in the write-up. Needs the app running (npm start). */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { open } from '../video/browser.ts';
const b = await open(1180, 1000, 2);
await b.goto('http://localhost:4317/#run-2026-12-31T07-08-01-897Z-approve');
await b.until(`!!document.querySelector('.gate button.quiet')`); await b.js(`document.querySelector('.gate button.quiet').click()`);
await b.until(`!!document.getElementById('price')`, 20_000);
const c = await b.js(`(async()=>{const p=document.getElementById('price');p.value='21';p.dispatchEvent(new Event('input'));await new Promise(r=>setTimeout(r,900));const t=document.querySelectorAll('.seats tbody tr');[...t].slice(4).forEach(x=>x.remove());const r=document.querySelector('.result').getBoundingClientRect(), e=[...document.querySelectorAll('.seats tbody tr')].at(-1).getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:e.bottom-r.y}})()`);
writeFileSync(path.join(import.meta.dirname, 'seats.png'), Buffer.from((await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...c, scale: 1 } })).data, 'base64'));
b.close();
