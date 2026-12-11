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

console.log(passed + ' passed');
