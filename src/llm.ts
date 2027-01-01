import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

/** USD per million tokens: input, output. */
const PRICES: Record<string, [number, number]> = { 'claude-opus-5-6': [4, 20], 'claude-sonnet-5-6': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
export const MODEL = process.env.MODEL ?? 'claude-opus-5-6';

export interface CallStats { step: string; model: string; inputTokens: number; outputTokens: number; usd: number | null; seconds: number }
export interface Llm { ask<T>(step: string, system: string, prompt: string, schema: z.ZodType<T>): Promise<T>; stats: CallStats[] }

export function claude(): Llm {
  const client = new Anthropic();
  const stats: CallStats[] = [];
  return {
    stats,
    async ask(step, system, prompt, schema) {
      const started = Date.now();
      const message = await client.beta.messages.stream({
        model: MODEL,
        max_tokens: 64_000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'high', format: betaZodOutputFormat(schema) },
        system,
        messages: [{ role: 'user', content: prompt }],
      }).finalMessage();
      const u = message.usage;
      const inputTokens = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      const price = PRICES[message.model];
      stats.push({ step, model: message.model, inputTokens, outputTokens: u.output_tokens, usd: price ? (inputTokens * price[0] + u.output_tokens * price[1]) / 1e6 : null, seconds: (Date.now() - started) / 1000 });
      if (message.stop_reason !== 'end_turn') throw new Error(`Model gave no usable output for "${step}": ${message.stop_reason}`);
      return schema.parse(message.parsed_output);
    },
  };
}
