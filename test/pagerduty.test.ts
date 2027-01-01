/** The same test of the tester, for the second app: good code passes, realistic PagerDuty mistakes are caught. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PAGERDUTY, runChecks, SUITES } from './mistakes.ts';

const suite = SUITES[1]!, { good } = suite;

const failures = async (source: string, seed = 1) => (await runChecks(source, suite.provider, suite.paths, seed)).filter((r) => !r.pass);

for (const seed of [1, 2, 3]) test(`known-good integration passes, seed ${seed}`, async () => assert.deepEqual(await failures(good, seed), []));

for (const [name, from, to, scenario] of PAGERDUTY) test(`catches: ${name}`, async () => {
  assert.ok(good.includes(from), 'mutation did not apply');
  const ids = (await failures(good.replace(from, to))).map((f) => f.id);
  assert.ok(ids.includes(scenario), `expected "${scenario}" to fail, failed: ${ids.join(', ') || 'none'}`);
});
