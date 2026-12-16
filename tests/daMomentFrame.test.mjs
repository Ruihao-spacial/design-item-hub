// Diaphragm Analysis with a steel moment frame from Shear Wall Design (user 2026-12-16, plan
// swd-moment-frame-cross-beam.md part C). The frame is an SWD wall row (systemType 'smf'), so DA places it like a wall.
// Rules: on its own line the frame takes the line force (SWD's shares); in an offset line of resistance the frames take
// the whole group force, the walls none (C1); the collector unloads along the bay like a wall (C2, no member change);
// plan label / colour, Walls table "moment frame", no plf for a frame; note on R / Ω₀ / C_d (link-frame).
// Base: book Ex 3.3 linked (offset line B/C), as in tests/diaphragmAnalysisLink.test.mjs.
// Run: node tests/daMomentFrame.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { swdExtract, linkedWalls } = await import('../src/modules/tdWallLink.js');
const { parsePlan } = await import('../src/modules/tdGeometry.js');
const { calcAll, planWithLinks } = await import('../src/modules/diaphragmAnalysis.js');
const { bookToInputs } = await import('./td-book/src/toInputs.mjs');
const { calcAll: swdCalc } = await import('../src/modules/shearWallCalc.js');

const swdMod = getModule('shear_wall_design');
const clone = v => JSON.parse(JSON.stringify(v));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n       ')); process.exitCode = 1; }
}
function swdDefaults() {
  let saved = null;
  const c = document.createElement('div');
  swdMod.renderForm(c, null, (x) => { saved = clone(x); }, [], () => {});
  [...c.querySelectorAll('button')].find(b => /Calculate/.test(b.textContent)).dispatchEvent(new window.Event('click'));
  return saved;
}
// Ex 3.3: lines A (SW2), B (SW1), C (SW3, SW4); offset line B/C. frames: { wallId: frameType }
function linked33({ frames = {}, group = true } = {}) {
  const def = swdDefaults();
  const roof = def.levels[0]; roof.name = 'Roof'; def.levels = [roof];
  const proto = clone(def.directions[0].lines[0].walls[0] || {});
  const W = (id, mark, pos, len) => ({ ...clone(proto), id, mark, levelId: roof.id, position: pos, length: len,
    ...(frames[id] ? { systemType: 'smf', frameType: frames[id], mark: mark.replace('SW', 'MF') } : {}) });
  def.directions = [{ ...clone(def.directions[0]), id: 'dir-ew', name: 'E-W', lines: [
    { id: 'ln-A', name: 'A', totalLength: 0, levelLoads: {}, walls: [W('w2', 'SW2', 30, 10)] },
    { id: 'ln-B', name: 'B', totalLength: 0, levelLoads: {}, walls: [W('w1', 'SW1', 0, 8)] },
    { id: 'ln-C', name: 'C', totalLength: 0, levelLoads: {}, walls: [W('w3', 'SW3', 32, 8), W('w4', 'SW4', 85, 15)] },
  ] }];
  const inputs = bookToInputs(JSON.parse(fs.readFileSync(new URL('./td-book/Ex3.3.json', import.meta.url), 'utf8')));
  inputs.loads[0].kind = 'E';
  inputs.walls = []; inputs.level = { name: 'Roof', fx: '' }; inputs.refs = { wallSource: 'swd-1' };
  inputs.wallLink = { dirMap: { 'dir-ew': 'x' }, origins: {}, groups: group ? [{ id: 'g1', name: 'B/C', lineIds: ['ln-B', 'ln-C'], exclude: [] }] : [] };
  const lw = linkedWalls(inputs, parsePlan(inputs), swdExtract(def));
  for (const l of lw.lines) def.directions[0].lines.find(x => x.id === l.lineId).totalLength = l.planLength;
  const swd = swdExtract(def);
  const r = calcAll(inputs, { wallSource: swd });
  const d2 = clone(def);
  for (const lf of r.lineForces || []) d2.directions[0].lines.find(x => x.id === lf.swdLineId).levelLoads = { [roof.id]: { seismic: String(lf.E || 0), wind: '0' } };
  const swdWalls = swdCalc(d2).perDirection[0].perLine.flatMap(l => l.perLevel[0].walls);
  const daWalls = r.analysis.cases[0].lines.flatMap(l => l.walls || []);
  return { r, inputs, def, swd, lw, swdWalls, plan: planWithLinks(inputs, { wallSource: swd }).plan, daWall: m => daWalls.find(w => w.mark === m) };
}
const okChecks = (r) => r.checks.filter(c => !c.ok).map(c => c.msg);

test('existing behaviour kept: no frame → no link-frame note, no frame flag', () => {
  const { r, lw } = linked33();
  assert.ok(!lw.issues.some(i => i.code === 'link-frame'));
  assert.ok(!r.analysis.cases[0].lines.flatMap(l => l.walls || []).some(w => w.frame));
});

test('frame on its own line (A): DA places it, takes the whole line A force; plan type and note; same force in SWD; closes', () => {
  const ref = linked33();
  const { r, lw, plan, swdWalls, daWall } = linked33({ frames: { w2: 'OMF' } });
  const mf = lw.walls.find(w => w.mark === 'MF2');
  assert.equal(mf.type, 'smf'); assert.equal(mf.frameType, 'OMF');
  assert.equal(plan.walls.find(w => w.mark === 'MF2').frameType, 'OMF');
  const note = lw.issues.find(i => i.code === 'link-frame');
  assert.ok(note && note.info && /MF2 \(OMF, line A\)/.test(note.msg), note && note.msg);
  assert.equal(daWall('MF2').frame, true);
  // line A has only the frame: its force is the same as with SW2 (the frame takes it all)
  assert.ok(Math.abs(daWall('MF2').share - ref.daWall('SW2').share) < 1, daWall('MF2').share + ' vs ' + ref.daWall('SW2').share);
  assert.ok(Math.abs(swdWalls.find(w => w.mark === 'MF2').shareExact_1E * 1000 - daWall('MF2').share) < 2, 'SWD frame V = DA force');
  assert.deepEqual(okChecks(r), []);
});

test('frame in the offset line B/C (C1): MF1 takes the whole group force, SW3 / SW4 none; closes; SWD designs the same', () => {
  const { r, daWall, swdWalls } = linked33({ frames: { w1: 'SMF' } });
  const o = r.analysis.cases[0].offset;
  const g = o.groups[0];
  const total = daWall('MF1').share + daWall('SW3').share + daWall('SW4').share;
  assert.ok(total > 1000, 'group carries load: ' + total);
  assert.ok(Math.abs(daWall('MF1').share - total) < 1, 'frame takes the group: ' + daWall('MF1').share + ' of ' + total);
  assert.ok(Math.abs(daWall('SW3').share) < 1 && Math.abs(daWall('SW4').share) < 1);
  assert.ok(o.converged, 'converged'); void g;
  assert.deepEqual(okChecks(r), []);
  assert.ok(Math.abs(swdWalls.find(w => w.mark === 'MF1').shareExact_1E * 1000 - daWall('MF1').share) < 2, 'SWD frame V = DA force');
});

test('DA plan and PDF with a frame: plan label "MF2 SMF frame"; line table "moment frame (V only)" instead of plf', () => {
  const { inputs, def, swd, r } = linked33({ frames: { w2: 'SMF' } });
  const da = getModule('diaphragm_analysis');
  const box = document.createElement('div');
  da.renderForm(box, clone(inputs), () => {}, [{ id: 'swd-1', type: 'shear_wall_design', label: 'SWD', customName: '', inputs: def, outputs: {}, schemaVersion: swdMod.schemaVersion }], () => {}, {});
  const click = t => { const b = [...box.querySelectorAll('button')].find(x => x.textContent.startsWith(t)); if (b) b.dispatchEvent(new window.Event('click')); };
  click('Plan');
  const svgTxt = [...box.querySelectorAll('svg')].map(x => x.outerHTML).join('');
  assert.ok(svgTxt.includes('MF2 SMF frame'), 'plan label');
  const rr = { ...r, plan: r.plan || planWithLinks(inputs, { wallSource: swd }).plan };
  const txt = JSON.stringify(da.pdfSections({ ...clone(inputs), pdfReport: 'detailed' }, rr));
  assert.ok(txt.includes('moment frame (V only)'), 'PDF line table: ' + (txt.match(/MF2[^"]{0,60}/) || [''])[0]);
});

console.log(passed + ' passed');
