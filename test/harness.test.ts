/** Tests the tester: a good integration must pass, and each realistic mistake must be caught. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CALENDLY, runChecks, SUITES } from './mistakes.ts';
import { checkPolicy } from '../src/sandbox/run.ts';
import { scan } from '../src/scan.ts';

const policy = { hosts: ['api.calendly.com'], paths: ['/users/me', '/organization_memberships', '/scheduled_events'] };
const suite = SUITES[0]!, { good } = suite;

const failures = async (source: string, seed = 1) => (await runChecks(source, suite.provider, suite.paths, seed)).filter((r) => !r.pass);

for (const seed of [1, 2, 3]) test(`known-good integration passes, seed ${seed}`, async () => {
  assert.deepEqual(await failures(good, seed), []);
});

for (const [name, from, to, scenario] of CALENDLY) test(`catches: ${name}`, async () => {
  assert.ok(good.includes(from), 'mutation did not apply');
  const ids = (await failures(good.replace(from, to))).map((f) => f.id);
  assert.ok(ids.includes(scenario), `expected "${scenario}" to fail, failed: ${ids.join(', ') || 'none'}`);
});

test('sandbox denies files, network and environment', async () => {
  const probe = `export function createIntegration() { return { async listUsers() {
    const seen = [];
    try { (await import('node:fs')).readFileSync('/etc/hosts'); seen.push('fs'); } catch {}
    try { await fetch('https://example.com'); seen.push('net'); } catch {}
    try { (await import('node:child_process')).execSync('id'); seen.push('exec'); } catch {}
    if (process.env.HOME || process.env.PATH) seen.push('env');
    throw Object.assign(new Error('reached: ' + seen.join(',')), { code: 'PROBE' }); }, async listUsage() { return []; } }; }`;
  const users = (await failures(probe)).find((f) => f.id === 'users')!;
  assert.ok(users.problems.some((p) => p.endsWith('threw PROBE: reached: ') || p === 'threw PROBE: reached: '), users.problems.join('; '));
});

test('policy allows only read-only calls to approved paths', () => {
  const ok = (method: string, url: string) => checkPolicy({ method, url, headers: {} }, { hosts: policy.hosts, paths: [...policy.paths, '/users/{uuid}'] }) === null;
  assert.ok(ok('GET', 'https://api.calendly.com/users/me?x=1'));
  assert.ok(ok('GET', 'https://api.calendly.com/users/ABC'));
  for (const [m, u] of [['DELETE', 'https://api.calendly.com/users/me'], ['GET', 'http://api.calendly.com/users/me'], ['GET', 'https://api.calendly.com.evil.example/users/me'],
    ['GET', 'https://api.calendly.com/webhook_subscriptions'], ['GET', 'https://api.calendly.com/users/a/b'], ['GET', 'https://a:b@api.calendly.com/users/me']] as const) assert.ok(!ok(m, u), `${m} ${u}`);
});

test('scan flags escape routes', () => {
  const f = (content: string) => scan([{ path: 'index.ts', content }]).length;
  assert.equal(f("import { a } from './client.ts';"), 0);
  for (const bad of ["import fs from 'node:fs'", 'await fetch("x")', 'process.exit()', "await import('x')", "import '../x.ts'"]) assert.ok(f(bad), bad);
  assert.ok(scan([{ path: '../index.ts', content: '' }]).length);
});
