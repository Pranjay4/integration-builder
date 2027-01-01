/**
 * Builds every app with every model, start to finish, and records what happened.
 * Run: node src/compare.ts <rounds>. Finished builds are kept, so it can be stopped and resumed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claudeCode } from './claude-code.ts';
import { runHarness } from './harness.ts';
import { build, type Report } from './pipeline.ts';
import { PROVIDERS, type Provider } from './providers.ts';

const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
const EXTRA_SEEDS = [101, 202, 303, 404, 505];
const ROOT = path.join(import.meta.dirname, '../comparison');

export interface Result {
  app: string; model: string; round: number; outcome: 'passed' | 'needs-engineer' | 'stopped'; error: string | null;
  firstTry: string; repairs: number; failures: string[][]; rejectedClaims: number; pages: number;
  /** Fresh data sets the finished code also handled, out of EXTRA_SEEDS. Null when the build did not pass. */
  extra: number | null; extraFailures: string[]; answeredBy: string[]; calls: number; minutes: number; usd: number; outputTokens: number;
}

/** Our own limits or login, not the model's fault. Such a build is not a result. */
const notTheModel = (m: string) => /^Claude Code/.test(m) && /usage limit|limit reached|hit your|resets|log ?in|authenticat|overloaded|API Error: 5|rate.?limit/i.test(m);

async function one(provider: Provider, model: string, round: number, log: (s: string) => void): Promise<Result> {
  const dir = path.join(ROOT, 'runs', `${provider.app.toLowerCase()}-${model}-${round}`), file = path.join(dir, 'result.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const llm = claudeCode('claude', model);
  let report: Report | null = null, error: string | null = null;
  try { report = await build(provider.docsUrl, dir, llm, (s) => log(s)); } catch (e: any) { error = e.message; }
  if (error && notTheModel(error)) throw new Error(error);
  let extra: number | null = null;
  const extraFailures: string[] = [];
  if (report?.status === 'passed') {
    extra = 0;
    for (const seed of EXTRA_SEEDS) {
      const bad = (await runHarness(report.attempts.at(-1)!.dir, report.policy, seed, provider)).filter((t) => !t.pass);
      if (bad.length) extraFailures.push(...bad.map((t) => `seed ${seed}: ${t.id}: ${t.problems[0]}`)); else extra++;
    }
  }
  const sum = (f: (c: (typeof llm.stats)[number]) => number) => llm.stats.reduce((n, c) => n + f(c), 0), first = report?.attempts[0];
  const result: Result = {
    app: provider.app, model, round, outcome: report?.status ?? 'stopped', error,
    firstTry: !first ? 'none' : first.issues.length ? 'blocked' : `${first.tests.filter((t) => t.pass).length}/${first.tests.length}`,
    repairs: report ? report.attempts.length - 1 : 0,
    failures: report?.attempts.map((a) => [...a.issues, ...a.tests.filter((t) => !t.pass).map((t) => `${t.id}: ${t.problems[0]}`)]) ?? [],
    rejectedClaims: report?.rejectedClaims.length ?? 0, pages: existsSync(path.join(dir, 'pages.json')) ? JSON.parse(readFileSync(path.join(dir, 'pages.json'), 'utf8')).length : 0,
    extra, extraFailures, answeredBy: [...new Set(llm.stats.map((c) => c.model))], calls: llm.stats.length,
    minutes: sum((c) => c.seconds) / 60, usd: sum((c) => c.usd ?? NaN), outputTokens: sum((c) => c.outputTokens),
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(result, null, 2));
  return result;
}

if (import.meta.main) {
  const rounds = Number(process.argv[2] ?? 1), results: Result[] = [];
  const jobs = Array.from({ length: rounds }, (_, r) => PROVIDERS.flatMap((p) => MODELS.map((m) => ({ p, m, round: r + 1 })))).flat();
  let stop = '';
  const worker = async () => {
    for (let j = jobs.shift(); j && !stop; j = jobs.shift()) {
      const name = `${j.p.app} ${j.m.replace('claude-', '')} #${j.round}`;
      try {
        const r = await one(j.p, j.m, j.round, (s) => console.log(`[${name}] ${s}`));
        results.push(r);
        console.log(`[${name}] DONE ${r.outcome}, first try ${r.firstTry}, ${r.repairs} repairs, extra ${r.extra ?? '-'}/${EXTRA_SEEDS.length}, ${r.minutes.toFixed(1)} min, $${r.usd.toFixed(2)} ${r.error ?? ''}`);
      } catch (e: any) { stop = e.message; console.log(`[${name}] STOPPED, not counted: ${e.message}`); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  results.sort((a, b) => a.app.localeCompare(b.app) || MODELS.indexOf(a.model) - MODELS.indexOf(b.model) || a.round - b.round);
  writeFileSync(path.join(ROOT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length} builds recorded in comparison/results.json`);
  process.exitCode = stop ? 1 : 0;
}
