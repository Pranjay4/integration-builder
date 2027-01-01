/**
 * A fake PagerDuty, written by hand from docs.pagerduty.com. Differs from Calendly on purpose:
 * its own sign-in format, a required version header, offset paging and a 10,000-record ceiling.
 * Where the docs state a rule but not the reply to breaking it, this server answers 400.
 */
import type { HttpResponse, UsageRecord, User, Window } from '../contract.ts';
import { MockProvider, type Faults } from './base.ts';

const API = 'https://api.pagerduty.com';
export const PAGERDUTY_WINDOW: Window = { since: '2026-09-01T00:00:00Z', until: '2026-12-01T00:00:00Z' };
const ROLES = ['user', 'limited_user', 'observer', 'read_only_user', 'restricted_access'];

export class MockPagerDuty extends MockProvider {
  protected resetSeconds = 37;
  private users: any[] = [];
  private entries: { ms: number; row: any; also?: any }[] = []; // also: a second person, only after the simulated change

  constructor(seed: number, faults: Faults = {}) {
    super(seed, faults);
    const count = faults.emptyOrg ? 0 : 205 + Math.floor(this.rand() * 40);
    for (let i = 0; i < count; i++) this.users.push(this.user(i));
    if (faults.badUser) this.users[3].email = null;
    // The last ten people are only ever paged or assigned. They never act, so their usage is zero.
    const active = [...this.users.slice(0, -10), this.user(9001), this.user(9002)];
    const total = faults.emptyOrg ? 0 : faults.busyAccount ? 21_500 + Math.floor(this.rand() * 500) : 420 + Math.floor(this.rand() * 80);
    for (let i = 0; i < total; i++) {
      const minute = Date.parse('2026-07-01T00:00:00Z') + Math.floor(this.rand() * 170 * 1440) * 60_000;
      const ms = minute + (7 + Math.floor(this.rand() * 46)) * 1000; // never on a round minute, so splitting a period is unambiguous
      this.entries.push({ ms, row: this.entry(this.rand(), active) });
    }
    this.entries.sort((a, b) => b.ms - a.ms);
    if (faults.actorsList) for (const e of this.entries) {
      const other = this.pick(active.length ? active : [null]);
      if (e.row.agent.type === 'user_reference' && this.rand() < 0.1 && other.id !== e.row.agent.id) e.also = { ...e.row.agent, id: other.id, summary: other.summary };
    }
  }

  expectedUsers(): User[] {
    return this.users.filter((u) => u.email).map((u) => ({ externalId: u.id, email: u.email, name: u.name, role: u.role }));
  }
  expectedUsage(w: Window): UsageRecord[] {
    const since = Date.parse(w.since), until = Date.parse(w.until);
    return this.expectedUsers().map((u) => {
      const times = this.entries.filter((e) => e.row.agent.type === 'user_reference' && [e.row.agent.id, e.also?.id].includes(u.externalId) && e.ms >= since && e.ms < until).map((e) => e.ms);
      return { userExternalId: u.externalId, activityCount: times.length, lastActivityAt: times.length ? new Date(Math.max(...times)).toISOString() : null };
    });
  }

  protected authorization() { return `Token token=${this.token}`; }
  protected failure(status: 401 | 429 | 500, reset?: number) {
    if (status === 401) return this.error(401, 'Authentication failed', 2006);
    if (status === 500) return this.error(500, 'An internal error has occurred. PagerDuty team has been notified.', 2000);
    return this.json({ error: { message: 'Rate Limit Exceeded', code: 2020 } }, 429, { 'ratelimit-remaining': '0', 'ratelimit-reset': String(reset) });
  }

  protected route(url: URL, headers: Record<string, string>): HttpResponse {
    const q = url.searchParams;
    if (headers.accept?.replace(/\s/g, '') !== 'application/vnd.pagerduty+json;version=2') return this.error(400, 'Invalid Input Provided', 2001, ['Accept header must be application/vnd.pagerduty+json;version=2']);
    if (url.pathname === '/users') {
      return this.page(q, ['query', 'team_ids[]', 'include[]'], 'users', () => this.users.filter((u) => u.name.includes(q.get('query') ?? '')));
    }
    if (url.pathname === '/log_entries') {
      if (this.faults.forbidUsage) return this.error(403, 'Access Denied', 2010);
      const since = Date.parse(q.get('since') ?? '1970-01-01'), until = Date.parse(q.get('until') ?? '2100-01-01');
      if (Number.isNaN(since) || Number.isNaN(until)) return this.error(400, "Invalid time values in 'since' and/or 'until' parameters", 2004);
      if (since > until) return this.error(400, 'Invalid Query Date Range', 2005);
      const utc = /^(Etc\/)?UTC$/.test(q.get('time_zone') ?? '');
      return this.page(q, ['time_zone', 'since', 'until', 'is_overview', 'include[]', 'team_ids[]'], 'log_entries', () =>
        this.entries.filter((e) => e.ms >= since && e.ms < until).map((e) => ({ ...this.shape(e), created_at: stamp(e.ms, utc) })));
    }
    return this.error(404, 'Not Found', 2100);
  }

  private shape({ row, also }: { row: any; also?: any }) {
    if (!this.faults.actorsList) return row;
    const { agent, ...rest } = row;
    return { ...rest, actors: also ? [agent, also] : [agent] };
  }

  private page(q: URLSearchParams, allowed: string[], key: string, find: () => any[]): HttpResponse {
    const unknown = [...q.keys()].find((k) => ![...allowed, 'limit', 'offset', 'total'].includes(k));
    if (unknown) return this.error(400, 'Invalid Input Provided', 2001, [`${unknown} is not a documented parameter`]);
    const limit = Number(q.get('limit') ?? 25), offset = Number(q.get('offset') ?? 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return this.error(400, 'Invalid Input Provided', 2001, ['limit cannot exceed 100']);
    if (!Number.isInteger(offset) || offset < 0 || offset + limit > 10_000) return this.error(400, 'Invalid Input Provided', 2001, ['The sum of offset and limit cannot exceed 10000']);
    const rows = find(), at = this.faults.repeatPage ? 0 : offset;
    return this.json({ [key]: rows.slice(at, at + limit), limit, offset: at, more: this.faults.repeatPage || at + limit < rows.length, total: q.get('total') === 'true' ? rows.length : null });
  }
  private json(body: unknown, status = 200, extra: Record<string, string> = {}): HttpResponse {
    return { status, headers: { 'content-type': 'application/json', 'ratelimit-limit': '960', 'ratelimit-remaining': '900', 'ratelimit-reset': '60', ...extra }, body: JSON.stringify(body) };
  }
  private error(status: number, message: string, code: number, errors: string[] = []) { return this.json({ error: { message, code, errors } }, status); }

  private user(i: number) {
    const id = `P${this.id(6)}${i}`;
    return { id, type: 'user', summary: `Test Person ${i}`, self: `${API}/users/${id}`, html_url: `https://example.pagerduty.com/users/${id}`, name: `Test Person ${i}`, email: `person${i}@example.com`,
      time_zone: 'America/New_York', color: 'purple', role: i === 0 ? 'owner' : i < 4 ? 'admin' : this.pick(ROLES), description: null, invitation_sent: false, job_title: 'Engineer', teams: [], contact_methods: [], notification_rules: [] };
  }
  private entry(kind: number, active: any[]) {
    const ref = (type: string, id: string, summary: string) => ({ id, type: `${type}_reference`, summary, self: null, html_url: null });
    const person = (u: any) => ref('user', u.id, u.summary);
    const id = `R${this.id(20)}`, service = ref('service', `P${this.id(6)}`, 'Test service');
    const common = { id, summary: 'Incident activity', self: `${API}/log_entries/${id}`, html_url: null, service, incident: ref('incident', `Q${this.id(10)}`, 'Test incident'), teams: [], contexts: [] };
    const anyone = this.pick([...this.users, ...this.users.slice(-10)]);
    if (kind < 0.12) return { ...common, type: 'trigger_log_entry', agent: service, channel: { type: 'auto' } };
    if (kind < 0.27) return { ...common, type: 'notify_log_entry', agent: service, user: person(anyone), channel: { type: 'auto', notification: { type: 'push_notification', status: 'success', user: person(anyone) } } };
    if (kind < 0.35) return { ...common, type: 'assign_log_entry', agent: ref('integration', `P${this.id(6)}`, 'Test integration'), assignees: [person(anyone)], channel: { type: 'api' } };
    return { ...common, type: this.pick(['acknowledge_log_entry', 'resolve_log_entry', 'annotate_log_entry', 'snooze_log_entry']), agent: person(this.pick(active)), channel: { type: this.pick(['website', 'mobile']) } };
  }
}

/** Times come back in the account's time zone unless UTC is asked for. New York changes offset on 1 November. */
function stamp(ms: number, utc: boolean): string {
  if (utc) return new Date(ms).toISOString().replace('.000Z', 'Z');
  const hours = ms >= Date.parse('2026-11-01T06:00:00Z') ? 5 : 4;
  return new Date(ms - hours * 3_600_000).toISOString().replace('.000Z', `-0${hours}:00`);
}
