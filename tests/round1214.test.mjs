// Round 2026-12-14 (user list): DA point load, SWD line height, Ω₀ mark, T/C preview view kept across lines.
// Run: node tests/round1214.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { shearWallDesign } = await import('../src/modules/shearWallDesign.js');

const clone = v => JSON.parse(JSON.stringify(v));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}
const load = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const migrate = j => shearWallDesign.migrate({ schemaVersion: j.schemaVersion, inputs: clone(j.inputs || j) }).inputs;
const sample = () => migrate(load('./fixtures/shearwall-sample.json'));

// --- Item 7: the elevation view (preview on, zoom, Forces / Hardware, combination) is kept when the line changes ---
test('7) T/C preview, zoom and the Hardware toggle stay as they were when another line is opened', () => {
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, sample(), () => {}, [], () => {});
  const btn = text => [...box.querySelectorAll('button')].find(b => b.textContent === text);
  const hwBox = () => [...box.querySelectorAll('label')].find(l => l.textContent === 'Hardware')?.querySelector('input');
  btn('N-S').click(); btn('Line A').click();
  assert.ok(btn('Preview T/C'), 'preview off at first');
  btn('Preview T/C').click();
  assert.ok(btn('Clear Preview'));
  box.querySelector('button[title^="Zoom in"]').click(); // zoom 125 %
  const hw = hwBox(); hw.checked = false; hw.dispatchEvent(new window.Event('change'));
  btn('Line B').click();
  assert.ok(btn('Clear Preview'), 'preview still on for Line B');
  assert.ok([...box.querySelectorAll('span')].some(s => s.textContent === '125%'), 'zoom kept');
  assert.equal(hwBox().checked, false, 'Hardware stays off');
  btn('Clear Preview').click();
  btn('Line C').click();
  assert.ok(btn('Preview T/C'), 'cleared preview stays cleared');
});

// --- Item 3: a support post sized by the Ω₀ ASD combination is marked "Ω₀" on the elevation (tool and PDF) ---
const { renderElevationForPdf, renderElevation } = await import('../src/modules/shearWallElevation.js');
test('3) Ω₀ mark: on posts with postGoverns = Ω₀ ASD (hardware view + legend line); none elsewhere', () => {
  const inputs = sample();
  const out = shearWallDesign.calc(clone(inputs));
  const lines = inputs.directions[0].lines, outs = out.perDirection[0].perLine;
  for (const ln of lines) {
    const lo = outs.find(l => l.lineId === ln.id);
    const omegaPosts = (lo.postPaths || []).filter(p => p.postGoverns === 'Ω₀ ASD').length;
    const hw = renderElevationForPdf(clone(ln), inputs.levels, inputs.wallDLTypes, lo, 500, 'hardware').outerHTML;
    const forces = renderElevationForPdf(clone(ln), inputs.levels, inputs.wallDLTypes, lo, 500, 'forces').outerHTML;
    assert.equal(/Ω₀/.test(hw), omegaPosts > 0, ln.name + ': hardware view');
    assert.equal(/post designed for the Ω₀ ASD combination/.test(hw), omegaPosts > 0, ln.name + ': legend');
    // user 2026-12-17: the printed end-force view (the only one printed) marks Ω₀ posts next to their name and says in
    // the legend that the forces shown are ASD; it still shows no post sizes
    assert.equal(/post designed for the Ω₀ ASD load — larger than the ASD forces shown/.test(forces), omegaPosts > 0, ln.name + ': forces legend');
    assert.ok(!/\(\d\)2x\d[^<]*Ω₀/.test(forces), ln.name + ': forces view has no post sizes');
    // transfer beams: the legend says their design is deferred (both views)
    const beams = (lo.beamTransfers || []).length > 0;
    assert.equal(/beam design deferred/.test(hw) && /beam design deferred/.test(forces), beams, ln.name + ': beam note');
    const c = document.createElement('div');
    const h = renderElevation(c, clone(ln), inputs.levels, inputs.wallDLTypes, {});
    h.showResults(lo);
    assert.equal(/post designed for the Ω₀ ASD combination/.test(c.innerHTML), omegaPosts > 0, ln.name + ': tool legend');
    h.destroy();
  }
  assert.ok(outs.some(l => (l.postPaths || []).some(p => p.postGoverns === 'Ω₀ ASD')), 'the sample has Ω₀ posts');
});

// --- Item 2: wall height per line and story (line.wallHeights) — everything on that line uses it ---
const { validateEngineeringInputs } = await import('../src/validation.js');
test('2) a line height override = that line calculated with that story height; other lines unchanged; blank = as before', () => {
  const base = sample();
  const lvl = base.levels[0], other = base.directions[0].lines[1];
  const h = (parseFloat(lvl.floorToFloor) || 10) - 1.5;
  const withOverride = clone(base); withOverride.directions[0].lines[0].wallHeights = { [lvl.id]: String(h) };
  const allAtH = clone(base); allAtH.levels[0].floorToFloor = String(h);
  const o0 = shearWallDesign.calc(clone(base)), o1 = shearWallDesign.calc(clone(withOverride)), oH = shearWallDesign.calc(clone(allAtH));
  const ln = o => o.perDirection[0].perLine;
  assert.deepEqual(ln(o1)[0], ln(oH)[0], 'line 0 = the project with that story height');
  assert.notDeepEqual(ln(o1)[0], ln(o0)[0], 'the override changes line 0');
  for (let i = 1; i < ln(o0).length; i++) assert.deepEqual(ln(o1)[i], ln(o0)[i], 'other lines unchanged');
  const w0 = ln(o1)[0].perLevel.find(pl => pl.levelId === lvl.id).walls[0];
  assert.equal(w0.floorH, h, 'wall height used by the wall');
  // blank / 0 / absent override = no change
  for (const v of ['', '0']) { const b = clone(base); b.directions[0].lines[0].wallHeights = { [lvl.id]: v }; assert.deepEqual(shearWallDesign.calc(b), o0); }
  // validation: a negative height is refused, blank is fine
  const bad = clone(base); bad.directions[0].lines[0].wallHeights = { [lvl.id]: '-2' };
  assert.ok(validateEngineeringInputs('shear_wall_design', bad).some(e => /wall height/.test(e)));
  assert.ok(!validateEngineeringInputs('shear_wall_design', withOverride).some(e => /wall height/.test(e)));
  // PDF: the line definition names the override; the elevation band shows the line's height; other lines' rows as before
  const secs = shearWallDesign.pdfSections(clone(withOverride));
  const defs = secs.filter(s => s.title === 'Line summary'); // user 2026-12-17: the line definition is in the summary
  assert.ok(defs[0].rows.some(r => /^Wall height/.test(r[0]) && r[1].startsWith(h + ' ft')), JSON.stringify(defs[0].rows));
  assert.ok(!defs[1].rows.some(r => /^Wall height/.test(r[0])));
  const elev = secs.find(s => s.elevation).elevation.renderFn().outerHTML;
  assert.ok(elev.includes(String(h)), 'elevation shows ' + h);
  assert.ok(other); // second line exists
});

test('2) the line tab: each box shows the height in use (story height by default); a change → ✎ + warning; the story height again → cleared', () => {
  const inputs = sample();
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, [], () => {});
  const btn = text => [...box.querySelectorAll('button')].find(b => b.textContent === text);
  btn('N-S').click(); btn('Line A').click();
  const lv = inputs.levels[0], story = String(parseFloat(lv.floorToFloor));
  const input = () => box.querySelector('[data-lineheight="' + lv.id + '"]');
  const pen = () => box.querySelector('[data-lineheightpen="' + lv.id + '"]');
  const warn = () => box.querySelector('[data-lineheightwarn]');
  assert.equal(input().getAttribute('value'), story, 'the story height is shown as the value');
  assert.equal(pen().hidden, true); assert.equal(warn().hidden, true);
  const lineA = inputs.directions[0].lines[0];
  input().value = '8.5'; input().dispatchEvent(new window.Event('change'));
  assert.deepEqual(lineA.wallHeights, { [lv.id]: '8.5' });
  assert.equal(pen().hidden, false, '✎ shown');
  assert.match(warn().textContent, /^ⓘ Wall height set for this line: .* 8\.5 ft \(story /);
  assert.ok(!/⚠/.test(warn().textContent), 'an information note, not a warning');
  input().value = story; input().dispatchEvent(new window.Event('change'));
  assert.equal(lineA.wallHeights, undefined, 'the story height again = no override');
  assert.equal(pen().hidden, true); assert.equal(warn().hidden, true);
  // PDF: warning section only on the changed line
  const w = clone(inputs); w.directions[0].lines[0].wallHeights = { [lv.id]: '8.5' };
  const secs = shearWallDesign.pdfSections(w);
  const hs = secs.filter(x => x.title === 'Notes' && /Wall height set for this line/.test(x.text || '')); // the line's notes list
  assert.equal(hs.length, 1);
  assert.ok(typeof hs[0].text === 'string', 'plain text (no warning colour)');
});

// --- Item 1: DA load from an adjacent diaphragm (inputs.adjacentLoads): kips as a line load on a grid between grids ---
const { defaultInputs } = await import('../src/modules/tdModel.js');
const { calcAll: daCalc, diaphragmAnalysis, planWithLinks } = await import('../src/modules/diaphragmAnalysis.js');
const { normalizeInputs } = await import('../src/modules/tdMigrate.js');
const { drawPlan, newEditorState } = await import('../src/modules/tdPlanEditor.js');
// 100 × 50 ft, F_x 100 k, walls on 1 / 2 (x = 0 / 100) and A / B (y = 50 / 0); grid C at x = 40 (wall-less, along y),
// grid D at y = 20
const daBase = (al) => {
  const i = defaultInputs(); i.level.fx = '100'; i.noLoad = { E: false, W: true };
  const g = Object.fromEntries(i.grids.map(x => [x.name, x.id]));
  i.grids.push({ id: 'gC', name: 'C', axis: 'x', at: '40', ref: false, from: '', to: '' }, { id: 'gD', name: 'D', axis: 'y', at: '20', ref: false, from: '', to: '' });
  i.walls = [['1', 0, 50], ['2', 0, 50], ['A', 0, 100], ['B', 0, 100]].map(([n, a, b], k) => ({ id: 'w' + k, line: n, mark: 'W' + k, gridId: g[n], from: String(a), to: String(b) }));
  if (al) i.adjacentLoads = [{ id: 'a1', mark: 'AL1', dir: 'y', kind: 'E', gridId: 'gC', kips: '1', fromId: '', toId: '', note: 'addition', ...(typeof al === 'function' ? {} : al) }];
  if (typeof al === 'function') al(i, g);
  return i;
};
const lineP = r => Object.fromEntries(r.analysis.cases.flatMap(c => c.lines.map(l => [c.id + ':' + l.name, l.P])));
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const memberC = r => r.analysis.cases.find(x => x.dir === 'y').members.find(m => m.name === 'C');

test('1) 1 k on grid C over the full depth: lines 1 / 2 get 600 / 400 lb by statics; C carries 0 (load spread like the diaphragm takes it); every run closes', () => {
  const a = daCalc(daBase()), b = daCalc(daBase({}));
  assert.deepEqual(b.errors, []);
  assert.equal(b.checks.filter(c => !c.ok).length, 0, b.checks.filter(c => !c.ok).map(c => c.msg).join(' | '));
  const pa = lineP(a), pb = lineP(b);
  assert.ok(near(Math.abs(pb['y-E:1']) - Math.abs(pa['y-E:1']), 600) && near(Math.abs(pb['y-E:2']) - Math.abs(pa['y-E:2']), 400), JSON.stringify(pb));
  assert.ok(near(pb['x-E:A'], pa['x-E:A']) && near(pb['x-E:B'], pa['x-E:B']), 'the other direction is untouched');
  assert.ok(Math.abs(memberC(b).runs[0].max) < 1e-6 && near(memberC(b).runs[0].residual, 0));
  const rc = b.reverse.cases.find(x => x.id === 'y-E'); // reversed run: same magnitudes
  assert.ok(near(Math.abs(rc.lines.find(l => l.name === '1').P), Math.abs(pb['y-E:1'])));
});

test('1) between grids B and D (y 0–20): 0.05 klf there; collector C peaks at 600 lb at D (50 − 20 plf over 20 ft) and closes', () => {
  const r = daCalc(daBase((i, g) => { i.adjacentLoads = [{ id: 'a1', mark: 'AL1', dir: 'y', kind: 'E', gridId: 'gC', kips: '1', fromId: g.B, toId: 'gD', note: '' }]; }));
  assert.deepEqual(r.errors, []);
  const run = memberC(r).runs[0];
  assert.ok(near(Math.abs(run.max), 600, 1e-6) && near(run.maxAt, 20, 1e-6) && near(run.residual, 0), JSON.stringify([run.max, run.maxAt]));
  assert.ok(near(r.plan.adjacentLoads[0].klf, 0.05));
});

test('1) levels: × k_D / k_C like the own load, never × Ω₀ (the walls-above Ω₀ run leaves it at 1.0); Analysis tab names it', () => {
  const j = daBase({}); j.level.diaphragmFactor = '1.5'; j.level.collectorFactor = '2';
  const r = daCalc(j);
  assert.equal(r.levelD, undefined, 'only walls above make the Ω₀ diaphragm-level run');
  assert.deepEqual(lineP(daCalc(j, {}, { noLevelD: true, aboveScaleE: 3 })), lineP(r), 'the walls-above Ω₀ factor does not touch it');
  const box = document.createElement('div');
  diaphragmAnalysis.renderForm(box, normalizeInputs(clone(j)), () => {}, [], () => {});
  [...box.querySelectorAll('button')].find(b => b.textContent === 'Analysis').dispatchEvent(new window.Event('click'));
  assert.match(box.textContent, /Includes the adjacent diaphragm load AL1 \(1\.0E as entered\) — part of the own load: × k_D \/ k_C like it, never × Ω₀/);
  assert.ok(box.querySelector('[data-adjvalues]'));
});

test('1) input errors: no grid, one end only, past the diaphragms, no load case (a support line is fine); blank kips = left out', () => {
  const codes = edit => { const i = daBase({}); edit(i, Object.fromEntries(i.grids.map(x => [x.name, x.id]))); const r = daCalc(i);
    return [...r.errors.map(e => e.code), ...r.warnings.filter(w => /^adj/.test(w.code)).map(w => w.code)]; };
  const set = o => (i) => Object.assign(i.adjacentLoads[0], o);
  assert.deepEqual(codes(set({ gridId: '' })), ['adj-grid']);
  assert.deepEqual(codes(set({ kips: '' })), ['adj-zero']);
  assert.deepEqual(codes((i, g) => set({ fromId: g.B })(i)), ['adj-between']);
  assert.deepEqual(codes((i, g) => { i.grids.push({ id: 'gF', name: 'F', axis: 'y', at: '80', ref: false, from: '', to: '' }); set({ fromId: g.B, toId: 'gF' })(i); }), ['adj-outside'], 'between B and F (y 0–80) runs past the outline');
  assert.deepEqual(codes((i, g) => set({ gridId: g['1'] })(i)), [], 'a support line (plan edge) is accepted (user 2026-12-15)');
  assert.deepEqual(codes((i, g) => set({ gridId: g['1'], fromId: g.B, toId: g.A })(i)), []);
  assert.deepEqual(codes(set({ kind: 'W' })), ['adj-noload']);
  assert.deepEqual(codes(set({ kips: '-1' })), ['adj-negative'], 'a size: negative is refused');
  // the grid and the stretch must be inside the outline: a grid off the plan, and a notch cut out of the outline
  assert.deepEqual(codes(i => { i.grids.push({ id: 'gX', name: 'X', axis: 'x', at: '140', ref: false, from: '', to: '' }); set({ gridId: 'gX' })(i); }), ['adj-outside']);
  assert.deepEqual(codes((i, g) => { i.outline = [[0, 0], [100, 0], [100, 50], [60, 50], [60, 30], [20, 30], [20, 50], [0, 50]].map(([x, y]) => ({ x: String(x), y: String(y) })); set({ fromId: g.B, toId: g.A })(i); }).filter(c => /^adj/.test(c)), ['adj-outside'], 'C at x 40 runs through the notch (y 30–50); the other plan errors of the notch are not ours');
  const w = daBase({ kind: 'W' }); w.noLoad = { E: false, W: false };
  assert.ok(daCalc(w).errors.some(e => e.code === 'adj-no-case'), 'wind load without a wind load along y');
});

test('1) Setup: one button per load kind, direction in the row, kips → klf; plan strip; PDF rows; items without one unchanged', () => {
  assert.equal(normalizeInputs(clone(daBase())).adjacentLoads, undefined, 'not added to items that have none');
  const inputs = normalizeInputs(clone(daBase()));
  const box = document.createElement('div');
  diaphragmAnalysis.renderForm(box, inputs, () => {}, [], () => {});
  const click = t => [...box.querySelectorAll('button')].find(b => b.textContent === t).dispatchEvent(new window.Event('click'));
  click('Setup'); click('Seismic loading');
  assert.equal(box.querySelectorAll('[data-addadj]').length, 1, 'one add button');
  box.querySelector('[data-addadj="E"]').dispatchEvent(new window.Event('click'));
  assert.deepEqual([inputs.adjacentLoads[0].kind, inputs.adjacentLoads[0].dir, inputs.adjacentLoads[0].mark], ['E', 'y', 'AL1']);
  assert.ok(box.querySelector('[data-adjload="AL1"]'));
  assert.ok(!/enters at/.test(box.textContent) && /applied as a line load on grid/.test(box.textContent));
  const { plan } = planWithLinks(daBase({}));
  const html = drawPlan(plan, newEditorState(), []).svg.outerHTML;
  assert.match(html, /data-adjload="AL1"/);
  assert.match(html, /AL1 0\.02 klf/);
  const sum = diaphragmAnalysis.pdfSections({ ...daBase({}), pdfReport: 'summary' });
  assert.ok(sum[0].table.rows.some(r => r[0] === 'Adjacent load AL1' && r[2] === 'kip' && /^1\.00 \(seismic along y, grid C, 0\.020 klf full depth \(0–50\)[;)]/.test(r[1]) && /never × Ω_\{0\}/.test(r[1])), JSON.stringify(sum[0].table.rows));
  assert.ok(diaphragmAnalysis.pdfSections({ ...daBase({}), pdfReport: 'detailed' }).some(s => /^Loads from an adjacent diaphragm$/.test(s.title || '')));
  assert.ok(!diaphragmAnalysis.pdfSections({ ...daBase(), pdfReport: 'summary' })[0].table.rows.some(r => /Adjacent/.test(r[0])));
});

test('1) Setup: grid pickers name grids off the plan / outside the outline on the chosen grid; this list\'s problems are shown under its title', () => {
  const i = daBase((x, g) => {
    x.grids.push({ id: 'gX', name: 'X', axis: 'x', at: '140', ref: false, from: '', to: '' }, { id: 'gF', name: 'F', axis: 'y', at: '80', ref: false, from: '', to: '' });
    x.adjacentLoads = [{ id: 'a1', mark: 'AL1', dir: 'y', kind: 'E', gridId: 'gC', kips: '1', fromId: g.B, toId: 'gF', note: '' }];
  });
  const box = document.createElement('div');
  diaphragmAnalysis.renderForm(box, normalizeInputs(clone(i)), () => {}, [], () => {});
  const click = t => [...box.querySelectorAll('button')].find(b => b.textContent === t).dispatchEvent(new window.Event('click'));
  click('Setup'); click('Seismic loading');
  assert.ok(!/Loads from an adjacent diaphragm \(E\)/.test(box.textContent), 'no (E) in the title');
  const opts = [...box.querySelectorAll('[data-adjload="AL1"] option')].map(o => o.textContent);
  assert.ok(opts.some(t => /X — off the plan/.test(t)), opts.join(' | '));
  assert.ok(opts.some(t => /F — outside the outline on grid C/.test(t)), opts.join(' | '));
  assert.ok(!opts.some(t => /C — /.test(t)), 'C is on the plan');
  const iss = box.querySelector('[data-adjissues="E"]');
  assert.match(iss.textContent, /✗ Adjacent diaphragm load AL1 on grid C between grids B and F .* is not inside the outline/);
});

const { swdExtract } = await import('../src/modules/tdWallLink.js');
test('1) a grid at the edge: on a support line the load goes straight to that line (+1000 lb, its member closes); 26998 Roof: edge grids O / A / M / P close, an offset wall line is refused', () => {
  // support line 1 (x = 0) of the simple plan: line 1 takes the 1 k itself; between B and D the member peaks at 600 lb
  const a = daCalc(daBase());
  for (const [ends, peak] of [[[], 0], [['B', 'D'], 600]]) {
    const r = daCalc(daBase((i, g) => { i.adjacentLoads = [{ id: 'a1', mark: 'AL1', dir: 'y', kind: 'E', gridId: g['1'], kips: '1', fromId: ends[0] ? g[ends[0]] : '', toId: ends[1] ? (ends[1] === 'D' ? 'gD' : g[ends[1]]) : '', note: '' }]; }));
    assert.deepEqual(r.errors, []);
    assert.equal(r.checks.filter(c => !c.ok && !c.warn).length, 0, r.checks.filter(c => !c.ok).map(c => c.msg).join(' | '));
    assert.ok(near(Math.abs(lineP(r)['y-E:1']) - Math.abs(lineP(a)['y-E:1']), 1000) && near(lineP(r)['y-E:2'], lineP(a)['y-E:2']));
    const m = r.analysis.cases.find(x => x.dir === 'y').members.find(x => x.name === '1');
    assert.ok(near(Math.abs(m.runs[0].max), peak, 1e-6), String(m.runs[0].max));
  }
  // the user's 26998 Roof (linked SWD): edge grids (O, P = free ends; A, M) close; C (offset wall line C/D) is refused
  const ld = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
  const sw = ld('t98-swd.json');
  const refs = { wallSource: swdExtract(shearWallDesign.migrate({ schemaVersion: sw.schemaVersion, inputs: clone(sw.inputs) }).inputs) };
  const roof = normalizeInputs(clone(ld('t98-roof.json').inputs));
  for (const n of ['O', 'A', 'M', 'P', 'C']) {
    const i = clone(roof); i.adjacentLoads = [{ id: 'a', mark: 'AL1', dir: 'y', kind: 'E', gridId: roof.grids.find(g => g.name === n).id, kips: '1', fromId: '', toId: '', note: '' }];
    const r = daCalc(i, refs);
    if (n === 'C') { assert.deepEqual(r.errors.map(e => e.code), ['adj-offset-line']); continue; }
    assert.deepEqual(r.errors, [], n);
    assert.equal(r.checks.filter(c => !c.ok && !c.warn).length, 0, n + ': ' + r.checks.filter(c => !c.ok && !c.warn).map(c => c.msg).join(' | '));
  }
});

// --- Item 5: calculation order on the project page (hidden order row; no database change) ---
const { sortItems, moveItem, orderRow, ORDER_TYPE } = await import('../src/itemOrder.js');
const { getModule } = await import('../src/modules/registry.js');
test('5) order: no order row = newest first (today); with one = its list, then the others oldest first (a new item goes to the bottom); moves', () => {
  const it = (id, day) => ({ id, createdAt: '2026-12-' + String(day).padStart(2, '0') + 'T00:00:00Z' });
  const items = [it('a', 1), it('b', 3), it('c', 2)];
  assert.deepEqual(sortItems(items).map(x => x.id), ['b', 'c', 'a'], 'existing project: unchanged');
  // adding to such a project first stores today's order → the new item (not in the list) shows last
  assert.deepEqual(sortItems([...items, it('new', 9)], ['b', 'c', 'a']).map(x => x.id), ['b', 'c', 'a', 'new']);
  assert.deepEqual(sortItems([...items, it('n2', 10), it('n1', 9)], ['b', 'c', 'a']).map(x => x.id), ['b', 'c', 'a', 'n1', 'n2'], 'several new: oldest first');
  // a dragged order; saving (updatedAt) never moves an item; an id no longer there is ignored
  assert.deepEqual(sortItems(items.map(x => ({ ...x, updatedAt: '2027-01-01' })), ['a', 'gone', 'c', 'b']).map(x => x.id), ['a', 'c', 'b']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 'd', 'b'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 'a', null), ['b', 'c', 'd', 'a']);
  const row = orderRow('P-1', ['a', 'b']);
  assert.deepEqual([row.type, row.project_number, row.inputs.order], [ORDER_TYPE, 'P-1', ['a', 'b']]);
});

test('5) no database change: no migration file; the order row type is no calculation module (never listed as one)', () => {
  assert.ok(!fs.readdirSync(new URL('../supabase/migrations/', import.meta.url)).some(f => /sort_order/.test(f)));
  assert.equal(getModule(ORDER_TYPE), undefined);
});

// --- Item 6: project print — one PDF, cover + contents, each calculation as its own export prints it ---
const { buildPdf } = await import('../src/pdf.js');
const pdfText = async blob => Buffer.from(await blob.arrayBuffer()).toString('latin1');
const pages = t => (t.match(/\/Type \/Page\b/g) || []).length;
{
  const j = load('./fixtures/shearwall-sample.json');
  const swd = { id: 'i1', type: 'shear_wall_design', label: 'SWD A', customName: 'SWD A', schemaVersion: j.schemaVersion, inputs: j.inputs || j, outputs: {}, enteredBy: 'R', createdAt: '2026-12-14' };
  const da = { id: 'i2', type: 'diaphragm_analysis', label: 'DA', customName: 'DA roof', schemaVersion: 2, inputs: daBase({}), outputs: {}, enteredBy: 'R', createdAt: '2026-12-14' };
  const p = { projectNumber: '99', displayNumber: '99', name: 'Test project' };
  const err = console.error; console.error = () => {}; // elevations cannot be drawn to a canvas in Node (logged, text placeholder)
  const one = await pdfText((await buildPdf(p, [{ item: swd, mod: getModule(swd.type) }])).blob);
  const two = await pdfText((await buildPdf(p, [{ item: da, mod: getModule(da.type) }])).blob);
  const pkg = await pdfText((await buildPdf(p, [{ item: swd, mod: getModule(swd.type) }, { item: da, mod: getModule(da.type) }], { cover: true })).blob);
  console.error = err;
  test('6) project print: cover + contents, then the calculations in order — pages = 1 + each own export; sheets count the whole file', () => {
    assert.equal(pages(pkg), 1 + pages(one) + pages(two));
    assert.match(pkg, /Calculation package/);
    assert.match(pkg, /Contents/);
    assert.match(pkg, new RegExp('Sheet 2\\)')); // SWD A starts on sheet 2
    assert.match(pkg, new RegExp('Sheet ' + (2 + pages(one)) + '\\)')); // DA roof starts after it
    assert.match(pkg, new RegExp('Sheet ' + pages(pkg) + ' of ' + pages(pkg)));
    assert.ok(pkg.indexOf('SWD A') < pkg.indexOf('DA roof'));
    assert.ok(!/Calculation package/.test(one), 'a single export has no cover');
  });
}

// --- 2026-12-15: grid pickers in natural order; SWD Setup line table per direction; line names follow typing ---
const { compareNames } = await import('../src/naturalSort.js');
test('order: names sort naturally (1, 1.5, 1.7, 2, 2.6, 10 … A, A.8, B); DA grid pickers use it', () => {
  assert.deepEqual(['B', '10', '2', 'A.8', '1.7', 'A', '1', '2.6', '1.5'].sort(compareNames), ['1', '1.5', '1.7', '2', '2.6', '10', 'A', 'A.8', 'B']);
  const i = daBase(x => { x.grids.push({ id: 'g10', name: '10', axis: 'x', at: '60', ref: false, from: '', to: '' }, { id: 'g15', name: '1.5', axis: 'x', at: '10', ref: false, from: '', to: '' }); x.adjacentLoads = [{ id: 'a1', mark: 'AL1', dir: 'y', kind: 'E', gridId: 'gC', kips: '1', fromId: '', toId: '', note: '' }]; });
  const box = document.createElement('div');
  diaphragmAnalysis.renderForm(box, normalizeInputs(clone(i)), () => {}, [], () => {});
  const click = t => [...box.querySelectorAll('button')].find(b => b.textContent === t).dispatchEvent(new window.Event('click'));
  click('Setup'); click('Seismic loading');
  const names = [...box.querySelectorAll('[data-adjload="AL1"] select')[1].options].filter(o => o.value).map(o => o.textContent.replace(/^↕ /, '').replace(/ —.*/, ''));
  assert.deepEqual(names, [...names].sort(compareNames));
  assert.deepEqual(names.slice(0, 4), ['1', '1.5', '2', '10']);
});

test('SWD Setup: one tab per direction; each shows only its lines, in natural order; the add button is for that direction', () => {
  const inputs = migrate(load('./fixtures/tc1-two-story.json'));
  inputs.directions[0].lines.push(Object.assign(clone(inputs.directions[0].lines[0]), { id: 'ln-x', name: 'Line 0' }));
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, [], () => {});
  const tabs = [...box.querySelectorAll('[data-setupdir]')];
  assert.equal(tabs.length, inputs.directions.length);
  const shownNames = () => [...box.querySelectorAll('.dynamic-table input[placeholder="Line name"]')].map(x => x.getAttribute('value'));
  assert.deepEqual(shownNames(), ['Line 0', 'Line A'], 'first direction only, sorted');
  tabs[1].dispatchEvent(new window.Event('click'));
  assert.deepEqual(shownNames(), inputs.directions[1].lines.map(l => l.name).sort(compareNames));
  assert.ok([...box.querySelectorAll('button')].some(b => b.textContent === '+ ' + inputs.directions[1].name + ' Line'));
  assert.ok(![...box.querySelectorAll('button')].some(b => b.textContent === '+ ' + inputs.directions[0].name + ' Line'));
});

test('SWD direction tab: a new line\'s name shows on its tab (and the results title) while it is typed', () => {
  const inputs = sample();
  const box = document.createElement('div');
  shearWallDesign.renderForm(box, inputs, () => {}, [], () => {});
  const btn = t => [...box.querySelectorAll('button')].find(b => b.textContent === t);
  btn('N-S').click();
  const plus = [...box.querySelectorAll('button')].find(b => b.textContent === '+' && b.previousElementSibling && b.previousElementSibling.hasAttribute('data-linetab')); // the add-line +
  plus.click();
  const nw = inputs.directions[0].lines[inputs.directions[0].lines.length - 1];
  const nameBox = [...box.querySelectorAll('input[placeholder="Line name"]')].find(x => x.className.includes('form-input'));
  nameBox.value = 'Line Z'; nameBox.dispatchEvent(new window.Event('input'));
  assert.equal(nw.name, 'Line Z');
  assert.equal(box.querySelector('[data-linetab="' + nw.id + '"]').textContent, 'Line Z', 'tab label follows typing');
});

console.log(passed + ' passed');
