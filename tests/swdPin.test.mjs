// Shear Wall Design "Pin current design" (user 2026-12-10, shearWallPin.js): every automatic pick becomes an override
// and the design does not change — every pick, force, ratio, drift and check status the same — on every repo SWD item
// (fixtures, legacy, cases, rule models) and the real 26998 project; a second pin pins nothing; overrides already set are
// kept; the Setup button pins only after the inline confirm. Run: node tests/swdPin.test.mjs
import assert from 'assert/strict';
import fs from 'fs';
import { parseHTML } from 'linkedom';

if (!globalThis.document) {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  Object.assign(globalThis, { window, document, Node: window.Node });
}
const { fixtureItems } = await import('../scripts/swdFreeze.mjs');
const { shearWallDesign } = await import('../src/modules/shearWallDesign.js');
const { pinDesign, designFingerprint } = await import('../src/modules/shearWallPin.js');

const clone = v => JSON.parse(JSON.stringify(v));
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n       ')); process.exitCode = 1; }
}
const migrate = it => shearWallDesign.migrate({ schemaVersion: it.schemaVersion, inputs: clone(it.inputs) }).inputs;
const items = await fixtureItems();
const t98 = JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/t98-swd.json', import.meta.url), 'utf8'));
items['da-user/t98-swd (26998)'] = { schemaVersion: t98.schemaVersion, inputs: t98.inputs };

const results = {};
for (const [name, it] of Object.entries(items)) {
  const inputs = migrate(it);
  const before = shearWallDesign.calc(clone(inputs));
  const pin = pinDesign(inputs, before);
  const after = shearWallDesign.calc(clone(pin.inputs));
  results[name] = { inputs, before, pin, after };
}

test('Every repo SWD item and 26998: the pinned design is identical (picks, forces, ratios, drift, check status)', () => {
  const bad = Object.entries(results).filter(([, r]) => designFingerprint(r.before) !== designFingerprint(r.after)).map(([n]) => n);
  assert.deepEqual(bad, []);
  const pinnedSome = Object.values(results).filter(r => r.pin.total > 0).length;
  assert.ok(pinnedSome >= 15, 'items with auto picks: ' + pinnedSome);
});

test('A second pin pins nothing (everything is an override now)', () => {
  for (const [name, r] of Object.entries(results)) assert.equal(pinDesign(r.pin.inputs, r.after).total, 0, name);
});

test('Pinned values are the picks of the results; the input definition is not changed (a copy is returned)', () => {
  const r = results['fixtures/shearwall-sample.json'];
  assert.ok(r.pin.counts.nailing > 0 && r.pin.counts.holdowns > 0 && r.pin.counts.posts > 0 && r.pin.counts.supportPosts > 0);
  const wr = r.before.perDirection[0].perLine[0].perLevel[0].walls[0];
  const w = r.pin.inputs.directions[0].lines[0].walls.find(x => x.id === wr.wallId);
  assert.equal(w.nailingPattern, wr.nailing.id);
  assert.equal(w.anchorageLeftOverride, wr.anchorageLeft.id);
  assert.equal(w.postLeftOverride, wr.postLeft.postId);
  const orig = r.inputs.directions[0].lines[0].walls.find(x => x.id === wr.wallId);
  assert.equal(orig.nailingPattern, '', 'the original is untouched');
});

test('Overrides already set are kept, even when the auto pick would differ', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const w = inputs.directions[0].lines[0].walls[0];
  w.anchorageLeftOverride = 'HDUE17';
  const res = pinDesign(inputs, shearWallDesign.calc(clone(inputs)));
  assert.equal(res.inputs.directions[0].lines[0].walls[0].anchorageLeftOverride, 'HDUE17');
});

const { lockState, designHash, unpinAll, overrideCount } = await import('../src/modules/shearWallPin.js');
const { getModule } = await import('../src/modules/registry.js');
const { linkProblems, applyLinkUpdates } = await import('../src/results.js');

// a rendered SWD form; changes: how often the form was marked changed
function form(inputs, hooks = {}) {
  const box = document.createElement('div');
  const st = { changes: 0 };
  shearWallDesign.renderForm(box, inputs, () => {}, [], () => { st.changes++; }, hooks);
  const q = sel => box.querySelector(sel);
  const click = sel => { const b = q(sel); assert.ok(b, sel); b.click(); };
  return { box, st, q, click };
}
const modal = () => document.querySelector('[data-unlockmodal]');
// a result-changing edit through the form: the first level's Ftf (number input, change event)
function editFtf(f, value) {
  const inp = [...f.box.querySelectorAll('input[type=number]')].find(i => i.closest('tr') && /▲/.test(i.closest('tr').textContent));
  assert.ok(inp, 'Ftf input');
  inp.value = String(value);
  inp.dispatchEvent(new window.Event('change'));
}

test('Lock bar at the top: Pin & lock pins after the inline confirm (Cancel does nothing), then 🔒 locked', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const f = form(inputs);
  const chip = f.box.firstChild.lastChild;
  assert.equal(chip.getAttribute('data-lockbar'), 'none', 'the lock is at the right end of the tab row');
  assert.equal(chip.style.marginLeft, 'auto');
  f.click('[data-pinstart]');
  // the confirm takes the place of the buttons, still at the right end of the tab row — no extra row
  assert.equal(f.box.firstChild.lastChild, f.q('[data-lockbar]'));
  assert.equal(f.q('[data-lockask]').textContent, 'Pin ' + r.pin.total + ' picks & lock?');
  assert.match(f.q('[data-lockask]').getAttribute('title'), /^Pins: nailing \d+, holdowns \/ straps \d+/);
  assert.equal(f.box.children[1].getAttribute('data-lockbar'), null, 'nothing between the tab row and the page');
  f.click('[data-lockcancel]');
  assert.equal(f.st.changes, 0);
  assert.ok(!inputs.designLock && inputs.directions[0].lines[0].walls[0].nailingPattern === '', 'cancel: nothing pinned');
  f.click('[data-pinstart]');
  f.click('[data-pinconfirm]');
  assert.equal(f.st.changes, 1);
  assert.ok(inputs.designLock && /^[0-9a-f]{8}$/.test(inputs.designLock.fp));
  assert.equal(f.q('[data-lockbar]').getAttribute('data-lockbar'), 'locked');
  assert.match(document.querySelector('.toast-container').lastChild.textContent, /^Pinned \d+ picks and locked — same design values/);
  const OV = ['nailingPattern', 'anchorageLeftOverride', 'anchorageRightOverride', 'postLeftOverride', 'postRightOverride', 'ftaoStrapOverride', 'jambPostOverride', 'wswhAnchorOverride', 'anchorageOverride', 'postOverride'];
  const picks = d => d.directions.flatMap(x => x.lines.flatMap(l => [...l.walls, ...(l.supportPosts || []), ...(l.beams || []).flatMap(b => b.supports || [])]
    .map(e => e.id + ':' + OV.map(k => e[k] || '').join(','))));
  assert.deepEqual(picks(inputs), picks(r.pin.inputs), 'the pinned fields = pinDesign');
  assert.equal(lockState(inputs, shearWallDesign.calc(clone(inputs))).state, 'locked');
});

test('Locked: a change that alters the results pops up; Undo restores, "Unlock and keep" unlocks; notes never ask', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.pin.inputs);
  inputs.designLock = { at: '2026-12-10T00:00:00Z', fp: designHash(shearWallDesign.calc(clone(inputs))) };
  const ftf0 = inputs.levels[0].floorToFloor;
  let f = form(inputs);
  assert.equal(f.q('[data-lockbar]').getAttribute('data-lockbar'), 'locked');
  // notes: no pop-up, the form is marked changed
  const notes = f.box.querySelector('textarea');
  notes.value = 'a note'; notes.dispatchEvent(new window.Event('input'));
  assert.ok(!modal(), 'notes do not ask');
  assert.equal(f.st.changes, 1);
  // Ftf: pop-up → Undo
  editFtf(f, 12.5);
  assert.ok(modal(), 'the unlock pop-up');
  assert.match(modal().textContent, /This change alters the results of the design — it will be unlocked/);
  modal().querySelector('[data-unlockundo]').click();
  assert.ok(!modal());
  assert.equal(String(inputs.levels[0].floorToFloor), String(ftf0), 'undone');
  assert.equal(inputs.notes, 'a note', 'the earlier note is kept by Undo');
  assert.equal(f.q('[data-lockbar]').getAttribute('data-lockbar'), 'locked');
  // Ftf again → Unlock and keep
  editFtf(f, 12.5);
  modal().querySelector('[data-unlockkeep]').click();
  assert.ok(!inputs.designLock, 'unlocked');
  assert.equal(String(inputs.levels[0].floorToFloor), '12.5', 'the change is kept');
  assert.equal(f.q('[data-lockbar]').getAttribute('data-lockbar'), 'none');
});

test('Change all to auto: every override cleared (hand-picked too), lock removed', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.pin.inputs);
  inputs.designLock = { at: 'x', fp: designHash(shearWallDesign.calc(clone(inputs))) };
  const n = overrideCount(inputs);
  assert.ok(n >= r.pin.total);
  const f = form(inputs);
  f.click('[data-autostart]');
  assert.equal(f.q('[data-lockask]').textContent, n + ' overrides → Auto & unlock?');
  assert.match(f.q('[data-lockask]').getAttribute('title'), /including ones picked by hand/);
  f.click('[data-autoconfirm]');
  assert.equal(overrideCount(inputs), 0);
  assert.ok(!inputs.designLock);
  assert.equal(designHash(shearWallDesign.calc(clone(inputs))), designHash(shearWallDesign.calc(clone(r.inputs))), 'back to the automatic design');
  assert.equal(unpinAll(r.inputs).cleared, overrideCount(r.inputs));
});

test('Elevation toolbar shows 🔒 Locked (screen only) on a locked item', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.pin.inputs);
  inputs.designLock = { at: '2026-12-10T00:00:00Z', fp: designHash(shearWallDesign.calc(clone(inputs))) };
  const f = form(inputs);
  const dirTab = [...f.box.querySelectorAll('button')].find(b => b.textContent === inputs.directions[0].name);
  dirTab.click();
  const badge = f.box.querySelector('[data-elevlock]');
  assert.ok(badge, 'badge on the elevation');
  assert.equal(badge.getAttribute('data-elevlock'), 'locked');
  assert.match(badge.textContent, /🔒 Locked/);
  assert.ok(!JSON.stringify(shearWallDesign.pdfSections({ ...inputs })).includes('🔒'), 'not in the PDF');
});

test('26998: a DA that changes (2nd Floor F_x 48.4 k) breaks the SWD lock at once — form bar and project-list badge', () => {
  const load = f => JSON.parse(fs.readFileSync(new URL('./fixtures/da-user/' + f, import.meta.url), 'utf8'));
  const its = ['t98-swd.json', 't98-roof.json', 't98-2nd.json'].map(f => { const j = load(f); return { id: j.id, type: j.type, customName: f, schemaVersion: j.schemaVersion, inputs: clone(j.inputs), outputs: {} }; });
  const swdM = getModule('shear_wall_design');
  its[0] = { ...its[0], inputs: applyLinkUpdates(swdM, its[0].inputs, its, its[0].id) };
  const sw = migrate(its[0]);
  const out = shearWallDesign.calc(clone(sw));
  sw.designLock = { at: 'x', fp: designHash(out) };
  its[0] = { ...its[0], inputs: sw };
  assert.equal(shearWallDesign.lockBadge(sw, out, linkProblems(swdM, its[0], its)).text, '🔒 Locked');
  its[2].inputs.level.fx = '48.4';
  { const g4 = its[2].inputs.grids.find(g => g.name === '4'); const t = its[2].inputs.tds.find(x => x.mark === 'TD4'); t.loadsMode = 'manual'; t.loads = [{ gridId: g4.id, side: '+' }]; } // the failing example (TD4 one-sided)
  const probs = linkProblems(swdM, its[0], its);
  const ls = lockState(sw, out, probs);
  assert.equal(ls.state, 'broken');
  assert.ok(ls.reasons.some(x => /does not pass since the design was locked/.test(x)), ls.reasons.join(' | '));
  const b = shearWallDesign.lockBadge(sw, out, probs);
  assert.deepEqual([b.text, b.fail], ['🔓 Lock broken', true]);
  const f = form(clone(sw), { linkProblems: () => probs });
  assert.equal(f.q('[data-lockbar]').getAttribute('data-lockbar'), 'broken');
  assert.ok(f.q('[data-lockremove]') && f.q('[data-pinstart]'), 'Remove lock / Pin & lock again offered');
});


const { lineHash, lineLockState, pinDesign: pinD } = await import('../src/modules/shearWallPin.js');

test('Line lock: chip at the right end of the line tab row; Pin & lock line pins only that line', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const f = form(inputs);
  const dir = inputs.directions[0];
  [...f.box.querySelectorAll('button')].find(b => b.textContent === dir.name).click();
  const chip = f.q('[data-linelock]');
  assert.ok(chip, 'line chip');
  assert.equal(chip.getAttribute('data-linelock'), 'none');
  assert.equal(chip.style.marginLeft, 'auto');
  f.click('[data-linepinstart]');
  assert.match(f.q('[data-linelockask]').textContent, /^Pin \d+ picks & lock line\?$/);
  f.click('[data-linepinconfirm]');
  const line = inputs.directions[0].lines[0]; // pinning replaces the definition objects: read them again
  assert.ok(line.designLock && !inputs.designLock, 'the line is locked, the design is not');
  // only this line's walls got overrides
  const otherL = inputs.directions.flatMap(d => d.lines).find(l => l.id !== line.id && l.walls.length);
  if (otherL) assert.ok(otherL.walls.every(w => !w.nailingPattern), 'other lines untouched');
  assert.ok(line.walls.every(w => w.nailingPattern), 'this line pinned');
  assert.equal(f.q('[data-linelock]').getAttribute('data-linelock'), 'locked');
  assert.match(f.q('[data-linelockstatus]').textContent, new RegExp('🔒 Line ' + line.name + ' locked'));
  assert.equal(f.q('[data-elevlock]').getAttribute('data-elevlock'), 'locked', 'elevation badge of the locked line');
});

test('Line lock: a change on that line asks (Undo / Unlock line); a change on another line does not', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const out0 = shearWallDesign.calc(clone(inputs));
  const line = inputs.directions[0].lines[0];
  const res = pinD(inputs, out0, line.id);
  Object.assign(inputs, res.inputs);
  const L = inputs.directions[0].lines[0];
  L.designLock = { at: 'x', fp: lineHash(shearWallDesign.calc(clone(inputs)), L.id) };
  assert.equal(lineLockState(L, shearWallDesign.calc(clone(inputs))).state, 'locked');
  const f = form(inputs);
  // a change that only touches another line's loads: no pop-up
  const other = inputs.directions.flatMap(d => d.lines).find(l => l.id !== L.id);
  if (other) {
    const lv = inputs.levels[0].id;
    other.levelLoads = other.levelLoads || {};
    other.levelLoads[lv] = { ...(other.levelLoads[lv] || {}), seismic: '99' };
    // the form's own guard runs on notifyChange: use a field of the form that maps to notifyChange — the Ftf input
    // changes every line, so check the pure rule instead
    assert.equal(lineLockState(L, shearWallDesign.calc(clone(inputs))).state, 'locked', 'another line\'s load does not touch this line');
  }
  // Ftf changes this line's results → pop-up naming the line → Undo
  const ftf0 = inputs.levels[0].floorToFloor;
  editFtf(f, 13.5);
  assert.ok(modal(), 'pop-up');
  assert.match(modal().textContent, new RegExp('alters the results of line ' + L.name));
  modal().querySelector('[data-unlockundo]').click();
  assert.equal(String(inputs.levels[0].floorToFloor), String(ftf0));
  assert.ok(inputs.directions[0].lines[0].designLock, 'still locked');
  editFtf(f, 13.5);
  modal().querySelector('[data-unlockkeep]').click();
  assert.ok(!inputs.directions[0].lines[0].designLock, 'line unlocked');
});

test('Line lock: a linked DA problem breaks it only when it touches the line; All to auto (line) clears that line only', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const out = shearWallDesign.calc(clone(inputs));
  const [L1, L2] = inputs.directions[0].lines;
  L1.designLock = { at: 'x', fp: lineHash(out, L1.id) };
  const p = (lineIds) => [{ kind: 'notUpdated', source: 'Diaphragm - Roof', lineIds }];
  assert.equal(lineLockState(L1, out, p(L2 ? [L2.id] : ['zz'])).state, 'locked', 'other line\'s loads: still locked');
  assert.equal(lineLockState(L1, out, p([L1.id])).state, 'broken');
  assert.equal(lineLockState(L1, out, p(null)).state, 'broken', 'plan errors (every line)');
  // All to auto on L1 only
  const pinned = pinD(inputs, out).inputs;
  pinned.directions[0].lines[0].designLock = { at: 'x', fp: lineHash(out, L1.id) };
  const un = unpinAll(pinned, L1.id);
  assert.ok(un.inputs.directions[0].lines[0].walls.every(w => !w.nailingPattern) && !un.inputs.directions[0].lines[0].designLock);
  if (L2 && L2.walls.length) assert.ok(un.inputs.directions[0].lines[1].walls.every(w => w.nailingPattern), 'other line keeps its overrides');
});

test('Project list badge: line locks counted; a broken one shows red', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.inputs);
  const out = shearWallDesign.calc(clone(inputs));
  inputs.directions[0].lines[0].designLock = { at: 'x', fp: lineHash(out, inputs.directions[0].lines[0].id) };
  assert.deepEqual(shearWallDesign.lockBadge(inputs, out, []), { text: '🔒 1 line locked', fail: false, tip: 'Locked: line ' + inputs.directions[0].lines[0].name });
  inputs.directions[0].lines[0].designLock.fp = 'deadbeef';
  const b = shearWallDesign.lockBadge(inputs, out, []);
  assert.deepEqual([b.text, b.fail], ['🔓 Line lock broken', true]);
});

test('Unlock keeps the pinned picks: line chip "Unlock"; top chip "Unlock all" removes the design and every line lock', () => {
  const r = results['fixtures/shearwall-sample.json'];
  const inputs = clone(r.pin.inputs);
  const out = shearWallDesign.calc(clone(inputs));
  inputs.designLock = { at: 'x', fp: designHash(out) };
  inputs.directions[0].lines[0].designLock = { at: 'x', fp: lineHash(out, inputs.directions[0].lines[0].id) };
  const f = form(inputs);
  assert.match(f.q('[data-lockstatus]').textContent, /🔒 Locked.* · 🔒 1 line$/);
  assert.equal(f.q('[data-unlock]').textContent, 'Unlock all');
  // the line chip first
  [...f.box.querySelectorAll('button')].find(b => b.textContent === inputs.directions[0].name).click();
  f.click('[data-lineunlock]');
  assert.ok(!inputs.directions[0].lines[0].designLock && inputs.designLock, 'line unlocked, design still locked');
  assert.equal(f.q('[data-unlock]').textContent, 'Unlock');
  inputs.directions[0].lines[0].designLock = { at: 'x', fp: lineHash(out, inputs.directions[0].lines[0].id) };
  f.click('[data-unlock]'); // the redraw above kept the old chip: click the current top chip
  assert.ok(!inputs.designLock && !inputs.directions[0].lines[0].designLock, 'every lock removed');
  assert.ok(overrideCount(inputs) >= r.pin.total, 'the pinned picks stay');
});

console.log(passed + ' passed');
