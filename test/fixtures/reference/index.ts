// Hand-written known-good integration. Used only to test the harness; the pipeline never sees it.
type Ctx = any;

const API = 'https://api.calendly.com';
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

export function createIntegration(ctx: Ctx) {
  async function get(url: string): Promise<any> {
    let refreshed = false;
    let token = await ctx.auth.getAccessToken();
    for (let attempt = 1; ; ) {
      const res = await ctx.request({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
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
      const wait = limited ? Number(res.headers['x-ratelimit-reset'] ?? 60) * 1000 : 500 * 2 ** attempt;
      ctx.log({ level: 'warn', event: 'retry', status: res.status, wait });
      await ctx.sleep(wait);
      attempt++;
    }
  }
  async function all(path: string, params: Record<string, string>): Promise<any[]> {
    const rows: any[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const q = new URLSearchParams({ ...params, count: '100', ...(cursor ? { page_token: cursor } : {}) });
      const page = await get(`${API}${path}?${q}`);
      if (!Array.isArray(page?.collection) || !page.pagination) throw fail('BAD_RESPONSE', 'Unexpected page shape');
      rows.push(...page.collection);
      cursor = page.pagination.next_page_token;
      if (cursor && seen.has(cursor)) throw fail('BAD_RESPONSE', 'Page cursor repeated');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  async function organization(): Promise<string> {
    const org = (await get(`${API}/users/me`))?.resource?.current_organization;
    if (!org) throw fail('BAD_RESPONSE', 'No organization');
    return org;
  }
  async function users(org: string) {
    const out = [];
    for (const m of await all('/organization_memberships', { organization: org })) {
      if (!m?.user?.uri || !m.user.email) { ctx.log({ level: 'warn', event: 'skipped_record' }); continue; }
      out.push({ externalId: m.user.uri, email: m.user.email, name: m.user.name ?? null, role: m.role ?? null });
    }
    return out;
  }
  return {
    listUsers: async () => users(await organization()),
    async listUsage({ since, until }: { since: string; until: string }) {
      const org = await organization();
      const usage = new Map((await users(org)).map((u) => [u.externalId, { userExternalId: u.externalId, activityCount: 0, lastActivityAt: null as string | null }]));
      for (const e of await all('/scheduled_events', { organization: org, status: 'active', min_start_time: since, max_start_time: until })) {
        for (const m of e.event_memberships) {
          const u = usage.get(m.user);
          if (!u) continue;
          u.activityCount++;
          if (!u.lastActivityAt || e.start_time > u.lastActivityAt) u.lastActivityAt = e.start_time;
        }
      }
      return [...usage.values()];
    },
  };
}
