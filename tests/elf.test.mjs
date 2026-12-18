// ELF Diaphragm & Collector v2 (user review 2026-11-10) and its checks in Diaphragm Analysis.
// Hand case: W = 100 + 200 kip at h = 20 / 10 ft, C_s 0.15, S_DS 1.0, I_e 1.0, Ω₀ 2.5, ρ 1.3, k 1.
//   V = 0.15 × 300 = 45; w·h = 2000 / 2000 → C_vx 0.5 / 0.5, F_x 22.5 / 22.5; V_x 22.5 / 45.
//   Roof: F_px = 22.5 / 100 × 100 = 22.5, min 0.2·1·100 = 20, max 40 → F_px,des 22.5
//   2nd:  F_px = 45 / 300 × 200 = 30, min 40, max 80 → F_px,des 40
//   Collector (§12.10.2.1): (1) Ω₀ F_x 56.25 / 56.25, (2) Ω₀ F_px,des 56.25 / 100, (3) ρ F_px,min 26 / 52 → F_c 56.25 / 100
//   Light-frame: Ω₀ 2.5 − 0.5 = 2.0 → (1) 45 / 45, (2) 45 / 80
//   25 % (§12.3.3.5): F_px,des × 1.25 = 28.13 / 50; (3) 1.25 × 1.3 × 20 = 32.5 / 65; Ω₀ items unchanged
//   Wood-shear-wall exception (+25 %): F_c = 1.25 × 1.3 × F_px,des = 36.56 / 65
// Run: node tests/elf.test.mjs
import assert from 'assert/strict';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { elfDiaphragmCollector: elf, omegaCollector, ELF_CALC_VERSION } = await import('../src/modules/elfDiaphragmCollector.js');
const { elfLinkChecks, forceLevels } = await import('../src/modules/diaphragmAnalysis.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const base = { sds: '1.0', cs: '0.15', ie: '1.0', omega0: '2.5', rho: '1.3', k: '1', refs: {},
  levels: [{ name: 'Roof', wx: '100', hx: '20', wpx: '' }, { name: '2nd', wx: '200', hx: '10', wpx: '' }] };
const run = (opt = {}) => elf.calc({ ...base, ...opt });
const coll = o => o.collectorTable.map(r => [r.omega0Fx, r.omega0Fpx, r.minForce, r.exceptionForce, r.designForce, r.governs]);

test('v2; story shear and diaphragm forces unchanged by the options; ratios F_px,des / F_x', () => {
  assert.equal(ELF_CALC_VERSION, 'v2');
  assert.equal(elf.calcVersion, 'v2');
  const o = run();
  assert.equal(o.baseShear, 45);
  assert.deepEqual(o.elfTable.map(r => [r.level, r.cvx, r.fx, r.vx]), [['Roof', 0.5, 22.5, 22.5], ['2nd', 0.5, 22.5, 45]]);
  assert.deepEqual(o.diaphragmTable.map(r => [r.fpxCalc, r.fpxMin, r.fpxMax, r.fpxDesign, r.fpxDesignInc, r.kD]), [[22.5, 20, 40, 22.5, 22.5, 1], [30, 40, 80, 40, 40, 1.778]]);
});

test('collector §12.10.2.1: max of (1) Ω₀ F_x, (2) Ω₀ F_px,des, (3) ρ F_px,min; ratios F_c / F_px,des and F_c / F_x; no F_px,max term', () => {
  const o = run();
  assert.deepEqual(coll(o), [[56.25, 56.25, 26, null, 56.25, '1'], [56.25, 100, 52, null, 100, '2']]);
  assert.deepEqual(o.collectorTable.map(r => [r.fcOverFpx, r.kC]), [[2.5, 2.5], [2.5, 4.444]]);
  assert.ok(!o.collectorTable.some(r => 'lightFrame' in r), 'the old 0.4·S_DS·I_e·w_px column is gone');
});

test('light-frame diaphragm: Ω₀ − 0.5, not less than 2.0, in items 1 and 2 only', () => {
  assert.deepEqual([[2.5, true], [3, true], [2.2, true], [2, true], [1.5, true], [3, false]].map(([o, lf]) => omegaCollector(o, lf)), [2, 2.5, 2, 2, 1.5, 3]);
  const o = run({ lightFrame: true });
  assert.deepEqual(coll(o), [[45, 45, 26, null, 45, '1'], [45, 80, 52, null, 80, '2']]);
  assert.equal(o.options.omegaCollector, 2);
});

test('25 % (§12.3.3.5): on F_px,des (k_D) and item 3 only — never on a force with Ω₀', () => {
  const o = run({ increase25: true });
  assert.deepEqual(o.diaphragmTable.map(r => [r.fpxDesign, r.fpxDesignInc, r.kD]), [[22.5, 28.13, 1.25], [40, 50, 2.222]]);
  assert.deepEqual(coll(o), [[56.25, 56.25, 32.5, null, 56.25, '1'], [56.25, 100, 65, null, 100, '2']]);
  // item 3 governs only when it is the largest: Ω₀ 1.0 typed
  const g = run({ increase25: true, omega0: '1.0' });
  assert.deepEqual(coll(g)[1], [22.5, 40, 65, null, 65, '3']);
});

test('exception, braced entirely by wood light-frame shear walls: F_c = 1.25·ρ·F_px,des, no Ω₀ items', () => {
  assert.deepEqual(coll(run({ woodWallException: true })), [[null, null, null, 29.25, 29.25, 'exception'], [null, null, null, 52, 52, 'exception']]);
  const o = run({ woodWallException: true, increase25: true });
  assert.deepEqual(coll(o), [[null, null, null, 36.56, 36.56, 'exception'], [null, null, null, 65, 65, 'exception']]);
  assert.deepEqual(o.collectorTable.map(r => [r.fcOverFpx, r.kC]), [[1.625, 1.625], [1.625, 2.889]]);
});

test('screen tables: header rows symbol (one line) / unit / reference; equal widths; centred; <sub> / <sup>; ratios; ◄', () => {
  const box = document.createElement('div');
  elf.renderOutputs(box, run({ increase25: true }));
  const tables = [...box.querySelectorAll('table.elf-table')];
  assert.equal(tables.length, 3);
  const row = (tbl, k) => [...tbl.querySelector('tr[data-head="' + k + '"]').querySelectorAll('th')];
  const txt = cells => cells.map(c => c.textContent);
  const [st, dt, ct] = tables;
  assert.deepEqual(txt(row(st, 'label')), ['Level', 'wx', 'hx', 'wx·hxk', 'Cvx', 'Fx', 'Vx']);
  assert.deepEqual(txt(row(st, 'unit')), ['', 'kip', 'ft', '', '', 'kip', 'kip']);
  assert.deepEqual(txt(row(st, 'ref')), ['', '', '', '', 'Eq. 12.8-13', 'Eq. 12.8-12', 'Eq. 12.8-14']);
  assert.deepEqual(txt(row(dt, 'label')).slice(-2), ['1.25·Fpx,des', '1.25·Fpx,des / Fx']);
  assert.deepEqual(txt(row(dt, 'ref')).slice(1), ['§12.10.1.1', 'Eq. 12.10-1', 'Eq. 12.10-3', 'Eq. 12.10-2', '§12.10.1.1', '§12.3.3.5', '= kD (DA)']);
  assert.deepEqual(txt(row(ct, 'label')), ['Level', 'Ω0·Fx', 'Ω0·Fpx,des', '1.25·ρ·Fpx,min', 'Fc', 'Fc / Fpx,des', 'Fc / Fx']);
  assert.deepEqual(txt(row(ct, 'ref')).slice(1), ['§12.10.2.1(1)', '§12.10.2.1(2)', '§12.10.2.1(3)', 'max of (1)–(3)', '', '= kC (DA)']);
  // symbols on one line, every column the same width, everything centred
  for (const tbl of tables) {
    const ths = [...tbl.querySelectorAll('th')], tds = [...tbl.querySelectorAll('td')];
    assert.ok(row(tbl, 'label').every(t => t.style.whiteSpace === 'nowrap'));
    assert.equal(new Set(row(tbl, 'label').map(t => t.style.width)).size, 1);
    assert.ok([...ths, ...tds].every(c => c.style.textAlign === 'center'));
    assert.ok(ths.every(t => t.style.textTransform === 'none') && tbl.style.tableLayout === 'fixed');
  }
  // subscripts / superscripts as elements: h_x^k, F_px,des, Ω_0, k_D
  const subs = c => [...c.querySelectorAll('sub')].map(x => x.textContent), sups = c => [...c.querySelectorAll('sup')].map(x => x.textContent);
  const whk = row(st, 'label')[3];
  assert.deepEqual([subs(whk), sups(whk)], [['x', 'x'], ['k']]);
  assert.deepEqual(subs(row(ct, 'label')[2]), ['0', 'px,des']);
  assert.deepEqual(subs(row(dt, 'ref').slice(-1)[0]), ['D']);
  assert.ok(!txt([...box.querySelectorAll('th')]).some(h => /_|\^|\{/.test(h)), 'no markup left as text');
  assert.ok(box.textContent.includes('100.00 ◄'));
  assert.ok([...box.querySelectorAll('p sub')].some(x => x.textContent === 'px,des'), 'the note uses subscripts too');
  const ex = document.createElement('div');
  elf.renderOutputs(ex, run({ woodWallException: true }));
  assert.ok([...ex.querySelectorAll('th')].some(t => t.textContent.includes('§12.10.2.1 Exc.')) && !ex.textContent.includes('Ω0·Fx'));
});

test('form: three option ticks with notes; PDF: design basis, method before tables, level tags, governs, notes', () => {
  const box = document.createElement('div');
  elf.renderForm(box, { ...base, lightFrame: false, increase25: false, woodWallException: false, notes: '' }, () => {}, []);
  assert.deepEqual([...box.querySelectorAll('[data-elf-option]')].map(x => x.getAttribute('data-elf-option')), ['lightFrame', 'increase25', 'woodWallException']);
  assert.ok(box.textContent.includes('Ω₀ − 0.5, not less than 2.0') && box.textContent.includes('never to a force that includes Ω₀'));
  const inputs = { ...base, increase25: true, lightFrame: true, refs: { baseShearSource: 'bs1' } };
  const ctx = { source: id => (id === 'bs1' ? '#2 Base shear' : null) };
  const secs = elf.pdfSections(inputs, elf.calc(inputs), ctx);
  const titles = secs.map(s => s.title);
  // design basis first (P | V | U | Ref), options as statements, linked values name their source, fmt precision
  assert.deepEqual(secs[0].table.headers, ['Parameter', 'Value', 'Unit', 'Ref']);
  const basis = Object.fromEntries(secs[0].table.rows.map(r => [r[0], r]));
  assert.equal(basis['S_{DS}'][3], 'from #2 Base shear');
  assert.match(basis['S_{DS}'][1], /^\d+\.\d{3}$/);
  assert.match(basis['C_{s}'][1], /^\d+\.\d{4}$/);
  assert.match(basis['ρ'][1], /^\d+\.\d{2}$/);
  assert.match(basis['W (Σw_{x})'][1], /^\d+\.\d{2}$/);
  assert.ok(basis['Flexible diaphragm'][1].includes('not less than 2.0') && basis['25 % increase'][1].includes('never to a force with Ω_{0}'));
  assert.ok(!secs[0].table.rows.some(r => /^(Yes|No)\b/.test(r[1])), 'no Yes / No toggles');
  // method (worked numbers) before the result tables; no separate equations page
  const mi = titles.findIndex(t => /^Method/.test(t || '')), ti = titles.indexOf('ELF story forces — §12.8');
  assert.ok(mi > 0 && mi < ti, titles.join(' | '));
  const eqs = secs[mi].equations;
  assert.ok(['Eq. 12.8-13', 'Eq. 12.8-12', 'Eq. 12.10-1', 'Eq. 12.10-3', 'Eq. 12.10-2', '§12.10.2.1 (1)', '§12.10.2.1 (2)', '§12.10.2.1 (3)'].every(r => eqs.some(e => e.ref === r)));
  assert.ok(eqs.find(e => e.ref === 'Eq. 12.8-13').parts.map(p => p.t).join('').match(/= \d+\.\d{3}$/), 'C_vx worked with numbers');
  assert.ok(!secs.some(s => s.pageBreakBefore));
  // headers: symbol + unit + level, no code references
  const ct = secs.find(s => s.title === 'Collector design forces — §12.10.2.1').table;
  assert.ok(ct.headers.includes('(3) 1.25·ρ·F_{px,min} (kip, 1.0E)') && ct.headers.includes('k_{C}'), ct.headers.join(' | '));
  const et = secs.find(s => s.title === 'ELF story forces — §12.8').table;
  assert.ok(et.headers.includes('F_{x} (kip, 1.0E)') && et.roomy);
  assert.ok(!secs.filter(s => s.table).some(s => s.table.headers.some(h => /\[|Eq\.|§/.test(h))), 'no references in headers');
  const dt = secs.find(s => s.title === 'Diaphragm design forces — §12.10.1.1').table;
  assert.ok(dt.headers.includes('1.25·F_{px,des} (kip, 1.0E)'), dt.headers.join(' | '));
  // governing collector cell: bold + "(governs)"
  assert.ok(ct.rows.every(r => r.some(c => c && c.bold && / \(governs\)$/.test(c.t))));
  // numbered notes last, carrying the references and the user notes
  const notes = secs[secs.length - 1];
  assert.equal(notes.title, 'Notes');
  assert.ok(notes.text.startsWith('1. References:') && notes.text.includes('§12.3.3.5'));
});

// ── Diaphragm Analysis checks against the linked ELF (td-v19)
test('DA: walls above × max(Ω₀, 1.25) at the diaphragm level (not Ω₀ × 1.25)', () => {
  assert.equal(forceLevels({ level: { transferOmega: '2.5', transferIncrease: true } }).transfer, 2.5);
  assert.equal(forceLevels({ level: { transferOmega: '2.5', transferIncrease: false } }).transfer, 2.5);
  assert.equal(forceLevels({ level: { transferOmega: '1', transferIncrease: true } }).transfer, 1.25);
});

test('DA: Seismic Base Shear of the linked ELF and the linked Shear Wall Design must be the same item', () => {
  const swd = id => ({ definition: { refs: id ? { baseShearSource: id } : {} } });
  const codes = (elfBs, swdBs) => elfLinkChecks({ level: {} }, { elfSource: { baseShearSource: elfBs, options: {} }, wallSource: swd(swdBs) }).map(c => c.code);
  assert.deepEqual(codes('bs-1', 'bs-1'), []);
  assert.deepEqual(codes(null, null), []);
  assert.deepEqual(codes('bs-1', 'bs-2'), ['elf-swd-baseshear']);
  assert.deepEqual(codes('bs-1', null), ['elf-swd-baseshear']);
  assert.ok(elfLinkChecks({ level: {} }, { elfSource: { baseShearSource: null, options: {} }, wallSource: swd('bs-2') })[0].msg.includes('the linked ELF item has none'));
  assert.deepEqual(elfLinkChecks({ level: {} }, { elfSource: { baseShearSource: 'bs-1' } }), [], 'no SWD link: nothing to compare');
});

test('DA: the +25 % tick must match the linked ELF 25 % box (only with walls above that end here)', () => {
  const link = { above: { walls: [{ kind: 'transfer' }] } };
  const c = (tick, elf25, lk = link) => elfLinkChecks({ level: { transferIncrease: tick } }, { elfSource: { options: { increase25: elf25 } } }, lk).map(x => x.code);
  assert.deepEqual(c(true, true), []);
  assert.deepEqual(c(false, false), []);
  assert.deepEqual(c(false, true), ['elf-25']);
  assert.deepEqual(c(true, false), ['elf-25']);
  assert.deepEqual(c(false, true, { above: { walls: [{ kind: 'through' }] } }), [], 'no wall ends at this floor');
});

const { seismicBaseShear: bsMod } = await import('../src/modules/seismicBaseShear.js');
test('Ω₀ flexible-diaphragm link (2026-12-15): ELF follows Base Shear\'s tick and does not reduce its Ω₀ a second time', () => {
  const bsDef = { groundMotionSource: 'manual', ss: '1.5', s1: '0.6', sms: '1.5', sm1: '0.9', siteClass: 'D', riskCategory: 'II',
    systemKey: 'a15', rManual: '', omega0Manual: '', cdManual: '', periodType: 'other', hn: '25', flexibleDiaphragm: true };
  const bsOut = bsMod.calc(bsDef);
  const bsRef = elf.refs.find(r => r.key === 'baseShearSource');
  const bs = bsRef.extract(bsOut);
  assert.equal(bs.flexibleDiaphragm, true);
  // an ELF linked before this change: Ω₀ copied (already reduced) and its own tick on → reduced twice today
  const old = { ...base, omega0: String(bs.omega0), lightFrame: true, refs: { baseShearSource: 'bs-1' } };
  assert.equal(run(old).options.omegaCollector, Math.max(2, bs.omega0 - 0.5), 'stored items keep their numbers until updated');
  const ch = elf.linkDiff(old, { baseShearSource: bs });
  const flex = ch.filter(c => c.label === 'Flexible diaphragm (Ω₀ − 0.5)');
  assert.deepEqual(flex.map(c => [c.from, c.to]), [['Yes — Ω₀ reduced here', 'Yes — Ω₀ reduced in Seismic Base Shear']], 'the double reduction shows as a link change');
  const upd = elf.applyLinks(JSON.parse(JSON.stringify(old)), { baseShearSource: bs });
  assert.equal(upd.lightFrame, true); assert.equal(upd.omega0Reduced, true);
  const o = run(upd);
  assert.equal(o.options.omegaCollector, bs.omega0, 'after Update: Base Shear\'s reduced Ω₀ as is');
  assert.deepEqual(elf.linkDiff(upd, { baseShearSource: bs }), [], 'in sync after Update');
  // Base Shear tick off → ELF tick off, Ω₀ = the tabulated value, no reduction
  const bsOff = bsRef.extract(bsMod.calc({ ...bsDef, flexibleDiaphragm: false }));
  const upd2 = elf.applyLinks(JSON.parse(JSON.stringify(upd)), { baseShearSource: bsOff });
  assert.equal(upd2.lightFrame, false); assert.equal(upd2.omega0Reduced, false);
  assert.equal(run(upd2).options.omegaCollector, bsOff.omega0);
  assert.equal(bsOff.omega0 - bs.omega0, 0.5, 'Base Shear reduces by 0.5 when ticked');
  // form: linked → the tick is the Base Shear one (disabled); unlinked → editable as before
  const box = document.createElement('div');
  elf.renderForm(box, { ...upd, increase25: false, woodWallException: false, notes: '' }, () => {}, []);
  assert.ok(box.querySelector('[data-elf-option="lightFrame"]').disabled, 'linked: follows Base Shear');
  const box2 = document.createElement('div');
  elf.renderForm(box2, { ...base, lightFrame: false, increase25: false, woodWallException: false, notes: '' }, () => {}, []);
  assert.ok(!box2.querySelector('[data-elf-option="lightFrame"]').disabled, 'unlinked: editable');
});

console.log(passed + ' passed');
