/** Prints docs/writeup.html to docs/writeup.pdf. Run after demo/build.ts: node docs/pdf.ts */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { open } from '../video/browser.ts';
const root = path.join(import.meta.dirname, '..'), b = await open(900, 1200);
await b.goto(`file://${path.join(root, 'demo/site/writeup.html')}`);
const { data } = await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
const pdf = Buffer.from(data, 'base64');
writeFileSync(path.join(root, 'docs/writeup.pdf'), pdf);
console.log(`${pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length} pages`, b.problems);
b.close();
