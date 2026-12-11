// Diaphragm Analysis, user requests 2026-12-10:
//  2) Setup → Seismic force levels: "use" on the diaphragm level fills k_D (it filled k_C), "use" on the collector fills k_C
//  3) support triangles point along the support line toward +Y (↕ support) / +X (↔ support)
//  4) something does not close → a big red sign at the right end of the tab row (opens Checks) and on the plan
// Project 26998 fixtures; the failing case is 2nd Floor F_x 48.4 k (line 4 open at TD4). Run: node tests/daRound1210.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { currentOutputs } = await import('../src/results.js');
const { notClosedOf } = await import('../src/modules/diaphragmAnalysis.js');
const { chordForce } = await import('../src/modules/tdMembers.js');

const clone = v => JSON.parse(JSON.stringify(v));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}
const da = getModule('diaphragm_analysis');
const items = () => ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => { const j = load(f); return { id: j.id, type: j.type, customName: f, schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
const FLR = load('t98-2nd.json').id;
const form = (its, id, extra = {}) => {
  const box = document.createElement('div');
  const it = its.find(x => x.id === id);
  da.renderForm(box, clone(it.inputs), () => {}, its, () => {}, { itemId: id, ...extra });
  return box;
};
// The failing example (DA item 6, 2026-12-11): since V3 the automatic load lines close 26998 at any F_x, so TD4's load
// line on grid 4 is set by hand to one side (+) — the case before the fix (42 lb left open at 48.4 k)
const oneSidedTd4 = inp => { const g4 = inp.grids.find(g => g.name === '4'); const t = inp.tds.find(x => x.mark === 'TD4'); t.loadsMode = 'manual'; t.loads = [{ gridId: g4.id, side: '+' }]; };
const btn = (box, text) => [...box.querySelectorAll('button')].find(b => b.textContent === text);

test('2) "use" on the diaphragm level fills k_D, on the collector level fills k_C (current ELF results)', () => {
  const its = items();
  const elf = { id: 'elf-1', type: 'elf_diaphragm_collector', inputs: {}, outputs: {
    diaphragmTable: [{ level: '2nd Floor', fpxDesign: 25, fpxDesignInc: 31.25 }], collectorTable: [{ level: '2nd Floor', designForce: 62.5 }] } };
  its.push(elf);
  its[2].inputs.refs.elfSource = 'elf-1';
  const box = document.createElement('div');
  const inp = clone(its[2].inputs);
  da.renderForm(box, inp, () => {}, its, () => {}, { itemId: FLR });
  btn(box, 'Setup').click();
  const useD = box.querySelector('[data-usefactor="diaphragmFactor"]');
  const useC = box.querySelector('[data-usefactor="collectorFactor"]');
  assert.ok(useD && useC, 'both suggestions shown');
  useD.click();
  assert.equal(inp.level.diaphragmFactor, (31.25 / 20).toFixed(3), 'k_D = F_px,des / F_x');
  assert.equal(inp.level.collectorFactor, '', 'k_C untouched');
  box.querySelector('[data-usefactor="collectorFactor"]').click();
  assert.equal(inp.level.collectorFactor, (62.5 / 20).toFixed(3));
  // the form hook gives the ELF item's current results (not the stored ones)
  const box2 = document.createElement('div');
  const inp2 = clone(its[2].inputs);
  da.renderForm(box2, inp2, () => {}, its, () => {}, { itemId: FLR, currentOutputsOf: o => (o.id === 'elf-1' ? { diaphragmTable: [{ level: '2nd Floor', fpxDesign: 40 }], collectorTable: [] } : o.outputs) });
  btn(box2, 'Setup').click();
  box2.querySelector('[data-usefactor="diaphragmFactor"]').click();
  assert.equal(inp2.level.diaphragmFactor, (40 / 20).toFixed(3));
});

test('3) Support triangles point along the support line, toward +Y on a ↕ support and +X on a ↔ support', () => {
  const its = items();
  const box = form(its, FLR);
  const tris = [...box.querySelectorAll('[data-supporttri]')];
  assert.ok(tris.length > 0, 'support marks drawn');
  for (const t of tris) {
    const m = /^M([\d.\-]+),([\d.\-]+) l(-?[\d.]+),(-?[\d.]+) l(-?[\d.]+),(-?[\d.]+) z$/.exec(t.getAttribute('d'));
    assert.ok(m, t.getAttribute('d'));
    const [ax, ay] = [+m[1], +m[2]];
    const b1 = [ax + +m[3], ay + +m[4]], b2 = [b1[0] + +m[5], b1[1] + +m[6]];
    const mid = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2];
    if (t.getAttribute('data-supporttri') === '+y') assert.ok(ay < mid[1] && Math.abs(ax - mid[0]) < 1e-9, 'apex above its base (screen y down = +Y)');
    else assert.ok(ax > mid[0] && Math.abs(ay - mid[1]) < 1e-9, 'apex right of its base (+X)');
  }
});

test('4) Does not close: red sign at the right end of the tab row (→ Checks) and on the plan; none when it closes', () => {
  const ok = items();
  const box0 = form(ok, FLR);
  assert.ok(!box0.querySelector('[data-notclosed]'), 'closes: no sign');
  const its = items();
  its[2].inputs.level.fx = '48.4';
  oneSidedTd4(its[2].inputs);
  const r = currentOutputs(da, its[2], its);
  const nc = notClosedOf(r);
  assert.ok(nc && nc.title === 'Does not close' && nc.count >= 1);
  const box = form(its, FLR);
  const sign = box.querySelector('button[data-notclosed]');
  assert.ok(sign, 'sign in the tab row');
  assert.equal(sign.style.marginLeft, 'auto');
  assert.match(sign.textContent, /^⚠ Does not close \(\d+\)$/);
  assert.ok(box.querySelector('g[data-notclosed]'), 'sign on the plan');
  sign.click();
  assert.ok(box.textContent.includes('Analysis checks'), 'opens the Checks tab');
  // project list badge uses the same words
  assert.equal(da.failingSummary(r).text, 'Does not close');
});

test('Item 6 (a): TD4 set one-sided by hand is flagged — line 4 passes into it from the other edge and its run is left open by ≈ P; TD3 / Roof TD2 are not', () => {
  for (const fx of ['20', '48.4']) {
    const its = items();
    its[2].inputs.level.fx = fx;
    oneSidedTd4(its[2].inputs);
    const w = currentOutputs(da, its[2], its).warnings.filter(x => x.code === 'td-pass-through');
    assert.equal(w.length, 1, fx + ': ' + w.map(x => x.msg).join(' | '));
    assert.match(w[0].msg, /^TD TD4: line 4 also enters TD TD4 from its other edge carrying \d+ lb, and the run on line 4 is left open by \d+ lb/);
    assert.match(w[0].msg, /Check whether TD TD4 is needed/);
    const roof = currentOutputs(da, its[1], its).warnings.filter(x => x.code === 'td-pass-through');
    assert.deepEqual(roof, [], 'Roof: none');
  }
  // the numbers of the diagnosis: 33 lb in from the other edge, 42 lb open at 48.4 k
  const its = items(); its[2].inputs.level.fx = '48.4'; oneSidedTd4(its[2].inputs);
  const msg = currentOutputs(da, its[2], its).warnings.find(x => x.code === 'td-pass-through').msg;
  assert.match(msg, /carrying 33 lb, and the run on line 4 is left open by 42 lb \(load into the TD ≈ 42 lb\)/);
});

test('Item 6 (b, V3): automatic load lines — line 4 is "both" (chord of two diaphragms), TD4 has no disrupted force, line 4 closes at any load', () => {
  for (const fx of ['20', '48.4', '100']) {
    const its = items();
    its[2].inputs.level.fx = fx;
    const r = currentOutputs(da, its[2], its);
    assert.equal(notClosedOf(r), null, fx + ' k closes');
    const td4 = r.tds.find(t => t.mark === 'TD4');
    assert.deepEqual(td4.loadLines.map(l => [l.grid, l.side]), [['4', 0]], 'line 4 from both sides');
    const run = r.tdRuns.find(t => t.mark === 'TD4' && t.caseId === 'y-E');
    assert.ok(Math.abs(run.skill.td_P1) < 1e-6, 'P = 0 (42 − 42 at the high edge)');
    assert.ok(r.warnings.some(w => /TD TD4: no disrupted force/.test(w.msg)));
    assert.ok(!r.warnings.some(w => w.code === 'td-pass-through'), 'nothing to warn about');
    const cs = r.analysis.cases.find(c => c.id === 'y-E');
    const m = cs.members.find(x => x.family === 'chord' && Math.abs(x.at - 72) < 1e-6);
    const line4 = m.runs.find(u => u.from < 100 && u.to > 109);
    assert.ok(Math.abs(line4.residual) < 0.01, 'line 4 left open ' + line4.residual);
  }
});

test('Item 6 (b, V1): the chord force of a line shared by two diaphragms is the net of both (= the member run)', () => {
  const its = items(); its[2].inputs.level.fx = '48.4';
  const r = currentOutputs(da, its[2], its);
  const cs = r.analysis.cases.find(c => c.id === 'y-E');
  const n = chordForce(cs, 72, 100, '-');
  assert.match(n.how, /^net of 2 pieces/);
  const m = cs.members.find(x => x.family === 'chord' && Math.abs(x.at - 72) < 1e-6);
  const run = m.runs.find(u => u.from < 100 && u.to > 109);
  const at100 = run.points.find(([p]) => Math.abs(p - 100) < 1e-6)[1];
  assert.ok(Math.abs(n.N - at100) < 0.5, 'net ' + n.N + ' vs member run ' + at100);
});

console.log(passed + ' passed');
