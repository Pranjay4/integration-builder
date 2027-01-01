import { createHash, randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readIndex, readPages, type DocLink, type Page } from './docs.ts';
import { generate, repair, type Generated } from './generate.ts';
import { runHarness, type TestResult } from './harness.ts';
import type { CallStats, Llm } from './llm.ts';
import { scan, type GeneratedFile } from './scan.ts';
import { providerForApi, providerForDocs, type Provider } from './providers.ts';
import type { Policy } from './sandbox/run.ts';
import { checkEvidence, choosePages, extractSpec, policyFrom, type Spec } from './spec.ts';

export type Stage = 'docs' | 'facts' | 'code' | 'checks';
export type Log = (s: string, stage: Stage) => void;
export const MAX_REPAIRS = 3;
export interface Attempt { dir: string; issues: string[]; tests: TestResult[]; passed: boolean }
export interface Report {
  docsUrl: string; status: 'passed' | 'needs-engineer'; app: string; summary: string;
  policy: Policy; scopes: string[]; rejectedClaims: string[]; attempts: Attempt[]; calls: CallStats[]; codeHash: string;
}
export interface Docs { readIndex(url: string): Promise<DocLink[]>; readPages(urls: string[]): Promise<Page[]> }

export function hashDir(dir: string): string {
  const h = createHash('sha256');
  for (const f of readdirSync(dir).sort()) h.update(f).update('\0').update(readFileSync(path.join(dir, f))).update('\0');
  return h.digest('hex');
}

export async function build(docsUrl: string, out: string, llm: Llm, log: Log, docs: Docs = { readIndex, readPages }): Promise<Report> {
  const provider = providerForDocs(docsUrl); // before any AI call: code we cannot test is not worth writing
  mkdirSync(out, { recursive: true });
  const save = (name: string, data: unknown) => writeFileSync(path.join(out, name), JSON.stringify(data, null, 2));

  const links = await docs.readIndex(docsUrl);
  log(`Found ${links.length} documentation pages`, 'docs');
  const pages = await docs.readPages(await choosePages(llm, links, provider.decisions));
  save('pages.json', pages);
  log(`Read ${pages.length} relevant pages`, 'docs');
  log('Extracting facts and checking each quote', 'facts');

  const { spec, rejected } = await extractSpec(llm, pages, provider.decisions);
  save('spec.json', spec);
  log(`Spec verified against the docs (${rejected.length} claims rejected on the way)`, 'facts');
  const policy = policyFrom(spec);
  if (providerForApi(policy.hosts[0]!) !== provider) throw new Error(`The docs describe an API at ${policy.hosts[0]}, not ${provider.apiHost}`);
  // Repairs rewrite code, not the plan, so they cannot fix this. Stop before spending more.
  const untested = spec.endpoints.filter((e) => !provider.paths.includes(e.path));
  if (untested.length) throw new Error(`The plan uses ${untested.map((e) => `GET ${e.path}${e.planRequirement ? ` (${e.planRequirement})` : ''}`).join(', ')}, which the test server does not have, so the code could not be verified. An engineer needs to look at it.`);

  log('Writing the integration', 'code');
  const { attempts, current } = await prove(llm, spec, policy, provider, out, await generate(llm, spec), log);
  const last = attempts.at(-1)!;
  const report: Report = {
    docsUrl, status: last.passed ? 'passed' : 'needs-engineer', app: provider.app, summary: current.summary, policy,
    scopes: [...new Set(spec.endpoints.flatMap((e) => e.scopes))], rejectedClaims: rejected, attempts, calls: llm.stats,
    codeHash: last.issues.length ? '' : hashDir(last.dir),
  };
  save('report.json', report);
  return report;
}

/** Tests the code, and sends real failures back to the AI until it passes or runs out of repairs. */
export async function prove(llm: Llm, spec: Spec, policy: Policy, provider: Provider, out: string, current: Generated, log: Log): Promise<{ attempts: Attempt[]; current: Generated }> {
  const attempts: Attempt[] = [];
  for (;;) {
    const attempt = await check(current.files, path.join(out, `attempt-${attempts.length + 1}`), policy, provider);
    attempts.push(attempt);
    const failed = attempt.tests.filter((t) => !t.pass);
    log(`Attempt ${attempts.length}: ${attempt.issues.length ? `blocked by code scan (${attempt.issues.length})` : `${attempt.tests.length - failed.length}/${attempt.tests.length} checks passed`}`, 'checks');
    for (const f of failed) log(`   x ${f.title}: ${f.problems[0]}`, 'checks');
    if (attempt.passed || attempts.length > MAX_REPAIRS) return { attempts, current };
    log(`Repairing, round ${attempts.length} of ${MAX_REPAIRS}`, 'code');
    current = await repair(llm, spec, current.files, attempt.issues, failed, attempts.length);
  }
}

async function check(files: GeneratedFile[], dir: string, policy: Policy, provider: Provider): Promise<Attempt> {
  const issues = scan(files);
  if (issues.length) return { dir, issues, tests: [], passed: false };
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(path.join(dir, f.path), f.content);
  let tests = await runHarness(dir, policy, randomInt(2 ** 31), provider);
  // A second, unseen data set: a pass must not depend on values shown in repair feedback.
  if (tests.every((t) => t.pass)) tests = await runHarness(dir, policy, randomInt(2 ** 31), provider);
  return { dir, issues, tests, passed: tests.every((t) => t.pass) };
}

export function loadPassed(out: string): { report: Report; spec: Spec; dir: string } {
  const read = (f: string) => JSON.parse(readFileSync(path.join(out, f), 'utf8'));
  const report: Report = read('report.json');
  const spec: Spec = read('spec.json');
  const dir = path.join(out, `attempt-${report.attempts.length}`);
  if (report.status !== 'passed') throw new Error('This integration has not passed its checks');
  if (hashDir(dir) !== report.codeHash) throw new Error('The code changed after it was tested. Build it again.');
  if (checkEvidence(spec, read('pages.json')).length) throw new Error('The spec no longer matches its sources');
  return { report, spec, dir };
}
