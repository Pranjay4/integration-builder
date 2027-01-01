/** Draws the captured layers as SVG. Figma opens these as editable vectors and text. */
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const rgb = (c: number[]) => `rgb(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})`;
const op = (c: number[], name: string) => (c[3]! < 1 ? ` ${name}-opacity="${c[3]!.toFixed(2)}"` : '');

function node(n: any): string {
  if (n.type === 'icon') return `<g transform="translate(${n.x} ${n.y})">${n.svg}</g>`;
  if (n.type === 'text') return `<g id="${esc(n.name)}">${n.lines.map((l: any) => `<text xml:space="preserve">${l.segs.map((s: any) =>
    `<tspan x="${s.x}" y="${(l.y + s.size * 0.35).toFixed(1)}" font-family="${s.family === 'mono' ? 'Roboto Mono, Menlo, monospace' : 'Manrope, sans-serif'}" font-weight="${s.weight}" font-size="${s.size}"${s.spacing ? ` letter-spacing="${s.spacing}"` : ''}${s.underline ? ' text-decoration="underline"' : ''} fill="${rgb(s.color)}">${esc(s.text)}</tspan>`).join('')}</text>`).join('')}</g>`;
  let out = '';
  const [t, r, b, l] = n.sides, even = t && t === r && t === b && t === l, i = even ? t / 2 : 0;
  if (n.fill || even) out += `<rect x="${n.x + i}" y="${n.y + i}" width="${n.w - 2 * i}" height="${n.h - 2 * i}" rx="${Math.max(0, Math.min(n.radius, n.h / 2) - i)}" fill="${n.fill ? rgb(n.fill) : 'none'}"${n.fill ? op(n.fill, 'fill') : ''}${even ? ` stroke="${rgb(n.stroke)}" stroke-width="${t}"` : ''}/>`;
  if (!even && n.stroke) for (const [w, x, y, W, H] of [[t, n.x, n.y, n.w, t], [b, n.x, n.y + n.h - b, n.w, b], [l, n.x, n.y, l, n.h], [r, n.x + n.w - r, n.y, r, n.h]]) if (w) out += `<rect x="${x}" y="${y}" width="${W}" height="${H}" fill="${rgb(n.stroke)}"${op(n.stroke, 'fill')}/>`;
  return `<g id="${esc(n.name)}">${out}${n.children.map(node).join('')}</g>`;
}
export const svg = (s: any) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}" viewBox="0 0 ${s.w} ${s.h}"><rect width="${s.w}" height="${s.h}" fill="${rgb(s.fill)}"/>${s.children.map(node).join('')}</svg>`;
