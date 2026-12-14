// Shear Wall Design: line loads from Diaphragm Analysis that are not current (user 2026-12-10, shearWallDaStatus.js).
// A DA that does not pass (plan errors, a failed check, a held case) is fixed in the DA: SWD lists its failures and the
// loads it still uses, and "Update from linked items" does NOT take that DA's loads until it passes. A DA that passes and
// sent new loads → "not updated", Update takes them. Lists, one row each. Project 26998 fixtures; the failing case is the
// 26011-Main one: 2nd Floor F_x 20 → 48.4 k leaves line 4 open at TD4 (42 lb), N-S seismic held.
// Run: node tests/swdDaStatus.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { linkProblems, linkChanges, applyLinkUpdates, currentOutputs, withResultsCache } = await import('../src/results.js');
const { daLinkProblems, daProblemRows } = await import('../src/modules/shearWallDaStatus.js');

const clone = v => JSON.parse(JSON.stringify(v));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}

const swdMod = getModule('shear_wall_design'), da = getModule('diaphragm_analysis');
const names = { 't98-swd.json': 'Shear Walls', 't98-roof.json': 'Diaphragm - Roof Level', 't98-2nd.json': 'Diaphragm - 2nd Floor' };
const project = () => Object.keys(names).map(f => { const j = load(f); return { id: j.id, type: j.type, customName: names[f], schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
// the SWD item after "Update from linked items" (and save)
const updated = items => { const s = items[0]; return [{ ...s, inputs: applyLinkUpdates(swdMod, s.inputs, items, s.id) }, ...items.slice(1)]; };
const kinds = ps => ps.map(p => p.kind);
// The failing example (DA item 6, 2026-12-11): since V3 the automatic load lines close 26998 at any F_x, so TD4's load
// line on grid 4 is set by hand to one side (+) — the case before the fix (42 lb left open at 48.4 k)
const oneSidedTd4 = inp => { const g4 = inp.grids.find(g => g.name === '4'); const t = inp.tds.find(x => x.mark === 'TD4'); t.loadsMode = 'manual'; t.loads = [{ gridId: g4.id, side: '+' }]; };
const failing2nd = () => { const items = updated(project()); items[2].inputs.level.fx = '48.4'; oneSidedTd4(items[2].inputs); return items; };

test('Saved 26998 SWD is behind a passing DA: "not updated", one row per load', () => {
  const items = project();
  const ps = linkProblems(swdMod, items[0], items);
  assert.deepEqual(kinds(ps), ['notUpdated']);
  assert.equal(ps[0].source, 'Diaphragm - 2nd Floor');
  // 8 since 2026-12-14 (TD5 takes TD6's reaction on line 2: every E-W line moves a few lb; the fixture's SWD loads are older)
  assert.equal(ps[0].pending.length, 8);
  assert.ok(ps[0].pending.includes('E-W 2 @ 2nd Floor 1.0E: 6.393 → 10.596 k'), ps[0].pending.join(' | '));
  assert.ok(ps[0].pending.every(r => { const m = / ([\d.\-]+) → ([\d.\-]+) k$/.exec(r); return m && m[1] !== m[2]; }), 'every row shows its change');
  assert.equal(linkChanges(swdMod, items[0], items).filter(c => c.daLoad).length, 8, 'the same rows, tagged daLoad');
});

test('After Update: no problem', () => {
  const items = updated(project());
  assert.deepEqual(linkProblems(swdMod, items[0], items), []);
});

test('A DA that does not pass (26011-Main 2nd Floor, F_x 48.4 k): fix it there — failures, held loads, pending count', () => {
  const items = failing2nd();
  const ps = linkProblems(swdMod, items[0], items);
  assert.deepEqual(kinds(ps), ['daFails']);
  const p = ps[0];
  assert.equal(p.source, 'Diaphragm - 2nd Floor');
  assert.ok(p.failures.length >= 1 && p.failures.every(f => typeof f === 'string' && f.length), 'its failed checks listed');
  assert.equal(p.held.length, 1);
  assert.match(p.held[0].title, /^Seismic line loads along N-S at 2nd Floor are held/);
  assert.deepEqual(p.held[0].rows.slice(0, 2), ['A = 3.65 k', 'B = 5.49 k']);
  assert.ok(p.held[0].rows.includes('G = 20.26 k') && p.held[0].rows.includes('M = 8.61 k'));
  assert.equal(p.pending.length, 8, 'E-W loads changed but wait for the DA');
});

test('Update does not take the loads of a DA that does not pass (the problem cannot be updated away)', () => {
  const items = failing2nd();
  const before = clone(items[0].inputs);
  const after = updated(items);
  assert.deepEqual(after[0].inputs.directions.map(d => d.lines.map(l => l.levelLoads)), before.directions.map(d => d.lines.map(l => l.levelLoads)), 'no load changed');
  assert.deepEqual(kinds(linkProblems(swdMod, after[0], after)), ['daFails'], 'still listed');
  // once the DA passes again (automatic load lines back): its 48.4 k loads are "not updated", and Update takes them
  after[2].inputs.tds.find(x => x.mark === 'TD4').loadsMode = 'auto';
  assert.deepEqual(kinds(linkProblems(swdMod, after[0], after)), ['notUpdated']);
  const again = updated(after);
  assert.deepEqual(linkProblems(swdMod, again[0], again), []);
});

test('DA plan errors: fails, all loads at that level listed as still used', () => {
  const items = updated(project());
  items[1].inputs.outline = items[1].inputs.outline.slice(0, 2);
  const ps = linkProblems(swdMod, items[0], items);
  assert.deepEqual(kinds(ps), ['daFails']);
  assert.equal(ps[0].source, 'Diaphragm - Roof Level');
  assert.match(ps[0].held[0].title, /^All line loads at Roof \(nothing is analysed\)/);
  assert.ok(ps[0].held[0].rows.length > 0 && ps[0].held[0].rows.every(r => /^(N-S|E-W) .+: 1\.0E = .+, 1\.0W = /.test(r)));
});

test('PDF / tooltip rows: one row per failure, per held load and per pending load', () => {
  const rows = daProblemRows(linkProblems(swdMod, failing2nd()[0], failing2nd()));
  assert.equal(rows[0][0], 'Diaphragm - 2nd Floor');
  assert.ok(rows.some(r => r[1].startsWith('✗ ')));
  assert.ok(rows.some(r => r[1].trim() === 'A = 3.65 k'));
  assert.ok(rows.some(r => /8 other line loads changed there; they are updated once it passes/.test(r[1])));
});

test('Project list: the failing DA item itself shows a badge; a passing one does not', () => {
  const items = failing2nd();
  const f = da.failingSummary(currentOutputs(da, items[2], items));
  assert.ok(f && f.text === 'Does not close' && /^✗ /.test(f.tip));
  assert.equal(da.failingSummary(currentOutputs(da, items[1], items)), null);
});

test('One results cache per render pass: a DA is calculated once', () => {
  const items = failing2nd();
  let calls = 0;
  const orig = da.calc;
  da.calc = (...a) => { calls++; return orig.apply(da, a); };
  try {
    withResultsCache(() => { linkProblems(swdMod, items[0], items); linkChanges(swdMod, items[0], items); currentOutputs(da, items[2], items); });
  } finally { da.calc = orig; }
  assert.ok(calls <= 4, 'calls ' + calls + ' (2 DA items, each once per chain)');
});

test('An SWD item that ticks no DA item has none; other modules have none', () => {
  const items = project();
  delete items[0].inputs.refs.diaphragmSources;
  assert.deepEqual(linkProblems(swdMod, items[0], items), []);
  assert.deepEqual(linkProblems(da, items[1], items), []);
});

test('Pure: a held wind case, a level not in SWD skipped, a blank entered load shown as none', () => {
  const inputs = { levels: [{ id: 'r', name: 'Roof' }], directions: [{ id: 'd', name: 'N-S', lines: [{ id: 'a', name: 'A', levelLoads: { r: { seismic: '2', wind: '' } } }] }] };
  const ps = daLinkProblems(inputs, [{ id: 'x', level: 'Roof', lineForces: [{ swdDirId: 'd', swdLineId: 'a', E: 2, W: null }], failures: ['TD1 open'] },
    { id: 'y', level: 'Attic', planErrors: 3, lineForces: [] }], [], () => 'DA');
  assert.equal(ps.length, 1);
  assert.match(ps[0].held[0].title, /^Wind line loads along N-S at Roof are held/);
  assert.deepEqual(ps[0].held[0].rows, ['A = — (none entered)']);
});

console.log(passed + ' passed');
