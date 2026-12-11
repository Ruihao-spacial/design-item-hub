// Link Diaphragm Analysis ↔ Shear Wall Design once, in SWD (user 2026-12-10): ticking a DA item in SWD (Loading →
// "Line loads from Diaphragm Analysis") also gives that DA item the SWD walls; a link stored in DA only (before) still
// works; SWD reads its DA items' results as they are now (no "open and save them once").
// Project 26998 fixtures (tests/fixtures/da-user/t98-*, both links set as stored). Run: node tests/daSwdLinkOnce.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { currentOutputs, linkChanges } = await import('../src/results.js');
const { reverseRefId } = await import('../src/linkResolve.js');

const clone = v => JSON.parse(JSON.stringify(v));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}

const da = getModule('diaphragm_analysis'), swdMod = getModule('shear_wall_design');
const asItem = j => ({ id: j.id, type: j.type, label: j.type, customName: j.note || '', schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} });
const project = (edit = () => {}) => { const it = ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => asItem(load(f))); edit(it); return it; };
const [SWD, ROOF, FLR] = ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => load(f).id);
const byId = (items, id) => items.find(x => x.id === id);
const daOut = (items, id) => currentOutputs(da, byId(items, id), items);
const key = o => JSON.stringify({ walls: o.counts.walls, lineForces: o.lineForces, errors: o.errors.map(e => e.code) });

const base = project();
const baseRoof = daOut(base, ROOF), baseFlr = daOut(base, FLR);

test('Stored as before (both links): DA uses the SWD walls and closes', () => {
  assert.ok(baseRoof.counts.walls > 0 && baseFlr.counts.walls > 0);
  assert.ok(baseRoof.lineForces.length && baseRoof.lineForces.every(l => Number.isFinite(l.E)), 'Roof sends its line forces');
});

test('Linked only in SWD (DA has no stored link): the same walls, line forces and SWD changes, value for value', () => {
  const items = project(it => { for (const x of it) if (x.type === 'diaphragm_analysis') delete x.inputs.refs.wallSource; });
  assert.equal(key(daOut(items, ROOF)), key(baseRoof));
  assert.equal(key(daOut(items, FLR)), key(baseFlr));
  assert.deepEqual(linkChanges(swdMod, byId(items, SWD), items), linkChanges(swdMod, byId(base, SWD), base));
});

test('Legacy: linked in DA only (SWD ticks nothing) — unchanged', () => {
  const items = project(it => { delete byId(it, SWD).inputs.refs.diaphragmSources; });
  assert.equal(key(daOut(items, ROOF)), key(baseRoof));
  assert.equal(reverseRefId(ROOF, SWD, items, { type: 'shear_wall_design', key: 'diaphragmSources' }).how, 'legacy');
});

test('Not linked anywhere: DA uses its own drawn walls (none here)', () => {
  const items = project(it => { delete byId(it, SWD).inputs.refs.diaphragmSources; for (const x of it) if (x.type === 'diaphragm_analysis') delete x.inputs.refs.wallSource; });
  assert.equal(daOut(items, ROOF).counts.walls, 0);
});

test('Two SWD items tick one DA (a Duplicate): the stored link wins; without one, nothing is linked', () => {
  const R = { type: 'shear_wall_design', key: 'diaphragmSources' };
  const dup = items => { const c = clone(byId(items, SWD)); c.id = 'swd-copy'; items.push(c); };
  const withStored = project(dup);
  const r1 = reverseRefId(ROOF, SWD, withStored, R);
  assert.deepEqual([r1.how, r1.id, r1.ids.length], ['linked', SWD, 2], 'stored id still ticks it → rule 1');
  assert.equal(key(daOut(withStored, ROOF)), key(baseRoof));
  const noStored = project(it => { dup(it); delete byId(it, ROOF).inputs.refs.wallSource; });
  const r2 = reverseRefId(ROOF, undefined, noStored, R);
  assert.deepEqual([r2.how, r2.id], ['ambiguous', null]);
  assert.equal(daOut(noStored, ROOF).counts.walls, 0, 'ambiguous with no stored link → not linked');
  // an archived copy does not count
  const arch = project(it => { dup(it); byId(it, 'swd-copy').archived = true; delete byId(it, ROOF).inputs.refs.wallSource; });
  assert.deepEqual([reverseRefId(ROOF, undefined, arch, R).how, reverseRefId(ROOF, undefined, arch, R).id], ['linked', SWD]);
});

test('DA form: Setup shows the link from SWD read-only; Calculate & Save stores the SWD id', () => {
  const items = project(it => { for (const x of it) if (x.type === 'diaphragm_analysis') delete x.inputs.refs.wallSource; });
  const box = document.createElement('div');
  let saved = null;
  da.renderForm(box, clone(byId(items, ROOF).inputs), inp => { saved = inp; }, items, () => {}, { itemId: ROOF });
  const save = [...box.querySelectorAll('button')].find(b => b.textContent === 'Calculate & Save');
  save.click();
  assert.ok(saved, 'saved');
  assert.equal(saved.refs.wallSource, SWD, 'the resolved link is written to the DA definition');
  // Setup → Shear walls page shows where the link is set
  const setupTab = [...box.querySelectorAll('button')].find(b => b.textContent === 'Setup');
  setupTab.click();
  const wallsPage = [...box.querySelectorAll('button')].find(b => /shear wall/i.test(b.textContent) && !/Setup/.test(b.textContent));
  if (wallsPage) wallsPage.click();
  const p = box.querySelector('[data-walllink]');
  assert.ok(p, 'link text on the Setup page');
  assert.equal(p.getAttribute('data-walllink'), 'linked');
  assert.match(p.textContent, /linked in Shear Wall Design/);
  assert.ok(!box.querySelector('select option[value="' + SWD + '"]'), 'no SWD picker in DA any more');
});

test('SWD form reads its DA items as they are now: Adopt plan grids needs no "open and save once"', () => {
  const items = project(it => { delete byId(it, SWD).inputs.planLink; for (const d of byId(it, SWD).inputs.directions) for (const l of d.lines) delete l.planOrigin; });
  const render = hooks => { const box = document.createElement('div'); swdMod.renderForm(box, clone(byId(items, SWD).inputs), () => {}, items, () => {}, hooks); return box; };
  // stored DA results are empty here (outputs {}): without the hook the old message shows
  assert.match(render({ itemId: SWD }).textContent, /have no grids yet/);
  const hooks = { itemId: SWD, currentOutputsOf: other => currentOutputs(getModule(other.type), other, items) };
  const box = render(hooks);
  assert.ok(box.querySelector('[data-adoptgrids]'), 'Adopt plan grids offered from the recalculated DA results');
  assert.doesNotMatch(box.textContent, /open and save/);
});

console.log(passed + ' passed');
