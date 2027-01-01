/** The walkthrough: each line is spoken and captioned, and its action starts with it. Actions run inside stage.html. */
export interface Scene { name: string; hash?: string; card?: string; ready?: string; lines: [say: string, act?: string][] }
const OPUS = 'run-2026-12-31T07-08-01-897Z', HAIKU = 'run-2026-12-31T07-11-50-020Z', UPDATE = 'run-2027-01-01T10-42-58-705Z';
const table = '<table><tr><th>Model</th><th>Passed</th><th>First try</th><th>Cost per build</th></tr><tr><td>Opus 5.6</td><td>4 of 4</td><td>4 of 4</td><td>$1.05</td></tr><tr><td>Sonnet 5.6</td><td>4 of 4</td><td>3 of 4</td><td>$0.56</td></tr><tr><td>Haiku 5.5</td><td>2 of 4</td><td>1 of 4</td><td>$0.05</td></tr></table>';
export const SCENES: Scene[] = [
  { name: 'title', card: '<h1>The AI writes the integration.<br>Then it has to prove it works.</h1><p>AI-generated integration builder</p>', lines: [
    ['Companies pay for software seats that nobody uses.'], ['To find them, you need an integration with every app.'], ['This prototype has AI write those integrations, and makes it prove they work.']] },
  { name: 'build', hash: '', ready: '.run', lines: [
    ['You start with a link to an app\'s API docs. Here, it\'s PagerDuty.', `await click('button', 'PagerDuty')`],
    ['This is a real build, replayed and sped up.', `await click('button', 'Build integration')`],
    ['The AI reads the relevant pages, pulls out the facts, writes the code, and runs the checks.'],
    ['The real build took under four minutes of AI time.']] },
  { name: 'facts', hash: `${OPUS}-facts`, ready: '.fact', lines: [
    ['Before any code is written, each key fact needs a quote from the docs.', `await scroll('.fact', 90)`],
    ['Plain code, not AI, confirms that the quote is really there.', `await point('blockquote')`],
    ['If the AI invents an endpoint, it\'s rejected.', `await scroll('.fact:nth-child(4)', 90)`]] },
  { name: 'checks', hash: `${HAIKU}-checks`, ready: '.check', lines: [
    ['Next, the code runs in a sandbox, against a strict fake PagerDuty with made-up people.', `await scroll('.seg', 60)`],
    ['This build used a cheaper model, and it failed five of thirteen checks. It had left out every user\'s role.', `await click('.seg button', 'First attempt')`],
    ['Those failures went back to the AI. One repair later, all thirteen passed.', `await sleep(1200); await click('.seg button', 'Repair 1')`]] },
  { name: 'mistakes', hash: 'mistakes', ready: '.fool .check', lines: [
    ['But can you trust the checks?'],
    ['I planted twenty-three realistic mistakes in working code. This one reads only the first page of users.', `await sleep(2600); await click('.picks button', 'Reads only the first page')`],
    ['This one writes the access token to the logs.', `await click('.picks button', 'Logs the token')`],
    ['All twenty-three were caught.']] },
  { name: 'seats', hash: `${OPUS}-approve`, ready: '.gate', lines: [
    ['Once it passes, you preview the results before you approve anything.', `await scroll('.gate', 40)`],
    ['The code can only read, and it never sees your real token.', `await point('.gate li:last-child')`],
    ['These are made-up people. Ten of two hundred and sixteen seats had no activity in ninety days.', `await click('.gate button', 'sample people'); await until('.result'); await sleep(300); await scroll('.result', 40)`],
    ['At an example price of twenty-one dollars a seat, that\'s two hundred and ten dollars a month.', `await type('#price', '21')`]] },
  { name: 'change', hash: `${OPUS}-live`, ready: '.acts', lines: [
    ['Now the hard part. What happens when PagerDuty changes its API?', `await scroll('.stack', 30)`],
    ['To rehearse that, I made up a change on the fake server.', `await click('.acts button', 'Change the API')`],
    ['The code didn\'t crash. It just reported that nobody was active. Two hundred and six active users became zero.', `await until('.health'); await scroll('.health', 60); await point('.meter.bad b')`],
    ['A customer could have canceled every seat.', `await point('.warnline')`],
    ['The check notices the missing field and the sudden drop, and would pause syncing. An outage would not start a repair.', `await point('.health li:nth-child(2)')`],
    ['So the AI reads the new docs, and repairs the code.', `await click('.health button', 'Read the new docs')`]] },
  { name: 'update', hash: `${UPDATE}-change`, ready: '.change', lines: [
    ['With the repair, the numbers are back.', `await scroll('.health', 40); await point('.meter:nth-of-type(3) b')`],
    ['You see what changed in the docs, and what the AI changed in the code.', `await scroll('.change', 20); await sleep(2200); await scroll('.change:nth-of-type(3)', 20)`],
    ['It passes all thirteen checks, and needs no new access.', `await scroll('.done', 500)`],
    ['The old version stays in place until you approve this one.', `await point('.done button')`]] },
  { name: 'models', card: `<h2>Twelve full builds, three models</h2>${table}<p>Costs at API prices</p>`, lines: [
    ['Which model should you use? I ran twelve full builds.'],
    ['Opus 5.6 passed all four of its builds on the first try, at about a dollar each.'],
    ['Sonnet was close behind, at about half the price. Haiku was the cheapest, but finished only two of four.'],
    ['It\'s a small sample, so I\'d keep testing. For now, I\'d choose Opus.']] },
  { name: 'end', card: '<h2>What is left</h2><ul><li>A fake server for each new app</li><li>PagerDuty on a real account</li><li>Scheduling and rollback, designed but not built</li></ul>', lines: [
    ['What\'s left? Each new app needs its own fake server, and that\'s the real cost of scaling this.'],
    ['PagerDuty still has to run on a real account. Scheduling and rollback are designed, but not built.'],
    ['The AI writes the integration. But it has to prove it works before it touches production.']] },
];
