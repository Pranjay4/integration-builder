// The screens, in story order. "kind" is printed above each frame so nobody mistakes a concept for a working feature.
const RUN = '2026-12-30T19-31-08-640Z', PD = '2026-12-31T07-08-01-897Z', REPAIR = '2026-12-31T07-11-50-020Z', UPDATE = '2027-01-01T10-42-58-705Z', HANDOVER = '2026-01-03T10-00-00-000Z';
const home = { 'Integration builder': 'start' };
const tabs = { 'What it found': 'found', Checks: 'checks', Code: 'code', 'Preview and approve': 'preview', ...home };
const pdTabs = { 'Preview and approve': 'seats', 'After go-live': 'changed', ...home };
const click = (sel) => async (d) => { d.querySelector(sel).click(); };
const wait = (sel) => async (d) => { for (let i = 0; i < 300 && !d.querySelector(sel); i++) await new Promise((r) => setTimeout(r, 100)); if (!d.querySelector(sel)) throw new Error(`never appeared: ${sel}`); };
const price = async (d) => { const p = d.getElementById('price'); p.value = '21'; p.dispatchEvent(new Event('input')); };
const previewWith = async (d) => { d.getElementById('token').value = 'sample'; d.querySelector('.gate form').requestSubmit(); };
const at = (run, tab) => `/#run-${run}-${tab}`;
export const SCREENS = [
  { id: 'start', title: 'Start', kind: 'Built', url: '/#', links: { 'Build integration': 'building', 'Test the checks': 'mistakes' } },
  { id: 'building', title: 'Building', kind: 'Built. Shown part-way through', url: '/#', act: [async (d) => d.querySelector('.ask').requestSubmit(), () => new Promise((r) => setTimeout(r, 7000))], links: { ...home, 'Write the integration': 'found' } },
  { id: 'found', title: 'What it found', kind: 'Built. Real Calendly run', url: at(RUN, 'facts'), links: tabs },
  { id: 'checks', title: 'Checks', kind: 'Built. Real Calendly run', url: at(RUN, 'checks'), links: tabs },
  { id: 'code', title: 'Code', kind: 'Built. Real Calendly run', url: at(RUN, 'code'), links: tabs },
  { id: 'preview', title: 'Preview and approve', kind: 'Built. Real Calendly run', url: at(RUN, 'approve'), links: { ...tabs, 'Preview my data': 'data' } },
  { id: 'data', title: 'Preview with data', kind: 'Built. Sample people', url: at(RUN, 'approve'), act: [previewWith, click('.bar button')], links: { ...tabs, 'Yes, approve this integration': 'approved' } },
  { id: 'approved', title: 'Approved', kind: 'Built. Sample people', url: at(RUN, 'approve'), act: [previewWith, click('.bar button'), click('.done button')], links: { ...tabs, Approved: 'golive' } },
  { id: 'seats', title: 'Unused seats', kind: 'Built. Sample people, example price', url: at(PD, 'approve'), act: [click('.gate button.quiet'), wait('#price'), price, async (d) => d.querySelectorAll('.seats tbody tr').forEach((r, i) => i > 11 && r.remove()), async (d) => [...d.querySelectorAll('.seats > p')].forEach((p) => p.textContent.startsWith('Showing') && (p.textContent = 'Showing 12 of 216.'))], links: pdTabs },
  { id: 'repair', title: 'A failed check, before its repair', kind: 'Built. Real PagerDuty run', url: at(REPAIR, 'checks'), act: [click('.seg button')], links: home },
  { id: 'changed', title: 'The API changed', kind: 'Built. Made-up change on a fake PagerDuty', url: at(PD, 'live'), act: [click('.acts button:last-child'), wait('.health.changed')], links: { ...pdTabs, 'Read the new docs and repair it': 'update' } },
  { id: 'update', title: 'The repaired update', kind: 'Built. Real repair of a made-up change', url: at(UPDATE, 'change'), links: { ...home, 'Approve this update': 'monitor' } },
  { id: 'mistakes', title: 'Test the checks', kind: 'Built. Recorded results', url: '/#mistakes', links: home },
  { id: 'handover', title: 'Handed to an engineer', kind: 'Built. Example, not a recorded run', url: at(HANDOVER, 'checks'), links: home },
  { id: 'golive', title: 'Go live', kind: 'Concept. Not built', url: '/concepts.html#golive', links: { 'Start the 7-day trial': 'monitor' } },
  { id: 'monitor', title: 'Monitor', kind: 'Concept. Not built, sample numbers', url: '/concepts.html#monitor', links: { 'Roll back to version 1': 'rollback', 'See a rehearsal': 'changed' } },
  { id: 'rollback', title: 'Roll back', kind: 'Concept. Not built, sample numbers', url: '/concepts.html#rollback', links: { Cancel: 'monitor', 'Roll back now': 'monitor' } },
];
