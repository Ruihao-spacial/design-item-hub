// Perpendicular beam under a shear wall (user 2026-12-16, plan swd-moment-frame-cross-beam.md part B).
// A beam running into / out of the page is a point on the elevation (line.crossBeams: { id, mark, levelId, position,
// name }), at the floor line under the walls of story levelId. Wall ends, post bases and Point supports of transfer
// beams at x (±0.1 ft) land on it; their force stops there and is reported per LC# with the Ω₀ envelope (beam design
// deferred). Hardware at a wall end on it follows today's rule (strap above the ground story, holdown at the ground).
// A line without perpendicular beams is unchanged (no crossBeamTransfers key — the SWD freeze proves the rest).
// Run: node tests/swdCrossBeam.test.mjs
import assert from 'assert/strict';
import { checkShearWallItem } from '../scripts/lib/shearWallLoadCheck.mjs'; // sets up the stand-in DOM
import { calcAll } from '../src/modules/shearWallCalc.js';
import { shearWallDesign, crossBeamRows } from '../src/modules/shearWallDesign.js';
import { renderElevation, renderElevationForPdf } from '../src/modules/shearWallElevation.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' expected ' + b + ' ± ' + tol + ', got ' + a);
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message)); process.exitCode = 1; }
}

const W = (id, lv, pos, len) => ({ id, mark: id, levelId: lv, position: pos, length: len, wallDLTypeId: '', nailingPattern: '',
  anchorageLeftOverride: '', anchorageRightOverride: '', postLeftOverride: '', postRightOverride: '', openings: [], method: 'segmented', systemType: 'sheathed' });
const XB = (id, lv, pos, name = '') => ({ id, mark: id, levelId: lv, position: pos, name });
const P = (id, lv, pos) => ({ id, mark: id, levelId: lv, position: pos, anchorageOverride: '', postOverride: '' });
// Roof story FTF 8 ft (wall U, 0–4 ft, 1.5 k), 2nd Floor story FTF 9 ft (wall B, 6–10 ft, 2.0 k); floor plate 12".
// U has no wall or post under it: today both ends are "Unsupported". crossBeams under U at x 0 and 4.
function model({ crossBeams, loadType = 'wind', supportPosts = [], beams = [], gravity = {} } = {}) {
  const lv = loadType === 'wind' ? { r: { wind: '1.5' }, f2: { wind: '2.0' } } : { r: { seismic: '1.5' }, f2: { seismic: '2.0' } };
  const line = { id: 'l', name: 'A', totalLength: 20, wallThickness: '', levelLoads: lv,
    walls: [W('U', 'r', 0, 4), W('B', 'f2', 6, 4)], beams, supportPosts, gravityLoads: gravity };
  if (crossBeams) line.crossBeams = crossBeams;
  return { sds: loadType === 'wind' ? '' : '1.0', loadType, wallThickness: '4', species: 'DF-L', woodGrade: 'dfir_no1', postGrade: 'dfir_pt_no1', wallDLTypes: [],
    sheathing: 'ply', alphaS: '1.0', refs: {}, omega0: '2.5',
    levels: [{ id: 'r', name: 'Roof', floorToFloor: 8, floorClearSpan: '16', anchorageType: 'auto' },
      { id: 'f2', name: '2nd Floor', floorToFloor: 9, floorClearSpan: '16', anchorageType: 'auto', floorPlateDepth: '12' }],
    directions: [{ id: 'd', name: 'N-S', rho: 1, lines: [line] }] };
}
const lineOf = (inputs) => calcAll(inputs).perDirection[0].perLine[0];
const wall = (ln, mark) => ln.perLevel.flatMap(pl => pl.walls).find(w => w.mark === mark);
const failing = (ln) => ln.checks.filter(c => c.status === 'fail').map(c => c.id);
const warnTypes = (ln) => ln.loadPathAudit.warnings.map(w => w.type);

test('today (no perpendicular beam): U ends are unsupported; the result has no crossBeamTransfers key', () => {
  const ln = lineOf(model());
  assert.ok(warnTypes(ln).includes('unsupported_wall'));
  assert.equal('crossBeamTransfers' in ln, false);
});

test('U on XB-1 (x 0) and XB-2 (x 4): ends land on them, no unsupported warning; 1.0W T = C = 1.5 × 9 / 4 = 3.375 k; ΣFy = 0; checks pass', () => {
  const ln = lineOf(model({ crossBeams: [XB('XB-1', 'r', 0, 'FB on grid 3'), XB('XB-2', 'r', 4)] }));
  assert.ok(!warnTypes(ln).includes('unsupported_wall'), JSON.stringify(ln.loadPathAudit.warnings));
  const dl = ln.wallDeliveries.filter(d => d.wallId === 'U');
  assert.deepEqual(dl.map(d => d.receiver.type), ['cross_beam', 'cross_beam']);
  assert.equal(dl[0].receiver.label, 'XB-1 (FB on grid 3)');
  const [x1, x2] = ln.crossBeamTransfers;
  near(x1.perCombo['1.0W'], -3.375, 1e-9, 'XB-1 uplift'); near(x2.perCombo['1.0W'], 3.375, 1e-9, 'XB-2 down');
  near(x1.perCombo['1.0W'] + x2.perCombo['1.0W'], 0, 1e-9, 'ΣFy of U');
  near(1.5 * 9 + x1.perCombo['1.0W'] * 4, 0, 1e-9, 'ΣM of U about its right end'); // 1.5 k × (8 + 1) = T × 4
  assert.equal(x1.loads.length, 1); assert.equal(x1.loads[0].label, 'U L');
  near(x1.envelopeT, 0.6 * 3.375, 1e-9, 'ASD 0.6W uplift');
  assert.deepEqual(failing(ln), []);
});

test("hardware at a wall end on a perpendicular beam: today's rule (strap above the ground story)", () => {
  const ln = lineOf(model({ crossBeams: [XB('XB-1', 'r', 0), XB('XB-2', 'r', 4)] }));
  const U = wall(ln, 'U');
  assert.ok(U.anchorageLeft && /MSTC/.test(U.anchorageLeft.id), 'strap: ' + (U.anchorageLeft && U.anchorageLeft.id));
});

test('post base and a transfer beam Point support land on perpendicular beams; ΣFy and checks', () => {
  // post P-1 in the roof story at x 12 (nothing below it) and BM-1 under U (0–4, Point supports at 0 and 4)
  const beams = [{ id: 'BM-1', mark: 'BM-1', levelId: 'r', position: 0, length: 4, supports: [{ id: 'bs-1', position: 0, type: 'point', anchorageOverride: '' }, { id: 'bs-2', position: 4, type: 'point', anchorageOverride: '' }] }];
  const gravity = { r: { loads: [{ id: 'gp', shape: 'point', position: 12, D: '1.0', L: '', Lr: '' }] } };
  const ln = lineOf(model({ crossBeams: [XB('XB-1', 'r', 0), XB('XB-2', 'r', 4), XB('XB-3', 'r', 12)], supportPosts: [P('P-1', 'r', 12)], beams, gravity }));
  const bt = ln.beamTransfers[0];
  assert.deepEqual(bt.supports.map(s => s.receiver.type), ['cross_beam', 'cross_beam']);
  const pp = ln.postPaths[0];
  assert.equal(pp.receiver.type, 'cross_beam');
  const x3 = ln.crossBeamTransfers.find(x => x.mark === 'XB-3');
  near(x3.perCombo['1.0D'], 1.0, 1e-9, 'post load on XB-3 (1.0D) ' + JSON.stringify(Object.keys(x3.perCombo)));
  assert.ok(pp.anchorage, 'post base hardware by the level rule');
  assert.deepEqual(failing(ln), []);
});

test('seismic: Ω₀ envelope reported (Ω₀ 2.5 > 1.0), omegaGoverns', () => {
  const ln = lineOf(model({ loadType: 'seismic', crossBeams: [XB('XB-1', 'r', 0), XB('XB-2', 'r', 4)] }));
  const x2 = ln.crossBeamTransfers[1];
  assert.ok(x2.omega.asd.C > x2.envelopeC + 1e-6, 'Ω₀ ASD C ' + x2.omega.asd.C + ' vs ASD ' + x2.envelopeC);
  assert.equal(x2.omegaGoverns, true);
  assert.deepEqual(failing(ln), []);
});

test('a perpendicular beam with nothing on it: note; duplicate at the same x: warning', () => {
  const ln = lineOf(model({ crossBeams: [XB('XB-1', 'r', 0), XB('XB-2', 'r', 4), XB('XB-9', 'r', 15), XB('XB-4', 'r', 4.05)] }));
  assert.ok(ln.loadPathAudit.notes.some(n => n.type === 'cross_beam_no_load' && n.elementId === 'XB-9'));
  assert.ok(ln.loadPathAudit.warnings.some(w => w.type === 'duplicate_cross_beam' && w.elementId === 'XB-4'));
});

test('item opens: form, results, PDF section "Perpendicular beams", elevation draws ⊠ with the mark and loads; table rows', () => {
  const inputs = model({ loadType: 'seismic', crossBeams: [XB('XB-1', 'r', 0, 'FB on grid 3'), XB('XB-2', 'r', 4)] });
  const rep = checkShearWallItem({ inputs, schemaVersion: shearWallDesign.schemaVersion });
  assert.ok(rep.ok, rep.error);
  const ln = rep.outputs.perDirection[0].perLine[0];
  const rows = crossBeamRows(ln);
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0], 'XB-1 (FB on grid 3)'); assert.equal(rows[0][3], 'U L');
  assert.match(rows[1][6], /Ω_\{0\}$/, 'Ω₀ mark when the Ω₀ ASD load governs');
  const secs = shearWallDesign.pdfSections(inputs, rep.outputs);
  assert.ok(secs.some(x => /Perpendicular beams — beam design deferred/.test(String(x.title))), 'PDF section');
  const c = document.createElement('div');
  const line = JSON.parse(JSON.stringify(inputs.directions[0].lines[0]));
  const h = renderElevation(c, line, inputs.levels, [], {});
  h.showResults(ln); h.drawSVG();
  const txt = c.textContent;
  assert.ok(/\+ Perp\. beam/.test(txt), 'toolbar button');
  assert.ok(/XB-1/.test(txt) && /XB-2/.test(txt), 'marks drawn');
  assert.equal(c.querySelectorAll('[data-xb]').length, 2, 'click targets');
  h.destroy();
  const pdf = renderElevationForPdf(inputs.directions[0].lines[0], inputs.levels, [], ln, 500);
  assert.ok(pdf);
});

console.log(passed + ' passed');
