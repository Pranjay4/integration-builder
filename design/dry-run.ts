/** Runs the plugin against a strict imitation of Figma's API: unknown properties, unloaded fonts and dead links all fail. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const loaded = new Set<string>(), nodes = new Map<string, any>(), problems: string[] = [];
let id = 0, message = '', reactions = 0;
const base = ['id', 'type', 'name', 'x', 'y', 'width', 'height', 'parent', 'children', 'fills', 'strokes', 'reactions', 'resize', 'appendChild', 'setReactionsAsync', 'setFillStyleIdAsync', 'setStrokeStyleIdAsync'];
const extra: Record<string, string[]> = {
  FRAME: ['clipsContent', 'strokeAlign', 'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'cornerRadius', 'layoutMode', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'paddingLeft', 'paddingRight', 'primaryAxisSizingMode', 'counterAxisSizingMode'],
  TEXT: ['fontName', 'fontSize', 'characters', 'lineHeight', 'textAutoResize', 'setRangeFontName', 'setRangeFontSize', 'setRangeFills', 'setRangeLetterSpacing', 'setRangeTextDecoration'],
};
const need = (f: any) => { if (!loaded.has(`${f.family}/${f.style}`)) throw new Error(`font not loaded: ${f.family} ${f.style}`); };
function make(type: string) {
  const n: any = { id: `${++id}`, type, name: type, x: 0, y: 0, width: 100, height: 100, parent: null, children: [], characters: '' };
  n.resize = (w: number, h: number) => { if (!(w >= 0.01 && h >= 0.01)) throw new Error(`bad size ${w}x${h}`); n.width = w; n.height = h; };
  n.appendChild = (c: any) => { c.parent = proxy; n.children.push(c); };
  n.setFillStyleIdAsync = n.setStrokeStyleIdAsync = async (s: string) => { if (!s.startsWith('style')) throw new Error('bad style'); };
  n.setReactionsAsync = async (r: any[]) => { reactions++; for (const a of r[0].actions) if (nodes.get(a.destinationId)?.type !== 'FRAME') throw new Error('dead link'); };
  const range = (a: number, b: number) => { if (!(a >= 0 && b > a && b <= n.characters.length)) throw new Error(`bad range ${a}-${b}`); };
  n.setRangeFontName = (a: number, b: number, f: any) => { range(a, b); need(f); };
  n.setRangeFontSize = n.setRangeFills = n.setRangeLetterSpacing = n.setRangeTextDecoration = range;
  const proxy: any = new Proxy(n, {
    get: (t, k) => t[k as string],
    set(t, k, v) {
      if (![...base, ...(extra[type] ?? [])].includes(k as string)) throw new Error(`${type} has no property ${String(k)}`);
      if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${String(k)} is not a number`);
      if (k === 'fontName') need(v);
      if (k === 'characters') { if (!t.fontName) throw new Error('set a font before text'); if (typeof v !== 'string') throw new Error('text'); }
      t[k as string] = v; return true;
    },
  });
  nodes.set(n.id, proxy);
  return proxy;
}
const page: any = { flowStartingPoints: [] };
const only = process.argv[2]; // pass "Inter" to test the font fallback
const figma = {
  createFrame: () => make('FRAME'), createText: () => make('TEXT'), createNodeFromSvg: (s: string) => { if (!s.startsWith('<svg')) throw new Error('bad svg'); return make('FRAME'); },
  createPaintStyle: () => ({ id: `style${++id}`, name: '', paints: [] }), currentPage: page, viewport: { scrollAndZoomIntoView: () => {} },
  loadFontAsync: async (f: any) => { if (only && f.family !== only) throw new Error('missing'); loaded.add(`${f.family}/${f.style}`); }, closePlugin: (m: string) => { message = m; },
};
vm.runInNewContext(readFileSync(path.join(import.meta.dirname, 'figma-plugin/code.js'), 'utf8'), { figma });
await new Promise((r) => setTimeout(r, 1500));
const screens = [...nodes.values()].filter((n) => n.type === 'FRAME' && !n.parent);
const linked = JSON.parse(readFileSync(path.join(import.meta.dirname, 'figma-plugin/code.js'), 'utf8').split('\n')[0]!.replace(/^const SCREENS = /, '').replace(/;$/, ''));
const names = (n: any): string[] => [...(n.type === 'frame' ? [n.name] : []), ...(n.children ?? []).flatMap(names)];
for (const s of linked) for (const k of Object.keys(s.links)) if (!names(s).some((n) => n === k || n.startsWith(k))) problems.push(`${s.id}: nothing on screen matches the link "${k}"`);
console.log(message); console.log(`${screens.length} screens, ${nodes.size} layers, ${reactions} links`); console.log(problems.join('\n') || 'No problems');
process.exitCode = problems.length || message.startsWith('Could not') || !message ? 1 : 0;
