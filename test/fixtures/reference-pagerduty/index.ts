// Hand-written known-good integration. Used only to test the harness; the pipeline never sees it.
type Ctx = any;

const API = 'https://api.pagerduty.com', CEILING = 10_000, LIMIT = 100;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
class TooMany extends Error {}

export function createIntegration(ctx: Ctx) {
  async function get(url: string): Promise<any> {
    let refreshed = false;
    let token = await ctx.auth.getAccessToken();
    for (let attempt = 1; ; ) {
      const res = await ctx.request({ method: 'GET', url, headers: { authorization: `Token token=${token}`, accept: 'application/vnd.pagerduty+json;version=2' } });
      ctx.log({ level: 'info', event: 'request', path: new URL(url).pathname, status: res.status });
      if (res.status === 200) {
        try { return JSON.parse(res.body); } catch { throw fail('BAD_RESPONSE', 'Response was not JSON'); }
      }
      if (res.status === 401) {
        if (refreshed) throw fail('AUTH', 'Token rejected after refresh');
        refreshed = true;
        token = await ctx.auth.refreshAccessToken();
        continue;
      }
      if (res.status === 403) throw fail('PERMISSION', 'Missing permission');
      const limited = res.status === 429;
      if (!limited && res.status < 500) throw fail('BAD_RESPONSE', `Unexpected status ${res.status}`);
      if (attempt >= 5) throw fail(limited ? 'RATE_LIMIT' : 'UPSTREAM', `Gave up with status ${res.status}`);
      const wait = limited ? Number(res.headers['ratelimit-reset'] ?? 60) * 1000 : 500 * 2 ** attempt;
      ctx.log({ level: 'warn', event: 'retry', status: res.status, wait });
      await ctx.sleep(wait);
      attempt++;
    }
  }
  async function all(key: string, params: Record<string, string>): Promise<any[]> {
    const rows: any[] = [];
    let previous = '';
    for (let offset = 0; ; offset += LIMIT) {
      if (offset + LIMIT > CEILING) throw new TooMany();
      const page = await get(`${API}/${key}?${new URLSearchParams({ ...params, limit: String(LIMIT), offset: String(offset) })}`);
      if (!Array.isArray(page?.[key]) || typeof page.more !== 'boolean') throw fail('BAD_RESPONSE', 'Unexpected page shape');
      const ids = JSON.stringify(page[key].map((r: any) => r?.id));
      if (page.more && (ids === previous || ids === '[]')) throw fail('BAD_RESPONSE', 'Page repeated');
      previous = ids;
      rows.push(...page[key]);
      if (!page.more) return rows;
    }
  }
  async function entries(since: number, until: number): Promise<any[]> {
    try { return await all('log_entries', { since: new Date(since).toISOString(), until: new Date(until).toISOString(), time_zone: 'UTC' }); }
    catch (e) {
      if (!(e instanceof TooMany)) throw e;
      const middle = Math.floor((since + until) / 120_000) * 60_000;
      return [...await entries(since, middle), ...await entries(middle, until)];
    }
  }
  async function listUsers() {
    const out = [];
    for (const u of await all('users', {})) {
      if (!u?.id || !u.email) { ctx.log({ level: 'warn', event: 'skipped_record' }); continue; }
      out.push({ externalId: u.id, email: u.email, name: u.name ?? null, role: u.role ?? null });
    }
    return out;
  }
  return {
    listUsers,
    async listUsage({ since, until }: { since: string; until: string }) {
      const usage = new Map((await listUsers()).map((u) => [u.externalId, { userExternalId: u.externalId, activityCount: 0, lastActivityAt: null as string | null }]));
      const seen = new Set<string>();
      for (const e of await entries(Date.parse(since), Date.parse(until))) {
        const u = e.agent?.type === 'user_reference' ? usage.get(e.agent.id) : undefined;
        if (!u || seen.has(e.id)) continue;
        seen.add(e.id);
        u.activityCount++;
        if (!u.lastActivityAt || Date.parse(e.created_at) > Date.parse(u.lastActivityAt)) u.lastActivityAt = e.created_at;
      }
      return [...usage.values()];
    },
  };
}
