# Integration builder

Point it at a SaaS app's API docs. It writes a read-only integration for users and usage, tests it in a sandbox, and repairs its own mistakes. 

**[Try the live demo](https://integration-builder-kohl.vercel.app)**, read the [two-page write-up](docs/writeup.pdf) or watch the [video](video/demo.mp4). [docs/brief.md](docs/brief.md) has the original thinking.

## Run it
Needs Node 26 or later.

```bash
npm install
npm test                 # no AI account needed
claude auth login        # Claude Code with your Claude plan, install: https://code.claude.com/docs/en/setup
npm start                # web app at http://localhost:4317
```

Or from the command line:

```bash
node src/cli.ts build https://developer.calendly.com/api-docs/4b402d5ab3edd-calendly-developer
node src/cli.ts live runs/<folder>             # shows what it would read
node src/cli.ts live runs/<folder> --approve   # real data, needs APP_TOKEN
```

Builds use your Claude Code login and count toward your plan's limits. API keys in your environment are ignored unless you pass `--paid-api`, which is billed. `MODEL` picks the model (default `claude-opus-5-6`).

## How it works
| Step | File | AI? |
|---|---|---|
| Find and read the relevant docs | `src/docs.ts`, `src/spec.ts` | picks pages |
| Extract a spec, check every quote exists in the docs | `src/spec.ts` | extracts; plain code checks |
| Write the code | `src/generate.ts` | yes |
| Scan, then run 12 checks against a fake Calendly | `src/scan.ts`, `src/harness.ts` | no |
| Send failures back, up to 3 times | `src/pipeline.ts` | repairs |
| Show unused seats and their cost | `web/app.js` | no |
| Notice an API change, pause, repair it, ask for approval | `src/monitor.ts` | repairs |
| Preview real data, then approve | `src/preview.ts`, `src/sandbox/`, `src/server.ts` | no |

`test/harness.test.ts` and `test/pagerduty.test.ts` test the tester: a correct integration must pass, and 23 planted mistakes (`test/mistakes.ts`) must each be caught.

The API change is a rehearsal: `src/providers.ts` changes the fake PagerDuty and its docs page. Nothing runs on a schedule yet.

## Apps and models
It can test two apps, Calendly and PagerDuty. To add another, write its fake server in `src/mock/` and list it in `src/providers.ts`.
The pipeline stays the same. [docs/model-comparison.md](docs/model-comparison.md) compares three Claude models on both apps.

## Figma
In the Figma desktop app, open a new design file, choose Plugins > Development > Import plugin from manifest, and pick `design/figma-plugin/manifest.json`. Run it to add all 17 screens with a clickable prototype. `design/svg/` has the same screens as SVG files for Figma in the browser. Screens marked "Concept" are not built.

To refresh them after changing the app: `node design/refresh.ts`, then `node design/dry-run.ts`. They use the recorded builds in `runs/`.

## Demo, write-up and video
```bash
node demo/build.ts      # static demo in demo/site, replays recorded builds
node docs/pdf.ts        # docs/writeup.html to PDF
node video/record.ts    # records the walkthrough, needs macOS, ffmpeg and Playwright's Chromium
```
