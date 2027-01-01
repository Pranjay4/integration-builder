import { randomUUID } from 'node:crypto';
import type { Backend } from './run.ts';

/** Removes what a paste can add: whitespace, quotes, a "Bearer " prefix, terminal control codes. */
export function cleanToken(raw: string): string {
  return raw.replace(/\x1b\[\d*~?/g, '').replace(/[\s"']/g, '').replace(/^(Bearer|Tokentoken=)/i, '');
}

/** For providers whose tokens are JWTs, such as Calendly: explains a bad paste without ever printing it. Null means the shape looks right. */
export function tokenProblem(token: string, needed: string[]): string | null {
  if (!token) return 'No token was pasted.';
  const parts = token.split('.');
  if (parts.length !== 3) return `The token looks incomplete: ${token.length} characters in ${parts.length} part(s), expected 3 parts separated by dots.`;
  let payload: any;
  try { payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString()); } catch { return 'The middle of the token is damaged. Copy it again.'; }
  // ES256 signatures are always 86 characters, so a shorter one means the end was cut off.
  if (parts[2]!.length !== 86) return `The end of the token is ${parts[2]!.length < 86 ? 'cut off' : 'too long, perhaps pasted twice'}. Copy it again.`;
  if (typeof payload.scope !== 'string') return null;
  const have = payload.scope.split(/\s+/);
  const missing = needed.filter((s) => !have.includes(s) && !have.includes(s.replace(':read', ':write')));
  return missing.length ? `The token is missing these permissions: ${missing.join(', ')}.` : null;
}

/** Real API. The sandbox only ever sees `handle`; the real token is swapped in here, after the policy check. */
export function liveBackend(realToken: string, onRefused: (status: number, reason: string) => void = () => {}): Backend {
  const handle = `cred_${randomUUID()}`;
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 120_000))),
    getToken: () => handle,
    refreshToken: async () => { throw new Error('A personal access token cannot be refreshed'); },
    async send(req) {
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) =>
        [k, k.toLowerCase() === 'authorization' ? v.replace(handle, () => realToken) : v]));
      const res = await fetch(req.url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const body = await res.text();
      if (res.status === 401 || res.status === 403) {
        let reason = 'no reason given';
        try { const j = JSON.parse(body); reason = j.error?.message ?? `${j.title}: ${j.message}`; } catch { /* not JSON */ }
        onRefused(res.status, reason.replaceAll(realToken, '[token]').slice(0, 300));
      }
      return { status: res.status, headers: Object.fromEntries(res.headers), body };
    },
  };
}
