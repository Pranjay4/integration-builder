import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanToken, liveBackend, tokenProblem } from '../src/sandbox/live.ts';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const make = (scope: string, sig = 'x'.repeat(86)) => `${b64({ alg: 'ES256' })}.${b64({ scope })}.${sig}`;

test('recognises paste problems without printing the token', () => {
  const good = make('users:read organizations:write');
  assert.equal(cleanToken(`\x1b[200~ "Bearer ${good}"\n\x1b[201~`), good);
  assert.equal(tokenProblem(good, ['users:read', 'organizations:read']), null);
  assert.match(tokenProblem('', [])!, /No token/);
  assert.match(tokenProblem(good.slice(0, 40), [])!, /incomplete/);
  assert.match(tokenProblem(good.slice(0, -5), [])!, /cut off/);
  assert.match(tokenProblem(good + good.slice(-10), [])!, /too long/);
  assert.match(tokenProblem(good, ['scheduled_events:read'])!, /missing these permissions: scheduled_events:read/);
  for (const t of [good.slice(0, 40), good.slice(0, -5)]) assert.ok(!tokenProblem(t, [])!.includes(t));
});

test('swaps in the real token and reports why it was refused', async (t) => {
  let sent = '';
  t.mock.method(globalThis, 'fetch', async (_u: string, o: any) => { sent = o.headers.Authorization; return new Response('{"title":"Unauthenticated","message":"The access token was revoked"}', { status: 401 }); });
  const seen: string[] = [];
  const b = liveBackend('real$&token', (s, r) => seen.push(`${s} ${r}`));
  await b.send({ method: 'GET', url: 'https://api.calendly.com/users/me', headers: { Authorization: `Bearer ${b.getToken()}` } });
  assert.equal(sent, 'Bearer real$&token');
  assert.deepEqual(seen, ['401 Unauthenticated: The access token was revoked']);
});
