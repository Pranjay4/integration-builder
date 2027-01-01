// Reads the rendered screens into plain layers: boxes, text and icons.
import { SCREENS } from '/screens.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function color(css) { // any CSS colour to [r,g,b,a]
  canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1);
  const d = canvas.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255];
}
const round = (n) => Math.round(n * 10) / 10;

function capture(win) {
  const doc = win.document, css = (e) => win.getComputedStyle(e);
  const font = (s) => ({ family: /mono|menlo/i.test(s.fontFamily.split(',')[0]) ? 'mono' : 'sans', weight: +s.fontWeight, size: parseFloat(s.fontSize), color: color(s.color), underline: s.textDecorationLine.includes('underline'), spacing: parseFloat(s.letterSpacing) || 0 });
  const isInline = (n) => n.nodeType === 3 || (n.nodeType === 1 && (n.tagName === 'BR' || css(n).display === 'inline') && n.tagName !== 'svg');

  function text(nodes, parent) {
    const runs = [], ps = css(parent);
    const pre = ps.whiteSpace.startsWith('pre');
    (function walk(list) {
      for (const n of list) {
        if (n.nodeType === 3) runs.push({ text: pre ? n.data : n.data.replace(/\s+/g, ' '), ...font(css(n.parentElement)) });
        else if (n.tagName === 'BR') runs.push({ text: '\n', ...font(ps) });
        else walk(n.childNodes);
      }
    })(nodes);
    while (runs.length && !runs[0].text.trim()) runs.shift();
    while (runs.length && !runs.at(-1).text.trim()) runs.pop();
    if (!runs.length) return null;
    runs[0].text = runs[0].text.replace(/^\s+/, ''); runs.at(-1).text = runs.at(-1).text.replace(/\s+$/, '');
    const range = doc.createRange(); range.setStartBefore(nodes[0]); range.setEndAfter(nodes.at(-1));
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5);
    if (!rects.length) return null;
    const lh = parseFloat(ps.lineHeight), box = parent.getBoundingClientRect();
    const left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
    // Break lines where the browser did, so the SVG matches.
    const lines = []; let top = null;
    for (const r of runs) r.lines = [];
    const walker = doc.createTreeWalker(parent, 4); let node, li = -1;
    while ((node = walker.nextNode())) {
      if (!nodes.some((n) => n === node || n.contains(node)) || !node.data.trim()) continue;
      const f = font(css(node.parentElement)), re = /\S+\s*/g; let m;
      while ((m = re.exec(node.data))) {
        range.setStart(node, m.index); range.setEnd(node, m.index + m[0].trimEnd().length);
        const r = range.getClientRects()[0]; if (!r) continue;
        const mid = r.top + r.height / 2;
        if (top === null || Math.abs(mid - top) > lh * 0.6) { lines.push({ y: mid, segs: [] }); top = mid; li++; }
        const seg = lines[li].segs.at(-1), key = JSON.stringify(f);
        if (seg && seg.key === key && !pre) { seg.text += (seg.gap ? ' ' : '') + m[0].trimEnd(); seg.gap = /\s$/.test(m[0]); }
        else lines[li].segs.push({ key, text: m[0].trimEnd(), gap: /\s$/.test(m[0]), x: round(r.left), ...f });
      }
    }
    for (const l of lines) { l.y = round(l.y); for (const s of l.segs) { delete s.key; delete s.gap; } }
    for (const r of runs) delete r.lines;
    const many = lines.length > 1;
    return { type: 'text', name: runs.map((r) => r.text).join('').slice(0, 40), x: round(left), y: round(lines[0].y - lh / 2), w: round(many ? Math.max(right, box.right - parseFloat(ps.paddingRight)) - left : right - left), h: round(lh * lines.length), lh, many, runs, lines };
  }

  function visit(el) {
    const s = css(el), r = el.getBoundingClientRect();
    if (s.display === 'none' || s.visibility === 'hidden' || el.classList.contains('sr') || !r.width || !r.height || ['SCRIPT', 'STYLE'].includes(el.tagName)) return [];
    const at = { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) };
    if (el.tagName === 'svg') {
      const c = color(s.color), hex = '#' + c.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
      return [{ type: 'icon', name: el.getAttribute('aria-label') || 'Icon', ...at, svg: new XMLSerializer().serializeToString(el).replaceAll('currentColor', hex) }];
    }
    const kids = [];
    if (['INPUT', 'SELECT'].includes(el.tagName)) {
      const f = font(s), pad = parseFloat(s.paddingLeft), max = r.width - pad * 2;
      canvas.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      let v = el.type === 'password' ? '' : el.selectedOptions ? el.selectedOptions[0].textContent : el.value;
      const full = v; while (v && canvas.measureText(v + '…').width > max) v = v.slice(0, -1);
      if (v !== full) v += '…';
      const lh = f.size * 1.5, y = r.top + r.height / 2;
      if (v) kids.push({ type: 'text', name: 'Value', x: round(r.left + pad), y: round(y - lh / 2), w: round(max), h: lh, lh, many: false, runs: [{ text: v, ...f }], lines: [{ y: round(y), segs: [{ text: v, x: round(r.left + pad), ...f }] }] });
    } else if (el.tagName === 'PRE' && !el.classList.contains('diff')) {
      const f = font(s), lh = parseFloat(s.lineHeight), p = parseFloat(s.paddingTop), cols = Math.floor((r.width - p * 2) / (f.size * 0.602));
      const rows = el.textContent.split('\n').slice(0, Math.floor((r.height - p * 2) / lh)).map((l) => (l.length > cols ? l.slice(0, cols - 1) + '…' : l));
      kids.push({ type: 'text', name: 'Code', x: round(r.left + p), y: round(r.top + p), w: round(r.width - p * 2), h: round(lh * rows.length), lh, many: true, runs: [{ text: rows.join('\n'), ...f }],
        lines: rows.map((t, i) => ({ y: round(r.top + p + lh * (i + 0.5)), segs: [{ text: t, x: round(r.left + p), ...f }] })) });
    } else {
      let group = [];
      const flush = () => { if (group.length) { const t = text(group, el); if (t) kids.push(t); } group = []; };
      for (const n of el.childNodes) {
        if (n.nodeType !== 1 && n.nodeType !== 3) continue;
        if (el.classList.contains('diff') && n.getBoundingClientRect().bottom > r.bottom) break; // the rest is scrolled out of view
        if (isInline(n)) group.push(n); else { flush(); kids.push(...visit(n)); }
      }
      flush();
    }
    const fill = color(s.backgroundColor), sides = ['Top', 'Right', 'Bottom', 'Left'].map((k) => (s[`border${k}Style`] === 'none' ? 0 : parseFloat(s[`border${k}Width`])));
    const strokeSide = ['Top', 'Right', 'Bottom', 'Left'].find((_, i) => sides[i] && color(s[`border${['Top', 'Right', 'Bottom', 'Left'][i]}Color`])[3]);
    const control = ['A', 'BUTTON'].includes(el.tagName), keep = fill[3] || strokeSide || control || ['HEADER', 'NAV', 'FORM', 'SECTION', 'TR'].includes(el.tagName);
    if (!keep || el === doc.body) return kids;
    const label = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
    const names = { HEADER: 'Header', NAV: 'Tabs', FORM: 'Form', SECTION: 'Section', TR: 'Row', INPUT: 'Input', SELECT: 'Select', PRE: 'Code' };
    return [{ type: 'frame', control: control ? el.tagName.toLowerCase() : null, name: control ? label : names[el.tagName] ?? (label || 'Box'), ...at, fill: fill[3] ? fill : null,
      radius: Math.min(parseFloat(s.borderTopLeftRadius) || 0, s.borderTopLeftRadius.includes('%') ? r.width / 2 : 1e4) || 0, stroke: strokeSide ? color(s[`border${strokeSide}Color`]) : null, sides: strokeSide ? sides : [0, 0, 0, 0], opacity: +s.opacity, children: kids }];
  }
  const fullHeight = Math.max(1024, Math.ceil(doc.documentElement.scrollHeight));
  return { w: win.innerWidth, h: fullHeight, fill: color(css(doc.body).backgroundColor), children: [...doc.body.children].flatMap(visit) };
}

export async function captureAll() {
  const out = [];
  for (const s of SCREENS) {
    const f = document.createElement('iframe');
    f.style = 'width:1440px;height:1024px;border:0;color-scheme:light'; document.body.append(f);
    await new Promise((r) => { f.onload = r; f.src = `${s.url.split('#')[0]}?${s.id}#${s.url.split('#')[1]}`; });
    await wait(700); await f.contentDocument.fonts.ready;
    for (const a of s.act ?? []) { await a(f.contentDocument); await wait(700); }
    f.contentWindow.scrollTo({ top: 0, behavior: 'instant' }); await wait(300);
    out.push({ id: s.id, title: s.title, kind: s.kind, links: s.links, ...capture(f.contentWindow) });
    f.remove();
  }
  const r = await fetch('/captured', { method: 'POST', body: JSON.stringify(out) });
  return r.text();
}
document.getElementById('go').onclick = async (e) => { e.target.textContent = 'Capturing'; e.target.textContent = await captureAll(); };
