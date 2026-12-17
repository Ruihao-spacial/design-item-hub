// Auto draft layout on the DA Plan tab (user 2026-12-16): pick the direction (y / x / both, the other one kept), ask
// before replacing, the top 3 layouts of each direction (the first applied, a click swaps another in), nothing saved,
// Undo draft. Fixtures: project 26996 (tests/fixtures/da-user/t96-*). Run: node tests/daAutoDraft.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { recalc } = await import('../scripts/da/lib/project.mjs');
const { draftLayout, composeDraft } = await import('../src/modules/daDraft.js');
const { normalizeInputs } = await import('../src/modules/tdMigrate.js');

const clone = v => JSON.parse(JSON.stringify(v));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const project = () => {
  const its = ['t96-swd.json', 't96-roof.json', 't96-2nd.json'].map(f => { const j = load(f); return { id: j.id, type: j.type, customName: '', schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
  recalc(its);
  return its;
};
const its = project();
const second = its.find(i => i.type === 'diaphragm_analysis' && i.inputs.level.name === '2nd Floor');
const strip = v => JSON.stringify(v, (k, x) => k === 'id' ? undefined : x);
const marksUnique = tds => new Set(tds.map(t => t.mark)).size === tds.length;

await test('both directions: up to 3 options each, ranked, option 1 = the layout put together', () => {
  const r = draftLayout(second, its);
  for (const d of ['y', 'x']) {
    assert.ok(r.options[d].length >= 1 && r.options[d].length <= 3, d + ': ' + r.options[d].length);
    assert.deepEqual(r.options[d].map(o => o.rank), r.options[d].map((_, k) => k + 1));
    assert.ok(r.options[d][0].closes, d + ' option 1 closes');
  }
  assert.equal(r.best.inputs.diaphragms.length, r.options.y[0].nDg + r.options.x[0].nDg);
  assert.equal(r.best.inputs.tds.length, r.options.y[0].nTd + r.options.x[0].nTd);
  assert.ok(marksUnique(r.best.inputs.tds));
  assert.ok(!('o' in r.options.y[0]), 'options carry no engine output (worker message stays small)');
});

await test('one direction: the other keeps its diaphragms and TDs exactly; TD marks after the kept ones', () => {
  for (const [d, k] of [['y', 'x'], ['x', 'y']]) {
    const r = draftLayout(second, its, { dirs: [d] });
    const kept = v => v.filter(q => q.dir === k);
    assert.equal(JSON.stringify(kept(r.best.inputs.diaphragms)), JSON.stringify(kept(second.inputs.diaphragms)), d + ' only: ' + k + ' diaphragms kept');
    assert.equal(JSON.stringify(kept(r.best.inputs.tds)), JSON.stringify(kept(second.inputs.tds)), d + ' only: ' + k + ' TDs kept');
    assert.deepEqual(Object.keys(r.options), [d]);
    assert.ok(marksUnique(r.best.inputs.tds), r.best.inputs.tds.map(t => t.mark).join());
    assert.ok(r.best.inputs.diaphragms.some(q => q.dir === d), d + ' drafted');
  }
});

await test('composeDraft: another option swaps in, the TD marks stay unique, nothing else changes', () => {
  const r = draftLayout(second, its, { dirs: ['y', 'x'] });
  const alt = r.options.x[1] || r.options.x[0];
  const out = composeDraft({ ...second, inputs: r.best.inputs }, its, { x: alt });
  assert.equal(strip(out.inputs.diaphragms.filter(q => q.dir === 'y')), strip(r.best.inputs.diaphragms.filter(q => q.dir === 'y')));
  assert.equal(out.inputs.diaphragms.filter(q => q.dir === 'x').length, alt.nDg);
  assert.ok(marksUnique(out.inputs.tds));
  assert.equal(out.inputs.grids.length, second.inputs.grids.length);
});

await test('time limit: the layouts tried so far are ranked and a note says so', () => {
  const r = draftLayout(second, its, { dirs: ['y'], budgetMs: 0 });
  assert.ok(r.options.y.length >= 1);
  assert.ok(r.notes.some(n => /stopped at the time limit after 1 layouts/.test(n)), r.notes.join(' | '));
});

// --- the page
const da = getModule('diaphragm_analysis');
const wait = async (cond, ms = 60000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); } };
const openForm = () => {
  const box = document.createElement('div');
  let saved = 0, changed = 0, last = null;
  da.renderForm(box, clone(second.inputs), inp => { saved++; last = clone(inp); }, its, () => { changed++; }, { itemId: second.id });
  assert.ok(!box.querySelector('[data-autodraft]'), 'not on the Grids & outline page');
  box.querySelector('[data-page="diaphragms"]').dispatchEvent(new window.Event('click'));
  return { box, get saved() { return saved; }, get changed() { return changed; }, get last() { return last; } };
};
const q = (box, s) => box.querySelector(s);
const fire = n => n.dispatchEvent(new window.Event('click'));
const counts = box => /(\d+) diaphragms · (\d+) TDs/.exec(box.textContent).slice(1).map(Number);

await test('page: Diaphragms & TDs page has the panel (under the page tabs); asks before replacing; No leaves the layout', async () => {
  const f = openForm();
  assert.ok(q(f.box, '[data-autodraft]'), 'panel on the Diaphragms & TDs page');
  let asked = null;
  window.confirm = m => { asked = m; return false; };
  fire(q(f.box, '[data-draftgo]'));
  assert.match(asked, /Replace the current ↕ y and ↔ x layout \(\d+ diaphragms?, \d+ TDs?\)/);
  await new Promise(r => setTimeout(r, 50));
  assert.ok(!q(f.box, '[data-draftopt]') && !/Drafting/.test(f.box.textContent), 'no draft');
  assert.equal(f.changed, 0);
});

await test('page: y only → 3 option cards, option 1 applied, x untouched, not saved; option 2 swaps; Undo restores', async () => {
  const f = openForm();
  window.confirm = () => true;
  const before = counts(f.box);
  fire(q(f.box, '[data-draftdir="y"]'));
  fire(q(f.box, '[data-draftgo]'));
  await wait(() => q(f.box, '[data-draftopt="y0"]'));
  const cards = f.box.querySelectorAll('[data-draftopt]');
  assert.ok(cards.length >= 1 && cards.length <= 3 && [...cards].every(c => c.dataset.draftopt[0] === 'y'));
  assert.match(q(f.box, '[data-draftopt="y0"]').textContent, /Option 1 \(in use\)/);
  assert.equal(f.saved, 0, 'nothing saved');
  assert.ok(f.changed > 0, 'the page knows the layout changed');
  if (q(f.box, '[data-draftopt="y1"]')) {
    fire(q(f.box, '[data-draftopt="y1"]'));
    await wait(() => /Option 2 \(in use\)/.test(q(f.box, '[data-draftopt="y1"]').textContent));
  }
  fire([...f.box.querySelectorAll('button')].find(b => b.textContent === 'Calculate & Save'));
  assert.equal(f.saved, 1);
  const norm = normalizeInputs(clone(second.inputs)); // as the page opens it
  assert.equal(JSON.stringify(f.last.diaphragms.filter(d => d.dir === 'x')), JSON.stringify(norm.diaphragms.filter(d => d.dir === 'x')), 'x untouched');
  assert.equal(JSON.stringify(f.last.tds.filter(d => d.dir === 'x')), JSON.stringify(norm.tds.filter(d => d.dir === 'x')), 'x TDs untouched');
  assert.ok(f.last.tds.every(t => !t.engineer || t.engineer.cantileverOk !== true), 'review never ticked');
  const undo = [...f.box.querySelectorAll('button')].find(b => b.textContent === 'Undo draft');
  fire(undo);
  assert.deepEqual(counts(f.box), before, 'Undo draft puts the layout back');
  assert.ok(!q(f.box, '[data-draftopt]'));
});

console.log(`${passed} passed`);
