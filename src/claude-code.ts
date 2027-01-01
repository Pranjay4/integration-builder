import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { MODEL, type CallStats, type Llm } from './llm.ts';

/**
 * Uses the Claude Code login on this machine, so runs count toward the plan's limits.
 * Only these variables are passed on: an API key in the environment would take over and be billed.
 */
const PASS = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'TERM'];

export function claudeCode(bin = 'claude', model = MODEL): Llm {
  const stats: CallStats[] = [];
  const env = Object.fromEntries(PASS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  env.PATH = `${env.PATH ?? ''}:${path.join(os.homedir(), '.local/bin')}`;
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'claude-')); // empty: no project instructions leak in
  return {
    stats,
    async ask(step, system, prompt, schema) {
      const started = Date.now();
      const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema, { target: 'draft-7' }); // Claude Code rejects the $schema tag
      const raw = await run(bin, ['-p', '--output-format', 'json', '--model', model, '--effort', 'high', '--tools', '', '--strict-mcp-config',
        '--disable-slash-commands', '--system-prompt', system, '--json-schema', JSON.stringify(jsonSchema)], prompt, cwd, env);
      let reply: any;
      try { reply = JSON.parse(raw); } catch { throw new Error(`Claude Code gave an unreadable reply for "${step}": ${raw.slice(0, 300)}`); }
      if (reply.is_error || !reply.structured_output) throw new Error(`Claude Code gave no usable output for "${step}": ${reply.result ?? reply.subtype ?? 'unknown'}`);
      const u = reply.usage ?? {};
      stats.push({
        step, model: Object.keys(reply.modelUsage ?? {}).join(' + ') || model, // what really answered
        outputTokens: u.output_tokens ?? 0, usd: reply.total_cost_usd ?? null, seconds: (Date.now() - started) / 1000,
        inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      });
      return schema.parse(reply.structured_output);
    },
  };
}

function run(bin: string, args: string[], input: string, cwd: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, env });
    // Not spawn's own timeout: Node leaves that timer running when the program is missing.
    const timer = setTimeout(() => p.kill(), 20 * 60_000);
    p.on('error', () => clearTimeout(timer));
    p.on('close', () => clearTimeout(timer));
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.stdin.on('error', () => {}); // the exit code below explains an early exit
    p.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'ENOENT' ? new Error('Claude Code is not installed. See README.md.') : e));
    p.on('close', (code) => (out.trim() ? resolve(out) : reject(new Error(`Claude Code exited with ${code}: ${err.slice(0, 500)}`))));
    p.stdin.end(input);
  });
}
