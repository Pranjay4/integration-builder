// Everything shown comes from docs, a model or a live account, so it is only ever set as text.
const main = document.getElementById('main');
const say = (s) => (document.getElementById('status').textContent = s);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k === 'cls' ? 'class' : k, v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
};
const icon = (ok) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [k, v] of Object.entries({ width: 18, height: 18, viewBox: '0 0 18 18', role: 'img', 'aria-label': ok ? 'Passed' : 'Failed' })) s.setAttribute(k, v);
  for (const [k, v] of Object.entries({ d: ok ? 'M3 9.5l4 4 8-9' : 'M4 4l10 10M14 4L4 14', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5 })) p.setAttribute(k, v);
  s.append(p);
  return s;
};
// The public demo replays recorded builds: demo/demo.js answers these calls instead of the server.
const demo = window.demo;
async function api(path, body) {
  if (demo) return demo.api(path, body);
  const res = await fetch(`/api/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const runDate = (id) => new Date(id.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, 'T$1:$2:$3.$4Z')).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const secs = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);

const runLink = (id, tab = '') => `#run-${id}${tab && `-${tab}`}`; // plain names: some hosts drop slashes from the hash
const diff = (lines) => h('pre', { cls: 'diff', tabindex: 0, 'aria-label': 'Changed lines' }, lines.map((l) => h('span', { cls: l.t === '+' ? 'plus' : l.t === '-' ? 'minus' : 'same' }, `${l.t} ${l.s}\n`)));

let timer, previews = {}, healths = {}, hidden = true, seatPrice = '', idleDays = 90;

// ---------- start ----------
async function startPage() {
  const { job, runs, apps } = await api('runs');
  if (job?.running) return void (location.hash = '#build');
  const err = h('p', { cls: 'err', role: 'alert', hidden: true });
  const go = h('button', {}, 'Build integration');
  const docs = h('input', { id: 'docs', name: 'docs', type: 'url', required: true, value: apps[0].docsUrl });
  main.replaceChildren(h('div', { cls: 'wrap' },
    h('div', { cls: 'start' },
      h('div', {}, h('h1', {}, 'Connect an app from its API docs'),
        h('p', { cls: 'lead' }, 'Paste the link. AI writes a read-only integration that lists users and how much they use the app. It must pass every check before it can touch your data.')),
      h('form', { cls: 'ask', novalidate: true, onsubmit: async (e) => {
        e.preventDefault(); go.disabled = true; err.hidden = true;
        try { await api('build', { docsUrl: e.target.docs.value.trim() }); location.hash = '#build'; }
        catch (x) { err.textContent = x.message; err.hidden = false; go.disabled = false; }
      } },
        h('label', { for: 'docs' }, 'Link to the API docs'),
        docs, h('div', { cls: 'apps' }, h('span', {}, 'Use the docs for'), apps.map((a) => h('button', { cls: 'link', type: 'button', onclick: () => { docs.value = a.docsUrl; } }, a.app))),
        err, go, h('p', {}, demo ? 'This demo replays recorded builds, sped up. Nothing is sent to an AI or to these apps.' : 'These are the apps this prototype can test so far. Builds count toward your Claude plan’s limits.'))),
    h('section', { cls: 'runs' }, h('h2', {}, 'Builds'),
      runs.length ? runs.map((r) => h('a', { cls: 'run', href: runLink(r.id, r.update ? 'change' : 'facts') },
        h('strong', {}, r.app), h('span', {}, r.approvedAt ? 'Approved' : r.status === 'passed' ? 'Ready to review' : 'Needs an engineer'),
        h('span', { cls: 'mute' }, runDate(r.id)), h('span', { cls: 'mute' }, `${r.update ? 'Update after an API change, ' : ''}${r.passed} of ${r.checks} checks, ${plural(r.attempts - 1, 'repair')}`)))
        : h('p', { cls: 'mute' }, 'No builds yet. Your first one will appear here.')),
    h('section', { cls: 'trust' }, h('div', {}, h('h2', {}, 'Can the checks be fooled?'), h('p', { cls: 'mute' }, 'We planted 23 realistic mistakes in working code. Pick one and see which check catches it.')), h('a', { cls: 'btn', href: '#mistakes' }, 'Test the checks'))));
}

// ---------- build in progress ----------
const STAGES = [['docs', 'Read the docs'], ['facts', 'Extract facts and check each quote'], ['code', 'Write the integration'], ['checks', 'Run the checks']];
async function buildPage() {
  const job = await api('build');
  if (!job) return void (location.hash = '#');
  if (!job.running && !job.error) return void (location.hash = runLink(job.id));
  const current = job.lines.at(-1)?.stage ?? 'docs', seen = new Set(job.lines.map((l) => l.stage));
  main.replaceChildren(h('div', { cls: 'wrap' },
    h('h1', {}, job.error ? 'The build stopped' : 'Building your integration'),
    h('p', { cls: job.error ? 'err' : 'mute' }, job.error ?? demo ? `Replay of a recorded build, sped up. The AI work really took ${secs(job.took)}.` : `${secs((Date.now() - job.startedAt) / 1000)} so far. You can leave this page open or come back later.`),
    h('ol', { cls: 'steps' }, STAGES.map(([id, title]) => h('li', { cls: id === current ? 'now' : seen.has(id) ? 'past' : 'wait' },
      h('i'), h('h3', {}, title), job.lines.filter((l) => l.stage === id).map((l) => h('p', {}, l.text.trim()))))),
    job.error && h('a', { href: '#' }, 'Back to start')));
  say(job.error ?? job.lines.at(-1)?.text ?? '');
  if (job.running) timer = setTimeout(() => show(false), demo ? 400 : 1500);
}

// ---------- one run ----------
const TABS = [['change', 'What changed'], ['facts', 'What it found'], ['checks', 'Checks'], ['code', 'Code'], ['approve', 'Preview and approve'], ['live', 'After go-live']];
const tabsFor = (run) => TABS.filter(([t]) => (t === 'change' ? run.change : t === 'live' ? run.canChange : t === 'approve' ? !run.change : true));
async function runPage(id, tab) {
  const run = await api(`runs/${id}`);
  if (!tabsFor(run).some(([t]) => t === tab)) tab = tabsFor(run)[0][0];
  const ok = run.status === 'passed', { report, spec } = run;
  const time = report.calls.reduce((s, c) => s + c.seconds, 0);
  main.replaceChildren(h('div', { cls: 'wrap' },
    h('div', { cls: 'head' },
      h('div', {}, h('h1', {}, run.change ? `${spec.appName} update` : spec.appName), h('p', {}, ok && run.change ? 'The API changed, so the AI repaired the integration. The old version stays in place until you approve this one.' : ok ? 'The code passed every check. Review what it reads, then preview your data.' : 'The code still fails some checks after all repairs. An engineer needs to look at it.'),
        h('p', {}, `Recorded build, ${runDate(id)}. ${report.calls[0]?.model ?? ''}, ${secs(time)} of AI time.`)),
      h('div', { cls: `score${ok ? '' : ' fail'}` }, h('b', {}, `${run.passed}/${run.checks}`), h('span', {}, 'checks passed', h('br'), run.attempts > 1 ? `after ${plural(run.attempts - 1, 'repair')}` : ok ? 'first try' : ''))),
    demo?.rehearsal && !run.canChange && !run.change && h('p', { cls: 'hint' }, 'The API-change rehearsal is on the PagerDuty build. ', h('a', { href: runLink(demo.rehearsal, 'live') }, 'See what happens after go-live')),
    h('nav', { cls: 'tabs', 'aria-label': 'Build details' }, tabsFor(run).map(([t, label]) => h('a', { href: runLink(id, t), 'aria-current': t === tab && 'page' }, label))),
    { change, facts, checks, code, approve, live }[tab](run)));
}

const quote = (e) => h('blockquote', {}, `“${e.quote.replace(/`/g, '')}”`, h('br'), /^https:\/\//.test(e.sourceUrl) && h('a', { href: e.sourceUrl.replace(/\.md$/, ''), target: '_blank', rel: 'noreferrer' }, 'See it in the docs'));
const fact = (name, body, e) => h('div', { cls: 'fact' }, h('h3', {}, name), h('div', {}, body, quote(e)));
const PURPOSE = { context: 'Your organization', users: 'Users', usage: 'Usage' };

function facts({ spec }) {
  return h('section', {},
    h('p', { cls: 'mute intro' }, 'Every quote below was checked, word for word, against the docs. Please confirm that each one supports what the AI concluded.'),
    h('div', {},
      fact('How usage is measured', h('p', {}, spec.usage.definition), spec.usage.evidence),
      spec.endpoints.map((e) => fact(PURPOSE[e.purpose] ?? e.purpose, [h('code', {}, `GET ${e.path}`), h('p', { cls: 'mute' }, e.scopes.length ? `Needs ${e.scopes.join(', ')}` : '', e.planRequirement ? `. ${e.planRequirement}` : '')], e.evidence)),
      fact('Sign-in', h('p', {}, h('code', {}, `${spec.auth.headerName}: ${spec.auth.headerFormat}`)), spec.auth.evidence),
      fact('Pages of results', h('p', {}, spec.pagination.description), spec.pagination.evidence),
      fact('Rate limit', h('p', {}, `${spec.rateLimit.limit} Waits as long as ${spec.rateLimit.waitHeader} says.`), spec.rateLimit.evidence)),
    h('div', { cls: 'cols' },
      h('div', {}, h('h2', {}, 'What this cannot tell you'), h('ul', {}, spec.usage.limitations.map((x) => h('li', {}, x)))),
      h('div', {}, h('h2', {}, 'Not settled by the docs'), h('ul', {}, spec.assumptions.map((x) => h('li', {}, x))))));
}

function picker(count, draw, first = 'First attempt') {
  const box = h('div'), seg = h('div', { cls: 'seg' });
  const pick = (i) => { [...seg.children].forEach((b, j) => b.setAttribute('aria-pressed', i === j)); box.replaceChildren(...[draw(i)].flat()); };
  for (let i = 0; i < count; i++) seg.append(h('button', { type: 'button', onclick: () => pick(i) }, i ? `Repair ${i}` : first));
  pick(count - 1);
  return [count > 1 && seg, box];
}

function checks({ report, change }) {
  return h('section', {}, picker(report.attempts.length, (i) => {
    const a = report.attempts[i];
    if (a.issues.length) return h('div', { cls: 'stack' }, h('h2', {}, 'Blocked before it ran'), h('p', {}, 'The code scan found things generated code may not use.'), h('ul', {}, a.issues.map((x) => h('li', {}, x))));
    return [h('p', { cls: 'mute' }, `Run in a sandbox against a fake ${report.app} with made-up people, never against your account.`), h('br'),
      ...a.tests.map((t) => h('div', { cls: `check ${t.pass ? 'pass' : 'no'}` }, icon(t.pass), h('span', {}, t.title), h('small', {}, plural(t.requests, 'request')), t.problems.map((p) => h('p', { cls: 'why' }, p))))];
  }, change ? 'Version that was live' : undefined));
}

function code(run) {
  return h('section', { cls: 'stack' }, h('p', { cls: 'summary' }, run.report.summary),
    picker(run.files.length, (i) => {
      const files = run.files[i];
      if (!files.length) return h('p', {}, 'This attempt was blocked by the code scan, so it was not kept.');
      const pre = h('pre', { tabindex: 0, 'aria-label': 'File contents' }), list = h('div', { cls: 'files' });
      let current;
      const open = (n) => { current = files[n]; pre.textContent = current.content; [...list.children].forEach((b, j) => b.setAttribute('aria-pressed', j === n)); };
      files.forEach((f, n) => list.append(h('button', { type: 'button', onclick: () => open(n) }, f.name)));
      open(Math.max(0, files.findIndex((f) => f.name === 'client.ts')));
      const copy = h('button', { cls: 'quiet', type: 'button', onclick: async () => { await navigator.clipboard.writeText(current.content); copy.textContent = 'Copied'; setTimeout(() => (copy.textContent = 'Copy'), 1500); } }, 'Copy');
      return h('div', { cls: 'code' }, list, h('div', { cls: 'pane' }, copy, pre));
    }, run.change ? 'Version that was live' : undefined));
}

function approve(run) {
  if (run.status !== 'passed') return h('p', {}, 'This integration cannot be previewed or approved until it passes every check.');
  const { report, spec, id } = run;
  const table = h('div'), err = h('p', { cls: 'err', role: 'alert', hidden: true });
  const token = h('input', { id: 'token', type: 'password', autocomplete: 'off', spellcheck: 'false', required: true });
  const go = h('button', {}, 'Preview my data');
  const draw = () => table.replaceChildren(...(previews[id] ? [seats(run, previews[id], draw)] : []));
  draw();
  return h('section', {},
    h('div', { cls: 'gate' },
      h('div', {}, h('h2', {}, 'What it can do'), h('ul', {}, report.policy.paths.map((p) => h('li', {}, h('strong', {}, 'Read '), `${report.policy.hosts[0]}${p}`)),
        h('li', {}, h('strong', {}, 'Nothing else. '), 'Changes, other addresses and other sites are blocked by a separate process that checks every request.'))),
      h('form', { novalidate: true, onsubmit: async (e) => {
        e.preventDefault(); err.hidden = true; go.disabled = true; go.textContent = `Reading ${spec.appName}`;
        try { previews[id] = await api(`runs/${id}/preview`, { token: token.value }); draw(); say('Preview ready'); }
        catch (x) { err.textContent = x.message; err.hidden = false; }
        token.value = ''; go.disabled = false; go.textContent = 'Preview my data';
      } },
        h('h2', {}, demo ? 'Preview' : 'Preview with real data'),
        demo ? h('p', { cls: 'mute' }, 'In the real app you paste a read-only token here. It is used once, not saved, and never shown to the generated code. This demo never asks for one.') : h('div', {}, h('label', { for: 'token' }, `${spec.appName} access token`), h('p', { cls: 'mute' }, `${report.scopes.length ? `Needs ${report.scopes.join(', ')}.` : 'A read-only API key is enough.'} Used once, not saved, and never shown to the generated code.`)),
        !demo && token, err, !demo && go,
        h('button', { cls: demo ? '' : 'quiet', type: 'button', onclick: async (e) => {
          const b = e.target; b.disabled = true; err.hidden = true;
          try { previews[id] = { ...(await api(`runs/${id}/sample`, {})), sample: true }; draw(); say('Sample ready'); table.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
          catch (x) { err.textContent = x.message; err.hidden = false; }
          b.disabled = false;
        } }, demo ? 'Try it with sample people' : 'Or try it with sample people'))),
    table,
    run.approvedAt && !previews[id] && h('div', { cls: 'done' }, h('p', {}, h('strong', {}, `Approved ${day(run.approvedAt)}. `), 'Scheduled syncing is not part of this prototype.')));
}

function seats(run, { rows, requests, until, sample }, redraw) {
  const since = () => Date.parse(until) - idleDays * 86_400_000;
  const isIdle = (r) => !r.lastActivityAt || Date.parse(r.lastActivityAt) < since();
  const title = h('h2'), money = h('p', { cls: 'money' });
  const price = h('input', { id: 'price', inputmode: 'decimal', autocomplete: 'off', value: seatPrice, oninput: () => { seatPrice = price.value; tell(); } });
  const days = h('select', { id: 'days', onchange: () => { idleDays = Number(days.value); tell(); } }, [30, 60, 90].map((d) => h('option', { value: d, selected: d === idleDays }, `${d} days`)));
  function tell() {
    const idle = rows.filter(isIdle).length, each = Number(seatPrice), total = (idle * each).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(idle * each) ? 0 : 2 });
    title.textContent = `${idle} of ${plural(rows.length, 'seat')} had no ${run.activity} in ${idleDays} days`;
    money.textContent = !seatPrice.trim() ? 'Enter what you pay per seat to see what they cost.' : each > 0 ? `Those seats cost ${total} a month.` : 'Enter the price as a number, such as 21.';
  }
  tell();
  const sorted = [...rows].sort((a, b) => a.activityCount - b.activityCount);
  const err = h('p', { cls: 'err', role: 'alert', hidden: true });
  return h('div', { cls: 'seats' },
    h('div', { cls: 'result' }, h('div', {}, title, money, h('p', {}, 'No activity does not prove a seat is unused. Ask the person before you remove it.')),
      h('div', { cls: 'knobs' }, h('div', {}, h('label', { for: 'days' }, 'No activity in'), days), h('div', {}, h('label', { for: 'price' }, 'Price per seat, per month (US$)'), price))),
    h('div', { cls: 'bar' },
      h('p', { cls: 'mute' }, sample ? `Made-up people from a fake ${run.report.app}, read by the generated code in ${plural(requests, 'request')}.` : `Read just now in ${plural(requests, 'request')}.`),
      h('button', { cls: 'quiet', type: 'button', onclick: () => { hidden = !hidden; redraw(); } }, hidden ? 'Show names' : 'Hide names')),
    h('div', { cls: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'User'), h('th', {}, 'Role'), h('th', { cls: 'n' }, run.activity[0].toUpperCase() + run.activity.slice(1)), h('th', {}, 'Latest'))),
      h('tbody', {}, sorted.slice(0, 100).map((r, i) => h('tr', {}, h('td', {}, hidden ? `User ${i + 1}` : [r.name ?? r.email, r.name && h('div', { cls: 'mute' }, r.email)]), h('td', {}, r.role ?? 'Unknown'), h('td', { cls: 'n' }, String(r.activityCount)), h('td', {}, r.lastActivityAt ? day(r.lastActivityAt) : 'None')))))),
    rows.length > 100 && h('p', { cls: 'mute' }, `Showing the 100 least active of ${rows.length}.`),
    sample ? h('p', { cls: 'mute' }, 'Sample people cannot be used for approval. That needs a preview of your own data.') : h('div', { cls: 'done' }, run.approvedAt
      ? h('p', {}, h('strong', {}, `Approved ${day(run.approvedAt)}. `), 'Scheduled syncing is not part of this prototype.')
      : [h('p', {}, 'Does this match what you see in ', run.spec.appName, '?'), err, h('button', { type: 'button', onclick: async (e) => {
        e.target.disabled = true;
        try { run.approvedAt = (await api(`runs/${run.id}/approve`, {})).approvedAt; redraw(); say('Approved'); }
        catch (x) { err.textContent = x.message; err.hidden = false; e.target.disabled = false; }
      } }, 'Yes, approve this integration')]));
}

// ---------- after go-live ----------
const STATES = {
  healthy: ['Nothing has changed', 'The next sync can run.'], notice: ['The API changed, but the results still hold', 'The sync can run. Someone should look at the change.'],
  changed: ['The API changed. Syncing would pause here', 'Your last good numbers stay in place until a repaired version is approved.'], unusual: ['The numbers look wrong. Syncing would pause here', 'The API looks the same, so a person should check before anything else runs.'],
  access: ['Access was refused', 'The app needs to be reconnected. No repair is started.'], unavailable: ['The service is not available', 'It will be tried again later. No repair is started.'],
};
const meter = (label, r, bad) => {
  const fill = h('i');
  fill.style.width = `${r.users ? (100 * r.active) / r.users : 0}%`; // set from code: the page's security policy blocks style attributes
  return h('div', { cls: `meter${bad ? ' bad' : ''}` }, h('span', {}, label), h('div', { cls: 'track' }, fill), h('b', {}, `${r.active} of ${r.users} active`));
};

function live(run) {
  const { id, spec } = run, box = h('div'), err = h('p', { cls: 'err', role: 'alert', hidden: true });
  const buttons = h('div', { cls: 'acts' });
  const act = (label, cls, work) => h('button', { type: 'button', cls, onclick: async () => {
    err.hidden = true; [...buttons.children].forEach((b) => (b.disabled = true));
    try { await work(); } catch (x) { err.textContent = x.message; err.hidden = false; }
    [...buttons.children].forEach((b) => (b.disabled = false));
  } }, label);
  const draw = () => {
    const r = healths[id];
    if (!r) return box.replaceChildren();
    const [title, next] = STATES[r.state], silent = r.state === 'changed' && !r.now.error;
    box.replaceChildren(h('div', { cls: `health ${r.state}` }, h('h2', {}, title), h('p', {}, next),
      meter('When it went live', r.before), meter('This check', r.now, r.now.active < r.before.active * 0.5),
      silent && h('p', { cls: 'warnline' }, `The code did not crash. Without this check, all ${r.now.users} people would have looked inactive.`),
      r.reasons.length > 0 && h('ul', {}, r.reasons.map((x) => h('li', {}, x))),
      r.state === 'changed' && act('Read the new docs and repair it', '', async () => { await api(`runs/${id}/adapt`, {}); location.hash = '#build'; })));
  };
  draw();
  buttons.append(act('Run a normal check', 'quiet', async () => { healths[id] = await api(`runs/${id}/health`, { changed: false }); draw(); say(STATES[healths[id].state][0]); }),
    act('Change the API, then check', '', async () => { healths[id] = await api(`runs/${id}/health`, { changed: true }); draw(); say(STATES[healths[id].state][0]); }));
  return h('section', { cls: 'stack' }, h('h2', {}, `What happens when ${spec.appName} changes its API?`),
    h('p', { cls: 'intro' }, `Each check looks for errors, missing fields and sudden drops. This is a rehearsal on our fake ${spec.appName}. We made up the change, but the check and the repair are real. Running checks on a schedule is not built yet.`),
    buttons, err, box);
}

function change(run) {
  const { health, docs, code, after, title } = run.change, err = h('p', { cls: 'err', role: 'alert', hidden: true });
  const old = run.report.attempts[0].tests, ok = run.status === 'passed';
  const done = () => h('p', {}, h('strong', {}, `Approved ${day(run.approvedAt)}. `), 'This was a rehearsal. The previous version is kept, so you can go back to it.');
  const foot = h('div', { cls: 'done' }, run.approvedAt ? done() : [h('p', {}, 'It reads the same addresses as before. No new access is needed.'), err, h('button', { type: 'button', onclick: async (e) => {
    e.target.disabled = true;
    try { run.approvedAt = (await api(`runs/${run.id}/approve`, {})).approvedAt; foot.replaceChildren(done()); say('Approved'); }
    catch (x) { err.textContent = x.message; err.hidden = false; e.target.disabled = false; }
  } }, 'Approve this update')]);
  return h('section', {},
    h('p', { cls: 'mute intro' }, `Rehearsal: we changed our fake ${run.report.app} and its docs page. “${title}”`),
    h('div', { cls: 'health' }, h('h2', {}, 'Before, during and after'), meter('When it went live', health.before), meter('After the API changed', health.now, true), after && meter('With the repair', after),
      h('p', {}, `The live version passed ${old.filter((t) => t.pass).length} of ${old.length} checks against the changed API. ${ok ? 'The repaired one passes them all.' : 'The repair still fails some.'}`)),
    h('div', { cls: 'change' }, h('h2', {}, 'What the docs now say'), diff(docs)),
    h('div', { cls: 'change' }, h('h2', {}, 'What the AI changed in the code'), code.map((f) => [h('h3', {}, f.name), diff(f.lines)])),
    ok && foot);
}

// ---------- planted mistakes ----------
async function mistakesPage() {
  const all = await mistakes(), box = h('div'), list = h('div', { cls: 'picks' });
  const pick = (n) => {
    const m = all[n], caught = m.checks.filter((c) => !c.pass);
    [...list.querySelectorAll('button')].forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.n) === n));
    box.replaceChildren(h('h2', {}, `Caught by ${plural(caught.length, 'check')} of ${m.checks.length}`),
      diff([...m.from.split('\n').map((s) => ({ t: '-', s })), ...(m.to ? m.to.split('\n').map((s) => ({ t: '+', s })) : [])]),
      h('div', {}, [...m.checks].sort((a, b) => a.pass - b.pass).map((c) => h('div', { cls: `check ${c.pass ? 'pass' : 'no'}` }, icon(c.pass), h('span', {}, c.title), c.problem && h('p', { cls: 'why' }, c.problem)))));
  };
  for (const app of new Set(all.map((m) => m.app))) list.append(h('h3', {}, app), ...all.flatMap((m, n) => (m.app === app ? [h('button', { type: 'button', 'data-n': n, onclick: () => { pick(n); if (innerWidth < 820) box.scrollIntoView(); } }, m.name[0].toUpperCase() + m.name.slice(1))] : [])));
  main.replaceChildren(h('div', { cls: 'wrap' }, h('h1', {}, 'Can the checks be fooled?'),
    h('p', { cls: 'mute' }, 'A passing score means little if the checks are weak. So we took working code, planted one mistake at a time, and recorded what each check said.'),
    h('div', { cls: 'fool' }, list, box)));
  pick(2);
}
const mistakes = async () => demo ? demo.mistakes() : (await fetch('/mistakes.json')).json();

// ---------- routing ----------
async function show(moved = true) {
  clearTimeout(timer);
  const hash = location.hash.slice(1), [, id, tab] = hash.match(/^run-([\dTZ-]+Z)(?:-(\w+))?$/) ?? [];
  try {
    if (hash === 'build') await buildPage();
    else if (hash === 'mistakes') await mistakesPage();
    else if (id) await runPage(id, tab);
    else await startPage();
  } catch (e) {
    main.replaceChildren(h('div', { cls: 'wrap stack' }, h('h1', {}, 'Something went wrong'), h('p', {}, e.message === 'Failed to fetch' ? 'The app is not running. Start it again with npm start.' : e.message), h('a', { href: '#' }, 'Back to start')));
  }
  if (moved) main.focus({ preventScroll: true });
}
if (!demo) api('runs').then(({ model }) => (document.getElementById('model').textContent = `Model: ${model}`), () => {});
let lastRun = '';
addEventListener('hashchange', () => { const run = location.hash.match(/^#run-[\dTZ-]+Z/)?.[0] ?? location.hash; if (run !== lastRun) scrollTo(0, 0); lastRun = run; show(); });
show(false);
