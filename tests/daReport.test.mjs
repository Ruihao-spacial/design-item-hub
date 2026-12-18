// Diaphragm Analysis — PDF report (Phase 8, user 2026-11-10): Summary / Detailed built from the same recalculated
// result as the screen; every value at ASD (0.7E / 0.6W), seismic at three force levels, each load direction on its own;
// unit shears as the ± envelope (max |v|), member forces as the ± envelope (max T / max C, signed); the drawings are the
// Analysis tab's own functions. Run: node tests/daReport.test.mjs
import assert from 'assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { getModule } = await import('../src/modules/registry.js');
const { swdExtract } = await import('../src/modules/tdWallLink.js');
const { normalizeInputs } = await import('../src/modules/tdMigrate.js');
const { diaphragmAnalysis, calcAll } = await import('../src/modules/diaphragmAnalysis.js');
const { sharedGrids } = await import('../src/modules/tdGridShare.js');
const R = await import('../src/modules/tdReport.js');
const V = await import('../src/modules/tdViews.js');
const { bookToInputs } = await import('./td-book/src/toInputs.mjs');

const clone = v => JSON.parse(JSON.stringify(v));
const book = id => JSON.parse(fs.readFileSync(new URL('./td-book/' + id + '.json', import.meta.url), 'utf8'));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const swdItem = load('t98-swd.json'), roofItem = load('t98-roof.json'), flrItem = load('t98-2nd.json');
const swd = getModule('shear_wall_design').migrate({ schemaVersion: swdItem.schemaVersion, inputs: clone(swdItem.inputs) }).inputs;
const flrInputs = () => { const i = normalizeInputs(clone(flrItem.inputs)); i.tds = i.tds.filter(t => t.mark !== 'TD9'); i.level.diaphragmFactor = '1.2'; i.level.collectorFactor = '2'; return i; };
const flrRefs = () => ({ wallSource: swdExtract(swd), gridSource: { grids: sharedGrids(roofItem.inputs) } });
const flr = flrInputs(), flrOut = calcAll(flr, flrRefs());
const sections = mode => diaphragmAnalysis.pdfSections({ ...flr, pdfReport: mode }, flrOut);
const titled = (secs, start) => secs.filter(s => (s.title || '').startsWith(start));
// the sections of one load case block (guide §2: it starts with its heading, which titles inside do not repeat)
const inCase = (secs, head) => { const i = secs.findIndex(s => (s.heading || '').startsWith(head)); if (i < 0) return [];
  const j = secs.findIndex((s, k) => k > i && s.heading); return secs.slice(i, j < 0 ? undefined : j); };
const lineTitle = 'Line forces and wall shares (kip, 1.0';

test('the PDF uses the result it is given (recalculated with the links), not a calc without them', () => {
  const secs = sections('summary');
  // design basis: Parameter | Value | Unit | Ref (pdf-report-guide §3)
  assert.deepEqual(secs[0].table.headers, ['Parameter', 'Value', 'Unit', 'Ref']);
  const head = secs[0].table.rows.map(r => r[0] + ': ' + (r[1].t || r[1]) + ' | ' + r[2] + ' | ' + r[3]);
  assert.ok(head.some(t => t.startsWith('Shear Wall Design: Linked')), head.join('\n'));
  assert.ok(head.some(t => t.startsWith('Walls above (transfer), diaphragm level: Ω_{0} = 2.50 (Ω_{0} from linked Shear Wall Design;') && t.endsWith('ASCE 7-22 §12.10.1.1')), head.join('\n'));
  assert.ok(head.some(t => t.startsWith('k_{D}, diaphragm level: 1.20 (full factor; ρ already in it)')));
  assert.ok(head.some(t => t.startsWith('Values printed: ASD: 0.7E') && t.endsWith('ASCE 7-22 §2.4')));
  assert.ok(head.some(t => t === 'F_{x} (1.0E): ' + Number(flr.level.fx).toFixed(2) + ' | kip | entered'), head.join('\n'));
  // method: one worked row each (q, v_b, ASD), before the plan and the case tables
  const mi = secs.findIndex(s => s.title === 'Method'), eqTxt = secs[mi].equations.map(e => e.parts.map(p => p.t).join('')).join('\n');
  assert.ok(mi > 0 && mi < secs.findIndex(s => (s.title || '').startsWith('Plan — ')), 'method before the plan');
  assert.match(eqTxt, /^q = Fx \/ ΣA = /m);
  assert.match(eqTxt, /^vb = V \/ b = [\d.]+ kip × 1000 \/ [\d.]+ ft = [\d.]+ plf$/m);
  assert.match(eqTxt, /^FASD = 0\.70 × k × F1\.0E = 0\.70 × 1\.00 × [\d.-]+ kip = [\d.-]+ kip$/m);
  // without its links, the same item would not know its walls: the line force table proves the linked walls are used
  const lt = titled(inCase(secs, 'Seismic, load along y'), lineTitle)[0];
  assert.ok(lt.table.rows.some(r => /SW-\d+/.test(r[2])), 'linked SWD walls in the table');
});

test('sources (guide §4): F_x names its ELF, Ω₀ / walls above name the SWD item that ticks this one (ctx.source)', () => {
  const inp = { ...flr, refs: { ...(flr.refs || {}), elfSource: 'elf1' }, pdfReport: 'detailed' };
  const items = [{ id: 'da1', type: 'diaphragm_analysis', inputs: clone(inp) }, { id: 'sw1', type: 'shear_wall_design', inputs: { refs: { diaphragmSources: ['da1'] } } }, { id: 'elf1', type: 'elf_diaphragm_collector', inputs: {} }];
  const ctx = { items, source: id => ({ sw1: '#3 SWD A', elf1: '#2 ELF roof' })[id] || null };
  const secs = diaphragmAnalysis.pdfSections(inp, flrOut, ctx);
  const rows = secs[0].table.rows;
  assert.equal(rows.find(r => r[0] === 'F_{x} (1.0E)')[3], 'from #2 ELF roof');
  assert.equal(rows.find(r => r[0] === 'Shear Wall Design')[3], '#3 SWD A');
  assert.ok(rows.find(r => r[0].startsWith('Walls above'))[1].includes('Ω_{0} from #3 SWD A'));
  assert.ok(titled(secs, 'Walls of the story above')[0].title.endsWith('V from #3 SWD A'));
});

test('Summary: plan per direction; per case line forces (1.0; ASD = 0.7 × in the title), net shear envelope (diaphragm), members (collector level: labelled lines) and collector graphs, no member table; checks', () => {
  const secs = sections('summary');
  assert.equal(titled(secs, 'Plan — ').length, 2);
  for (const d of ['y', 'x']) {
    const head = 'Seismic, load along ' + d;
    assert.equal(secs.filter(s => (s.heading || '').startsWith(head)).length, 1, 'the case block heading');
    assert.ok(!inCase(secs, head).some(s => (s.title || '').includes(head.toLowerCase())), 'titles in the block do not repeat its heading');
    const fig = secs.filter(s => s.elevation && s.title.includes('Net unit shear v_net, ASD 0.7 × diaphragm level (k_D 1.20, walls above × Ω₀ 2.50)'));
    assert.ok(fig.length === 2 && fig.every(f => f.title.includes('max |v| of')), 'one per direction, envelope');
    // the cell values are the drawing's content (user 2026-12-17: they were missing in print for the load along x)
    for (const f of fig) assert.ok([...f.elevation.renderFn(500).querySelectorAll('.td-view text')].filter(t => /^\d+(\.\d)?$/.test(t.textContent)).length > 10, 'v values in the cells');
    assert.equal(secs.filter(s => s.elevation && s.title.startsWith('Member forces, ASD 0.7 × collector level (k_C 2.00)')).length, 2);
  }
  // user 2026-12-17: no member table; the member plan shows the member diagrams and one label per run ("line · T/C …",
  // no grid range); the collector graphs follow on their own page(s), each framed with a title and axis labels
  assert.equal(titled(secs, 'Member forces — ').length, 0, 'no member table');
  const mp = secs.find(s => s.elevation && s.title.startsWith('Member forces, ')).elevation.renderFn(500);
  assert.ok(mp.querySelectorAll('.td-view-top polygon').length > 10, 'force diagrams on the member plan (user 2026-12-17: shows how intense the collector forces are)');
  assert.ok(mp.querySelectorAll('[data-member]').length > 5, 'member lines drawn');
  const runs = [...mp.querySelectorAll('[data-run]')].map(t => t.textContent); // the line and its forces, no grid range (user 2026-12-17)
  assert.ok(runs.length > 5 && runs.every(t => /^(\S+|line at [xy] = [\d.]+ ft) · (T\/C \d+\.\d\d|T \d+\.\d\d( \/ C \d+\.\d\d)?|C \d+\.\d\d)$/.test(t)), runs.join(' | '));
  const gs = secs.filter(s => s.elevation && s.title.startsWith('Collector force diagrams, ASD 0.7 × collector level'));
  assert.ok(gs.length >= 2, 'collector graphs per direction');
  const gp = gs[0].elevation.renderFn(500), g1 = gp.querySelector('[data-line]');
  assert.ok(g1.querySelector('rect') && /^Line .+ — collector force N, ASD collector level$/.test(g1.querySelector('text').textContent), 'framed, titled');
  assert.ok(g1.textContent.includes('N (kip), T + / C −') && g1.textContent.includes('position along line'), 'axis labels');
  // force plans name nothing: no diaphragm / TD / wall marks; the plan page keeps the wall marks without their type
  const planTxt = secs.find(s => s.elevation && s.title.startsWith('Plan — ')).elevation.renderFn(500).textContent;
  assert.ok(/SW-\d+/.test(planTxt) && !/WSWH|SSWH|SHEATH|Load along/.test(planTxt), 'plan labels: marks only');
  assert.ok(!/\bD\d\b|TD\d|SW-\d/.test([...mp.querySelectorAll('text')].filter(t => !t.getAttribute('data-run')).map(t => t.textContent).join(' ')), 'member plan: no names');
  const ck = secs.find(s => s.heading === 'Checks');
  assert.ok(ck && ck.table.headers.join() === 'No.,Status,Check' && ck.table.rows.every(r => ['OK', 'WARN', 'NG'].includes(r[1].t)), 'checks: numbered, status words');
  for (const s of secs.filter(x => x.elevation)) { const svg = s.elevation.renderFn(500); assert.equal(svg.tagName.toLowerCase(), 'svg'); assert.ok(+svg.getAttribute('width') > 0 && +svg.getAttribute('height') > 0); }
});

test('values: line table = analysis × 1.0 / × 0.7; member table = the Analysis tab envelope at each level (× 0.7 k)', () => {
  const cs = flrOut.analysis.cases.find(c => c.dir === 'y'), rc = flrOut.reverse.cases.find(c => c.id === cs.id);
  const lt = titled(inCase(sections('summary'), 'Seismic, load along y'), lineTitle)[0].table;
  const ln = [...cs.lines].sort((a, b) => a.at - b.at)[0];
  // user 2026-12-17: 1.0 only, no ASD column (ASD = 0.7 × these, stated in the title)
  assert.deepEqual(lt.rows[0].slice(0, 2), [ln.name, (ln.P / 1000).toFixed(2)]); // kip, 2 decimals (guide §3)
  assert.equal(lt.headers.length, 3);
  // collector level: envelope of the two senses × 0.7 × k_C, as the Analysis tab builds it
  const levels = R.reportLevels(flrOut, cs);
  assert.deepEqual(levels.map(L => [L.key, +L.k.toFixed(6)]), [['E', 0.7], ['D', 0.84], ['C', 1.4]]);
  const env = V.envelopeCase(V.scaleCase(cs, 1.4), V.scaleCase(rc, 1.4));
  const rows = R.memberRows(levels);
  let n = 0;
  for (const m of env.members) for (const r of m.runs) {
    const row = rows.find(x => x.name === m.name && x.family === m.family && Math.abs(x.from - r.from) < 1e-6);
    if (!row) { assert.ok(Math.abs(r.max) < 0.5, 'left out only when zero: ' + m.name); continue; }
    const e = V.runExtremes(r), c = row.values[2];
    assert.ok((!e.T && !c.T) || Math.abs(e.T.N - c.T.N) < 1e-6, m.name);
    assert.ok((!e.C && !c.C) || Math.abs(e.C.N - c.C.N) < 1e-6, m.name);
    n++;
  }
  assert.ok(n > 20);
  // diaphragm level with walls above = the levelD run × 0.7 k_D (not the 1.0 run × 0.84)
  const d = levels[1];
  assert.ok(d.a.members.length && flrOut.levelD.some(c => c.id === cs.id));
});

test('Detailed: three levels of drawings, basic / TD shear envelopes, section tables, TD table, walls above, closure passes', () => {
  const secs = sections('detailed');
  assert.equal(secs.filter(s => s.elevation && s.title.startsWith('Net unit shear')).length, 6);
  assert.equal(secs.filter(s => s.elevation && s.title.startsWith('Member forces,')).length, 2, 'collector level only (user 2026-12-17)');
  assert.ok(secs.filter(s => s.elevation && s.title.startsWith('Member forces,')).every(s => s.title.includes('collector level')));
  assert.equal(secs.filter(s => s.elevation && s.title.startsWith('Basic unit shear')).length, 2);
  assert.ok(secs.filter(s => s.elevation && s.title.startsWith('TD unit shear')).length >= 1);
  const st = titled(secs, 'Diaphragm ').filter(s => s.table && s.title.includes('section shears'));
  assert.ok(st.length >= 4 && st[0].table.headers[3] === 'max |v| − per band (plf, ASD)' && st[0].title.includes('section shears, ASD 0.7 × diaphragm level'));
  assert.ok(titled(secs, 'Transfer diaphragms — ASD 0.7 × 1.0E').length >= 1);
  const wa = titled(secs, 'Walls of the story above')[0].table;
  assert.deepEqual(wa.headers, ['Wall', 'Line', 'Goes', 'V (kip, 1.0E)', '1.0E level (kip, ASD)', 'Diaphragm (kip, ASD)', 'Collector (kip, ASD)', 'Into the floor, diaphragm (plf, ASD)']);
  assert.ok(titled(secs, 'Walls of the story above')[0].title.endsWith('V from linked Shear Wall Design'), 'source named (no ctx: fallback)');
  // transfer at the diaphragm level = V × 0.7 × Ω₀ (2.5), kip at 2 decimals
  const r = wa.rows[0], V1 = Number(r[3]);
  assert.ok(/^\d+\.\d\d$/.test(r[3]) && Math.abs(Number(r[5]) - 0.7 * 2.5 * V1) <= 0.01, r.join(' | '));
  const tdt = titled(secs, 'Transfer diaphragms — ASD 0.7 × 1.0E')[0].table;
  assert.equal(tdt.headers[2], 'Status');
  assert.ok(tdt.rows.every(x => ['solved', 'no load', 'awaits review', 'not run', 'error', '—'].includes(x[2]) || x[2].startsWith('stopped: ')), tdt.rows.map(x => x[2]).join(','));
  assert.ok(titled(secs, 'Closure solver').length >= 1);
});

test('wind (book Ex 5.1): one level, ASD 0.6W, envelopes of ∓y; paused (Ex 3.4): status, basic shear envelope only', () => {
  const w = bookToInputs(book('Ex5.1')); w.loads = [{ id: 'w', acts: '-y', mode: 'wind', kind: '', psf: '', edgeId: '', segments: [{ from: '0', to: '160', w: '123', w2: '', wl: '77' }] }];
  const ws = diaphragmAnalysis.pdfSections({ ...w, pdfReport: 'summary' }, calcAll(w));
  assert.ok(ws.some(s => s.elevation && s.title === 'Net unit shear v_net, ASD 0.6W — max |v| of -y / +y'));
  assert.ok(ws.some(s => s.elevation && s.title.startsWith('Member forces, ASD 0.6W')) && !titled(ws, 'Member forces — wind').length);
  const lt = titled(inCase(ws, 'Wind, load along y'), lineTitle)[0].table;
  assert.equal(lt.headers[1], 'P (kip, 1.0W)');
  assert.ok(titled(inCase(ws, 'Wind, load along y'), lineTitle)[0].title.includes('ASD = 0.6 × these values'));
  const p = bookToInputs(book('Ex3.4'));
  const ps = diaphragmAnalysis.pdfSections({ ...p, pdfReport: 'detailed' }, calcAll(p));
  assert.ok(ps.some(s => s.title === 'Notes' && (s.text || '').startsWith('1. PAUSED — TD TD1 awaits the cantilever review')), 'case status: a numbered note');
  assert.ok(ps.some(s => s.elevation && s.title === 'Basic unit shear v_b, ASD 0.6W — max |v| of -y / +y'));
  assert.ok(!ps.some(s => s.elevation && /^(Net unit shear|Member forces)/.test(s.title)), 'nothing of the incomplete net field');
});

test('a plan with errors prints the issues only; pdfSections without outputs recalculates', () => {
  const i = normalizeInputs(clone(roofItem.inputs)); i.outline = i.outline.slice(0, 2);
  const s = diaphragmAnalysis.pdfSections(i);
  assert.equal(s[s.length - 1].title, 'Plan issues — not analysed');
});

console.log(passed + ' passed');
