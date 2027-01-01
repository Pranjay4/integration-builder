# Which AI model should build the integrations?

**Recommendation: Claude Opus 5.6.** It was the only model to pass every check on the first try in all four builds.
Sonnet 5.6 is a strong second at about half the price. This test is too small to prove Opus is better than Sonnet.

Each model built each app twice, from reading the docs to passing the checks. Twelve builds, 31 December 2026.

| Model | Builds that passed | Passed first try | Repairs used | Average cost per build | Typical time |
|---|---|---|---|---|---|
| Opus 5.6 | 4 of 4 | 4 of 4 | 0 | $1.05 | 3 min |
| Sonnet 5.6 | 4 of 4 | 3 of 4 | 1 | $0.56 | 3 min |
| Haiku 5.5 | 2 of 4 | 1 of 4 | 1 | $0.05 | 5 to 6 min when it finished |

Cost is what the API would charge. The builds ran on a Claude plan, so nothing was billed. Time is AI time only. It leaves
out the three first-round Calendly builds, because the computer went to sleep during them.

Every build that passed was then run on five more sets of made-up data. All ten passed all five.

## What went wrong, and what caught it

| Build | Problem | Result |
|---|---|---|
| Haiku, Calendly, both times | Did not choose the scheduled-events page, so it planned to use the activity log, which needs Calendly Enterprise | Stopped before any code was written |
| Haiku, PagerDuty, round 1 | Left out every user's role. 8 of 13 checks passed | Fixed in one repair |
| Sonnet, Calendly, round 2 | Reported a permission problem for an organization with no members. 11 of 12 checks passed. This is a rare case | Fixed in one repair |

## Why not the cheapest model?
Haiku can write working code: both of its PagerDuty builds passed. Its weak point was choosing what to read. Repairs fix code,
not a wrong plan. An integration is built once and run many times, so saving $1 per build matters less than a sound plan.

## What the second app showed
PagerDuty signs in differently, needs a version header, pages by number instead of cursor, and stops at 10,000 records.
The final code handled all of this. Adding it also exposed three faults in our own builder that Calendly had hidden:

1. The docs reader skipped some links, including PagerDuty's "List users" page.
2. The AI was not told which sign-in and which measure of usage the customer wanted.
3. The builder tried to repair code when the plan itself could not be tested.

We fixed these and started again. The six builds made before the fixes are kept in `comparison/round-0-not-counted` and are
not in the results above.

## Limits of this test
- Two builds per model and app is a small sample.
- Only Claude models were tested.
- The fake Calendly and PagerDuty were written by hand from the docs with help from Claude Opus 5.6, one of the models
  tested. That could favor it.
- PagerDuty has not been tried on a real account. Calendly has, on an account with one user and no meetings.
- For PagerDuty, a person decided what counts as usage. The AI was told, and did not work it out.

Raw results: `comparison/results.json`. To repeat it: `node src/compare.ts 2`. Finished builds are skipped, so move
`comparison/runs` away first.
