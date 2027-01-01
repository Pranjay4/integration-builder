// Builds editable frames, colour styles and a clickable prototype. SCREENS is added above this line at build time.
const solid = (c) => ({ type: 'SOLID', color: { r: c[0], g: c[1], b: c[2] }, opacity: c[3] });
const NAMES = { '16,20,24': 'Ink', '255,255,255': 'White', '85,96,107': 'Muted', '221,226,231': 'Line', '244,246,247': 'Soft', '255,216,74': 'Key yellow', '18,107,63': 'Pass', '179,38,30': 'Fail' };
const styles = {}, frames = {}, jumps = [];
let sans, mono;

async function paint(node, prop, c) {
  const name = c[3] === 1 && NAMES[c.slice(0, 3).map((v) => Math.round(v * 255)).join(',')];
  if (!name) { node[prop] = [solid(c)]; return; }
  if (!styles[name]) { styles[name] = figma.createPaintStyle(); styles[name].name = 'Integration builder/' + name; styles[name].paints = [solid(c)]; }
  if (prop === 'fills') await node.setFillStyleIdAsync(styles[name].id); else await node.setStrokeStyleIdAsync(styles[name].id);
}
async function family(options) {
  for (const o of options) {
    try { for (const style of Object.values(o.styles)) await figma.loadFontAsync({ family: o.family, style }); return o; } catch (e) { /* try the next one */ }
  }
  throw new Error('No usable font was found');
}
const fontOf = (r) => { const f = r.family === 'mono' ? mono : sans; return { family: f.family, style: f.styles[r.weight >= 800 ? 800 : r.weight >= 700 ? 700 : r.weight >= 500 ? 500 : 400] }; };

async function text(n, parent, ox, oy) {
  const t = figma.createText(); parent.appendChild(t);
  t.fontName = fontOf(n.runs[0]); t.characters = n.runs.map((r) => r.text).join(''); t.name = n.name;
  t.lineHeight = { unit: 'PIXELS', value: n.lh };
  let i = 0;
  for (const r of n.runs) {
    const end = i + r.text.length;
    if (end > i) {
      t.setRangeFontName(i, end, fontOf(r)); t.setRangeFontSize(i, end, r.size); t.setRangeFills(i, end, [solid(r.color)]);
      t.setRangeLetterSpacing(i, end, { unit: 'PIXELS', value: r.spacing }); if (r.underline) t.setRangeTextDecoration(i, end, 'UNDERLINE');
    }
    i = end;
  }
  if (n.runs.length === 1) await paint(t, 'fills', n.runs[0].color);
  if (n.many) { t.textAutoResize = 'HEIGHT'; t.resize(n.w + 2, t.height); } else t.textAutoResize = 'WIDTH_AND_HEIGHT';
  t.x = n.x - ox; t.y = n.y - oy;
}
async function build(n, parent, ox, oy, links) {
  if (n.type === 'text') return text(n, parent, ox, oy);
  if (n.type === 'icon') { const s = figma.createNodeFromSvg(n.svg); parent.appendChild(s); s.name = n.name; s.x = n.x - ox; s.y = n.y - oy; return; }
  const f = figma.createFrame(); parent.appendChild(f);
  f.name = n.name; f.x = n.x - ox; f.y = n.y - oy; f.resize(Math.max(n.w, 1), Math.max(n.h, 1)); f.clipsContent = false; f.fills = [];
  if (n.fill) await paint(f, 'fills', n.fill);
  if (n.stroke) { await paint(f, 'strokes', n.stroke); f.strokeAlign = 'INSIDE'; [f.strokeTopWeight, f.strokeRightWeight, f.strokeBottomWeight, f.strokeLeftWeight] = n.sides; }
  f.cornerRadius = Math.min(n.radius, n.h / 2);
  for (const c of n.children) await build(c, f, n.x, n.y, links);
  if (n.control === 'button' && f.children.length === 1) { // buttons grow with their label
    const c = n.children[0], left = Math.max(0, Math.round(c.x - n.x)), even = Math.abs(n.x + n.w - c.x - c.w - left) < 3;
    f.layoutMode = 'HORIZONTAL'; f.primaryAxisAlignItems = even ? 'CENTER' : 'MIN'; f.counterAxisAlignItems = 'CENTER';
    f.paddingLeft = f.paddingRight = Math.min(left, 19); f.counterAxisSizingMode = 'FIXED'; f.primaryAxisSizingMode = 'FIXED'; f.resize(n.w, n.h);
    if (even && left < 24) f.primaryAxisSizingMode = 'AUTO';
  }
  const to = links[n.name] || Object.entries(links).filter(([k]) => n.name.startsWith(k)).map(([, v]) => v)[0];
  if (to) jumps.push([f, to]);
}
async function main() {
  sans = await family([{ family: 'Manrope', styles: { 400: 'Regular', 500: 'Medium', 700: 'Bold', 800: 'ExtraBold' } }, { family: 'Inter', styles: { 400: 'Regular', 500: 'Medium', 700: 'Bold', 800: 'Extra Bold' } }]);
  mono = await family([{ family: 'Roboto Mono', styles: { 400: 'Regular', 500: 'Medium', 700: 'Bold', 800: 'Bold' } }, { family: 'Inter', styles: { 400: 'Regular', 500: 'Medium', 700: 'Bold', 800: 'Extra Bold' } }]);
  const perRow = 5, gap = 160; let x = 0, y = 0, tallest = 0;
  for (const [i, s] of SCREENS.entries()) {
    if (i && i % perRow === 0) { x = 0; y += tallest + 320; tallest = 0; }
    const f = figma.createFrame(); f.name = `${String(i + 1).padStart(2, '0')} ${s.title}`; f.resize(s.w, s.h); f.x = x; f.y = y; f.clipsContent = true;
    await paint(f, 'fills', s.fill);
    for (const c of s.children) await build(c, f, 0, 0, s.links);
    frames[s.id] = f;
    const label = figma.createText(); label.fontName = { family: sans.family, style: sans.styles[700] }; label.fontSize = 32; label.characters = `${s.title}\n${s.kind}`; label.name = `Label: ${s.title}`;
    label.setRangeFontName(s.title.length + 1, label.characters.length, { family: sans.family, style: sans.styles[400] }); label.setRangeFontSize(s.title.length + 1, label.characters.length, 24);
    label.x = x; label.y = y - 100;
    x += s.w + gap; tallest = Math.max(tallest, s.h);
  }
  for (const [node, to] of jumps) await node.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: frames[to].id, navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false }] }]);
  figma.currentPage.flowStartingPoints = [{ nodeId: frames.start.id, name: 'Connect Calendly' }];
  figma.viewport.scrollAndZoomIntoView(Object.values(frames));
  figma.closePlugin(`Added ${SCREENS.length} screens in ${sans.family}. Press Play to click through them.`);
}
main().catch((e) => figma.closePlugin('Could not finish: ' + e.message));
