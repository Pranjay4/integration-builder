// Answers the app's calls from recorded builds (data.json). Loaded before app.js.
{
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const data = fetch('data.json').then((r) => r.json());
  const summary = ({ id, update, app, status, attempts, checks, passed, approvedAt }) => ({ id, update, app, status, attempts, checks, passed, approvedAt });
  let job = null;

  function replay(d, id) {
    const run = d.runs.find((r) => r.id === id), lines = d.logs[id];
    const mine = (job = { id, startedAt: Date.now(), running: true, error: null, lines: [], took: run.report.calls.reduce((s, c) => s + c.seconds, 0) });
    (async () => { for (const l of lines) { await wait(1400); mine.lines.push(l); } await wait(1200); mine.running = false; })();
    return mine;
  }

  data.then((d) => { window.demo.rehearsal = d.rehearsal; });
  window.demo = {
    mistakes: async () => (await data).mistakes,
    async api(path, body) {
      const d = await data, [kind, id, action] = path.split('/'), run = d.runs.find((r) => r.id === id);
      if (kind === 'runs' && !id) return { job, apps: d.apps, runs: d.runs.map(summary) };
      if (kind === 'build' && !body) return job;
      if (kind === 'build') {
        const host = URL.canParse(body.docsUrl) ? new URL(body.docsUrl).hostname : '', app = d.apps.find((a) => new URL(a.docsUrl).hostname === host);
        if (!app) throw new Error('No test server exists for that app yet, so the code could not be verified. This prototype can test Calendly and PagerDuty.');
        return replay(d, app.run);
      }
      if (!run) throw new Error('No such build in this demo');
      if (!action) return { ...run };
      if (action === 'sample') { await wait(900); return d.samples[id]; }
      if (action === 'health') { await wait(1200); return d.healths[id][body.changed ? 'changed' : 'normal']; }
      if (action === 'adapt') return replay(d, d.update);
      if (action === 'approve') return { approvedAt: (run.approvedAt = new Date().toISOString()) };
      throw new Error('Not part of this demo');
    },
  };
}
