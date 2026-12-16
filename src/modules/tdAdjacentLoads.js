// Loads from an adjacent diaphragm that is not modelled (user 2026-12-14, item 1; reworked 2026-12-15).
//
// Use: a residential addition that extends the house on one side. Its diaphragm is not drawn here; its reaction is
// entered as a load (kips) applied as a line load (klf) on a grid that runs along the load, between two cross grids.
// The member on that grid (the collector) gathers it and the diaphragm(s) the grid crosses take it.
//
// Stored (inputs.adjacentLoads, optional, absent = none — no schema change):
//   [{ id, mark, dir: 'x' | 'y', kind: 'E' | 'W', gridId, kips (1.0E / 1.0W, unfactored), fromId, toId, note }]
//   fromId / toId: the cross grids the line load runs between; both blank = the full depth of the diaphragms the grid
//   crosses.
// kips is a size (> 0, user 2026-12-15): it always acts in the same direction as the seismic / wind load of that
// direction (the sense of the entered loads); the reversed run flips it with them. The grid and the stretch between the
// two grids must lie inside the outline.
// Rules (user 2026-12-14):
//   - entered at 1.0E / 1.0W; the ASD view multiplies it by 0.7 / 0.6 like every load;
//   - part of this level's own load: diaphragm level × k_D, collector level × k_C — never × Ω₀;
//   - carried exactly like the force of a wall above that ends at this floor (tdBasicShear.basicCase / tdMembers.aboveR):
//     a concentrated load at the grid on the diaphragm(s) spanning across it, shared by depth, and a uniform source
//     (klf) on the grid's member over from–to, so the collector shows it and every closure check covers it.

import { pointInPolygon } from './tdGeometry.js';

const EPS = 1e-6;
const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));
const fin = Number.isFinite;
const r2 = v => Math.round(v * 100) / 100;

// Load direction carried by a grid line (a grid at x = const runs along y and carries loads along y)
export const dirOfGrid = g => (g.axis === 'x' ? 'y' : 'x');
export const gridAxisOf = dir => (dir === 'x' ? 'y' : 'x');

// Inside the outline (boundary counts): a point c along grid g; whether g crosses the outline at all (user 2026-12-15:
// the grid pickers name the grids that are off the plan)
export function onGridInside(plan, g, c) {
  const outline = plan.outline.filter(q => fin(q[0]) && fin(q[1]));
  return outline.length < 3 || pointInPolygon(...(g.axis === 'x' ? [g.at, c] : [c, g.at]), outline);
}
export function gridCrossesOutline(plan, g) {
  const outline = plan.outline.filter(q => fin(q[0]) && fin(q[1]));
  if (outline.length < 3 || !g || !fin(g.at)) return outline.length < 3;
  const cs = outline.map(q => (g.axis === 'x' ? q[1] : q[0]));
  const c0 = Math.max(Math.min(...cs), fin(g.lo) ? g.lo : -Infinity), c1 = Math.min(Math.max(...cs), fin(g.hi) ? g.hi : Infinity); // the grid's own extent
  if (!(c1 >= c0)) return false;
  return [...Array(81).keys()].some(k => onGridInside(plan, g, c0 + (c1 - c0) * k / 80));
}

// plan (parsePlan) + inputs → { loads: [{ id, mark, line, gridId, axis, at, dir, kind: 'adjacent', loadKind, V (lb),
//   from, to, fromName, toName, klf, note }], issues: [{ code, msg, warn? }] }
export function adjacentLoadsOf(plan, inputs) {
  const out = { loads: [], issues: [] };
  const list = Array.isArray(inputs.adjacentLoads) ? inputs.adjacentLoads : [];
  const none = inputs.noLoad || {};
  list.forEach((p, i) => {
    if (!p || typeof p !== 'object') return;
    const issue = x => out.issues.push({ ...x, ref: p.id || null }); // ref: the Setup row it belongs to
    const mark = String(p.mark || '').trim() || 'AL' + (i + 1);
    const loadKind = p.kind === 'W' ? 'W' : 'E';
    const word = loadKind === 'E' ? 'seismic' : 'wind';
    const page = loadKind === 'E' ? 'Seismic' : 'Wind';
    if (none[loadKind]) { issue({ code: 'adj-noload', warn: true, msg: `Adjacent diaphragm load ${mark} is a ${word} load, but "No ${word} load" is declared — it stays stored and is not analysed.` }); return; }
    const g = p.gridId ? plan.gridById.get(p.gridId) : null;
    if (!g || !fin(g.at)) { issue({ code: 'adj-grid', msg: `Adjacent diaphragm load ${mark}: pick the grid it is applied on (Setup → ${page} loading → Loads from an adjacent diaphragm).` }); return; }
    const kips = num(p.kips);
    if (!fin(kips) || Math.abs(kips) < EPS) { issue({ code: 'adj-zero', warn: true, msg: `Adjacent diaphragm load ${mark} (grid ${g.name}): no load entered — it is left out.` }); return; }
    if (kips < 0) { issue({ code: 'adj-negative', msg: `Adjacent diaphragm load ${mark}: enter its size as a positive number — it always acts in the same direction as the ${word} load (both senses are analysed).` }); return; }
    const dir = dirOfGrid(g);
    // inside the outline
    const inside = c => onGridInside(plan, g, c);
    const cross = g.axis === 'x' ? 'y' : 'x';
    if (!gridCrossesOutline(plan, g)) {
      issue({ code: 'adj-outside', msg: `Adjacent diaphragm load ${mark}: grid ${g.name} (${g.axis} = ${r2(g.at)}) does not cross the outline — pick a grid on the plan.` });
      return;
    }
    if (!plan.loads.some(l => (l.acts.endsWith('x') ? 'x' : 'y') === dir && (l.kind || (l.mode === 'seismic' ? 'E' : 'W')) === loadKind)) {
      issue({ code: 'adj-no-case', msg: `Adjacent diaphragm load ${mark} (${word} along ${dir}, grid ${g.name}) adds to the ${word} load case along ${dir}, but there is no ${word} load along ${dir} on Setup — enter that load first.` });
      return;
    }
    // the diaphragms of its direction the grid crosses: their extent along the grid
    // a grid inside a diaphragm, or on its edge / support line (user 2026-12-15: a grid at the edge works — the load then
    // goes straight into that line of resistance)
    const recv = plan.diaphragms.filter(d => d.dir === dir && ((d.supports || []).some(sp => sp && sp.id === g.id)
      || (g.axis === 'x' ? d.x1 < g.at + 0.01 && d.x2 > g.at - 0.01 : d.y1 < g.at + 0.01 && d.y2 > g.at - 0.01)));
    // full depth = the sheathing along the grid: the diaphragm rectangles (parts) the grid runs through or along — a
    // diaphragm of several rectangles has a bounding box wider than its sheathing at an edge (26998 Roof, grid O)
    // — only within the grid's own extent (a grid may stop early), merged into stretches along the grid
    const gLo = fin(g.lo) ? g.lo : -Infinity, gHi = fin(g.hi) ? g.hi : Infinity;
    const parts = recv.flatMap(d => (d.parts || []).length ? d.parts : [d])
      .filter(q => (g.axis === 'x' ? q.x1 < g.at + 0.01 && q.x2 > g.at - 0.01 : q.y1 < g.at + 0.01 && q.y2 > g.at - 0.01))
      .map(q => (g.axis === 'x' ? [q.y1, q.y2] : [q.x1, q.x2])).map(([a, b]) => [Math.max(a, gLo), Math.min(b, gHi)]).filter(([a, b]) => b - a > 0.01)
      .sort((u, v) => u[0] - v[0]);
    const runs = [];
    for (const [a, b] of parts) { const r = runs[runs.length - 1]; if (r && a <= r[1] + 0.01) r[1] = Math.max(r[1], b); else runs.push([a, b]); }
    const lo = runs.length ? runs[0][0] : NaN, hi = runs.length ? runs[runs.length - 1][1] : NaN;
    // between grids: both picked, or both blank = the full depth
    const ga = p.fromId ? plan.gridById.get(p.fromId) : null, gb = p.toId ? plan.gridById.get(p.toId) : null;
    // a grid whose walls form an offset wall line with walls on another grid (one wall line name on several grids):
    // their shares follow the group, not this grid alone — not supported (user 2026-12-15, 26998 Roof grid C of C/D)
    const lineNames = [...new Set(plan.walls.filter(w => w.gridId === g.id && w.line).map(w => w.line.toLowerCase()))];
    const group = lineNames.find(n => plan.walls.some(w => w.line && w.line.toLowerCase() === n && w.gridId !== g.id && w.axis === g.axis));
    if (group) { issue({ code: 'adj-offset-line', msg: `Adjacent diaphragm load ${mark}: grid ${g.name} is part of the offset wall line ${plan.walls.find(w => w.line && w.line.toLowerCase() === group).line} (walls on more than one grid) — a load from an adjacent diaphragm on an offset wall line is not supported yet. Apply it on a grid of its own (e.g. the plan edge).` }); return; }
    let from, to, fromName, toName;
    if (!recv.length || !runs.length) { issue({ code: 'adj-no-diaphragm', msg: `Adjacent diaphragm load ${mark}: grid ${g.name} crosses no diaphragm of the ${word} case along ${dir} (a support line, or outside the diaphragms) — pick the grid that runs into the diaphragm.` }); return; }
    if (!p.fromId && !p.toId && runs.length > 1) {
      issue({ code: 'adj-pick-between', msg: `Adjacent diaphragm load ${mark}: grid ${g.name} crosses the sheathing in ${runs.length} separate stretches (${cross} ${runs.map(([a, b]) => r2(a) + '–' + r2(b)).join(', ')}) — pick the two grids it runs between.` });
      return;
    }
    if (!p.fromId && !p.toId) {
      [from, to, fromName, toName] = [lo, hi, 'edge', 'edge'];
    } else if (ga && gb && fin(ga.at) && fin(gb.at) && Math.abs(ga.at - gb.at) > EPS) {
      [from, to] = [Math.min(ga.at, gb.at), Math.max(ga.at, gb.at)];
      [fromName, toName] = ga.at <= gb.at ? [ga.name, gb.name] : [gb.name, ga.name];
    } else { issue({ code: 'adj-between', msg: `Adjacent diaphragm load ${mark}: pick two different grids it runs between, or leave both blank for the full depth of the diaphragm.` }); return; }
    if ([...Array(21).keys()].some(k => !inside(from + (to - from) * k / 20))) {
      issue({ code: 'adj-outside', msg: `Adjacent diaphragm load ${mark} on grid ${g.name} ${fromName === 'edge' ? '' : 'between grids ' + fromName + ' and ' + toName + ' '}(${cross} ${r2(from)}–${r2(to)}) is not inside the outline — pick grids that lie on the plan.` });
      return;
    }
    if (fin(lo) && (from < lo - 0.01 || to > hi + 0.01)) {
      issue({ code: 'adj-off-plan', msg: `Adjacent diaphragm load ${mark} on grid ${g.name} runs ${fromName}–${toName} (${r2(from)}–${r2(to)}), past the diaphragms that grid crosses (${r2(lo)}–${r2(hi)}) — it must lie on them.` });
      return;
    }
    // the diaphragms that take it: those on the stretch of sheathing it lies on (a grid may cross other diaphragms
    // beyond its own extent or across a notch — they do not take it)
    const run = runs.find(([a, b]) => from >= a - 0.01 && to <= b + 0.01) || [from, to];
    const sheathed = { lo: run[0], hi: run[1] };
    out.loads.push({ id: 'adj:' + (p.id || i), mark, line: g.name, gridId: g.id, axis: g.axis, at: g.at, dir, kind: 'adjacent', loadKind,
      V: kips * 1000, from, to, fromName, toName, klf: kips / (to - from), sheathed, note: String(p.note || '') });
  });
  return out;
}

// "between grids B and A (0–50)" / "full depth (0–50)"
export const adjacentSpanText = a => (a.fromName === 'edge' && a.toName === 'edge' ? 'full depth' : 'between grids ' + a.fromName + ' and ' + a.toName)
  + ' (' + r2(a.from) + '–' + r2(a.to) + ')';
