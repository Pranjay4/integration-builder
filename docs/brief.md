# AI integration builder: one-page brief

**Idea.** The AI writes the integration, but it has to prove it works before it touches production.

**User.** An IT or procurement admin at a CloudEagle customer. They know which apps they pay for. They should not have to read code.

**Job.** "Connect an app CloudEagle doesn't support yet, so I can see who has a seat and who uses it."

## Flow
1. Paste a link to the API docs.
2. Review what the AI found. Every fact links to a quote in the docs.
3. The code is written, scanned, tested in a sandbox and repaired automatically.
4. Review the permissions and a preview of real data, then approve.
5. Go live. The prototype can notice an API change, pause and repair the code, as a rehearsal on the fake server. *(Scheduled syncs, alerts and rollback are design only.)*

If the code still fails after three repairs, it goes to an engineer with the full test report. It never ships.

## What the Calendly docs settled

| Question | Finding | Consequence |
|---|---|---|
| Users | [`GET /organization_memberships`](https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-memberships) returns name, email and role | Covers seats directly |
| Usage | No "last active" field is documented on users. The [activity log](https://developer.calendly.com/api-docs/calendly-api/activity-log/list-activity-log-entries) needs an Enterprise plan | Derive usage from [scheduled events](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-scheduled-events): meetings hosted per user and the latest one |
| Access | Listing a whole organization's events needs an admin or owner | Check the role when connecting |
| Rate limits | [500 requests a minute per user on paid plans, 50 on free](https://developer.calendly.com/api-docs/overview/rate-limits). The wait time is in `X-RateLimit-Reset` | Code that only knows `Retry-After` gets this wrong, so we test for it |
| Tokens | [Refresh tokens work once](https://developer.calendly.com/docs/authentication/refresh-token-rotation-guide) | The platform stores tokens, not the generated code |
| Sandbox | ["Sandbox" is a setting on an OAuth app](https://developer.calendly.com/docs/authentication/creating-an-oauth-app). The docs we read describe no separate test data | "Sandbox first, then prod" cannot rely on the vendor. We bring our own |

## Key decisions
- **One fixed output format** for every app, so each integration can be tested the same way.
- **Mock servers written by hand, for Calendly and PagerDuty.** They are made separately from each build. If one build wrote both the code and its test, a misreading would pass.
- **The code never sees a real token.** It gets a stand-in, swapped for the real one outside the sandbox, only on approved read-only requests.

## Assumptions to confirm
- "Usage" means enough activity to spot unused seats, not every click.
- A person who only books meetings with others, and never hosts, will look inactive.
- Read-only is enough for version one.

## Known limits
- Only Calendly and PagerDuty have test providers. Adding an app means writing one, and that is the main cost of scaling this.
- Docs must publish an `llms.txt` index. HTML-only docs are not supported yet.
- The sandbox is Node's permission model. It suits a prototype; production should use isolated containers or microVMs.
