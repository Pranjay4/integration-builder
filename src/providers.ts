import type { Window } from './contract.ts';
import type { Page } from './docs.ts';
import type { Faults, MockProvider } from './mock/base.ts';
import { CALENDLY_WINDOW, MockCalendly } from './mock/calendly.ts';
import { MockPagerDuty, PAGERDUTY_WINDOW } from './mock/pagerduty.ts';

/** An app this prototype can test. Adding one means writing its fake server; the pipeline stays the same. */
export interface Provider {
  app: string; docsUrl: string; apiHost: string;
  mock: new (seed: number, faults?: Faults) => MockProvider;
  window: Window; usagePath: string;
  /** What one unit of usage is called on screen. */
  activity: string;
  /** The endpoints the fake server has. Code that uses others could not be tested. */
  paths: string[];
  /** Choices the docs leave open, made by a person and given to the AI. */
  decisions: string[];
  /** Classic paging stops here, so a busy account needs its period split. */
  recordCeiling?: number;
  tokenIsJwt: boolean;
  /** A breaking API change we made up, to rehearse what happens after go-live. */
  change?: { title: string; faults: Faults; edit(page: Page): Page };
}

export const PROVIDERS: Provider[] = [
  { app: 'Calendly', docsUrl: 'https://developer.calendly.com/api-docs/4b402d5ab3edd-calendly-developer', apiHost: 'api.calendly.com',
    mock: MockCalendly, window: CALENDLY_WINDOW, usagePath: '/scheduled_events', activity: 'meetings', tokenIsJwt: true,
    paths: ['/users/me', '/organization_memberships', '/scheduled_events'], decisions: [] },
  { app: 'PagerDuty', docsUrl: 'https://docs.pagerduty.com/developer/rest-api-overview', apiHost: 'api.pagerduty.com',
    mock: MockPagerDuty, window: PAGERDUTY_WINDOW, usagePath: '/log_entries', activity: 'incident actions', recordCeiling: 10_000, tokenIsJwt: false,
    paths: ['/users', '/log_entries'],
    decisions: ['The customer connects with a general access REST API key, not an OAuth token.',
      'Usage means actions a person took on incidents: count each incident log entry whose agent is that user. Being notified or assigned is not usage.'],
    change: { title: 'Log entries now list everyone who acted', faults: { actorsList: true }, edit: (p) => (p.url.endsWith('/list-log-entries.md') ? { ...p, text: actorsDocs(p.text) } : p) } },
];

/** The docs page as it would read after the simulated change: `agent` (one) becomes `actors` (a list). */
function actorsDocs(text: string): string {
  return text
    .replace('List all of the incident log entries across the entire account.', 'List all of the incident log entries across the entire account.\n\n**Breaking change:** `agent` has been removed. Use `actors`, a list of everyone who took the action together.')
    .replaceAll('log_entries[].agent.', 'log_entries[].actors[].')
    .replaceAll('`log_entries[].agent` | object |', '`log_entries[].actors` | array of object |')
    .replaceAll('`log_entries[].agent` above', '`log_entries[].actors` above')
    .replace(/"agent": (\{[^}]*\})/g, '"actors": [$1]');
}

/** The same app after its API changed. */
export function afterChange(p: Provider): Provider {
  const change = p.change;
  if (!change) throw new Error(`There is no rehearsed API change for ${p.app}`);
  const Base = p.mock as any, simulated = change.faults;
  return { ...p, mock: class extends Base { constructor(seed: number, faults: Faults = {}) { super(seed, { ...faults, ...simulated }); } } as any };
}

const names = PROVIDERS.map((p) => p.app).join(' and ');
export function providerForDocs(url: string): Provider {
  const host = new URL(url).hostname, found = PROVIDERS.find((p) => new URL(p.docsUrl).hostname === host);
  if (!found) throw new Error(`No test provider for ${host} yet, so the code could not be verified. This prototype can test ${names}.`);
  return found;
}
export function providerForApi(host: string): Provider {
  const found = PROVIDERS.find((p) => p.apiHost === host);
  if (!found) throw new Error(`No test provider for ${host} yet, so the code could not be verified`);
  return found;
}
