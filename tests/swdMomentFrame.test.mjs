// Steel moment frame at a location, design deferred (user 2026-12-16, plan swd-moment-frame-cross-beam.md part A).
// Wall row systemType 'smf' (frameType SMF / IMF / OMF): position = left column, length = bay. Rules: the frame takes the
// whole story shear of its line at its story (A1); column forces = gravity by statics ± V·h / L, every combination
// (A2, approximate); any story — columns go down like wall ends, what lands between the columns goes to them by statics
// (A4); no nailing / hardware / posts / drift.
// Run: node tests/swdMomentFrame.test.mjs
import assert from 'assert/strict';
import { checkShearWallItem } from '../scripts/lib/shearWallLoadCheck.mjs'; // sets up the stand-in DOM
import { calcAll } from '../src/modules/shearWallCalc.js';
import { shearWallDesign, frameRows, wallScheduleRows, driftSummaryRows } from '../src/modules/shearWallDesign.js';
import { renderElevation } from '../src/modules/shearWallElevation.js';
import { pinDesign } from '../src/modules/shearWallPin.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' expected ' + b + ' ± ' + tol + ', got ' + a);
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message)); process.exitCode = 1; }
}

const W = (id, lv, pos, len, extra = {}) => ({ id, mark: id, levelId: lv, position: pos, length: len, wallDLTypeId: '', nailingPattern: '',
  anchorageLeftOverride: '', anchorageRightOverride: '', postLeftOverride: '', postRightOverride: '', openings: [], method: 'segmented', systemType: 'sheathed', ...extra });
const MF = (id, lv, pos, len, type = 'SMF') => W(id, lv, pos, len, { systemType: 'smf', frameType: type });
const P = (id, lv, pos) => ({ id, mark: id, levelId: lv, position: pos, anchorageOverride: '', postOverride: '' });
// Roof story FTF 8 ft (1.5 k), 2nd Floor story FTF 9 ft (2.0 k); floor plate 12" between them; ground depth blank.
function model({ walls, loadType = 'wind', supportPosts = [], distribution = '', gravity = {} }) {
  const lv = loadType === 'wind' ? { r: { wind: '1.5' }, f2: { wind: '2.0' } } : { r: { seismic: '1.5' }, f2: { seismic: '2.0' } };
  return { sds: loadType === 'wind' ? '' : '1.0', loadType, wallThickness: '4', species: 'DF-L', woodGrade: 'dfir_no1', postGrade: 'dfir_pt_no1', wallDLTypes: [],
    sheathing: 'ply', alphaS: '1.0', refs: {}, omega0: '2.5', cd: '4', ie: '1.0', riskCategory: 'II', distribution,
    levels: [{ id: 'r', name: 'Roof', floorToFloor: 8, floorClearSpan: '16', anchorageType: 'auto' },
      { id: 'f2', name: '2nd Floor', floorToFloor: 9, floorClearSpan: '16', anchorageType: 'auto', floorPlateDepth: '12' }],
    directions: [{ id: 'd', name: 'N-S', rho: 1, lines: [{ id: 'l', name: 'A', totalLength: 30, wallThickness: '', levelLoads: lv,
      walls, beams: [], supportPosts, gravityLoads: gravity }] }] };
}
const lineOf = (inputs) => calcAll(inputs).perDirection[0].perLine[0];
const wall = (ln, mark) => ln.perLevel.flatMap(pl => pl.walls).find(w => w.mark === mark);
const N = (w, side, key = '1.0W') => { const c = (w.accumPerCombo || w.combos)[key]; return side === 'left' ? c.comprLeft - c.tensionLeft : c.comprRight - c.tensionRight; };
const failing = (ln) => ln.checks.filter(c => c.status === 'fail').map(c => c.id + ': ' + JSON.stringify((c.rows || []).filter(r => r.status === 'fail').slice(0, 2)));
const warnTypes = (ln) => ln.loadPathAudit.warnings.map(w => w.type);

test('frame MF-1 (2nd Floor, bay 6–16) takes the story shear 3.5 k; roof wall U (8–12) sits on the frame beam; columns ∓4.5 k = ∓(3.15 + 1.35); ΣFy, ΣM = 0; checks pass', () => {
  const ln = lineOf(model({ walls: [W('U', 'r', 8, 4), MF('MF-1', 'f2', 6, 10)] }));
  const F = wall(ln, 'MF-1'), U = wall(ln, 'U');
  assert.equal(F.method, 'frame');
  near(F.shareExact_1W, 3.5, 1e-9, 'V frame');
  near(U.shareExact_1W, 1.5, 1e-9);
  // U: T = C = 1.5 × (8 + 1) / 4 = 3.375 k at x 8 / 12 → frame beam, lever rule to columns at 6 / 16
  assert.deepEqual(ln.wallDeliveries.filter(d => d.wallId === 'U').map(d => d.receiver.type), ['frame_beam', 'frame_beam']);
  // frame own: V·h / L = 3.5 × 9 / 10 = 3.15; from U: 3.375 × 4 / 10 = 1.35
  near(N(F, 'left'), -4.5, 1e-9, 'left column'); near(N(F, 'right'), 4.5, 1e-9, 'right column');
  near(N(F, 'left') + N(F, 'right'), 0, 1e-9, 'ΣFy');
  near(1.5 * (8 + 1 + 9) + 2.0 * 9 + N(F, 'left') * 10, 0, 1e-9, 'ΣM about the right column'); // 45 k·ft = 4.5 × 10
  assert.equal(F.anchorageLeft, null); assert.equal(F.postLeft, null);
  assert.ok(!warnTypes(ln).includes('unsupported_wall'));
  assert.deepEqual(failing(ln), []);
});

test('wood wall on the same line and story as a frame: frame takes all, wall 0 + warning', () => {
  const ln = lineOf(model({ walls: [W('U', 'r', 8, 4), MF('MF-1', 'f2', 6, 10), W('B', 'f2', 20, 6)] }));
  near(wall(ln, 'MF-1').shareExact_1W, 3.5, 1e-9); near(wall(ln, 'B').shareExact_1W, 0, 1e-12);
  assert.ok(warnTypes(ln).includes('frame_with_walls'));
  assert.deepEqual(failing(ln), []);
});

test('frame at the upper story over two posts: columns go down the posts; deflection method line runs; drift row = deferred', () => {
  const ln = lineOf(model({ distribution: 'deflection', walls: [MF('MF-2', 'r', 0, 10, 'OMF'), W('B', 'f2', 0, 10)], supportPosts: [] }));
  const F = wall(ln, 'MF-2');
  near(F.shareExact_1W, 1.5, 1e-9);
  // columns at 0 / 10 land on the ends of B below
  assert.deepEqual(ln.wallDeliveries.filter(d => d.wallId === 'MF-2').map(d => d.receiver.type), ['wall_end', 'wall_end']);
  near(N(F, 'right'), 1.5 * 9 / 10, 1e-9, 'V·(8 + 1) / 10');
  assert.equal(F.frame.type, 'OMF'); assert.equal(F.frame.R, 3.5);
  assert.deepEqual(failing(ln), []);
  const ln2 = lineOf(model({ walls: [MF('MF-2', 'r', 0, 10), W('B', 'f2', 20, 6)], supportPosts: [P('P-1', 'f2', 0), P('P-2', 'f2', 10)] }));
  assert.deepEqual(ln2.wallDeliveries.filter(d => d.wallId === 'MF-2').map(d => d.receiver.type), ['post', 'post']);
  assert.deepEqual(failing(ln2), []);
});

test('seismic: frame V at ASD 0.7ρE, Ω₀ V with the frame type Ω₀ 3; column Ω₀ combos use the project Ω₀ (G12 passes); story drift deferred', () => {
  const ln = lineOf(model({ loadType: 'seismic', walls: [W('U', 'r', 8, 4), MF('MF-1', 'f2', 6, 10)] }));
  const F = wall(ln, 'MF-1');
  near(F.frame.Vasd.E, 0.7 * 3.5, 1e-9); near(F.frame.Vomega.asd, 0.7 * 3 * 3.5, 1e-9);
  assert.equal(F.frame.projectOmega0, 2.5);
  const row = ln.drift.rows.find(r => r.levelId === 'f2');
  assert.equal(row.frameDeferred, 'MF-1'); assert.equal(row.seismic, undefined);
  assert.deepEqual(failing(ln), []);
});

test('item opens: form, results, PDF sections, elevations; frame table, schedule row DEFERRED, drift row, elevation draws MF', () => {
  const inputs = model({ loadType: 'seismic', walls: [W('U', 'r', 8, 4), MF('MF-1', 'f2', 6, 10)] });
  const rep = checkShearWallItem({ inputs, schemaVersion: shearWallDesign.schemaVersion });
  assert.ok(rep.ok, rep.error);
  const ln = rep.outputs.perDirection[0].perLine[0];
  const fr = frameRows(ln);
  assert.equal(fr.length, 1); assert.equal(fr[0][0], 'MF-1'); assert.equal(fr[0][1], 'SMF (8 / 3 / 5.5)'); assert.equal(fr[0][3], '6.00 / 16.00');
  const sched = wallScheduleRows(ln.perLevel.find(p => p.levelId === 'f2'));
  assert.equal(sched[0][11], 'DEFERRED');
  assert.ok(driftSummaryRows(ln).some(r => /moment frame/.test(r[7])));
  const secs = shearWallDesign.pdfSections(inputs, rep.outputs);
  assert.ok(secs.some(x => /Moment frames — design deferred/.test(String(x.title))));
  const c = document.createElement('div');
  const h = renderElevation(c, JSON.parse(JSON.stringify(inputs.directions[0].lines[0])), inputs.levels, [], {});
  h.showResults(ln); h.drawSVG();
  assert.ok(/MF-1 SMF/.test(c.textContent));
  h.destroy();
});

test('pin design leaves a moment frame alone (no nailing / hardware overrides written)', () => {
  const inputs = model({ walls: [W('U', 'r', 8, 4), MF('MF-1', 'f2', 6, 10)] });
  const out = calcAll(inputs);
  const r = pinDesign(inputs, out);
  const f = inputs.directions[0].lines[0].walls.find(w => w.id === 'MF-1');
  assert.equal(f.nailingPattern, ''); assert.equal(f.anchorageLeftOverride, '');
  void r;
});

console.log(passed + ' passed');
