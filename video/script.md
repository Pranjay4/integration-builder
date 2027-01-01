# Video script

To use your own voice, play the video muted and read each line at its time.

- **0:00** Companies pay for software seats that nobody uses.
- **0:03** To find them, you need an integration with every app.
- **0:06** This prototype has AI write those integrations, and makes it prove they work.

- **0:11** You start with a link to an app's API docs. Here, it's PagerDuty.
- **0:16** This is a real build, replayed and sped up.
- **0:19** The AI reads the relevant pages, pulls out the facts, writes the code, and runs the checks.
- **0:25** The real build took under four minutes of AI time.

- **0:28** Before any code is written, each key fact needs a quote from the docs.
- **0:32** Plain code, not AI, confirms that the quote is really there.
- **0:36** If the AI invents an endpoint, it's rejected.

- **0:40** Next, the code runs in a sandbox, against a strict fake PagerDuty with made-up people.
- **0:46** This build used a cheaper model, and it failed five of thirteen checks. It had left out every user's role.
- **0:52** Those failures went back to the AI. One repair later, all thirteen passed.

- **0:57** But can you trust the checks?
- **0:59** I planted twenty-three realistic mistakes in working code. This one reads only the first page of users.
- **1:05** This one writes the access token to the logs.
- **1:08** All twenty-three were caught.

- **1:11** Once it passes, you preview the results before you approve anything.
- **1:15** The code can only read, and it never sees your real token.
- **1:18** These are made-up people. Ten of two hundred and sixteen seats had no activity in ninety days.
- **1:24** At an example price of twenty-one dollars a seat, that's two hundred and ten dollars a month.

- **1:30** Now the hard part. What happens when PagerDuty changes its API?
- **1:35** To rehearse that, I made up a change on the fake server.
- **1:38** The code didn't crash. It just reported that nobody was active. Two hundred and six active users became zero.
- **1:45** A customer could have canceled every seat.
- **1:48** The check notices the missing field and the sudden drop, and would pause syncing. An outage would not start a repair.
- **1:54** So the AI reads the new docs, and repairs the code.

- **1:58** With the repair, the numbers are back.
- **2:00** You see what changed in the docs, and what the AI changed in the code.
- **2:04** It passes all thirteen checks, and needs no new access.
- **2:08** The old version stays in place until you approve this one.

- **2:12** Which model should you use? I ran twelve full builds.
- **2:16** Opus 5.6 passed all four of its builds on the first try, at about a dollar each.
- **2:21** Sonnet was close behind, at about half the price. Haiku was the cheapest, but finished only two of four.
- **2:28** It's a small sample, so I'd keep testing. For now, I'd choose Opus.

- **2:34** What's left? Each new app needs its own fake server, and that's the real cost of scaling this.
- **2:39** PagerDuty still has to run on a real account. Scheduling and rollback are designed, but not built.
- **2:45** The AI writes the integration. But it has to prove it works before it touches production.
