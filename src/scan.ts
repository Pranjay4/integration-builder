/**
 * Fast static check for readable feedback. This is NOT the security boundary:
 * a regex can be dodged. The sandbox and the request broker are the boundary.
 */
export interface GeneratedFile { path: string; content: string }

const BANNED: [RegExp, string][] = [
  [/\bfetch\s*\(/, 'fetch()'], [/\bprocess\b/, 'process'], [/\bglobalThis\b/, 'globalThis'],
  [/\beval\s*\(/, 'eval()'], [/\bnew\s+Function\b/, 'new Function'], [/\brequire\s*\(/, 'require()'],
  [/\bimport\s*\(/, 'dynamic import'], [/\bimport\.meta\b/, 'import.meta'],
  [/\bset(Timeout|Interval|Immediate)\b/, 'timers'], [/\bWebSocket\b/, 'WebSocket'],
];

export function scan(files: GeneratedFile[]): string[] {
  const issues: string[] = [];
  if (!files.some((f) => f.path === 'index.ts')) issues.push('index.ts is missing');
  if (new Set(files.map((f) => f.path)).size !== files.length) issues.push('duplicate file names');
  for (const { path, content } of files) {
    if (!/^[a-z][a-z0-9-]*\.ts$/.test(path)) issues.push(`${path}: file name not allowed`);
    if (content.length > 60_000) issues.push(`${path}: file too large`);
    const code = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    for (const [re, name] of BANNED) if (re.test(code)) issues.push(`${path}: ${name} is not allowed`);
    for (const m of code.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1] ?? m[2]!;
      if (!/^\.\/[a-z][a-z0-9-]*\.ts$/.test(spec)) issues.push(`${path}: import "${spec}" is not allowed`);
    }
  }
  return issues;
}
