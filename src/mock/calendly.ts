/**
 * A fake Calendly, written by hand from the docs, not by the model. If the model wrote
 * both the integration and its test server, a misreading would pass its own test.
 * It is deliberately strict: undocumented paths and parameters are rejected.
 */
import type { HttpResponse, UsageRecord, User, Window } from '../contract.ts';
import { MockProvider, type Faults } from './base.ts';

const API = 'https://api.calendly.com';
export const CALENDLY_WINDOW: Window = { since: '2026-09-01T00:00:00.000000Z', until: '2026-12-01T00:00:00.000000Z' };

export class MockCalendly extends MockProvider {
  protected resetSeconds = 47;
  private org: string;
  private members: any[] = [];
  private events: any[] = [];

  constructor(seed: number, faults: Faults = {}) {
    super(seed, faults);
    this.org = `${API}/organizations/${this.id()}`;
    const memberCount = faults.emptyOrg ? 0 : 205 + Math.floor(this.rand() * 40);
    for (let i = 0; i < memberCount; i++) this.members.push(this.member(i));
    if (faults.badUser) this.members[3].user.email = null;
    const former = [this.member(9001).user, this.member(9002).user];
    // The last ten members never host anything: the unused seats CloudEagle wants to find.
    const hosts = [...this.members.slice(0, -10).map((m) => m.user), ...former];
    const eventCount = faults.emptyOrg ? 0 : 320 + Math.floor(this.rand() * 60);
    for (let i = 0; i < eventCount; i++) {
      const start = Date.parse('2026-07-01T00:00:00Z') + Math.floor(this.rand() * 200 * 86_400) * 1000 + 1;
      const a = hosts[Math.floor(this.rand() * hosts.length)]!;
      const b = hosts[Math.floor(this.rand() * hosts.length)]!;
      this.events.push(this.event(start, this.rand() < 0.2 && a !== b ? [a, b] : [a], this.rand() < 0.15));
    }
  }

  // --- expected answers, computed from the raw data ---
  expectedUsers(): User[] {
    return this.members.filter((m) => m.user.email).map((m) => ({ externalId: m.user.uri, email: m.user.email, name: m.user.name, role: m.role }));
  }
  expectedUsage(w: Window): UsageRecord[] {
    return this.expectedUsers().map((u) => {
      const starts = this.events
        .filter((e) => e.status === 'active' && e.start_time > w.since && e.start_time < w.until && e.event_memberships.some((m: any) => m.user === u.externalId))
        .map((e) => e.start_time as string).sort();
      return { userExternalId: u.externalId, activityCount: starts.length, lastActivityAt: starts.at(-1) ?? null };
    });
  }

  protected authorization() { return `Bearer ${this.token}`; }
  protected failure(status: 401 | 429 | 500, reset?: number) {
    if (status === 401) return this.error(401, 'Unauthenticated', 'The access token is invalid');
    if (status === 500) return this.error(500, 'Internal Server Error', 'The server encountered an unexpected condition that prevented it from fulfilling the request.');
    return this.json({ title: 'Too Many Requests', message: 'Rate limit exceeded' }, 429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) });
  }

  protected route(url: URL): HttpResponse {
    const q = url.searchParams;
    if (url.pathname === '/users/me') {
      const me = this.members[0]?.user ?? this.member(0).user;
      return this.json({ resource: { ...me, current_organization: this.org, resource_type: 'User' } });
    }
    if (url.pathname === '/organization_memberships') {
      const bad = this.invalid(q, ['page_token', 'count', 'email', 'organization', 'user', 'role']);
      if (bad) return bad;
      if (!q.get('organization') && !q.get('user')) return this.error(400, 'Invalid Argument', 'The supplied parameters are invalid.');
      if (q.get('organization') && q.get('organization') !== this.org) return this.error(403, 'Permission Denied', 'Caller not authorized to perform this action');
      return this.page(url, this.members.filter((m) => (!q.get('user') || m.user.uri === q.get('user')) && (!q.get('role') || m.role === q.get('role')) && (!q.get('email') || m.user.email === q.get('email'))));
    }
    if (url.pathname === '/scheduled_events') {
      if (this.faults.forbidUsage) return this.error(403, 'Insufficient scope', "This operation requires the scopes listed in the 'required_scopes' array.", { required_scopes: ['scheduled_events:read'] });
      const bad = this.invalid(q, ['user', 'organization', 'invitee_email', 'status', 'sort', 'min_start_time', 'max_start_time', 'page_token', 'count', 'group']);
      if (bad) return bad;
      if (q.get('status') && !['active', 'canceled'].includes(q.get('status')!)) return this.error(400, 'Invalid Argument', 'The supplied parameters are invalid.');
      if (q.get('organization') !== this.org) return this.error(q.get('organization') || q.get('user') ? 403 : 400, 'Permission Denied', 'You do not have permission');
      const min = Date.parse(q.get('min_start_time') ?? '1970-01-01'), max = Date.parse(q.get('max_start_time') ?? '2100-01-01');
      if (Number.isNaN(min) || Number.isNaN(max)) return this.error(400, 'Invalid Argument', 'The supplied parameters are invalid.');
      return this.page(url, this.events.filter((e) => (!q.get('status') || e.status === q.get('status'))
        && Date.parse(e.start_time) > min && Date.parse(e.start_time) < max
        && (!q.get('user') || e.event_memberships.some((m: any) => m.user === q.get('user')))));
    }
    return this.error(404, 'Resource Not Found', 'The server could not find the requested resource.');
  }

  private page(url: URL, rows: any[]): HttpResponse {
    const count = Number(url.searchParams.get('count') ?? 20);
    const cursor = url.searchParams.get('page_token');
    const offset = cursor ? Number(Buffer.from(cursor, 'base64url').toString().replace('o:', '')) : 0;
    if (!Number.isInteger(offset)) return this.error(400, 'Invalid Argument', 'The supplied parameters are invalid.');
    const collection = rows.slice(offset, offset + count);
    let next = offset + count < rows.length ? Buffer.from(`o:${offset + count}`).toString('base64url') : null;
    if (this.faults.repeatPage) next = Buffer.from('o:1').toString('base64url');
    const nextUrl = new URL(url);
    if (next) nextUrl.searchParams.set('page_token', next);
    return this.json({ collection, pagination: { count: collection.length, next_page: next ? nextUrl.href : null, previous_page: null, next_page_token: next, previous_page_token: null } });
  }
  private invalid(q: URLSearchParams, allowed: string[]) {
    const unknown = [...q.keys()].find((k) => !allowed.includes(k));
    const count = Number(q.get('count') ?? 20);
    if (!unknown && Number.isInteger(count) && count >= 1 && count <= 100) return null;
    return this.error(400, 'Invalid Argument', 'The supplied parameters are invalid.', { details: [{ parameter: unknown ?? 'count', message: unknown ? 'is not documented' : 'must be between 1 and 100' }] });
  }
  private json(body: unknown, status = 200, extra: Record<string, string> = {}): HttpResponse {
    return { status, headers: { 'content-type': 'application/json', 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '400', 'x-ratelimit-reset': '60', ...extra }, body: JSON.stringify(body) };
  }
  private error(status: number, title: string, message: string, extra = {}) { return this.json({ title, message, ...extra }, status); }
  private member(i: number) {
    const t = '2025-02-03T04:05:06.000000Z';
    return { uri: `${API}/organization_memberships/${this.id()}`, role: i === 0 ? 'owner' : i < 4 ? 'admin' : 'user', organization: this.org, created_at: t, updated_at: t,
      user: { uri: `${API}/users/${this.id()}`, name: `Test Person ${i}`, slug: `person-${i}`, email: `person${i}@example.com`, scheduling_url: `https://calendly.com/person-${i}`, timezone: 'Etc/UTC', avatar_url: null, locale: 'en', created_at: t, updated_at: t } };
  }
  private event(start: number, hosts: any[], canceled: boolean) {
    const iso = (ms: number) => new Date(ms).toISOString().replace('Z', '000Z');
    return { uri: `${API}/scheduled_events/${this.id()}`, name: 'Intro call', status: canceled ? 'canceled' : 'active', start_time: iso(start), end_time: iso(start + 1_800_000), event_type: `${API}/event_types/${this.id()}`,
      location: { type: 'custom', location: null }, invitees_counter: { total: 1, active: canceled ? 0 : 1, limit: 1 }, created_at: iso(start - 86_400_000), updated_at: iso(start - 86_400_000),
      event_memberships: hosts.map((h) => ({ user: h.uri, user_email: h.email, user_name: h.name })), event_guests: [], calendar_event: null };
  }
}
