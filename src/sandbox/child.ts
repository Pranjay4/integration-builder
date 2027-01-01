/** Runs inside the locked-down process. It has no network, no environment and no real token. */
import type { Ctx, HttpResponse, Integration } from '../contract.ts';

const send = process.send!.bind(process);
process.send = undefined;
const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
let nextId = 0;
let clock = 0;

function call<T>(op: string, arg?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ t: 'call', id, op, arg });
  });
}

const ctx: Ctx = {
  request: (req) => call<HttpResponse>('request', req),
  auth: { getAccessToken: () => call('getToken'), refreshAccessToken: () => call('refreshToken') },
  log: (entry) => void send({ t: 'log', entry }),
  sleep: (ms) => call('sleep', ms),
  now: () => clock,
};

process.on('message', async (m: any) => {
  if (m.t === 'reply') {
    clock = m.now;
    const p = pending.get(m.id)!;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error)) : p.resolve(m.value);
    return;
  }
  clock = m.now;
  try {
    const mod = await import(m.entry);
    const integration: Integration = mod.createIntegration(ctx);
    const value = m.op === 'users' ? await integration.listUsers() : await integration.listUsage(m.window);
    send({ t: 'done', value });
  } catch (e: any) {
    send({ t: 'done', error: { name: String(e?.name), message: String(e?.message ?? e), code: e?.code ?? null } });
  }
});
send({ t: 'ready' });
