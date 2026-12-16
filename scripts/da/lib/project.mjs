// A project's calculations recalculated together, the way the app does it — pure (works on items already loaded), so
// it runs in tests. Used by scripts/da/daTry.mjs and scripts/da/recalcProject.mjs.
import { getModule } from '../../../src/modules/registry.js';
import { currentOutputs, linkChanges, applyLinkUpdates } from '../../../src/results.js';

// Upstream first; types without a module (e.g. the hidden project_order row) are skipped
export const CALC_ORDER = ['flat_load_calculator', 'seismic_mass_takeoff', 'seismic_base_shear', 'elf_diaphragm_collector',
  'diaphragm_to_lrs', 'diaphragm_analysis', 'shear_wall_design'];
const rank = t => { const i = CALC_ORDER.indexOf(t); return i < 0 ? CALC_ORDER.length : i; };
export const calculable = it => !it.archived && !!getModule(it.type) && !!getModule(it.type).calc;

// Recalculate every item in place (outputs = what the app shows / saves). Returns the items whose calc failed.
export function recalc(items) {
  const failed = [];
  for (const it of [...items].filter(calculable).sort((a, b) => rank(a.type) - rank(b.type))) {
    const mod = getModule(it.type);
    const o = currentOutputs(mod, it, items);
    if (o) { it.outputs = o; it.calcVersion = mod.calcVersion || it.calcVersion; it.schemaVersion = mod.schemaVersion ?? it.schemaVersion; }
    else failed.push(it);
  }
  return failed;
}

// "Update from linked items" on the items of the given types (default: Shear Wall Design — the step the DA workflow
// needs), repeated with a recalculation until nothing changes (a DA change can ripple into the level below and back).
// Link changes of the other items are only reported (pending), never applied — in the app they wait for their own Update.
// Returns { passes: [{ pass, changes: [{ item, label, from, to }] }], settled, pending: [{ item, label, from, to }] }.
export function settleLinks(items, { types = ['shear_wall_design'], maxPasses = 6 } = {}) {
  const passes = [];
  const all = types === 'all';
  const changesOf = it => linkChanges(getModule(it.type), it, items).map(c => ({ item: it, label: c.label, from: c.from, to: c.to }));
  const pendingNow = () => items.filter(calculable).filter(it => !all && !types.includes(it.type)).flatMap(changesOf);
  recalc(items); recalc(items);
  for (let pass = 1; pass <= maxPasses; pass++) {
    const changes = [];
    for (const it of items.filter(calculable).filter(it => all || types.includes(it.type))) {
      const ch = changesOf(it);
      if (!ch.length) continue;
      changes.push(...ch);
      it.inputs = applyLinkUpdates(getModule(it.type), it.inputs, items, it.id);
    }
    if (!changes.length) return { passes, settled: true, pending: pendingNow() };
    passes.push({ pass, changes });
    recalc(items); recalc(items);
  }
  return { passes, settled: false, pending: pendingNow() };
}

// The title the app saves (custom name, else the module's summary)
export function saveLabel(it) {
  const mod = getModule(it.type);
  return it.customName || (mod && mod.summaryLabel ? mod.summaryLabel(it.inputs, it.outputs) : it.label);
}

// Order-insensitive deep equality (the database stores object keys in its own order)
export const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(q => [q, x[q]])) : x);

// ---------- summaries ----------
const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
const memberMax = (cs, name) => {
  const m = (cs.members || []).find(x => x.name === name);
  if (!m) return null;
  return Math.max(0, ...m.runs.flatMap(r => r.pieces.map(p => Math.abs(p.Na || 0))));
};

// One DA item's result in a few lines
export function summarizeDa(o, it = null) {
  const L = [];
  if (!o) return ['  calculation failed'];
  const errs = (o.errors || []);
  L.push(`  status ${o.status}${errs.length ? ' — ' + errs.length + ' error(s)' : ''}`);
  for (const e of errs) L.push(`    ERROR ${e.code}: ${e.msg}`);
  const cases = (o.analysis && o.analysis.cases) || [];
  for (const cs of cases) {
    const ck = (o.checks || []).filter(c => c.caseId === cs.id);
    const eq = ck.find(c => c.code === 'equilibrium'), cl = ck.find(c => c.code === 'closure');
    const tag = cs.dir === 'x' ? '↔ x' : '↕ y';
    L.push(`  ${tag}: ${cl ? (cl.ok ? 'CLOSES' : 'OPEN') : 'not run'} — ${cl ? cl.msg.replace(/^[↕↔] \w+: /, '') : ''}`);
    if (eq && !eq.ok) L.push(`    equilibrium: ${eq.msg}`);
    for (const c of ck.filter(c => !c.ok && !['closure', 'equilibrium', 'failed'].includes(c.code))) L.push(`    ${c.code}: ${c.msg.slice(0, 220)}`);
    // why each open run is open (engine check 'closure-why', DA tools item 3)
    for (const c of ck.filter(c => c.code === 'closure-why')) {
      L.push(`    why ${c.line} is open (${Math.round(c.residual)} lb): ` + (c.sources || []).map(p => `${p.lb >= 0 ? '+' : '−'}${Math.abs(Math.round(p.lb))} ${p.source}${p.from !== null ? ` (${+p.from.toFixed(2)}–${+p.to.toFixed(2)})` : ''}`).join(', '));
      for (const h of c.hints || []) L.push(`      → ${h}`);
    }
    const tds = (o.tdRuns || []).filter(r => r.caseId === cs.id);
    if (tds.length) L.push('    TD loads: ' + tds.map(r => `${r.mark} ${Math.round(r.skill.td_P1)}${r.skill.td_has_load2 ? ' / ' + Math.round(r.skill.td_P2) : ''} lb`).join(', '));
    const lf = (o.lineForces || []).filter(l => cs.lines && cs.lines.some(x => x.name === l.line));
    const lines = (cs.lines || []).map(l => `${l.name} ${f2((cs.sigma || 1) * l.F / 1000)}`); // + = in the load direction
    if (lines.length) L.push('    line forces (k, 1.0): ' + lines.join(', ') + (lf.some(l => l.E === null) ? '  [HELD from Shear Wall Design]' : ''));
    const above = (cs.above || []).filter(a => a.V);
    if (above.length) {
      const byLine = [...new Set(above.map(a => a.line))];
      L.push('    walls above: ' + above.map(a => `${a.mark} ${a.kind === 'transfer' ? '↓' : a.kind === 'adjacent' ? '→' : '↕'} ${f2(a.V / 1000)} k`).join(', '));
      L.push('    collector / drag max N (lb): ' + byLine.map(n => `${n} ${Math.round(memberMax(cs, n) ?? 0)}`).join(', '));
    }
  }
  const warn = (o.warnings || []).filter(w => !['td-edge-continues', 'grid-off-plan'].includes(w.code));
  if (warn.length) L.push('  warnings: ' + [...new Set(warn.map(w => w.code))].join(', '));
  return L;
}

// Shear Wall Design: failed checks per line
export function summarizeSwd(o) {
  if (!o || !o.perDirection) return ['  calculation failed'];
  return o.perDirection.map(d => {
    const bad = d.perLine.filter(l => l.checksFailed);
    return `  ${d.dirName}: ${bad.length ? bad.map(l => `${l.lineName} ${l.checksFailed} failed`).join(', ') : `all ${d.perLine.length} lines pass`}`;
  });
}

export const levelName = it => (it.inputs && it.inputs.level && it.inputs.level.name) || it.customName || it.label;
export function findDa(items, level) {
  const das = items.filter(i => i.type === 'diaphragm_analysis' && !i.archived);
  const want = String(level).toLowerCase();
  const hit = das.filter(i => String(levelName(i)).toLowerCase() === want || i.id.startsWith(level));
  if (hit.length !== 1) throw new Error(`${hit.length ? 'Several' : 'No'} Diaphragm Analysis item for "${level}". Levels: ${das.map(levelName).join(', ')}`);
  return hit[0];
}
export const swdOf = (items, da) => items.find(i => i.id === (da.inputs.refs || {}).wallSource) || null;
