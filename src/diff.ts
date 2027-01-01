export interface DiffLine { t: '+' | '-' | ' '; s: string }

/** Changed lines with two lines of context. Good enough for files of a few thousand lines. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n'), y = b.split('\n'), w = y.length + 1;
  const n = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) n[i * w + j] = x[i] === y[j] ? n[(i + 1) * w + j + 1]! + 1 : Math.max(n[(i + 1) * w + j]!, n[i * w + j + 1]!);
  const all: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { all.push({ t: ' ', s: x[i]! }); i++; j++; }
    else if (i < x.length && (j === y.length || n[(i + 1) * w + j]! >= n[i * w + j + 1]!)) all.push({ t: '-', s: x[i++]! });
    else all.push({ t: '+', s: y[j++]! });
  }
  return all.filter((l, k) => l.t !== ' ' || all.slice(Math.max(0, k - 2), k + 3).some((m) => m.t !== ' '));
}
