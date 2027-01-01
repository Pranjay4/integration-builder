import { z } from 'zod';
import { CONTRACT } from './contract.ts';
import type { TestResult } from './harness.ts';
import type { Llm } from './llm.ts';
import type { GeneratedFile } from './scan.ts';
import type { Spec } from './spec.ts';

const Output = z.object({
  summary: z.string().describe('For a non-technical admin: what it reads, what it computes, what it cannot see. At most 120 words.'),
  files: z.array(z.object({ path: z.string(), content: z.string() })),
});
export type Generated = z.infer<typeof Output>;

const SYSTEM = `You write small, clear, production-quality API integrations. Follow the contract exactly.\n\n${CONTRACT}`;

const task = (spec: Spec) => `Write the integration for ${spec.appName} from this verified spec. Use only the endpoints and parameters in it.
Split it into: index.ts, client.ts (requests and retries), auth.ts, pagination.ts, users.ts, usage.ts, errors.ts, logger.ts, types.ts.

${JSON.stringify(spec, null, 2)}`;

export const generate = (llm: Llm, spec: Spec) => llm.ask('generate code', SYSTEM, task(spec), Output);

export function repair(llm: Llm, spec: Spec, files: GeneratedFile[], issues: string[], failures: TestResult[], attempt: number): Promise<Generated> {
  const report = failures.map((f) => `### ${f.title}\n- ${f.problems.join('\n- ')}\nLast requests:\n${f.trace.join('\n') || '(none)'}`).join('\n\n');
  return llm.ask(`repair ${attempt}`, SYSTEM, `${task(spec)}

Your current code:
${files.map((f) => `--- ${f.path}\n${f.content}`).join('\n')}

It failed these checks:
${issues.map((i) => `- ${i}`).join('\n')}

${report}

Fix the underlying causes in general terms. Test data changes on every run, so never special-case values seen above. Return every file in full.`, Output);
}
