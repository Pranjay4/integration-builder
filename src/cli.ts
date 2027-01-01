import path from 'node:path';
import { claudeCode } from './claude-code.ts';
import { claude, MODEL } from './llm.ts';
import { build, loadPassed } from './pipeline.ts';
import { preview } from './preview.ts';

const [command, target, ...flags] = process.argv.slice(2);
const USAGE = `Usage:
  node src/cli.ts build <docs-url>              read docs, write the integration, test and repair it
                                                (uses your Claude Code login; --paid-api uses the billed API)
  node src/cli.ts live <run-folder> --approve   run a passing integration, read-only, against the real API
                                                (reads the token from APP_TOKEN)`;

async function main() {
  if (command === 'build' && target) {
    const out = path.join('runs', new Date().toISOString().replace(/[:.]/g, '-'));
    const paid = flags.includes('--paid-api');
    console.log(`Model: ${MODEL} via ${paid ? 'the paid API' : 'your Claude Code login'}\nOutput: ${out}`);
    const report = await build(target, out, paid ? claude() : claudeCode(), (s) => console.log(s));
    const usd = report.calls.reduce((s, c) => s + (c.usd ?? NaN), 0);
    console.log(`\n${report.status === 'passed' ? 'PASSED' : 'NEEDS AN ENGINEER'} after ${report.attempts.length} attempt(s), ${report.calls.length} model calls, ${Number.isNaN(usd) ? 'unknown cost' : `$${usd.toFixed(2)} ${paid ? 'estimated cost' : 'at API prices, for comparison only'}`}`);
    console.log(`Reads: ${report.policy.paths.map((p) => `GET ${report.policy.hosts[0]}${p}`).join(', ')}\nScopes: ${report.scopes.join(', ')}\n\n${report.summary}`);
    process.exitCode = report.status === 'passed' ? 0 : 1;
  } else if (command === 'live' && target) {
    const { report } = loadPassed(target);
    const { policy } = report;
    console.log(`${report.app} will read:\n${policy.paths.map((p) => `  GET ${policy.hosts[0]}${p}`).join('\n')}`);
    if (!flags.includes('--approve')) return console.log('\nNothing was run. Add --approve to allow these read-only requests.');
    const { rows, requests } = await preview(target, process.env.APP_TOKEN ?? process.env.CALENDLY_TOKEN ?? '');
    console.log(`\n${rows.length} users read in ${requests} requests`);
    console.table(rows.slice(0, 10).map(({ email, role, activityCount, lastActivityAt }) => ({ email, role, activityCount, lastActivityAt })));
  } else { console.log(USAGE); process.exitCode = 2; }
}
main().catch((e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; });
