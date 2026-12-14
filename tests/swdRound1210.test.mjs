// Shear Wall Design, user requests 2026-12-10:
//  1) an item with a line that has no walls can be saved (the calc runs; a line with load and no wall fails G2);
//  2) wall dead load types can take their psf from a Flat Load assembly (dead load), with the update notice;
//  3) a new line can be added on a grid of the linked Diaphragm Analysis plan (name, length, plan start).
// Run: node tests/swdRound1210.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { shearWallDesign } = await import('../src/modules/shearWallDesign.js');
const { validateEngineeringInputs } = await import('../src/validation.js');
const { gridChoicesForDir, lineFromGrid, planViewOf } = await import('../src/modules/shearWallPlanLink.js');

const clone = v => JSON.parse(JSON.stringify(v));
// the stand-in DOM has a read-only select.value: pick the option, then fire change
const pick = (sel, v) => { for (const o of sel.querySelectorAll('option')) { if (o.value === v) o.setAttribute('selected', ''); else o.removeAttribute('selected'); } sel.dispatchEvent(new window.Event('change')); };
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}
const load = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const migrate = j => shearWallDesign.migrate({ schemaVersion: j.schemaVersion, inputs: clone(j.inputs || j) }).inputs;
const sample = () => migrate(load('./fixtures/shearwall-sample.json'));
const t98 = () => migrate(load('./fixtures/da-user/t98-swd.json'));

test('1) A line with no walls can be saved; with load and no wall its story-shear check (G2) fails', () => {
  const inputs = sample();
  const ln = inputs.directions[0].lines[0];
  ln.walls = []; ln.beams = []; ln.supportPosts = [];
  const errs = validateEngineeringInputs('shear_wall_design', inputs);
  assert.ok(!errs.some(e => /wall segment/.test(e)), errs.join(' | '));
  const out = shearWallDesign.calc(clone(inputs));
  const lo = out.perDirection[0].perLine.find(l => l.lineId === ln.id);
  assert.ok(lo.checks.some(c => c.id === 'G2' && c.status === 'fail'), 'load with no wall is flagged');
  assert.ok(shearWallDesign.pdfSections(clone(inputs)).length > 0, 'the PDF still builds');
});

// a linked Flat Load item: one exterior wall assembly (dead 12.3 psf, lateral dead 12.0) and a floor
const flatLoad = (dl = 12.3) => ({ id: 'fl-1', type: 'flat_load_calculator', label: 'Flat Load', inputs: {}, outputs: { perTab: [
  { id: 'tab-f', name: 'Floor', type: 'floor', dl: 15, dlLateral: 15, llGravity: 40 },
  { id: 'tab-w', name: 'Ext wall', type: 'extWall', dl, dlLateral: dl - 0.3, llGravity: 0 },
] } });

test('2) Wall DL type from a Flat Load assembly: picked in Setup (wall assemblies first), psf = its dead load, greyed out', () => {
  const inputs = sample();
  inputs.refs = { ...(inputs.refs || {}), flatLoadSource: 'fl-1' };
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, [flatLoad()], () => {});
  const t = inputs.wallDLTypes[0];
  const sel = box.querySelector('[data-wdtassembly="' + t.id + '"]');
  assert.ok(sel, 'assembly column shown when a Flat Load item is linked');
  assert.deepEqual([...sel.querySelectorAll('option')].map(o => o.value), ['', 'tab-w', 'tab-f'], 'wall assemblies first');
  pick(sel, 'tab-w');
  assert.equal(t.assemblyId, 'tab-w');
  assert.equal(t.psf, '12', 'the dead load used for walls (lateral dead load, as the gravity rows)');
  const psfIn = box.querySelector('[data-wdtassembly="' + t.id + '"]').closest('tr').querySelector('input[type=number]');
  assert.ok(psfIn.disabled, 'psf greyed out while linked');
  // the assembly changes → update notice lists it; Update copies it
  const fl = flatLoad(14.3);
  const ch = shearWallDesign.linkDiff(clone(inputs), { flatLoadSource: fl.outputs });
  const row = ch.find(c => /Wall DL type/.test(c.label));
  assert.ok(row && row.to === 14, JSON.stringify(ch));
  const upd = shearWallDesign.applyLinks(clone(inputs), { flatLoadSource: fl.outputs });
  assert.equal(upd.wallDLTypes[0].psf, '14');
  assert.deepEqual(shearWallDesign.linkDiff(upd, { flatLoadSource: fl.outputs }).filter(c => /Wall DL type/.test(c.label)), []);
  // an assembly that is gone: listed, psf kept
  const gone = { perTab: [flatLoad().outputs.perTab[0]] };
  assert.ok(shearWallDesign.linkDiff(clone(inputs), { flatLoadSource: gone }).some(c => c.missing && /Wall DL type/.test(c.label)));
  assert.equal(shearWallDesign.applyLinks(clone(inputs), { flatLoadSource: gone }).wallDLTypes[0].psf, '12');
});

test('2) No Flat Load linked: the wall DL table is as before (no assembly column)', () => {
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, sample(), () => {}, [], () => {});
  assert.ok(!box.querySelector('[data-wdtassembly]'));
});

test('3) Grids a new line can sit on (26998, grid link adopted): across the load, not used yet, natural order', () => {
  const inputs = t98();
  const ns = inputs.directions.find(d => d.name === 'N-S'), ew = inputs.directions.find(d => d.name === 'E-W');
  const a = gridChoicesForDir(inputs, ns, []);
  assert.equal(a.axis, 'x');
  assert.ok(a.grids.every(g => g.axis === 'x'));
  const names = a.grids.map(g => g.name);
  for (const used of ['A', 'B', 'C', 'D', 'E', 'G', 'H.3', 'J', 'M']) assert.ok(!names.includes(used), used + ' already a line');
  for (const free of ['O', 'F', 'H', 'K', 'L', 'P']) assert.ok(names.includes(free), free);
  const b = gridChoicesForDir(inputs, ew, []);
  assert.equal(b.axis, 'y');
  assert.ok(b.grids.map(g => g.name).includes('4') && !b.grids.map(g => g.name).includes('1'));
});

test('3) Line from a grid: name, length and start from the grid; the elevation sees the grid and its cross grids', () => {
  const inputs = t98();
  const ns = inputs.directions.find(d => d.name === 'N-S');
  const g = gridChoicesForDir(inputs, ns, []).grids.find(x => x.name === 'F');
  const line = lineFromGrid(inputs, { id: 'ln-new', name: '', totalLength: 60, walls: [], beams: [], supportPosts: [], levelLoads: {}, gravityLoads: {} }, g);
  assert.equal(line.name, 'F');
  if (Number.isFinite(g.from) && Number.isFinite(g.to)) assert.equal(line.totalLength, Math.abs(g.to - g.from));
  assert.deepEqual(inputs.planLink.lines['ln-new'], { grid: 'F', axis: 'x', at: g.at });
  ns.lines.push(line);
  if (line.planOrigin !== undefined) {
    const v = planViewOf(inputs, line);
    assert.equal(v.grid.name, 'F');
    assert.ok(v.cross.length > 0, 'cross grids on the elevation');
  }
});

test('3) Form: the "from grid…" picker adds the line (Summary tab and the line bar); not shown without a DA link', () => {
  const inputs = t98();
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, [], () => {});
  const ns = inputs.directions.find(d => d.name === 'N-S');
  const sel = box.querySelector('[data-gridline="' + ns.id + '"]');
  assert.ok(sel, 'picker next to "+ N-S Line"');
  const n0 = ns.lines.length;
  pick(sel, 'K');
  assert.equal(ns.lines.length, n0 + 1);
  assert.equal(ns.lines[n0].name, 'K');
  const box2 = document.createElement('div');
  shearWallDesign.renderForm(box2, sample(), () => {}, [], () => {});
  assert.ok(!box2.querySelector('[data-gridline]'), 'no DA link: plain + Line buttons only');
});

// §4 (user 2026-12-14): a wall change on a line that shares load through a DA offset line of resistance
const { currentOutputs } = await import('../src/results.js');
const { getModule } = await import('../src/modules/registry.js');
const t98items = () => ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => { const j = load('./fixtures/da-user/' + f); return { id: j.id, type: j.type, customName: f, schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
const swdForm = (its, edit) => {
  const saved = migrate(its[0]);
  const inputs = clone(saved);
  if (edit) edit(inputs);
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, its, () => {}, { itemId: its[0].id, savedInputs: () => saved,
    currentOutputsOf: o => currentOutputs(getModule(o.type), o, its) });
  const go = text => [...box.querySelectorAll('button')].find(b => b.textContent === text).click();
  go('E-W'); go('2');
  return box;
};

test('§4: the DA reports its offset lines of resistance by SWD line (26998: 2/3, A/B, C/D on the 2nd Floor)', () => {
  const its = t98items();
  const r = currentOutputs(getModule('diaphragm_analysis'), its[2], its);
  const nameOf = id => its[0].inputs.directions.flatMap(d => d.lines).find(l => l.id === id).name.trim();
  assert.deepEqual(r.sharedLines.map(g => g.name + ':' + g.lineIds.map(nameOf).join('+')), ['2/3:2+3', 'A/B:A+B', 'C/D:C+D']);
});

test('§4: a wall change on a shared line shows the note on that line (until saved); no change, no note', () => {
  const its = t98items();
  assert.ok(!swdForm(its).querySelector('[data-sharednote]'), 'unchanged: no note');
  const box = swdForm(its, inp => { const l3 = inp.directions.flatMap(d => d.lines).find(l => l.name.trim() === '3'); l3.walls[0].length = +l3.walls[0].length + 1; });
  const note = box.querySelector('[data-sharednote]');
  assert.ok(note, 'line 3 changed → the note on line 2 (same group)');
  assert.match(note.textContent, /Lines 2, 3 share their load through the offset line of resistance 2\/3/);
  assert.match(note.textContent, /press "Update from linked items"/);
});

test('§4: a line in no group, or an item not linked to DA, shows no note', () => {
  const its = t98items();
  const box = swdForm(its, inp => { const l1 = inp.directions.flatMap(d => d.lines).find(l => l.name.trim() === '1'); if (l1.walls[0]) l1.walls[0].length = +l1.walls[0].length + 1; });
  assert.ok(!box.querySelector('[data-sharednote]'), 'line 1 changed, line 2 shown: line 1 is not in 2/3');
  const its2 = t98items(); delete its2[0].inputs.refs.diaphragmSources;
  assert.ok(!swdForm(its2, inp => { const l3 = inp.directions.flatMap(d => d.lines).find(l => l.name.trim() === '3'); l3.walls[0].length = +l3.walls[0].length + 1; }).querySelector('[data-sharednote]'));
});

console.log(passed + ' passed');
