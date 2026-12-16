// DA tools (scripts/da): layout text dump / parse / apply, and the project recalculation with link updates.
// No database: project 26998 fixtures (tests/fixtures/da-user/t98-*). Run: node tests/daTools.test.mjs
import assert from 'assert/strict';
import fs from 'fs';

const { getModule } = await import('../src/modules/registry.js');
const { currentOutputs } = await import('../src/results.js');
const { parseLayout, dumpLayout, applyLayout, idMaker, LayoutError } = await import('../scripts/da/lib/layout.mjs');
const { recalc, settleLinks, canon, summarizeDa, findDa, swdOf } = await import('../scripts/da/lib/project.mjs');
const { remapExport } = await import('../scripts/da/lib/importRows.mjs');
const { draftLayout } = await import('../scripts/da/lib/draft.mjs');
const { buildProjectExport, exportFileName, EXPORT_FORMAT } = await import('../src/projectExport.js');

const clone = v => JSON.parse(JSON.stringify(v));
const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 6).join('\n       ')); process.exitCode = 1; }
}
const items = () => ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => { const j = load(f); return { id: j.id, type: j.type, customName: '', schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
const da = getModule('diaphragm_analysis');
const run = (its, it) => currentOutputs(da, it, its.map(x => x.id === it.id ? it : x));
const geom = I => canon({
  d: (I.diaphragms || []).map(d => ({ id: d.id, mark: d.mark, dir: d.dir, s: d.supports, p: d.parts.map(p => [+p.x1, +p.x2, +p.y1, +p.y2]), b: d.blocked ?? null, c: d.chordCut || '', bs: d.bandSplit || '', sh: d.sheathing || '' })),
  t: (I.tds || []).map(t => ({ id: t.id, mark: t.mark, dir: t.dir, s: t.supports, r: [+t.x1, +t.x2, +t.y1, +t.y2], m: t.loadsMode, l: t.loadsMode === 'manual' ? t.loads : [], o: (t.overhangs || []).filter(o => o.fromId && o.toId).map(o => [o.fromId, o.toId]) })),
  o: (I.openings || []).map(o => [o.name || o.id, +o.x1, +o.x2, +o.y1, +o.y2]),
  c: I.aboveCollectors || {},
});
const result = o => canon({ checks: (o.checks || []).map(c => [c.caseId, c.code, c.ok, c.msg]), lf: o.lineForces, td: (o.tdRuns || []).map(r => [r.mark, r.caseId, r.skill && r.skill.td_P1, r.skill && r.skill.td_P2]) });

for (const lvl of ['Roof', '2nd Floor']) {
  test(`${lvl}: dump → parse → apply gives the same layout and the same results (26998)`, () => {
    const its = items(), it = findDa(its, lvl), swd = swdOf(its, it);
    const text = dumpLayout(it.inputs, swd && swd.inputs);
    const I = applyLayout(it.inputs, parseLayout(text, it.inputs, swd && swd.inputs), idMaker(1));
    assert.equal(geom(I), geom(it.inputs));
    // everything outside the layout untouched
    for (const k of Object.keys(it.inputs).filter(k => !['diaphragms', 'tds', 'openings', 'aboveCollectors'].includes(k))) assert.equal(canon(I[k]), canon(it.inputs[k]), k);
    assert.equal(result(run(its, { ...it, inputs: I })), result(run(its, it)));
  });
}

test('a layout edit takes effect: chord-step TD9 removed opens line 8.8 (26998 Roof), ids kept by mark', () => {
  const its = items(), it = findDa(its, 'Roof'), swd = swdOf(its, it);
  const lines = dumpLayout(it.inputs, swd.inputs).split('\n');
  const I = applyLayout(it.inputs, parseLayout(lines.filter(l => !l.startsWith('td TD9 y ')).join('\n'), it.inputs, swd.inputs), idMaker(2));
  assert.equal(I.tds.length, it.inputs.tds.length - 1);
  for (const t of I.tds) assert.equal(t.id, it.inputs.tds.find(o => o.mark === t.mark && o.dir === t.dir).id);
  const before = run(its, it), after = run(its, { ...it, inputs: I });
  assert.ok((before.checks || []).filter(c => c.code === 'closure').every(c => c.ok), '26998 Roof closes as stored');
  const open = (after.checks || []).find(c => c.code === 'closure' && !c.ok);
  assert.ok(open && /8\.8 \(/.test(open.msg), 'removing TD9 opens line 8.8: ' + (open && open.msg));
});

test('layout text: manual load lines, overhangs, opening, collectors (grid ends, edge, own) parse and dump back', () => {
  const its = items(), it = findDa(its, '2nd Floor'), swd = swdOf(its, it);
  const g = n => it.inputs.grids.find(x => x.name === n);
  const ln = swd.inputs.directions.flatMap(d => d.lines).find(l => l.name === 'B' || l.name === '2') || swd.inputs.directions[0].lines[0];
  const x = it.inputs.grids.filter(q => q.axis === 'x').map(q => q.name), y = it.inputs.grids.filter(q => q.axis === 'y').map(q => q.name);
  const text = [
    `diaphragm DX y ${x[0]}/${x[1]} (0-10, 0-20) blocked=false sheathing=wsp`,
    `td TX y ${y[0]}/${y[1]} (1-5, 2-12) loads ${x[2]}:- ${x[3]}:both overhangs ${y[0]}>${y[2]}`,
    'opening OPA (3-4, 5-6)',
    `collector ${ln.name} own ${y[0]} @12.5`,
  ].join('\n');
  const p = parseLayout(text, it.inputs, swd.inputs);
  assert.equal(p.diaphragms[0].opts.blocked, false);
  assert.deepEqual(p.tds[0].loads, [{ gridId: g(x[2]).id, side: '-' }, { gridId: g(x[3]).id, side: 'both' }]);
  assert.deepEqual(p.tds[0].overhangs, [{ at: '', fromId: g(y[0]).id, toId: g(y[2]).id }]);
  assert.deepEqual(p.collectors[ln.id], { own: true, fromId: g(y[0]).id, toAt: '12.5' });
  const I = applyLayout(it.inputs, p, idMaker(3));
  const back = parseLayout(dumpLayout(I, swd.inputs), I, swd.inputs);
  assert.equal(canon(back), canon(p));
});

test('layout errors name the line', () => {
  const its = items(), it = findDa(its, 'Roof'), swd = swdOf(its, it);
  const bad = [
    ['diaphragm D9 x NOPE/1 (0-1, 0-1)', /line 1: no grid named "NOPE"/],
    ['\ndiaphragm D9 y 1/2 (5-1, 0-1)', /line 2: .*smaller value first/],
    ['td T9 y 1/2 (0-1, 0-1) (2-3, 2-3)', /exactly one region/],
    ['td T9 y 1/2 (0-1, 0-1) loads 1:up', /GRID:- , GRID:\+ or GRID:both/],
    ['collector ZZZ own', /no Shear Wall Design line named "ZZZ"/],
    ['diaphragm D9 y 1/2 (0-1, 0-1)\ndiaphragm D9 y 1/2 (0-1, 0-1)', /line 2: diaphragm y D9 appears twice/],
    ['wall W1', /unknown keyword "wall"/],
  ];
  for (const [t, re] of bad) assert.throws(() => parseLayout(t, it.inputs, swd.inputs), e => e instanceof LayoutError && re.test(e.message), t);
});

test('project recalculation: link updates settle, a second run changes nothing, other items only reported', () => {
  const its = items();
  const first = settleLinks(its);
  assert.ok(first.settled);
  const snap = canon(its.map(i => [i.inputs, i.outputs]));
  const second = settleLinks(its);
  assert.equal(second.passes.length, 0);
  assert.equal(canon(its.map(i => [i.inputs, i.outputs])), snap);
  // only Shear Wall Design is updated by default; nothing else of 26998 is touched
  for (const p of first.passes) for (const c of p.changes) assert.equal(c.item.type, 'shear_wall_design');
});

test('hidden project_order rows and unknown types are skipped by the recalculation', () => {
  const its = [...items(), { id: 'order-row', type: 'project_order', inputs: { order: [] }, outputs: {} }];
  assert.deepEqual(recalc(its), []);
  assert.deepEqual(its.find(i => i.id === 'order-row').outputs, {});
});

test('summary lines name closure, TD loads and line forces', () => {
  const its = items(); recalc(its);
  const s = summarizeDa(findDa(its, 'Roof').outputs).join('\n');
  assert.match(s, /↕ y: CLOSES/); assert.match(s, /↔ x: CLOSES/); assert.match(s, /TD loads: TD\d/); assert.match(s, /line forces \(k, 1\.0\):/);
});

test('import: every source id is replaced everywhere (refs, SWD planLink, order row); results identical', () => {
  const src = items();
  const rows = src.map(i => ({ id: i.id, project_number: '26998', type: i.type, label: i.type, custom_name: null, inputs: i.inputs, outputs: {}, refs: i.inputs.refs || {}, schema_version: i.schemaVersion, calc_version: '', archived: false, revisions: [], entered_by: 'someone' }));
  rows.push({ id: 'order-1', project_number: '26998', type: 'project_order', label: 'order', inputs: { order: src.map(i => i.id) }, outputs: {}, refs: {}, entered_by: 'someone' });
  let n = 0;
  const { project, rows: out, idMap } = remapExport({ project: { project_number: '26998', name: 'Cotoros' }, items: rows }, { userId: 'me', projectNumber: 'T-1', makeId: () => 'new-' + (++n) });
  assert.equal(project.project_number, 'T-1'); assert.equal(project.created_by, 'me');
  const text = JSON.stringify(out);
  for (const old of idMap.keys()) assert.ok(!text.includes(old), 'old id left: ' + old);
  assert.ok(out.every(r => r.project_number === 'T-1' && r.entered_by === 'me'));
  assert.deepEqual(out.find(r => r.type === 'project_order').inputs.order, out.filter(r => r.type !== 'project_order').map(r => r.id));
  const swd = out.find(r => r.type === 'shear_wall_design');
  if (swd.inputs.planLink && swd.inputs.planLink.sourceId) assert.ok(out.some(r => r.id === swd.inputs.planLink.sourceId), 'planLink.sourceId points at a copied DA');
  const asItems = rs => rs.map(r => ({ id: r.id, type: r.type, customName: '', schemaVersion: r.schema_version, inputs: r.inputs, outputs: {} }));
  const a = asItems(rows.filter(r => r.type !== 'project_order')), b = asItems(out.filter(r => r.type !== 'project_order'));
  recalc(a); recalc(b);
  for (let i = 0; i < a.length; i++) if (a[i].type === 'diaphragm_analysis') assert.equal(result(b[i].outputs), result(a[i].outputs));
});

test('Export Project file: format, rows in creation order, a safe file name; the importer takes it as is', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const project = { project_number: '26032', display_number: '26032', name: 'A/B: "test"', created_by: 'u' };
  const rows = [{ id: 'b', created_at: '2026-12-02', type: 'x', inputs: { refs: { s: 'a' } } }, { id: 'a', created_at: '2026-12-01', type: 'y', inputs: {} }];
  const f = buildProjectExport(project, rows, now);
  assert.equal(f.format, EXPORT_FORMAT); assert.equal(f.version, 1); assert.equal(f.exportedAt, '2026-12-16T10:00:00.000Z');
  assert.deepEqual(f.items.map(r => r.id), ['a', 'b']);
  assert.equal(exportFileName(project, now), '26032 AB test 2026-12-16.json');
  let n = 0;
  const { rows: out } = remapExport(JSON.parse(JSON.stringify(f)), { userId: 'me', makeId: () => 'n' + (++n) });
  assert.equal(out.find(r => r.type === 'x').inputs.refs.s, out.find(r => r.type === 'y').id);
  assert.throws(() => buildProjectExport(null, []), /No project row/);
});

test('why a run is open (engine check closure-why): parts add up to the residual, the cause is named (26998 Roof without TD9)', () => {
  const its = items(), it = findDa(its, 'Roof'), swd = swdOf(its, it);
  const I = applyLayout(it.inputs, parseLayout(dumpLayout(it.inputs, swd.inputs).split('\n').filter(l => !l.startsWith('td TD9 y ')).join('\n'), it.inputs, swd.inputs), idMaker(4));
  const o = run(its, { ...it, inputs: I });
  const why = o.checks.filter(c => c.code === 'closure-why');
  const openRuns = (o.checks.find(c => c.code === 'closure' && !c.ok).msg.match(/\d+ of \d+/)[0].split(' of ').map(Number));
  assert.equal(why.length, openRuns[1] - openRuns[0], 'one row per open run');
  for (const w of why) {
    assert.ok(w.ok && w.warn, 'information, not a failure');
    const sum = w.sources.reduce((t, p) => t + p.lb, 0);
    assert.ok(Math.abs(sum - w.residual) <= Math.max(1, 0.02 * Math.abs(w.residual)) + w.sources.length, `parts ${sum} vs residual ${w.residual}`);
  }
  const l88 = why.find(w => w.line === '8.8');
  assert.ok(l88 && /diaphragm D3/.test(l88.msg) && /chord-step TD/.test(l88.msg), l88 && l88.msg);
  // a model that closes has no such row, and the closure check itself is unchanged
  const ok = run(its, it);
  assert.ok(!ok.checks.some(c => c.code === 'closure-why'));
});

test('first draft from outline + walls (26997 Horizontal Offset Walls): both levels close and balance, review never ticked', () => {
  const its = ['hov-swd.json', 'hov-roof.json', 'hov-2nd.json'].map(f => { const j = load(f); return { id: j.id, type: j.type, customName: '', schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
  recalc(its);
  for (const da of its.filter(i => i.type === 'diaphragm_analysis')) {
    const { best } = draftLayout(da, its);
    const o = best.oReviewed;
    assert.ok(!(o.errors || []).length, (o.errors || []).map(e => e.code).join(','));
    const cl = o.checks.filter(c => c.code === 'closure');
    assert.ok(cl.length && cl.every(c => c.ok), cl.map(c => c.msg).join(' | '));
    const eq = o.checks.filter(c => c.code === 'equilibrium');
    assert.ok(eq.length && eq.every(c => c.ok), eq.map(c => c.msg).join(' | '));
    assert.ok((o.lineForces || []).some(l => l.E > 0), 'the draft carries load');
    // the draft never ticks the engineer's cantilever review
    assert.ok(best.inputs.tds.every(t => !t.engineer || t.engineer.cantileverOk !== true));
  }
});

console.log(`${passed} passed`);
