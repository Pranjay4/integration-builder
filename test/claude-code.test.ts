import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { claudeCode } from '../src/claude-code.ts';

/** A stand-in for the claude command. It does not prove the real one accepts our flags. */
function fake(body: string) {
  const bin = path.join(mkdtempSync(path.join(os.tmpdir(), 'fake-')), 'claude');
  writeFileSync(bin, `#!${process.execPath}\nconst input = require('fs').readFileSync(0, 'utf8');\n${body}`);
  chmodSync(bin, 0o755);
  return claudeCode(bin);
}

test('never passes API keys to Claude Code', async () => {
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.ANTHROPIC_BASE_URL = 'test';
  const llm = fake(`console.log(JSON.stringify({ structured_output: { keys: Object.keys(process.env), input } }));`);
  const r = await llm.ask('s', 'sys', 'hello', z.object({ keys: z.array(z.string()), input: z.string() }));
  assert.equal(r.input, 'hello');
  assert.deepEqual(r.keys.filter((k) => /ANTHROPIC|OPENAI|CLAUDE|KEY|TOKEN/.test(k)), []);
});

test('reports errors instead of using bad output', async () => {
  const s = z.object({ a: z.string() });
  await assert.rejects(fake(`console.log(JSON.stringify({ is_error: true, result: 'limit reached' }));`).ask('s', '', '', s), /limit reached/);
  await assert.rejects(fake(`console.log(JSON.stringify({ structured_output: { a: 1 } }));`).ask('s', '', '', s));
  await assert.rejects(claudeCode('/no/such/claude').ask('s', '', '', s), /not installed/);
});

test('records the model that answered, not the one that was asked for', async () => {
  const llm = fake(`console.log(JSON.stringify({ structured_output: { a: 'x' }, modelUsage: { 'other-model': {} } }));`);
  await llm.ask('s', '', '', z.object({ a: z.string() }));
  assert.equal(llm.stats[0]!.model, 'other-model');
});
