// Diaphragm Analysis — why a member run does not close (DA tools item 3, user 2026-12-15). Pure, no DOM.
//
// A member's force is the integral of q along its run (tdNet.memberLine):
//   chord family: q = v_net(c+) − v_net(c−);  cross family: q = v_net(s+) − v_net(s−) − r_wall
//   v_net = v_b (the basic field of the diaphragm on that side) + Σ v_TD (each TD's field)
// Every term is linear, so the residual at the run's end splits exactly into one part per source: each diaphragm's
// basic field, each TD's field, each wall on the line, each wall of the story above. This module integrates the SAME
// pieces with the SAME points and sides as the member integrator, one source at a time — it reports where the open
// force comes from; it never changes a value (method rule, user 2026-12-11: the closure stays an independent check).
// The parts add up to the residual (checked; a mismatch is reported instead of a breakdown).
import { sectionAt } from './tdBasicShear.js';
import { vtdAt, closes } from './tdNet.js';

const NUDGE = 1e-5;
const r0 = v => Math.round(v);
const f2 = v => +(+v).toFixed(2);

// basic unit shear at (s, c) and the diaphragm it belongs to (mirrors tdMembers.vAt)
function vbOf(cs, s, c, side) {
  const sec = sectionAt(cs, s, side);
  for (const p of sec.parts) for (const b of p.bands) if (c > b.lo - 1e-9 && c < b.hi + 1e-9) return { v: b.v, mark: p.mark };
  return null;
}

// the parts of q at p (side −1 / 0 / +1 along the member), as { key: value } — the sum is tdNet's q
function qParts(plan, cs, m, p, side, strut) {
  const out = {};
  const add = (k, v) => { if (v) out[k] = (out[k] || 0) + v; };
  const fields = cs.fields || [];
  const net = (sSide, cSide, s, c, sign) => {
    const sp = s + sSide * NUDGE, cp = c + cSide * NUDGE;
    const vb = vbOf(cs, s, cp, sSide > 0 ? '+' : sSide < 0 ? '-' : '');
    if (vb === null) return false;
    add('diaphragm ' + vb.mark, sign * vb.v);
    const [x, y] = cs.axis === 'x' ? [sp, cp] : [cp, sp];
    for (const f of fields) add('TD ' + f.mark, sign * vtdAt([f], x, y));
    return true;
  };
  if (!strut) {
    if (m.family === 'chord') { net(side, 1, p, m.at, +1); net(side, -1, p, m.at, -1); }
    else { net(1, side, m.at, p, +1); net(-1, side, m.at, p, -1); }
  }
  if (m.family === 'cross' && m.gridId) {
    const c = p + side * NUDGE;
    const ln = cs.lines.find(l => l.gridId === m.gridId);
    const walls = (ln && ln.walls) || [];
    const w = walls.find(x => c > x.from - 1e-9 && c < x.to + 1e-9);
    if (w) add('wall ' + (w.mark || w.id), cs.sigma * w.share / w.length); // q = … − r_wall, r_wall = −σ·share / L
    const ab = (cs.above || []).filter(a => a.gridId === m.gridId && a.V && !a.missed);
    for (const a of ab) if (c > a.from - 1e-9 && c < a.to + 1e-9 && a.to - a.from > 1e-9)
      add(`wall above ${a.mark}${a.kind === 'adjacent' ? ' (adjacent diaphragm load)' : ''}`, -cs.sigma * a.V / (a.to - a.from));
    const T = ab.filter(a => a.kind === 'through').reduce((t, a) => t + a.V, 0);
    if (T && walls.length && w) {
      const tot = walls.reduce((t, x) => t + Math.max(0, x.share || 0), 0), len = walls.reduce((t, x) => t + x.length, 0);
      add('walls above continuing down (via ' + (w.mark || w.id) + ')', cs.sigma * T * (tot > 1e-9 ? Math.max(0, w.share || 0) / tot : w.length / len) / w.length);
    }
  }
  return out;
}

// The residual of one run, split by source: [{ source, lb, from, to }] (largest first) + the total of the parts
export function explainRun(plan, cs, m, run) {
  const acc = new Map();
  for (const pc of run.pieces) {
    const h = pc.b - pc.a, mid = (pc.a + pc.b) / 2;
    const qa = qParts(plan, cs, m, pc.a, 1, pc.strut), qm = qParts(plan, cs, m, mid, 0, pc.strut), qb = qParts(plan, cs, m, pc.b, -1, pc.strut);
    for (const k of new Set([...Object.keys(qa), ...Object.keys(qm), ...Object.keys(qb)])) {
      const v = h / 6 * ((qa[k] || 0) + 4 * (qm[k] || 0) + (qb[k] || 0));
      const e = acc.get(k) || { source: k, lb: 0, from: null, to: null };
      e.lb += v;
      if (Math.abs(qa[k] || 0) + Math.abs(qm[k] || 0) + Math.abs(qb[k] || 0) > 1e-9) { e.from = e.from === null ? pc.a : e.from; e.to = pc.b; }
      acc.set(k, e);
    }
  }
  const parts = [...acc.values()];
  const total = parts.reduce((t, p) => t + p.lb, 0);
  return { parts: parts.sort((a, b) => Math.abs(b.lb) - Math.abs(a.lb)), total };
}

// Is line m inside one diaphragm at p (the same diaphragm's sheathing on both sides)? Used for the wording only.
function interiorAt(cs, m, p) {
  const a = m.family === 'chord' ? vbOf(cs, p, m.at + NUDGE, '') : vbOf(cs, m.at, p, '+');
  const b = m.family === 'chord' ? vbOf(cs, p, m.at - NUDGE, '') : vbOf(cs, m.at, p, '-');
  return !!(a && b && a.mark === b.mark);
}

// Likely causes for one open run, from its parts (wording for the engineer; never used in a calculation). The most
// specific pattern first; a diaphragm's edge force is named only when nothing more specific explains the run.
function hintsFor(plan, cs, m, run, parts, others) {
  const H = [];
  const big = parts.filter(p => Math.abs(p.lb) >= Math.max(5, 0.1 * Math.abs(run.residual)));
  const gid = m.gridId;
  const tdOf = mark => plan.tds.find(t => t.mark === mark && t.dir === cs.dir);
  const isCollector = m.runs.length > 1 && cs.lines.some(l => l.gridId === gid && (l.from || []).some(f => /collector|to diaphragm/.test(f.src || '')));
  if (isCollector)
    H.push(`line ${m.name} is cut into ${m.runs.length} separate runs (an opening or a gap) but acts as a collector: it cannot carry force across the gap — support the diaphragm on a line that runs continuously.`);
  for (const p of big.filter(p => p.source.startsWith('TD '))) {
    const t = tdOf(p.source.slice(3));
    if (!t || !gid) continue;
    if ((t.supports || []).some(g => g && g.id === gid)) {
      const lo = p.from !== null ? p.from : run.from, hi = p.from !== null ? p.to : run.to;
      const inside = [...Array(11).keys()].map(k => lo + (hi - lo) * (k + 0.5) / 11).filter(q => interiorAt(cs, m, q));
      H.push(inside.length
        ? `${p.source} is supported on line ${m.name}, but its reaction (${r0(p.lb)} lb) stays in the line: ${m.name} is an interior line of a diaphragm around ${f2(inside[0])}–${f2(inside[inside.length - 1])}, not an edge that carries the force away — make ${m.name} an edge (split that diaphragm at ${m.name}) or draw the TD between edges.`
        : `${p.source}'s reaction on line ${m.name} (${r0(p.lb)} lb) is not taken out further along the line — where the line's force is handed on (to another TD's load line, a step, a wall), that hand-over does not include this reaction; check the TD next to it on line ${m.name}.`);
    }
    else if ((t.loads || []).some(l => l.grid && l.grid.id === gid))
      H.push(`${p.source} takes a load on line ${m.name}, and the force arriving on the line differs from it (${r0(p.lb)} lb) — check the load line's side (−, +, both) and what else enters line ${m.name}.`);
  }
  for (const o of others) if (Math.abs(o.run.residual + run.residual) <= Math.max(30, 0.05 * Math.abs(run.residual)))
    H.push(`line ${o.m.name} (${f2(o.run.from)}–${f2(o.run.to)}) is open by the opposite amount (${r0(o.run.residual)} lb): one force leaves one of these lines and never reaches the other — typical when two TDs load each other's lines, or when the transfer between the two lines is missing.`);
  if (!H.length) {
    const d = big.find(p => p.source.startsWith('diaphragm '));
    if (d) H.push(`${d.source}'s edge force on line ${m.name}${d.from !== null ? ` (entering at ${f2(d.from)}–${f2(d.to)})` : ''} does not return to zero along the line: the line stops being that diaphragm's edge (a notch, a step, an overhang narrower than the diaphragm) — a chord-step TD at the step, or a split of the diaphragm at this line, gives the force a path.`);
    const w = big.find(p => p.source.startsWith('wall above') || p.source.startsWith('walls above'));
    if (w) H.push(`${w.source}: its force on line ${m.name} is not carried along the line — check its collector (from – to, not cut by an opening) and that a diaphragm spans across this line.`);
  }
  return [...new Set(H)].slice(0, 3);
}

// One check row per open run of a case: code 'closure-why' (information; the closure check itself is unchanged)
export function explainChecks(plan, cs) {
  const tag = (cs.dir === 'y' ? '↕' : '↔') + ' ' + (cs.kind === 'E' ? 'E' : 'W');
  const open = [];
  for (const m of cs.members || []) for (const run of m.runs) if (!closes(run)) open.push({ m, run });
  return open.map(({ m, run }) => {
    const { parts, total } = explainRun(plan, cs, m, run);
    const where = `${m.name} (${f2(run.from)}–${f2(run.to)})`;
    if (Math.abs(total - run.residual) > Math.max(1, 1e-4 * Math.abs(run.max || 0)))
      return { caseId: cs.id, code: 'closure-why', ok: true, warn: true, line: m.name, residual: run.residual, sources: [],
        msg: `${tag}: why ${where} is open — no breakdown (the parts add to ${r0(total)} lb, not ${r0(run.residual)} lb).` };
    const shown = parts.filter(p => Math.abs(p.lb) >= Math.max(1, 0.02 * Math.abs(run.residual)));
    const others = open.filter(o => o.run !== run && o.m.family === m.family);
    const hints = hintsFor(plan, cs, m, run, shown, others);
    return {
      caseId: cs.id, code: 'closure-why', ok: true, warn: true, line: m.name, residual: run.residual,
      sources: shown.map(p => ({ source: p.source, lb: p.lb, from: p.from, to: p.to })), hints,
      msg: `${tag}: why ${where} is open by ${r0(run.residual)} lb — ` + shown.map(p => `${p.lb >= 0 ? '+' : '−'}${Math.abs(r0(p.lb))} from ${p.source}${p.from !== null ? ` (${f2(p.from)}–${f2(p.to)})` : ''}`).join(', ')
        + (hints.length ? '. Possible cause: ' + hints.join(' Or: ') : ''),
    };
  });
}
