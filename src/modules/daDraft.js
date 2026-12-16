// First-draft DA layout from the outline, the openings and the walls (DA tools item 4, user 2026-12-15).
// Pure (works on items already loaded), so it runs in tests. It follows the modelling guide (docs/diaphragm-analysis.md,
// "How to draw diaphragms and TDs", rules 1–7) and lets the engine decide where the guide leaves a choice:
//
//  1. Bands across the depth: the plan is cut wherever its sheathed width changes. A band's support lines are the wall
//     lines (this load direction) whose walls stand in it. A band with no wall joins the neighbour whose lines cross it.
//  2. One diaphragm per bay between consecutive support lines of a band group (rule 2). Choices tried:
//     - a group with one wall line: joined to a neighbour group, or given a wall-less partner line that runs through
//       the group on sheathing (the engine then makes it a collector, rule 4 kind 2);
//     - sheathing beyond a group's outer line: an overhang of that group, or part of a neighbour group's bay that
//       brackets it.
//  3. A chord-step TD at every step of a diaphragm's edges (rule 4 kind 3): full depth on the deeper side, supports = the
//     two edge grids, automatic load lines, length so the aspect is at most 4:1, snapped to a grid where possible.
//  4. Collectors of the walls above: from – to = the extent of the diaphragm(s) under the wall (ends on its edges).
//  5. Each candidate is run by the engine; where 'closure-why' says a line is interior to a diaphragm ("split that
//     diaphragm at L"), the diaphragm is split there and the TDs drawn again (up to 3 rounds).
//  Ranking: no errors, then all runs closed, then fewest open runs / smallest residual, then fewest TDs and diaphragms.
//
// What it does not do (reported, left to the engineer): offset-line strut TDs (rule 4 kind 1), openings inside a
// diaphragm's depth (bands / Vierendeel), wind loads with edge strips. The result is a draft to review, not a design.
//
// Used by the DA page (Plan tab → Auto draft layout, in a worker: daDraftWorker.js) and by scripts/da/daDraft.mjs.
// Imports the registry, so diaphragmAnalysis.js loads it only on demand (never a static import there).
import { getModule } from './registry.js';
import { currentOutputs, refsFromItems } from '../results.js';
import { planWithLinks } from './diaphragmAnalysis.js';
import { lineGroups } from './tdBasicShear.js';
import { isSheathed, gridReaches } from './tdGeometry.js';

// unique ids for drafted rows (scripts/da/lib/layout.mjs re-exports it)
export function idMaker(seed = Date.now()) {
  const stamp = seed.toString(36); let n = 0;
  return p => `${p}-${stamp}-${(n++).toString(36)}`;
}

const EPS = 1e-6, ASPECT = 4;
const uniq = a => [...new Set(a.filter(Number.isFinite).map(v => Math.round(v * 1e6) / 1e6))].sort((p, q) => p - q);
const fmt = v => String(+(+v).toFixed(4));

// frame of a load direction: s = along the span (the support lines are at constant s), c = across (depth)
const frameOf = dir => dir === 'y' ? { supAxis: 'x', crossAxis: 'y', xy: (s, c) => [s, c] } : { supAxis: 'y', crossAxis: 'x', xy: (s, c) => [c, s] };

// The plan as cells: S (s breaks), C (c breaks), on[i][j] = cell (S[i]..S[i+1], C[j]..C[j+1]) sheathed
function cellsOf(plan, dir, extraS = [], extraC = []) {
  const F = frameOf(dir);
  const sOf = (x, y) => dir === 'y' ? x : y, cOf = (x, y) => dir === 'y' ? y : x;
  const P = plan.outline.map(p => Array.isArray(p) ? { x: p[0], y: p[1] } : p);
  const S = uniq([...P.map(p => sOf(p.x, p.y)), ...plan.openings.flatMap(o => dir === 'y' ? [o.x1, o.x2] : [o.y1, o.y2]),
    ...plan.grids.filter(g => g.axis === F.supAxis).map(g => g.at), ...extraS]);
  const wallGrids = [...new Set(plan.walls.map(w => w.gridId))].map(id => plan.gridById.get(id)).filter(g => g && g.axis === F.supAxis);
  const C = uniq([...P.map(p => cOf(p.x, p.y)), ...plan.openings.flatMap(o => dir === 'y' ? [o.y1, o.y2] : [o.x1, o.x2]),
    ...wallGrids.flatMap(g => [g.lo, g.hi]), ...extraC]); // a band lies wholly inside or outside a bounded grid's reach
  const lo = Math.min(...P.map(p => sOf(p.x, p.y))), hi = Math.max(...P.map(p => sOf(p.x, p.y)));
  const Sx = S.filter(v => v >= lo - EPS && v <= hi + EPS);
  const on = Sx.slice(0, -1).map((s0, i) => C.slice(0, -1).map((c0, j) => { const [x, y] = F.xy((s0 + Sx[i + 1]) / 2, (c0 + C[j + 1]) / 2); return isSheathed(plan, x, y); }));
  return { S: Sx, C, on };
}

// Wall lines of a direction: [{ gridId, name, at, walls: [[from, to]] }]
function wallLines(plan, dir) {
  const F = frameOf(dir);
  const by = new Map();
  for (const w of plan.walls) {
    const g = plan.gridById.get(w.gridId);
    if (!g || g.axis !== F.supAxis) continue;
    if (!by.has(g.id)) by.set(g.id, { gridId: g.id, name: g.name, at: g.at, grid: g, walls: [] });
    by.get(g.id).walls.push([Math.min(w.from, w.to), Math.max(w.from, w.to)]);
  }
  return [...by.values()].sort((a, b) => a.at - b.at);
}

// Bands: consecutive c-intervals with the same sheathed s-cells; lines = wall lines with a wall overlapping the band
function bandsOf(cells, lines) {
  const { C, on } = cells;
  const bands = [];
  for (let j = 0; j < C.length - 1; j++) {
    const key = on.map(col => col[j] ? 1 : 0).join('') + '#' + j; // one band per c-interval; equal neighbours are merged below
    if (!key.includes('1')) { bands.push(null); continue; }
    const last = bands[bands.length - 1];
    if (last && last.key === key) { last.j1 = j; last.c1 = C[j + 1]; }
    else bands.push({ key, j0: j, j1: j, c0: C[j], c1: C[j + 1] });
  }
  const out = bands.filter(Boolean);
  for (const b of out) b.lines = lines.filter(l => l.walls.some(([a, z]) => Math.min(z, b.c1) - Math.max(a, b.c0) > 1e-3) && gridReaches(l.grid, b.c0 + 1e-3) && gridReaches(l.grid, b.c1 - 1e-3)).map(l => l.gridId);
  return out;
}

// s-range of the sheathing of a band
const sRange = (cells, b) => { const i = cells.on.map((col, k) => col[b.j0] ? k : -1).filter(k => k >= 0); return [cells.S[Math.min(...i)], cells.S[Math.max(...i) + 1]]; };

// Groups of bands (contiguous in c) and the choices they leave: returns a list of candidate group sets
function groupChoices(plan, cells, bands, lines, dir) {
  // 1. wall-less bands join a neighbour (the one whose lines cross the band's sheathing; else the nearer with lines)
  const at = id => lines.find(l => l.gridId === id).at;
  const assign = bands.map(b => b.lines.length ? b : null);
  for (let pass = 0; pass < bands.length; pass++) {
    for (let k = 0; k < bands.length; k++) if (!assign[k]) {
      const [lo, hi] = sRange(cells, bands[k]);
      const nb = [k - 1, k + 1].filter(q => q >= 0 && q < bands.length && assign[q]);
      if (!nb.length) continue;
      const score = q => assign[q].lines.filter(id => at(id) >= lo - EPS && at(id) <= hi + EPS).length;
      nb.sort((p, q) => score(q) - score(p));
      assign[k] = assign[nb[0]];
    }
  }
  const groups = [];
  bands.forEach((b, k) => {
    const host = assign[k] || b;
    const last = groups[groups.length - 1];
    if (last && last.host === host) { last.bands.push(b); last.c1 = b.c1; }
    else if (last && host.lines.length && last.host.lines.join() === host.lines.join()) { last.bands.push(b); last.c1 = b.c1; }
    else groups.push({ host, bands: [b], lines: [...host.lines], c0: b.c0, c1: b.c1 });
  });
  // 2. a group with one wall line: join a neighbour, or a wall-less partner line through the group on sheathing
  let sets = [groups.map(g => ({ ...g, lines: [...g.lines] }))];
  for (let gi = 0; gi < groups.length; gi++) {
    if (groups[gi].lines.length >= 2) continue;
    const next = [];
    for (const set of sets) {
      const g = set[gi];
      if (!g || g.lines.length >= 2) { next.push(set); continue; }
      // partner lines: grids of the support axis that run on sheathing through every band of the group
      const F = frameOf(dir);
      const own = g.lines.map(at);
      const runsThrough = q => g.bands.every(b => {
        if (!gridReaches(q, b.c0 + 1e-3) || !gridReaches(q, b.c1 - 1e-3)) return false;
        const i = cells.S.findIndex(v => Math.abs(v - q.at) < 1e-6);
        if (i < 0) return false;
        for (let j = b.j0; j <= b.j1; j++) if (!((i > 0 && cells.on[i - 1][j]) || (i < cells.on.length && cells.on[i][j]))) return false;
        return true;
      });
      const partners = plan.grids.filter(q => q.axis === F.supAxis && !own.some(v => Math.abs(v - q.at) < EPS) && runsThrough(q));
      // wall lines that have walls elsewhere first (their collector drags to real walls), then the farthest wall-less lines
      const isWallLine = q => lines.some(l => l.gridId === q.id);
      const far = partners.map(q => ({ q, w: isWallLine(q) ? 1 : 0, d: Math.min(...own.map(v => Math.abs(v - q.at))) }))
        .sort((a, b) => b.w - a.w || b.d - a.d).slice(0, 3);
      for (const { q, w } of far) next.push(set.map((x, k) => k === gi ? { ...x, lines: [...x.lines, q.id], partner: q.id, partnerWalls: !!w } : x));
      for (const nbI of [gi - 1, gi + 1]) {
        if (nbI < 0 || nbI >= set.length || !set[nbI]) continue;
        const merged = { ...set[nbI], bands: nbI < gi ? [...set[nbI].bands, ...g.bands] : [...g.bands, ...set[nbI].bands],
          c0: Math.min(set[nbI].c0, g.c0), c1: Math.max(set[nbI].c1, g.c1), lines: [...new Set([...set[nbI].lines, ...g.lines])] };
        next.push(set.map((x, k) => k === nbI ? merged : k === gi ? null : x));
      }
      if (!far.length && next.length === 0) next.push(set);
    }
    sets = next.length ? next : sets;
  }
  return sets.map(s => s.filter(Boolean));
}

// Diaphragms of one group set with the overhang choices: returns candidate lists of { supports, cells: Set('i,j') }
function bayChoices(plan, cells, groups0, lines, dir) {
  let groups = groups0;
  const atOf = id => (lines.find(l => l.gridId === id) || { at: plan.gridById.get(id).at }).at;
  const bays = []; // { gi, a, b (support ids, a.at < b.at), s0, s1 }
  // two grids of one offset line are never the two supports of a bay (rule 3: each wall on the support line of its
  // own diaphragm part) — such a group set is not a candidate
  const F = frameOf(dir);
  const sameGroup = (a, b) => lineGroups(plan, { axis: F.supAxis }).some(gr => gr.gridIds.includes(a) && gr.gridIds.includes(b));
  // … a group holding two grids of one offset line keeps the grid whose walls cover more of the group; the other grid
  // is then a strut line inside the diaphragm (strut TD, rule 4 kind 1)
  const cover = (id, g) => (lines.find(l => l.gridId === id) || { walls: [] }).walls.reduce((t, [a, z]) => t + Math.max(0, Math.min(z, g.c1) - Math.max(a, g.c0)), 0);
  groups = groups.map(g => {
    let ls = [...new Set(g.lines)].sort((p, q) => atOf(p) - atOf(q));
    for (let k = 0; k < ls.length - 1; k++) if (sameGroup(ls[k], ls[k + 1])) { const drop = cover(ls[k], g) >= cover(ls[k + 1], g) ? ls[k + 1] : ls[k]; ls = ls.filter(x => x !== drop); k = -1; }
    return { ...g, lines: ls };
  });
  if (groups.some(g => new Set(g.lines).size < 2)) return [];
  groups.forEach((g, gi) => {
    const ls = [...new Set(g.lines)].sort((p, q) => atOf(p) - atOf(q));
    for (let k = 0; k < ls.length - 1; k++) bays.push({ gi, a: ls[k], b: ls[k + 1], s0: atOf(ls[k]), s1: atOf(ls[k + 1]), first: k === 0, last: k === ls.length - 2, partner: !!g.partner && !g.partnerWalls && (ls[k] === g.partner || ls[k + 1] === g.partner) }); // a partner with walls elsewhere is a collector to real walls: not counted
  });
  const fixed = bays.map(() => new Set());
  const blocks = []; // cells with a choice: { key cells[], options: [bayIndex] }
  groups.forEach((g, gi) => {
    const gb = bays.map((b, k) => ({ ...b, k })).filter(b => b.gi === gi);
    if (!gb.length) return;
    for (const band of g.bands) for (let j = band.j0; j <= band.j1; j++) for (let i = 0; i < cells.S.length - 1; i++) {
      if (!cells.on[i][j]) continue;
      const s0 = cells.S[i], s1 = cells.S[i + 1], m = (s0 + s1) / 2;
      const inside = gb.find(b => m > b.s0 - EPS && m < b.s1 + EPS);
      if (inside) { fixed[inside.k].add(i + ',' + j); continue; }
      const own = m < gb[0].s0 ? gb[0].k : gb[gb.length - 1].k; // overhang of the outer bay
      // a neighbour group's bay that brackets this cell and touches this group in c
      const others = bays.map((b, k) => ({ ...b, k })).filter(b => b.gi !== gi && Math.abs(b.gi - gi) === 1 && m > b.s0 - EPS && m < b.s1 + EPS);
      const opts = [own, ...others.map(b => b.k)];
      const key = opts.join('|') + '@' + (m < gb[0].s0 ? 'lo' : 'hi') + gi;
      let blk = blocks.find(x => x.key === key);
      if (!blk) blocks.push(blk = { key, cells: [], options: opts });
      blk.cells.push(i + ',' + j);
    }
  });
  const choices = blocks.filter(b => b.options.length > 1);
  const combos = [];
  const n = Math.min(choices.length, 6);
  for (let mask = 0; mask < Math.pow(2, n) && combos.length < 64; mask++) {
    const sets = fixed.map(s => new Set(s));
    for (const blk of blocks) {
      const ci = choices.indexOf(blk);
      const opt = ci < 0 ? blk.options[0] : ci < n ? blk.options[(mask >> ci) & 1 ? Math.min(1, blk.options.length - 1) : 0] : blk.options[0];
      for (const c of blk.cells) sets[opt].add(c);
    }
    const connected = set => {
      const all = [...set]; if (!all.length) return true;
      const seen = new Set([all[0]]), stack = [all[0]];
      while (stack.length) { const [i, j] = stack.pop().split(',').map(Number); for (const n of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { const k = n.join(','); if (set.has(k) && !seen.has(k)) { seen.add(k); stack.push(k); } } }
      return seen.size === all.length;
    };
    if (!sets.every(connected)) continue; // a diaphragm must be one region (engine: dg-split)
    combos.push(bays.map((b, k) => {
      // overhang: sheathing of the diaphragm beyond its support lines (area, sq ft) — ranked: less is preferred
      let ov = 0;
      for (const c of sets[k]) { const [i, j] = c.split(',').map(Number); const m = (cells.S[i] + cells.S[i + 1]) / 2; if (m < b.s0 - EPS || m > b.s1 + EPS) ov += (cells.S[i + 1] - cells.S[i]) * (cells.C[j + 1] - cells.C[j]); }
      return { supports: [b.a, b.b], cells: sets[k], partner: b.partner, overhang: ov };
    }).filter(d => d.cells.size));
  }
  return combos;
}

// Cells → rectangles (row strips in s merged across c where the s-range repeats)
function rects(cells, set) {
  const strips = [];
  for (let j = 0; j < cells.C.length - 1; j++) {
    let i = 0;
    while (i < cells.S.length - 1) {
      if (!set.has(i + ',' + j)) { i++; continue; }
      let k = i; while (k + 1 < cells.S.length - 1 && set.has((k + 1) + ',' + j)) k++;
      strips.push({ s0: cells.S[i], s1: cells.S[k + 1], c0: cells.C[j], c1: cells.C[j + 1] });
      i = k + 1;
    }
  }
  const out = [];
  for (const st of strips) {
    const prev = out.find(r => Math.abs(r.s0 - st.s0) < EPS && Math.abs(r.s1 - st.s1) < EPS && Math.abs(r.c1 - st.c0) < EPS);
    if (prev) prev.c1 = st.c1; else out.push({ ...st });
  }
  return out;
}

const toXY = (dir, r) => dir === 'y' ? { x1: r.s0, x2: r.s1, y1: r.c0, y2: r.c1 } : { x1: r.c0, x2: r.c1, y1: r.s0, y2: r.s1 };
const gridAt = (plan, axis, v) => plan.grids.find(g => g.axis === axis && Math.abs(g.at - v) < 1e-3) || null;

// Chord-step TDs of one diaphragm (rects in the s/c frame). Returns [{ region (x1..y2), supports [id,id] }] + notes
function chordStepTds(plan, dir, rs, notes, mark, endNotch = false) {
  const F = frameOf(dir);
  const S = uniq(rs.flatMap(r => [r.s0, r.s1]));
  const cols = [];
  for (let i = 0; i < S.length - 1; i++) {
    const m = (S[i] + S[i + 1]) / 2;
    const cs = rs.filter(r => m > r.s0 && m < r.s1).sort((a, b) => a.c0 - b.c0);
    if (!cs.length) continue;
    const contiguous = cs.every((r, k) => !k || Math.abs(cs[k - 1].c1 - r.c0) < EPS);
    cols.push({ s0: S[i], s1: S[i + 1], c0: cs[0].c0, c1: cs[cs.length - 1].c1, ok: contiguous });
  }
  const out = [];
  for (let k = 0; k < cols.length - 1; k++) {
    const A = cols[k], B = cols[k + 1];
    if (Math.abs(A.s1 - B.s0) > EPS || !A.ok || !B.ok) continue;
    for (const edge of ['c0', 'c1']) {
      if (Math.abs(A[edge] - B[edge]) < EPS) continue;
      const deepA = (A.c1 - A.c0) > (B.c1 - B.c0) + EPS;
      const s0 = B.s0; // the step
      const deep = deepA ? A : B;
      const depth = deep.c1 - deep.c0, need = depth / ASPECT * 1.001;
      // extent on the deeper side with the same depth
      let lim = deepA ? A.s0 : B.s1;
      const run = deepA ? cols.slice(0, k + 1).reverse() : cols.slice(k + 1);
      for (const c of run) { if (Math.abs(c.c0 - deep.c0) > EPS || Math.abs(c.c1 - deep.c1) > EPS || !c.ok) break; lim = deepA ? c.s0 : c.s1; }
      if (Math.abs(lim - s0) < need - EPS) { notes.push(`${mark}: chord step at ${F.supAxis} = ${fmt(s0)} — no room for a TD within 4:1 on its deeper side (needs ${fmt(need)} ft, ${fmt(Math.abs(lim - s0))} available)`); continue; }
      const grids = plan.grids.filter(g => g.axis === F.supAxis && (deepA ? g.at <= s0 - need + EPS && g.at >= lim - EPS : g.at >= s0 + need - EPS && g.at <= lim + EPS)).map(g => g.at);
      const end = grids.length ? (deepA ? Math.max(...grids) : Math.min(...grids)) : (deepA ? s0 - Math.ceil(need * 100) / 100 : s0 + Math.ceil(need * 100) / 100);
      const g0 = gridAt(plan, F.crossAxis, deep.c0), g1 = gridAt(plan, F.crossAxis, deep.c1);
      if (!g0 || !g1) { notes.push(`${mark}: chord step at ${F.supAxis} = ${fmt(s0)} — no grid on the edge ${F.crossAxis} = ${fmt(!g0 ? deep.c0 : deep.c1)} for the TD support`); continue; }
      const r = toXY(dir, { s0: Math.min(s0, end), s1: Math.max(s0, end), c0: deep.c0, c1: deep.c1 });
      if (!out.some(t => ['x1', 'x2', 'y1', 'y2'].every(q => Math.abs(t.region[q] - r[q]) < EPS))) out.push({ region: r, supports: [g0.id, g1.id] });
    }
  }
  // Opening inside the depth (book Ex 5.1, modelling guide "Openings"): the columns where the sheathing has a gap
  // between unbroken outer edges; a TD on each side of the opening, full depth edge to edge, from the opening edge
  // outward, length so the aspect is at most 4:1; supports = the two edge grids, load lines automatic (opening edges)
  for (let k = 0; k < cols.length; k++) {
    if (cols[k].ok) continue;
    let k1 = k; while (k1 + 1 < cols.length && !cols[k1 + 1].ok && Math.abs(cols[k1 + 1].s0 - cols[k1].s1) < EPS) k1++;
    const G = cols[k], sameEdges = c => Math.abs(c.c0 - G.c0) < EPS && Math.abs(c.c1 - G.c1) < EPS;
    // … and, as a variant (endNotch), a gap at an end of the diaphragm = a notch in a support edge: one TD on its inner
    // side, edge to edge, load lines = the notch sides (book Ex 8.4 TD2, supports 6 / 9, loads 7, 8)
    const edgesOk = cols.slice(k, k1 + 1).every(sameEdges);
    const sides = !edgesOk ? [] : k > 0 && k1 < cols.length - 1 ? [-1, 1] : !endNotch ? [] : k === 0 && k1 < cols.length - 1 ? [1] : k > 0 && k1 === cols.length - 1 ? [-1] : [];
    for (const side of sides) {
      const s0 = side < 0 ? G.s0 : cols[k1].s1;
      const run = side < 0 ? cols.slice(0, k).reverse() : cols.slice(k1 + 1);
      let lim = s0, prev = s0;
      for (const c of run) { if (!c.ok || !sameEdges(c) || Math.abs((side < 0 ? c.s1 : c.s0) - prev) > EPS) break; lim = side < 0 ? c.s0 : c.s1; prev = lim; }
      const depth = G.c1 - G.c0, need = depth / ASPECT * 1.001;
      if (Math.abs(lim - s0) < need - EPS) { notes.push(`${mark}: opening at ${F.supAxis} = ${fmt(G.s0)}–${fmt(cols[k1].s1)} — no room for a TD within 4:1 beside it (needs ${fmt(need)} ft, ${fmt(Math.abs(lim - s0))} available)`); continue; }
      const grids = plan.grids.filter(g => g.axis === F.supAxis && (side < 0 ? g.at <= s0 - need + EPS && g.at >= lim - EPS : g.at >= s0 + need - EPS && g.at <= lim + EPS)).map(g => g.at);
      const end = grids.length ? (side < 0 ? Math.max(...grids) : Math.min(...grids)) : (side < 0 ? s0 - Math.ceil(need * 100) / 100 : s0 + Math.ceil(need * 100) / 100);
      const g0 = gridAt(plan, F.crossAxis, G.c0), g1 = gridAt(plan, F.crossAxis, G.c1);
      if (!g0 || !g1) { notes.push(`${mark}: opening at ${F.supAxis} = ${fmt(G.s0)} — no grid on the edge for the TD support`); continue; }
      const r = toXY(dir, { s0: Math.min(s0, end), s1: Math.max(s0, end), c0: G.c0, c1: G.c1 });
      if (!out.some(t => ['x1', 'x2', 'y1', 'y2'].every(q => Math.abs(t.region[q] - r[q]) < EPS))) out.push({ region: r, supports: [g0.id, g1.id] });
    }
    k = k1;
  }
  return out;
}

// Notch at a support edge (rule 4 kind 2, book Ex 4.2): columns (c-intervals) of a diaphragm whose sheathing stops
// short of a support line, at a grid, become their own diaphragm on that grid (a wall-less support: a strut); the rest
// stays on the wall lines (one diaphragm per connected piece). A kind-2 TD on each side of the notch takes the strut:
// full span between the two wall lines, from the notch edge outward, length so the aspect is at most 4:1 (snapped to
// a grid), load lines automatic. Returns new dgs (the notch diaphragm carries the TDs) or null when no notch.
function notchSplit(plan, dir, cells, dgs, notes) {
  const F = frameOf(dir);
  const at = id => plan.gridById.get(id).at;
  let changed = false;
  const out = [];
  for (const d of dgs) {
    const [a, b] = [...d.supports].sort((p, q) => at(p) - at(q)), sa = at(a), sb = at(b);
    const col = new Map(); // j → { lo, hi }
    for (const c of d.cells) { const [i, j] = c.split(',').map(Number); const e = col.get(j) || { lo: Infinity, hi: -Infinity }; e.lo = Math.min(e.lo, cells.S[i]); e.hi = Math.max(e.hi, cells.S[i + 1]); col.set(j, e); }
    const js = [...col.keys()].sort((p, q) => p - q);
    const runs = []; // { j0, j1, side, edge }
    for (const j of js) {
      const e = col.get(j), side = e.lo > sa + EPS ? 'lo' : e.hi < sb - EPS ? 'hi' : null;
      if (!side) continue;
      const edge = side === 'lo' ? e.lo : e.hi, last = runs[runs.length - 1];
      if (last && last.j1 === j - 1 && last.side === side && Math.abs(last.edge - edge) < EPS) last.j1 = j; else runs.push({ j0: j, j1: j, side, edge });
    }
    const usable = runs.filter(r => gridAt(plan, F.supAxis, r.edge));
    if (!usable.length || usable.reduce((t, r) => t + r.j1 - r.j0 + 1, 0) === js.length) { out.push(d); continue; } // no notch, or no column reaches the supports
    const inNotch = new Set();
    for (const r of usable) {
      const g = gridAt(plan, F.supAxis, r.edge);
      const cs = new Set([...d.cells].filter(c => { const j = +c.split(',')[1]; return j >= r.j0 && j <= r.j1; }));
      cs.forEach(c => inNotch.add(c));
      const span = sb - sa, need = span / ASPECT * 1.001, tds = [];
      const full = j => { const e = col.get(j); return e && e.lo <= sa + EPS && e.hi >= sb - EPS; };
      for (const side of [-1, 1]) {
        const cEdge = side < 0 ? cells.C[r.j0] : cells.C[r.j1 + 1];
        let j = side < 0 ? r.j0 - 1 : r.j1 + 1, lim = cEdge;
        while (full(j)) { lim = side < 0 ? cells.C[j] : cells.C[j + 1]; j += side; }
        if (Math.abs(lim - cEdge) < EPS) continue;
        if (Math.abs(lim - cEdge) < need - EPS) { notes.push(`notch at ${F.crossAxis} = ${fmt(cells.C[r.j0])}–${fmt(cells.C[r.j1 + 1])}: no room for a strut TD within 4:1 beside it`); continue; }
        const grids = plan.grids.filter(q => q.axis === F.crossAxis && (side < 0 ? q.at <= cEdge - need + EPS && q.at >= lim - EPS : q.at >= cEdge + need - EPS && q.at <= lim + EPS)).map(q => q.at);
        const end = grids.length ? (side < 0 ? Math.max(...grids) : Math.min(...grids)) : (side < 0 ? cEdge - Math.ceil(need * 100) / 100 : cEdge + Math.ceil(need * 100) / 100);
        tds.push({ region: toXY(dir, { s0: sa, s1: sb, c0: Math.min(cEdge, end), c1: Math.max(cEdge, end) }), supports: [a, b] });
      }
      out.push({ ...d, cells: cs, supports: r.side === 'lo' ? [g.id, b] : [a, g.id], notchTds: tds, overhang: 0 });
    }
    // the rest: one diaphragm per connected piece
    const rest = new Set([...d.cells].filter(c => !inNotch.has(c)));
    while (rest.size) {
      const first = rest.values().next().value, piece = new Set([first]), stack = [first];
      rest.delete(first);
      while (stack.length) { const [i, j] = stack.pop().split(',').map(Number); for (const n of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { const k = n.join(','); if (rest.has(k)) { rest.delete(k); piece.add(k); stack.push(k); } } }
      out.push({ ...d, cells: piece, notchTds: [] });
    }
    changed = true;
  }
  return changed ? out : null;
}

// Offset-line strut TDs (rule 4 kind 1, book Ex 3.3): for an offset line (one wall line name on several grids), the
// diaphragm D supported on one grid of the group in which another grid of the group runs inside (not a support) gets a
// TD that starts at D's edge next to that grid's walls: supports = D's supports, load line = the strut grid (auto),
// length so the aspect is at most 4:1. Returns [{ region, supports, load }] + notes.
function strutTds(plan, dir, rs, supports, notes, mark, others = []) {
  const F = frameOf(dir);
  const out = [];
  const supAt = supports.map(id => plan.gridById.get(id).at).sort((a, b) => a - b);
  const span = supAt[1] - supAt[0];
  const sMin = Math.min(...rs.map(r => r.s0)), sMax = Math.max(...rs.map(r => r.s1));
  const cMin = Math.min(...rs.map(r => r.c0)), cMax = Math.max(...rs.map(r => r.c1));
  for (const g of lineGroups(plan, { axis: F.supAxis })) {
    if (!g.gridIds.some(id => supports.includes(id))) continue;
    for (const gid of g.gridIds.filter(id => !supports.includes(id))) {
      const q = plan.gridById.get(gid);
      if (!(q.at > sMin + EPS && q.at < sMax - EPS)) continue; // the strut grid must run inside D
      const ws = g.walls.filter(w => w.gridId === gid).flatMap(w => [Math.min(w.from, w.to), Math.max(w.from, w.to)]);
      const wlo = Math.min(...ws), whi = Math.max(...ws);
      const up = whi <= cMin + 1e-3, down = wlo >= cMax - 1e-3;
      // the strut enters D at its edge next to the walls: not when another diaphragm in which the strut grid runs inside
      // lies between D and the walls (that one takes the strut, rule 4 kind 1: "starts where the strut leaves its wall part")
      const between = others.some(o => o.some(r => q.at > r.s0 + EPS && q.at < r.s1 - EPS && (up ? r.c0 >= whi - 1e-3 && r.c1 <= cMin + 1e-3 : r.c0 >= cMax - 1e-3 && r.c1 <= wlo + 1e-3)));
      if ((up || down) && between) continue;
      if (!up && !down) { notes.push(`${mark}: offset line ${g.name} — the walls of grid ${q.name} stand inside the diaphragm (rule 3: put each wall on the support line of its own diaphragm part); no strut TD drawn`); continue; }
      const need = span / ASPECT * 1.001;
      const c0 = up ? cMin : cMax - need, c1 = up ? cMin + need : cMax;
      // the TD's s-range: D's sheathing across the whole strip [c0, c1]
      const across = rs.filter(r => r.c0 < c1 - EPS && r.c1 > c0 + EPS);
      const covered = (() => { const cs = uniq(across.flatMap(r => [r.c0, r.c1]).concat([c0, c1])).filter(v => v >= c0 - EPS && v <= c1 + EPS); return cs.slice(0, -1).every((v, k) => across.some(r => r.c0 <= v + EPS && r.c1 >= cs[k + 1] - EPS)); })();
      if (!across.length || !covered) { notes.push(`${mark}: offset line ${g.name} — no room for a strut TD of ${fmt(need)} ft at the edge ${F.crossAxis} = ${fmt(up ? cMin : cMax)}`); continue; }
      const s0 = Math.max(...across.map(r => r.s0)), s1 = Math.min(...across.map(r => r.s1));
      if (!(s0 <= supAt[0] + EPS && s1 >= supAt[1] - EPS)) { notes.push(`${mark}: offset line ${g.name} — the strip at the edge does not reach both supports`); continue; }
      const cEnd = up ? c1 : c0;
      const snap = plan.grids.filter(x => x.axis === F.crossAxis && (up ? x.at >= c1 - EPS && x.at <= cMax + EPS : x.at <= c0 + EPS && x.at >= cMin - EPS)).map(x => x.at);
      const ce = snap.length && Math.abs((up ? Math.min(...snap) : Math.max(...snap)) - cEnd) < need ? (up ? Math.min(...snap) : Math.max(...snap)) : +cEnd.toFixed(2);
      const r = toXY(dir, { s0: Math.max(s0, sMin), s1: Math.min(s1, sMax), c0: up ? cMin : ce, c1: up ? ce : cMax });
      out.push({ region: r, supports, load: gid });
    }
  }
  return out;
}

// A TD region running past its supports along its span (supports at constant s): an overhang from each support to the
// grid at the TD's end there (the engine's td-past-support rule); without such a grid the region is cut back to the
// support. Returns { region, overhangs }.
function withOverhangs(plan, dir, region, supports) {
  const F = frameOf(dir);
  const sup = supports.map(id => plan.gridById.get(id));
  if (sup.some(g => !g || g.axis !== F.supAxis)) return { region, overhangs: [] }; // chord-step TD: supports are edges
  const [lo, hi] = dir === 'y' ? [+region.x1, +region.x2] : [+region.y1, +region.y2];
  const a = sup.reduce((m, g) => g.at < m.at ? g : m), b = sup.reduce((m, g) => g.at > m.at ? g : m);
  const r = { ...region }, overhangs = [];
  const setLo = v => { if (dir === 'y') r.x1 = v; else r.y1 = v; }, setHi = v => { if (dir === 'y') r.x2 = v; else r.y2 = v; };
  if (lo < a.at - 1e-3) { const tip = gridAt(plan, F.supAxis, lo); if (tip) overhangs.push({ at: '', fromId: a.id, toId: tip.id }); else setLo(a.at); }
  if (hi > b.at + 1e-3) { const tip = gridAt(plan, F.supAxis, hi); if (tip) overhangs.push({ at: '', fromId: b.id, toId: tip.id }); else setHi(b.at); }
  return { region: r, overhangs };
}

// One direction's layout from diaphragms (cells) → DA inputs pieces (diaphragms, tds) in the item's input format
function directionInputs(plan, dir, cells, dgs, mk, notes, markBase) {
  const diaphragms = [], tds = [];
  const allRs = dgs.map(d => rects(cells, d.cells));
  for (const d of dgs) {
    const rs = rects(cells, d.cells);
    const mark = 'D' + (++markBase.d);
    diaphragms.push({ id: mk('dg'), dir, mark, parts: rs.map(r => { const q = toXY(dir, r); return { id: mk('dp'), x1: fmt(q.x1), x2: fmt(q.x2), y1: fmt(q.y1), y2: fmt(q.y2) }; }),
      blocked: null, chordCut: '', supports: d.supports, bandSplit: '', sheathing: '' });
    for (const t0 of strutTds(plan, dir, rs, d.supports, notes, mark, allRs.filter((_, k) => dgs[k] !== d && dgs[k].supports.join() === d.supports.join()))) {
      const t = { ...t0, ...withOverhangs(plan, dir, t0.region, t0.supports) };
      tds.push({ id: mk('td'), x1: fmt(t.region.x1), x2: fmt(t.region.x2), y1: fmt(t.region.y1), y2: fmt(t.region.y2), dir, mark: 'TD' + (++markBase.t),
        loads: [], engineer: { closureTol: '', regionClear: null, cantileverOk: null }, supports: t.supports, loadsMode: 'auto', overhangs: t.overhangs });
    }
    for (const t of d.notchTds || [])
      tds.push({ id: mk('td'), x1: fmt(t.region.x1), x2: fmt(t.region.x2), y1: fmt(t.region.y1), y2: fmt(t.region.y2), dir, mark: 'TD' + (++markBase.t),
        loads: [], engineer: { closureTol: '', regionClear: null, cantileverOk: null }, supports: t.supports, loadsMode: 'auto', overhangs: [] });
    for (const t of chordStepTds(plan, dir, rs, notes, mark, !!d.endNotch))
      tds.push({ id: mk('td'), x1: fmt(t.region.x1), x2: fmt(t.region.x2), y1: fmt(t.region.y1), y2: fmt(t.region.y2), dir, mark: 'TD' + (++markBase.t),
        loads: [], engineer: { closureTol: '', regionClear: null, cantileverOk: null }, supports: t.supports, loadsMode: 'auto', overhangs: [] });
  }
  return { diaphragms, tds };
}

// Collectors of the walls above that end at this floor: ends on the extent of the diaphragm(s) under each wall
function collectorsFor(plan, inputs) {
  const byLine = new Map();
  for (const w of plan.wallsAbove || []) {
    if (w.kind !== 'transfer' || !w.swdLineId) continue;
    if (!byLine.has(w.swdLineId)) byLine.set(w.swdLineId, []);
    byLine.get(w.swdLineId).push(w);
  }
  const out = {};
  for (const [lineId, ws] of byLine) {
    const g = plan.gridById.get(ws[0].gridId);
    if (!g) continue;
    const dir = g.axis === 'x' ? 'y' : 'x'; // a wall on an x-grid resists load along y
    const under = new Set();
    for (const w of ws) {
      const lo = Math.min(w.from, w.to), hi = Math.max(w.from, w.to);
      for (const d of (inputs.diaphragms || []).filter(d => d.dir === dir)) if (d.parts.some(p => {
        const [s0, s1, c0, c1] = dir === 'y' ? [+p.x1, +p.x2, +p.y1, +p.y2] : [+p.y1, +p.y2, +p.x1, +p.x2];
        return g.at > s0 - EPS && g.at < s1 + EPS && Math.min(hi, c1) - Math.max(lo, c0) > 1e-3;
      })) under.add(d);
    }
    if (!under.size) continue;
    const cs = [...under].flatMap(d => d.parts.flatMap(p => dir === 'y' ? [+p.y1, +p.y2] : [+p.x1, +p.x2]));
    const a = Math.min(...cs), b = Math.max(...cs);
    // every wall of the line on the collector, else blank (full depth) — the engine refuses a wall off its collector
    if (ws.some(w => Math.min(w.from, w.to) < a - 1e-3 || Math.max(w.from, w.to) > b + 1e-3)) continue;
    const ax = g.axis === 'x' ? 'y' : 'x';
    const ga = gridAt(plan, ax, a), gb = gridAt(plan, ax, b);
    out[lineId] = { ...(ga ? { fromId: ga.id } : { fromAt: fmt(a) }), ...(gb ? { toId: gb.id } : { toAt: fmt(b) }) };
  }
  return out;
}

// Split the diaphragms of `dir` in which grid gridId runs inside (sheathing of the same diaphragm on both sides)
function splitAt(plan, dir, cells, dgs, gridId) {
  const g = plan.gridById.get(gridId);
  if (!g || g.axis !== frameOf(dir).supAxis) return null;
  let changed = false;
  const out = [];
  for (const d of dgs) {
    const lo = new Set(), hi = new Set();
    for (const c of d.cells) { const i = +c.split(',')[0]; ((cells.S[i] + cells.S[i + 1]) / 2 < g.at ? lo : hi).add(c); }
    if (lo.size && hi.size) { out.push({ ...d, cells: lo }, { ...d, cells: hi }); changed = true; } else out.push(d); // overhang kept as an estimate
  }
  return changed ? out : null;
}

// Walls of the story above that end at this floor on a line of this direction: [{ grid, lo, hi }] (c-extent of the walls)
function aboveLines(plan, dir) {
  const F = frameOf(dir), by = new Map();
  for (const w of plan.wallsAbove || []) {
    if (w.kind !== 'transfer' || !w.swdLineId) continue;
    const g = plan.gridById.get(w.gridId);
    if (!g || g.axis !== F.supAxis) continue;
    const e = by.get(w.swdLineId) || { grid: g, lo: Infinity, hi: -Infinity };
    e.lo = Math.min(e.lo, w.from, w.to); e.hi = Math.max(e.hi, w.from, w.to);
    by.set(w.swdLineId, e);
  }
  return [...by.values()];
}
// Cut lines across the depth for those walls: the collector should end on diaphragm edges (chords) — the cross grid at
// the walls' end, else the next 5 ft past it
function aboveCuts(plan, dir) {
  const F = frameOf(dir);
  return aboveLines(plan, dir).flatMap(l => {
    const g0 = plan.grids.find(g => g.axis === F.crossAxis && Math.abs(g.at - l.lo) < 1e-3), g1 = plan.grids.find(g => g.axis === F.crossAxis && Math.abs(g.at - l.hi) < 1e-3);
    return [{ grid: l.grid, at: g0 ? g0.at : Math.floor(l.lo / 5 + 1e-9) * 5 }, { grid: l.grid, at: g1 ? g1.at : Math.ceil(l.hi / 5 - 1e-9) * 5 }];
  });
}
// Variants of a diaphragm set for walls above on a line inside a diaphragm (not a support): the diaphragm split across
// its depth at a collector end, so the collector of those walls ends on chords and stays out of the other part (a strut
// TD there then gets no collector load running through it). Each cut alone, and both.
function aboveSplits(plan, dir, cells, dgs, cuts) {
  const out = [];
  const splitOne = (set, cut) => {
    let changed = false;
    const res = [];
    for (const d of set) {
      const sIn = [...d.cells].some(c => { const i = +c.split(',')[0]; return cells.S[i] < cut.grid.at - EPS; }) && [...d.cells].some(c => { const i = +c.split(',')[0]; return cells.S[i + 1] > cut.grid.at + EPS; });
      if (!sIn || d.supports.includes(cut.grid.id)) { res.push(d); continue; }
      const lo = new Set(), hi = new Set();
      for (const c of d.cells) { const j = +c.split(',')[1]; ((cells.C[j] + cells.C[j + 1]) / 2 < cut.at ? lo : hi).add(c); }
      if (lo.size && hi.size) { res.push({ ...d, cells: lo, overhang: 0 }, { ...d, cells: hi, overhang: 0 }); changed = true; } else res.push(d);
    }
    return changed ? res : null;
  };
  const byGrid = new Map();
  for (const c of cuts) { if (!byGrid.has(c.grid.id)) byGrid.set(c.grid.id, []); byGrid.get(c.grid.id).push(c); }
  for (const cs of byGrid.values()) {
    for (const c of cs) { const v = splitOne(dgs, c); if (v) out.push(v); }
    if (cs.length === 2) { const a = splitOne(dgs, cs[0]); const b = a && splitOne(a, cs[1]); if (b) out.push(b); }
  }
  return out;
}

const scoreOf = (o, dir) => {
  if (!o) return { errors: 99, open: 99, res: 1e9 };
  const cases = (o.analysis && o.analysis.cases || []).filter(c => c.dir === dir).map(c => c.id);
  const cl = (o.checks || []).filter(c => c.code === 'closure' && cases.includes(c.caseId));
  const open = cl.reduce((t, c) => { const m = /(\d+) of (\d+)/.exec(c.msg); return t + (m ? +m[2] - +m[1] : 0); }, 0);
  const paused = (o.checks || []).some(c => cases.includes(c.caseId) && (c.code === 'paused' || c.code === 'failed') && !/member runs do not close/.test(c.msg));
  const res = (o.checks || []).filter(c => c.code === 'closure-why' && cases.includes(c.caseId)).reduce((t, c) => t + Math.abs(c.residual || 0), 0);
  const runs = cl.reduce((t, c) => { const m = /of (\d+)/.exec(c.msg); return t + (m ? +m[1] : 0); }, 0);
  // a one-direction trial: errors that name the other load direction (its walls above have no diaphragm yet) do not count
  const other = dir === 'y' ? 'x' : 'y';
  const errs = (o.errors || []).filter(e => !new RegExp(`along ${other}\\b|\\(${other === 'x' ? '↔' : '↕'}\\)`).test(e.msg || ''));
  return { errors: errs.length + (paused ? 1 : 0), open: runs ? open : 99, res, closes: runs > 0 && cl.every(c => c.ok) && !errs.length && !paused };
};
// errors, closure, then: real wall lines over wall-less supports, less overhang, fewer TDs, fewer diaphragms
const better = (a, b) => a.s.errors - b.s.errors || a.s.open - b.s.open || a.s.res - b.s.res || a.nPartner - b.nPartner || Math.round(a.overhang - b.overhang) || a.nTd - b.nTd || a.nDg - b.nDg;

const OTHER = { y: 'x', x: 'y' };
const tdNum = t => { const m = /^TD(\d+)$/.exec(String(t.mark || '')); return m ? +m[1] : 0; };
// the load direction a walls-above line belongs to (null: not a walls-above line of this plan)
function aboveLineDir(plan, lineId) {
  const w = (plan.wallsAbove || []).find(q => q.swdLineId === lineId);
  const g = w && plan.gridById.get(w.gridId);
  return g ? (g.axis === 'x' ? 'y' : 'x') : null;
}
// collectors of the walls above: drafted directions get them from collectorsFor; a kept direction keeps its own
function mergeCollectors(plan, inputs, existing, dirs) {
  const fresh = collectorsFor(plan, inputs);
  if (dirs.length === 2) return fresh;
  const out = {};
  for (const [id, c] of Object.entries(existing || {})) { const d = aboveLineDir(plan, id); if (!d || !dirs.includes(d)) out[id] = c; }
  for (const [id, c] of Object.entries(fresh)) if (dirs.includes(aboveLineDir(plan, id))) out[id] = c;
  return out;
}
// one line for an option card: why the trial does not close
const openWhy = c => !c.s.closes && c.o ? [...(c.o.errors || []).map(e => e.code), ...(c.o.checks || []).filter(q => q.code === 'closure-why').map(q => 'open ' + q.line)].slice(0, 4) : [];
const optionOf = (c, k) => ({ rank: k + 1, diaphragms: c.di.diaphragms, tds: c.di.tds, closes: !!c.s.closes, errors: c.s.errors, open: c.s.open === 99 ? null : c.s.open,
  nDg: c.nDg, nTd: c.nTd, nPartner: c.nPartner, overhang: Math.round(c.overhang), repairs: c.repairs, why: openWhy(c),
  review: c.di.tds.filter(t => (t.overhangs || []).length).length });

// Put a layout together: the DA item's inputs with the diaphragms and TDs of each direction in `picks` ({ y: {
// diaphragms, tds }, x: … }) replaced; the other direction stays as it is. TD marks of the drafted directions are
// numbered after the kept ones. Returns { inputs, review } (review = marks of the TDs waiting for the cantilever review).
export function composeDraft(daItem, items, picks, plan = null) {
  const dirs = ['y', 'x'].filter(d => picks[d]);
  if (!plan) {
    const mod = getModule('diaphragm_analysis');
    plan = planWithLinks(mod.migrate ? mod.migrate({ ...daItem }).inputs : daItem.inputs, refsFromItems(mod, daItem.inputs, items, new Set([daItem.id]), daItem.id)).plan;
  }
  const src = daItem.inputs || {};
  const keptDg = (src.diaphragms || []).filter(d => !dirs.includes(d.dir)), keptTd = (src.tds || []).filter(t => !dirs.includes(t.dir));
  let n = keptTd.reduce((m, t) => Math.max(m, tdNum(t)), 0);
  const clone = v => JSON.parse(JSON.stringify(v));
  const newTd = dirs.flatMap(d => clone(picks[d].tds || [])).map(t => ({ ...t, mark: 'TD' + (++n) }));
  const inputs = { ...clone(src), diaphragms: [...clone(keptDg), ...dirs.flatMap(d => clone(picks[d].diaphragms || []))], tds: [...clone(keptTd), ...newTd] };
  // drafted directions in the order y, x (as the CLI always gave them)
  inputs.diaphragms.sort((a, b) => (a.dir === b.dir ? 0 : a.dir === 'y' ? -1 : 1));
  inputs.tds.sort((a, b) => (a.dir === b.dir ? 0 : a.dir === 'y' ? -1 : 1));
  inputs.aboveCollectors = mergeCollectors(plan, inputs, src.aboveCollectors, dirs);
  return { inputs, review: newTd.filter(t => (t.overhangs || []).length).map(t => t.mark) };
}

// Draft a DA item. items = the project (app item shape).
//   dirs      the load directions to draft (default both); a direction left out keeps its diaphragms and TDs
//   budgetMs  time limit per direction (default none): the layouts tried so far are ranked, a note says so
//   onProgress(dir, tried)  after every layout run
// Returns { best, candidates, options, notes }: options[dir] = the top 3 layouts of that direction (cards for the
// page; pick one each and composeDraft them), best = the top one of each direction put together and run.
export function draftLayout(daItem, items, { dirs = ['y', 'x'], budgetMs = Infinity, onProgress = null } = {}) {
  const mod = getModule('diaphragm_analysis');
  const refs = refsFromItems(mod, daItem.inputs, items, new Set([daItem.id]), daItem.id);
  const { plan } = planWithLinks(mod.migrate ? mod.migrate({ ...daItem }).inputs : daItem.inputs, refs);
  const mk = idMaker();
  const run = inputs => { const it = { ...daItem, inputs }; return currentOutputs(mod, it, items.map(x => x.id === daItem.id ? it : x)); };
  const notes = [];
  const result = {};
  const src = daItem.inputs || {};
  // a direction not drafted keeps its own diaphragms and TDs (they stay in every trial)
  const chosen = {};
  for (const d of ['y', 'x']) if (!dirs.includes(d)) chosen[d] = { diaphragms: (src.diaphragms || []).filter(q => q.dir === d), tds: (src.tds || []).filter(q => q.dir === d), kept: true };
  const keptMax = Object.values(chosen).flatMap(c => c.tds).reduce((m, t) => Math.max(m, tdNum(t)), 0);
  // each direction is drafted on its own (a drafted direction not yet done is empty), then the two are put together
  const base = { ...JSON.parse(JSON.stringify(src)), diaphragms: [], tds: [], aboveCollectors: {} };
  for (const dir of ['y', 'x'].filter(d => dirs.includes(d))) {
    const lines = wallLines(plan, dir);
    if (lines.length < 1) { notes.push(`load along ${dir}: no wall lines at this level`); continue; }
    const t0 = Date.now();
    let stopped = false;
    const cells0 = cellsOf(plan, dir);
    const bands = bandsOf(cells0, lines);
    const cands = [];
    const tried = new Set();
    const baseV = [], extraV = [];
    for (const groups of groupChoices(plan, cells0, bands, lines, dir)) {
      for (const v of bayChoices(plan, cells0, groups, lines, dir)) { baseV.push(v); const vs = [v]; const ns = notchSplit(plan, dir, cells0, v, []); if (ns) { vs.push(ns); extraV.push(ns); }
        for (const x of vs) { const di0 = directionInputs(plan, dir, cells0, x, () => '', [], { d: 0, t: 0 }), di1 = directionInputs(plan, dir, cells0, x.map(d => ({ ...d, endNotch: true })), () => '', [], { d: 0, t: 0 }); if (di1.tds.length > di0.tds.length) extraV.push(x.map(d => ({ ...d, endNotch: true }))); } }
    }
    // walls above on a line inside a diaphragm: split variants at the collector ends (fallback too). The cut lines are
    // extra cell breaks only for these variants (own cell set, carried on the variant as .cells)
    const cuts = aboveCuts(plan, dir);
    if (cuts.length) {
      const cellsCut = cellsOf(plan, dir, [], cuts.map(c => c.at));
      for (const groups of groupChoices(plan, cellsCut, bandsOf(cellsCut, lines), lines, dir))
        for (const v of bayChoices(plan, cellsCut, groups, lines, dir)) for (const sv of aboveSplits(plan, dir, cellsCut, v, cuts)) { sv.cells = cellsCut; extraV.push(sv); }
    }
    // the notch-split and end-notch variants are a fallback: tried only when no plain candidate closes (keeps every
    // layout that closes today as it is)
    for (const dgs0 of baseV.concat(null, extraV)) {
      if (dgs0 === null) { if (cands.some(c => c.s.closes)) break; continue; }
      if (Date.now() - t0 > budgetMs) { stopped = true; break; }
        let dgs = dgs0, rounds = 0, last = null;
        const cellsK = dgs0.cells || cells0;
        const why = [];
        while (true) {
          const key = (dgs0.cells ? 'cut#' : '') + dgs.map(d => d.supports.join('/') + (d.endNotch ? '!' : '') + ':' + [...d.cells].sort().join(';')).sort().join('|');
          if (tried.has(key)) break;
          tried.add(key);
          const dnotes = [];
          const prev = chosen[OTHER[dir]] || { diaphragms: [], tds: [] };
          const marks = { d: 0, t: keptMax + (chosen[OTHER[dir]] && !chosen[OTHER[dir]].kept ? prev.tds.length : 0) }; // TD marks unique over both directions
          const di = directionInputs(plan, dir, cellsK, dgs, mk, dnotes, marks);
          // the other direction (kept, or drafted first) is in the trial: walls above of its lines then have their
          // diaphragms, so the engine runs this direction instead of stopping on that plan error
          const inputs = { ...base, diaphragms: [...prev.diaphragms, ...di.diaphragms], tds: [...prev.tds, ...di.tds] };
          inputs.aboveCollectors = mergeCollectors(plan, inputs, src.aboveCollectors, dirs);
          // a TD with an overhang waits for the engineer's cantilever review (an engineer's sign-off, never set by the
          // draft): the TRIAL run assumes it reviewed so the candidates can be compared; the layout keeps it unticked
          const trial = { ...inputs, tds: inputs.tds.map(t => (t.overhangs || []).length ? { ...t, engineer: { ...t.engineer, cantileverOk: true } } : t) };
          const o = run(trial);
          last = { inputs, di, o, s: scoreOf(o, dir), nTd: di.tds.length, nDg: di.diaphragms.length, nPartner: dgs.filter(d => d.partner).length, overhang: dgs.reduce((t, d) => t + (d.overhang || 0), 0), notes: dnotes, repairs: [...why] };
          cands.push(last);
          if (onProgress) onProgress(dir, cands.length);
          if (last.s.closes || rounds >= 3) break;
          // repair: a line interior to a diaphragm → split there
          const hint = (o && o.checks || []).filter(c => c.code === 'closure-why').flatMap(c => c.hints || []).map(h => /make (\S+) an edge \(split that diaphragm at \1\)/.exec(h)).find(Boolean);
          if (!hint) break;
          const g = plan.grids.find(q => q.name === hint[1] && q.axis === frameOf(dir).supAxis);
          const split = g && splitAt(plan, dir, cellsK, dgs, g.id);
          if (!split) break;
          why.push(`split at line ${hint[1]} (closure-why: ${hint[1]} interior to a diaphragm)`);
          dgs = split; rounds++;
        }
    }
    if (stopped) notes.push(`load along ${dir}: stopped at the time limit after ${cands.length} layouts — the best of those is shown`);
    cands.sort(better);
    result[dir] = cands;
    if (cands.length) chosen[dir] = { diaphragms: cands[0].di.diaphragms, tds: cands[0].di.tds };
  }
  const options = {};
  for (const d of dirs) options[d] = (result[d] || []).slice(0, 3).map(optionOf);
  const picks = {};
  for (const d of dirs) if (options[d].length) picks[d] = options[d][0];
  // a direction with no layout (no wall lines) is emptied, as before
  for (const d of dirs) if (!picks[d]) picks[d] = { diaphragms: [], tds: [] };
  const { inputs, review } = composeDraft(daItem, items, picks, plan);
  if (review.length) notes.push(`cantilever review needed (TDs tab → "Reviewed — limits met") for ${review.join(', ')}: the draft was ranked as if reviewed; until you review them those cases stay paused`);
  const o = run(inputs);
  const oReviewed = review.length ? run({ ...inputs, tds: inputs.tds.map(t => review.includes(t.mark) ? { ...t, engineer: { ...t.engineer, cantileverOk: true } } : t) }) : o;
  return { best: { inputs, o, oReviewed, review }, candidates: result, options, notes };
}
