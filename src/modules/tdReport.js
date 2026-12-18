// Diaphragm Analysis — PDF sections (Phase 8, user 2026-11-10). Summary / Detailed (inputs.pdfReport).
// Every value is at ASD (0.7E / 0.6W); seismic at the three force levels (1.0E, diaphragm × k_D (+ Ω₀ × walls above),
// collector × k_C), wind at 0.6W; each load direction on its own. Unit shears are the ± envelope (max |v| of the two
// senses), member forces the ± envelope (max T / max C, signed). The drawings are the Analysis tab's own functions
// (drawPlan, drawShearEnvelope, drawMembers on envelopeCase) at Fit — what the screen shows for the same settings.
// Built from calcAll() results only (the PDF gets the same recalculated result as the screen, with its links).
import { drawPlan, newEditorState } from './tdPlanEditor.js';
import { scaleCase, envelopeCase, drawShearEnvelope, drawMembers, drawNetShear, drawBasicShear, drawTdShear, runExtremes, comboFactor } from './tdViews.js';
import { sectionAt } from './tdBasicShear.js';
import { closes } from './tdNet.js';
import { adjacentSpanText } from './tdAdjacentLoads.js';
import { reverseRefId } from '../linkResolve.js';
import { fmt, status } from '../pdfFormat.js';

const f1 = v => (Number.isFinite(v) ? (Math.round(v * 10) / 10).toString() : '—');
const f2 = v => (Number.isFinite(v) ? v.toFixed(2) : '—');
const fk = v => fmt.factor(v); // factors (k_D, k_C, Ω₀, load factor): 2 decimals (guide §3)
const kip = lb => fmt.kipFromLb(lb); // forces: kip, 2 decimals (guide §3)
const dirTxt = d => 'load along ' + d + ' (' + (d === 'y' ? 'N-S' : 'E-W') + ')';
const kindTxt = k => (k === 'E' ? 'seismic' : 'wind');

// The force levels printed for a case: [{ key, name, k, a, b }] — a / b = entered / reversed sense at ASD × level
// (b null when the reversed sense is missing, PAUSED or FAILED). Seismic: 1.0E, diaphragm, collector; wind: 0.6W.
export function reportLevels(out, cs) {
  const fl = out.forceLevels || { diaphragm: 1, collector: 1, transfer: 2.5 };
  const kc = comboFactor(cs.kind, 'ASD');
  const rev = out.reverse || null;
  const csR = rev ? rev.cases.find(c => c.id === cs.id) || null : null;
  const revOk = csR && !(csR.paused && csR.paused.length) && !csR.failed;
  const revBasic = csR && !csR.failed; // a PAUSED run still has a valid basic shear (as on the Analysis tab)
  const pickD = (list, id) => (list || []).find(c => c.id === id) || null;
  const lv = (key, name, kL, aBase, bBase) => ({ key, name, kL, k: kc * kL, a: scaleCase(aBase, kc * kL), b: revOk && bBase ? scaleCase(bBase, kc * kL) : null,
    bBasic: revBasic && bBase ? scaleCase(bBase, kc * kL) : null });
  if (cs.kind !== 'E') return [lv('W', 'ASD 0.6W', 1, cs, csR)];
  return [
    lv('E', 'ASD 0.7 × 1.0E', 1, cs, csR),
    lv('D', 'ASD 0.7 × diaphragm level (k_D ' + fk(fl.diaphragm) + ((cs.above || []).some(a => a.V && a.kind !== 'adjacent') ? ', walls above × Ω₀ ' + fk(fl.transfer) : '') + ')', fl.diaphragm,
      pickD(out.levelD, cs.id) || cs, revBasic ? pickD(rev.levelD, cs.id) || csR : null),
    lv('C', 'ASD 0.7 × collector level (k_C ' + fk(fl.collector) + ')', fl.collector, cs, csR),
  ];
}

// A drawing as a PDF image section (user 2026-12-17: plans too small and busy): on its own landscape page, sized to
// fill the content width (684 pt) keeping its aspect, at most 395 pt high so the note under it stays on the page
const PAGE_W = 684, PAGE_H = 395;
const PRINT = { lines: false, print: true }; // the drawings without line-force / wall-share labels (they are in the tables)
// (inBlock: inside a load case block, whose heading pdf.js repeats on the page, 32 pt less)
function figure(title, d, note, inBlock = true) {
  const s = d.svg;
  s.setAttribute('width', String(d.view.W)); s.setAttribute('height', String(d.view.H));
  s.setAttribute('style', 'background:#ffffff');
  const f = Math.min(PAGE_W / d.view.W, (PAGE_H - (inBlock ? 32 : 0)) / d.view.H);
  const out = [{ title, landscape: true, elevation: { renderFn: () => s, width: d.view.W * f, height: d.view.H * f } }];
  if (note) out.push({ text: note, landscape: true });
  return out;
}
// The unit shear drawing at a level: the ± envelope, or the entered sense alone when the reversed one is not usable
function shearFigure(plan, L0, kind, acts, title) {
  const L = kind === 1 ? { ...L0, b: L0.bBasic } : L0;
  const d = L.b ? drawShearEnvelope(plan, L.a, L.b, kind, {}, PRINT, acts) : kind === 1 ? drawBasicShear(plan, L.a, {}, PRINT) : kind === 2 ? drawTdShear(plan, L.a, {}, PRINT) : drawNetShear(plan, L.a, {}, PRINT);
  return figure(title + (L.b ? ' — max |v| of ' + acts.a + ' / ' + acts.b : ' — ' + acts.a + ' only (reversed sense not available)'), d,
    L.b ? 'Each cell: max |v| (plf) of the two senses, the larger of its two ends; colour depth ∝ max |v|.' : null);
}
// Member forces at the collector level (user 2026-12-17): the plan with the member diagrams and one label per run
// ("B · T/C 1.11"), then the collector graphs on their own page(s) — one framed graph per collector line (the
// members along the load direction, on the support lines): N along the line, the grids crossing it as ticks.
function memberFigure(plan, L, acts, title) {
  const cs = L.b ? envelopeCase(L.a, L.b) : L.a;
  const env = L.b ? ' — envelope ' + acts.a + ' / ' + acts.b : ' — ' + acts.a + ' only (reversed sense not available)';
  const out = figure(title + env, drawMembers(plan, cs, undefined, {}, PRINT),
    'N (kip, ASD): diagram along each member, tension + blue, compression − red (max of the two senses). Label: the line, max T / max C (T/C: equal); "open" = a run that does not close.');
  const pages = collectorGraphs(plan, cs);
  pages.forEach((g, i) => out.push(...figure('Collector force diagrams, ' + L.name + env + (pages.length > 1 ? ' (' + (i + 1) + ' of ' + pages.length + ')' : ''), g,
    i === pages.length - 1 ? 'N along each collector line, max of the two senses: tension + up (blue), compression − down (red); x: the grids crossing the line'
      + (along(cs) === 'y' ? ', plan top → bottom' : ', plan left → right') + '; each graph to its own scale.' : null)));
  return out;
}
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, txt) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, String(v)); if (txt !== undefined) n.textContent = txt; return n; };
// The collector graphs as drawings [{ svg, view }] — 3 per row, at most 12 per page, the lines shared evenly over the
// pages (never a page with one graph). Lines in plan order; x = position along the line (a line along y reads top →
// bottom, as on the plan), y = N (T up, C down) with its max T / 0 / max C marked.
function collectorGraphs(plan, cs) {
  const along = cs.axis === 'x' ? 'y' : 'x';
  const lines = (cs.members || []).filter(m => m.family === 'cross').map(m => ({ m, runs: m.runs.filter(r => Math.abs(r.max) >= 0.5) }))
    .filter(x => x.runs.length).sort((a, b) => (along === 'y' ? a.m.at - b.m.at : b.m.at - a.m.at));
  if (!lines.length) return [];
  const nPages = Math.ceil(lines.length / 12), per = Math.ceil(lines.length / nPages);
  const pages = [];
  for (let k = 0; k < nPages; k++) pages.push(graphPage(plan, cs, along, lines.slice(k * per, (k + 1) * per)));
  return pages;
}
const FONT = 'Barlow, Segoe UI, system-ui, sans-serif';
const along = cs => (cs.axis === 'x' ? 'y' : 'x'); // direction of the collector lines
function graphPage(plan, cs, along, lines) {
  const cols = Math.min(3, lines.length), rows = Math.ceil(lines.length / cols);
  const W = 900, gw = W / cols, gh = 140, H = rows * gh;
  const root = el('svg', { xmlns: NS, viewBox: `0 0 ${W} ${H}`, 'font-family': FONT, 'data-collector-graphs': '1' });
  const fk = n => kip(Math.abs(n)); // N in kip (guide §3)
  lines.forEach(({ m, runs }, i) => {
    const ox = (i % cols) * gw + 4, oy = Math.floor(i / cols) * gh + 4, fw = gw - 8, fh = gh - 8;
    const name = lineName(cs, m);
    const x0 = ox + 62, x1 = ox + fw - 14, yT = oy + 34, yB = oy + fh - 40;
    const lo = Math.min(...runs.map(r => r.from)), hi = Math.max(...runs.map(r => r.to));
    const pos = p => (along === 'y' ? x0 + (hi - p) / Math.max(hi - lo, 1e-9) * (x1 - x0) : x0 + (p - lo) / Math.max(hi - lo, 1e-9) * (x1 - x0));
    const pts = runs.flatMap(r => (r.env ? [...r.env.T, ...r.env.C] : r.points));
    const nT = Math.max(0, ...pts.map(([, n]) => n)), nC = Math.min(0, ...pts.map(([, n]) => n));
    const span = Math.max(nT - nC, 1e-9), yy = n => yT + (nT - n) / span * (yB - yT), y0 = yy(0);
    const g = el('g', { 'data-line': name });
    g.appendChild(el('rect', { x: ox, y: oy, width: fw, height: fh, fill: '#fff', stroke: '#94a3b8', 'stroke-width': 1, rx: 3 }));
    const head = name + ' — collector force N' + ((name.length + 41) * 5.4 < fw - 16 ? ', ASD collector level' : '');
    g.appendChild(el('text', { x: ox + 8, y: oy + 16, 'font-size': 12, 'font-weight': 700, fill: '#111827' }, head));
    // y axis: max T, 0, max C with light grid lines; its label along the axis
    const yt = [[nT, nT >= 0.5 ? 'T ' + fk(nT) : null], [0, '0'], [nC, nC <= -0.5 ? 'C ' + fk(nC) : null]].filter(([, t]) => t);
    for (const [n, t] of yt) {
      g.appendChild(el('line', { x1: x0, y1: yy(n), x2: x1, y2: yy(n), stroke: n === 0 ? '#111827' : '#e2e8f0', 'stroke-width': n === 0 ? 1 : 0.8 }));
      g.appendChild(el('text', { x: x0 - 4, y: yy(n) + 3.5, 'font-size': 10, 'text-anchor': 'end', fill: n > 0 ? '#1d4ed8' : n < 0 ? '#b91c1c' : '#374151' }, t));
    }
    g.appendChild(el('line', { x1: x0, y1: yT - 4, x2: x0, y2: yB + 4, stroke: '#475569', 'stroke-width': 1 }));
    const ylx = ox + 11, yly = (yT + yB) / 2;
    g.appendChild(el('text', { x: ylx, y: yly, 'font-size': 9.5, 'text-anchor': 'middle', fill: '#475569', transform: `rotate(-90 ${ylx} ${yly})` }, 'N (kip), T + / C −'));
    // x axis: the grids crossing the line (run ends first; a label is left out where it would touch another)
    const ticks = plan.grids.filter(gr => gr.axis === along && Number.isFinite(gr.at) && gr.at >= lo - 1e-6 && gr.at <= hi + 1e-6)
      .map(gr => ({ x: pos(gr.at), name: gr.name, end: runs.some(r => Math.abs(r.from - gr.at) < 0.05 || Math.abs(r.to - gr.at) < 0.05) }));
    for (const t of ticks) {
      g.appendChild(el('line', { x1: t.x, y1: yT - 4, x2: t.x, y2: yB + 4, stroke: '#e2e8f0', 'stroke-width': 0.8, 'stroke-dasharray': '3 2' }));
      g.appendChild(el('line', { x1: t.x, y1: yB + 4, x2: t.x, y2: yB + 8, stroke: '#475569', 'stroke-width': 1 }));
    }
    const shown = [];
    for (const t of [...ticks.filter(t => t.end), ...ticks.filter(t => !t.end)]) {
      const w = 6.2 * t.name.length + 6;
      if (shown.some(q => Math.abs(q.x - t.x) < (q.w + w) / 2)) continue;
      shown.push({ x: t.x, w });
      g.appendChild(el('text', { x: t.x, y: yB + 19, 'font-size': 10.5, 'text-anchor': 'middle', fill: '#1f2937' }, t.name));
    }
    g.appendChild(el('text', { x: (x0 + x1) / 2, y: oy + fh - 6, 'font-size': 9.5, 'text-anchor': 'middle', fill: '#475569' },
      'position along ' + name.replace(/^Line/, 'line') + ' (crossing grids)'));
    // the diagrams: max T (blue) and max C (red) of the two senses
    for (const r of runs) {
      const dgs = r.env ? [r.env.T, r.env.C] : [[...r.points].sort((a, b) => a[0] - b[0])];
      for (const dp of dgs) for (let k = 0; k < dp.length - 1; k++) {
        const [p0, n0] = dp[k], [p1, n1] = dp[k + 1];
        if (Math.abs(p1 - p0) < 1e-9 || (Math.abs(n0) < 0.5 && Math.abs(n1) < 0.5)) continue;
        const col = n0 + n1 >= 0 ? '#2563eb' : '#dc2626';
        g.appendChild(el('polygon', { points: [[pos(p0), y0], [pos(p0), yy(n0)], [pos(p1), yy(n1)], [pos(p1), y0]].map(q => q.join(',')).join(' '), fill: col, 'fill-opacity': 0.35, stroke: col, 'stroke-width': 0.8 }));
      }
    }
    root.appendChild(g);
  });
  return { svg: root, view: { W, H } };
}
// A member line's name: its grid ("Line B"), else its position ("Line at x = 87.0 ft")
function lineName(cs, m) {
  if (m.gridId) return 'Line ' + m.name;
  const ax = m.family === 'chord' ? (cs.axis === 'x' ? 'y' : 'x') : cs.axis;
  return 'Line at ' + ax + ' = ' + m.at.toFixed(1) + ' ft';
}

// Line forces and wall shares at 1.0 (what Shear Wall Design receives); ASD = 0.7E / 0.6W × these, stated in the title
// (user 2026-12-17: an ASD column only repeats them × 0.7)
function lineTable(cs) {
  const u = cs.kind === 'E' ? 'E' : 'W';
  const rows = [...cs.lines].sort((a, b) => a.at - b.at).map(ln => [ln.name, kip(ln.P),
    ln.into ? 'into ' + ln.into.join(', ') : (ln.walls || []).map(w => (w.mark || '(unnamed)') + ' ' + kip(w.share) + ' · ' + (w.frame ? 'moment frame (V only)' : fmt.plf(w.v))).join('; ') || (ln.noWall ? 'no wall' : '—')]);
  const total = cs.lines.reduce((t, l) => t + l.P, 0);
  // what the sum is: F_x alone, or the case total when walls above / adjacent loads add to it (guide §4)
  const extra = (cs.above || []).some(a => a.V);
  rows.push([{ t: 'Σ', bold: true }, { t: kip(total), bold: true },
    'Σ line forces = ' + (cs.kind === 'E' ? (extra ? 'case total: F_{x} + walls above / adjacent loads (1.0E)' : 'F_{x} (1.0E)') : 'wind case total (1.0W)')]);
  return { headers: ['Line', 'P (kip, 1.0' + u + ')', 'Walls: share (kip, 1.0' + u + ') · v (plf, 1.0' + u + ')'], rows, colWidths: [0.1, 0.16, 0.74], roomy: true };
}

// Member maxima: one row per run with force, max T / max C at every level (± envelope), closes in both senses
// (no longer printed as a table, user 2026-12-17; kept as the check of the printed envelope values)
export function memberRows(levels) {
  const envs = levels.map(L => (L.b ? envelopeCase(L.a, L.b) : L.a));
  const key = (m, r) => m.family + '|' + m.at.toFixed(4) + '|' + r.from.toFixed(4);
  const base = envs[0];
  const rows = [];
  for (const m of base.members || []) for (const r of m.runs) {
    const per = envs.map(e => { const mm = (e.members || []).find(x => x.family === m.family && Math.abs(x.at - m.at) < 1e-6); return mm && mm.runs.find(q => key(mm, q) === key(m, r)); });
    if (per.every(q => !q || Math.abs(q.max) < 0.5)) continue;
    const ok = per.every(q => !q || (q.env ? q.env.ok : closes(q)));
    rows.push({ name: m.name, family: m.family, from: r.from, to: r.to, ok, values: per.map(q => (q ? runExtremes(q) : { T: null, C: null })) });
  }
  return rows;
}
// Section shears per diaphragm at the grid stations (± envelope at a level): max |V| and per band max |v| (sense)
function sectionTables(plan, L, acts) {
  const out = [];
  for (const d of L.a.diaphragms) {
    const dB = L.b ? L.b.diaphragms.find(x => x.id === d.id) : null;
    const sec = (dd, cse, at, side) => sectionAt({ ...cse, diaphragms: [dd] }, at, side);
    const bands = (sa, sb) => sa.parts.filter(p => p.id === d.id).flatMap((p, pi) => p.bands.map((b, bi) => {
      const ob = sb ? ((sb.parts.filter(q => q.id === d.id)[pi] || {}).bands || [])[bi] : null;
      const vb = ob ? ob.v : null, gov = vb !== null && Math.abs(vb) > Math.abs(b.v) + 1e-9 ? acts.b : acts.a;
      return fmt.plf(Math.max(Math.abs(b.v), Math.abs(vb || 0))) + (sb ? ' (' + gov + ')' : '') + (p.bands.length > 1 ? ' [' + f1(b.lo) + '–' + f1(b.hi) + ']' : '');
    })).join(', ') || '—';
    const rows = plan.grids.filter(g => g.axis === L.a.axis && g.at >= d.lo - 1e-6 && g.at <= d.hi + 1e-6).sort((a, b) => a.at - b.at).map(g => {
      const lo = g.at <= d.lo + 1e-6, hi = g.at >= d.hi - 1e-6;
      const ma = sec(d, L.a, g.at, '-'), pa = sec(d, L.a, g.at, '+'), mb = dB ? sec(dB, L.b, g.at, '-') : null, pb = dB ? sec(dB, L.b, g.at, '+') : null;
      const V = (x, y) => kip(Math.max(Math.abs(x.V), y ? Math.abs(y.V) : 0));
      return [g.name + ' (' + f1(g.at) + ')', lo ? '' : V(ma, mb), hi ? '' : V(pa, pb), lo ? '' : bands(ma, mb), hi ? '' : bands(pa, pb)];
    });
    out.push({ title: 'Diaphragm ' + (d.mark || '(unnamed)') + ' — section shears, ' + L.name + (L.b ? ' (max of ' + acts.a + ' / ' + acts.b + ')' : ''),
      table: { headers: ['Station', '|V| − (kip, ASD)', '|V| + (kip, ASD)', 'max |v| − per band (plf, ASD)', 'max |v| + per band (plf, ASD)'], rows, colWidths: [0.14, 0.12, 0.12, 0.31, 0.31], roomy: true } });
  }
  return out;
}

// The TD engine's end state in words (tdCalc terminal: OUTPUT | HARD_STOP:<code> | ENGINEER_INPUT:<step> | NOT_RUN | ERROR)
function runStatus(r) {
  const t = String((r && r.terminal) || '');
  if (!t) return '—';
  if (t === 'OUTPUT') return r.skipped ? 'no load' : 'solved';
  if (t.startsWith('HARD_STOP')) return 'stopped: ' + t.slice(10).replace(/_/g, ' ').toLowerCase();
  if (t.startsWith('ENGINEER_INPUT')) return 'awaits review';
  return t === 'NOT_RUN' ? 'not run' : t === 'ERROR' ? 'error' : t.toLowerCase();
}

// TDs of the case at a level: supports, P, v_TD per segment, reactions — both senses
function tdTable(out, cs, L) {
  const runsOf = list => (list || []).filter(r => r.caseId === cs.id);
  const ent = runsOf(out.tdRuns), rv = out.reverse ? runsOf(out.reverse.tdRuns) : [];
  const fieldsB = L.b ? L.b.fields || [] : [];
  const rows = [];
  for (const f of L.a.fields || []) {
    const r = ent.find(x => x.tdId === f.tdId), rb = rv.find(x => x.tdId === f.tdId), fb = fieldsB.find(x => x.tdId === f.tdId);
    const P = x => (x && x.skill ? [x.skill.td_P1, x.skill.td_has_load2 ? x.skill.td_P2 : null].filter(v => Number.isFinite(v)).map(v => kip(L.k * v)).join(' + ') : '—');
    const R = x => (x && x.outputs && Number.isFinite(x.outputs.td_F_sup_top) ? kip(L.k * x.outputs.td_F_sup_top) + ' / ' + kip(L.k * x.outputs.td_F_sup_bot) : '—');
    const segs = ff => (ff ? ff.segs.map(s => f1(s.lo) + '–' + f1(s.hi) + ': ' + fmt.plf(s.v)).join('; ') : '—');
    rows.push([f.mark || '(unnamed)', (f.bottom || '(unnamed)') + ' / ' + (f.top || '(unnamed)'), runStatus(r), P(r) + (rb ? ' | ' + P(rb) : ''), segs(f) + (fb ? ' | ' + segs(fb) : ''), R(r) + (rb ? ' | ' + R(rb) : '')]);
  }
  if (!rows.length) return null;
  return { title: 'Transfer diaphragms — ' + L.name + ' (entered | reversed sense)', table: {
    headers: ['TD', 'Supports', 'Status', 'P (kip, ASD)', 'v_TD per segment (plf, ASD)', 'To top / bottom support (kip, ASD)'], rows, colWidths: [0.06, 0.1, 0.1, 0.14, 0.4, 0.2], roomy: true } };
}

function caseStatus(cs, csR, acts) {
  const s = [];
  if ((cs.paused || []).length) s.push('PAUSED — ' + cs.paused.map(p => 'TD ' + p.mark + ' ' + p.reason).join('; ') + ': TD / net shear and member forces are not reported.');
  else if (cs.failed) s.push('FAILED — ' + cs.failed + '. Only the basic shear is valid; the line forces are not sent to Shear Wall Design.');
  else if (cs.notClosed) s.push('FAILED — member runs do not close (' + cs.notClosed + '). The line forces are held from Shear Wall Design.');
  if (csR && ((csR.paused || []).length || csR.failed)) s.push('The reversed sense (' + acts.b + ') is ' + ((csR.paused || []).length ? 'PAUSED' : 'FAILED') + ' — its TD / net shear and member forces are not used: those envelopes use the entered sense only.');
  return s;
}

// How a linked calculation is named in the PDF (guide §4): ctx.source(id) from pdf.js, else a plain fallback.
// ELF: the forward ref inputs.refs.elfSource. SWD: linked once, in SWD (the SWD item that ticks this DA item); pdf.js
// passes the migrated inputs, so this item is found in ctx.items by its stored refs + level, or by the stored wallSource.
function sources(inputs, out, ctx) {
  const refs = inputs.refs || {};
  const name = (id, fallback) => (id && ctx && ctx.source ? ctx.source(id) : null) || fallback;
  const elf = refs.elfSource ? name(refs.elfSource, 'linked ELF') : null;
  let swdId = null;
  if (out.wallLink) {
    const items = (ctx && ctx.items) || [];
    const lv = (inputs.level && inputs.level.name) || '';
    const self = items.find(it => it.inputs === inputs) || items.find(it => (it.type === 'diaphragm_analysis' || it.type === 'transfer_diaphragm')
      && it.inputs && ((it.inputs.level || {}).name || '') === lv && JSON.stringify(it.inputs.refs || {}) === JSON.stringify(refs));
    swdId = reverseRefId(self ? self.id : null, refs.wallSource, items, { type: 'shear_wall_design', key: 'diaphragmSources' }).id;
  }
  const swd = out.wallLink ? name(swdId, 'linked Shear Wall Design') : null;
  return { elf, swd };
}

// A string with _{…} subscripts as equation parts
const eqParts = str => str.split(/(_\{[^}]*\})/).filter(Boolean).map(t => (t.startsWith('_{') ? { t: t.slice(2, -1), sub: true } : { t }));

// Method (guide §2): the equations the engine applies, each with one worked substitution from the first load case
function methodSection(out, plan, cases, fl) {
  const eqs = [];
  if (Number.isFinite(fl.fx) && Number.isFinite(out.q) && out.sumA > 0) {
    eqs.push({ desc: 'Seismic load on the sheathed area (openings carry none)', parts: eqParts('q = F_{x} / ΣA = ' + fmt.kip(fl.fx) + ' kip × 1000 / ' + f2(out.sumA) + ' sf = ' + fmt.psf(out.q) + ' psf') });
  }
  // basic unit shear at a section: v = V / b per band (tdBasicShear.sectionAt), first station with a diaphragm on its + side
  let shown = false;
  for (const cs of cases) {
    const tag = (cs.kind === 'E' ? '1.0E' : '1.0W') + ', ' + dirTxt(cs.dir);
    for (const d of cs.diaphragms || []) {
      if (shown) break;
      const gs = ((plan && plan.grids) || []).filter(g => g.axis === cs.axis && g.at >= d.lo - 1e-6 && g.at < d.hi - 1e-6).sort((a, b) => a.at - b.at);
      for (const g of gs) {
        const sec = sectionAt({ ...cs, diaphragms: [d] }, g.at, '+');
        const b = sec.parts[0] && sec.parts[0].bands.find(x => Math.abs(x.V) > 0.5 && x.hi > x.lo);
        if (!b) continue;
        eqs.push({ desc: 'Basic unit shear at a section, per band: diaphragm ' + (d.mark || '(unnamed)') + ', grid ' + g.name + ' (+ side), ' + tag,
          parts: eqParts('v_{b} = V / b = ' + kip(Math.abs(b.V)) + ' kip × 1000 / ' + fmt.ft(b.hi - b.lo) + ' ft = ' + fmt.plf(Math.abs(b.v)) + ' plf') });
        shown = true; break;
      }
    }
    if (shown) break;
  }
  // ASD at a force level: 0.7 (0.6 wind) × k × the 1.0 force (reportLevels / scaleCase)
  for (const cs of cases) {
    const tag = (cs.kind === 'E' ? '1.0E' : '1.0W') + ', ' + dirTxt(cs.dir);
    const kc = comboFactor(cs.kind, 'ASD');
    const ln = [...(cs.lines || [])].sort((a, b) => a.at - b.at).find(l => Math.abs(l.P) > 0.5);
    if (ln) {
      const u = cs.kind === 'E' ? 'E' : 'W';
      eqs.push({ desc: 'ASD force at a level: line ' + ln.name + ', ' + tag + (cs.kind === 'E' ? '; k = 1.00 (1.0E level), k_{D} = ' + fk(fl.diaphragm || 1) + ' (diaphragm), k_{C} = ' + fk(fl.collector || 1) + ' (collector)' : '; k = 1.00'),
        parts: eqParts('F_{ASD} = ' + fk(kc) + ' × k × F_{1.0' + u + '} = ' + fk(kc) + ' × 1.00 × ' + kip(ln.P) + ' kip = ' + kip(kc * ln.P) + ' kip') });
      break;
    }
  }
  return eqs.length ? { title: 'Method', equations: eqs } : null;
}

export function daPdfSections(inputs, out, plan, ctx = null) {
  const detailed = inputs.pdfReport === 'detailed';
  const S = [];
  const fl = out.forceLevels || {};
  const cases = (out.analysis && out.analysis.cases) || [];
  const above = cases.some(cs => (cs.above || []).some(a => a.V && a.kind !== 'adjacent'));
  const adjacent = (plan && plan.adjacentLoads) || []; // item 1: loads from an adjacent diaphragm
  const fails = (out.checks || []).filter(c => !c.ok && !c.warn), warns = [...(out.checks || []).filter(c => !c.ok && c.warn), ...(out.warnings || [])];
  const src = sources(inputs, out, ctx);
  const has = v => v !== null && v !== undefined;
  const omegaRef = fl.omega0From === 'Shear Wall Design' ? 'from ' + (src.swd || 'linked Shear Wall Design') : fl.omega0From === 'typed' ? 'entered on Setup' : 'default';
  const R = (p, v, u, ref) => [p, v, u || '—', ref || '—'];
  const checksWord = fails.length ? 'NG' : warns.length ? 'WARN' : 'OK';
  S.push({ title: 'Design basis', table: { headers: ['Parameter', 'Value', 'Unit', 'Ref'], colWidths: [0.24, 0.46, 0.08, 0.22], roomy: true, rows: [
    R('Report status', 'DRAFT — not PE-approved (transfer diaphragms by the TD engine)'),
    R('Level', (inputs.level && inputs.level.name) || '—'),
    R('F_{x} (1.0E)', has(fl.fx) ? fmt.kip(fl.fx) : '—', 'kip', has(fl.fx) ? (src.elf ? 'from ' + src.elf : 'entered') : null),
    R('Sheathed area ΣA', f2(out.sumA), 'sf'),
    ...(has(out.q) ? [R('q = F_{x} / ΣA', fmt.psf(out.q), 'psf')] : []),
    R('Code', inputs.codeEdition || '—'),
    R('Sheathing', ((inputs.diaphragm && inputs.diaphragm.sheathing) || 'wsp') + ', ' + (inputs.diaphragm && inputs.diaphragm.blocked === false ? 'unblocked' : 'blocked')),
    R('Values printed', 'ASD: 0.7E (seismic), 0.6W (wind); the analysis runs at 1.0E / 1.0W', null, 'ASCE 7-22 §2.4'),
    R('k_{D}, diaphragm level', fk(fl.diaphragm || 1) + ' (full factor; ρ already in it)', null, 'ASCE 7-22 §12.10.1.1'),
    R('k_{C}, collector level', fk(fl.collector || 1) + ' (full factor; ρ already in it)', null, 'ASCE 7-22 §12.10.2.1'),
    ...(above ? [R('Walls above (transfer), diaphragm level', (fl.increase ? 'max(Ω_{0} ' + fk(fl.omega0 ?? 2.5) + ', 1.25) = ' + fk(fl.transfer ?? 2.5) : 'Ω_{0} = ' + fk(fl.omega0 ?? 2.5))
      + ' (Ω_{0} ' + omegaRef + '; the 25 % is not combined with Ω_{0}, §12.3.3.5)', null, 'ASCE 7-22 §12.10.1.1')] : []),
    ...adjacent.map(p => R('Adjacent load ' + (p.mark || '(unnamed)'), fmt.kipFromLb(p.V) + ' (' + (p.loadKind === 'E' ? 'seismic' : 'wind') + ' along ' + p.dir + ', grid ' + p.line + ', ' + p.klf.toFixed(3) + ' klf ' + adjacentSpanText(p)
      + (p.note ? '; ' + p.note : '') + '); 1.0 as entered, part of the own load (× k_{D} / k_{C}), never × Ω_{0}', 'kip')),
    R('Both senses', 'Each load case analysed acting both ways. Unit shears: max |v| of the two; members: max T / max C (signed)'),
    R('Shear Wall Design', out.wallLink ? 'Linked: receives the 1.0E / 1.0W line forces of the entered sense; applies its own ρ and load combinations' : 'Not linked', null, out.wallLink ? src.swd : null),
    R('Checks', { ...status(checksWord), t: checksWord + ' — ' + (fails.length ? fails.length + ' failed, ' : '') + (warns.length ? warns.length + ' warning(s)' : fails.length ? 'no warnings' : 'all passed') + (fails.length || warns.length ? ' (see Checks)' : '') }),
  ] } });
  if (out.errors && out.errors.length) {
    S.push({ title: 'Plan issues — not analysed', text: out.errors.map((e, i) => (i + 1) + '. ' + e.msg).join('\n') });
    return S;
  }
  const method = methodSection(out, plan, cases, fl);
  if (method) S.push(method);
  // plan, one per load direction
  for (const dir of [...new Set(cases.map(c => c.dir))]) {
    const d = drawPlan(plan, { ...newEditorState(), dir }, [], { print: true });
    S.push(...figure('Plan — ' + dirTxt(dir) + ': grids, outline, openings, walls, diaphragms, TDs', { svg: d.svg, view: d.view }, null, false));
  }
  for (const cs of cases) {
    const sense = (out.senses || []).find(x => x.caseId === cs.id) || { entered: '', reversed: '' };
    const acts = { a: sense.entered || 'entered', b: sense.reversed || 'reversed' };
    const csR = out.reverse ? out.reverse.cases.find(c => c.id === cs.id) || null : null;
    const levels = reportLevels(out, cs);
    const head = kindTxt(cs.kind) + ', ' + dirTxt(cs.dir);
    const u = cs.kind === 'E' ? 'E' : 'W';
    // the load case block (guide §2): its heading repeats on every page of the case; titles inside do not repeat it
    const st = caseStatus(cs, csR, acts);
    const word = (cs.paused || []).length || cs.failed || cs.notClosed ? 'NG' : st.length ? 'WARN' : 'OK';
    S.push({ heading: head.charAt(0).toUpperCase() + head.slice(1), title: 'Load case', pageBreakBefore: true, rows: [
      ['Senses', acts.a + ' (entered) and ' + acts.b + ' (reversed)'], ['Levels', levels.map(L => L.name + ' = × ' + fk(L.k)).join('; ')],
      ['Status', { ...status(word), t: word + (st.length ? ' — see the notes at the end of this case' : ' — balances; every member run closes, in both senses') }]] });
    const notes = [...st];
    S.push({ title: 'Line forces and wall shares (kip, 1.0' + u + ' — ASD = ' + (cs.kind === 'E' ? '0.7' : '0.6') + ' × these values; equal in both senses)', table: lineTable(cs) });
    const endCase = () => { if (notes.length) S.push({ title: 'Notes', text: notes.map((n, i) => (i + 1) + '. ' + n).join('\n') }); };
    if (cs.failed || (cs.paused || []).length) {
      const L = levels.find(x => x.key === 'D') || levels[0];
      S.push(...shearFigure(plan, L, 1, acts, 'Basic unit shear v_b, ' + L.name));
      endCase();
      continue;
    }
    const D = levels.find(x => x.key === 'D') || levels[0], C = levels.find(x => x.key === 'C') || levels[0];
    if (!detailed) {
      S.push(...shearFigure(plan, D, 3, acts, 'Net unit shear v_net, ' + D.name));
      S.push(...memberFigure(plan, C, acts, 'Member forces, ' + C.name));
    } else {
      for (const L of levels) S.push(...shearFigure(plan, L, 3, acts, 'Net unit shear v_net, ' + L.name));
      S.push(...shearFigure(plan, D, 1, acts, 'Basic unit shear v_b, ' + D.name));
      if ((D.a.fields || []).length) S.push(...shearFigure(plan, D, 2, acts, 'TD unit shear v_TD, ' + D.name));
      S.push(...memberFigure(plan, C, acts, 'Member forces, ' + C.name));
    }
    // no member table (user 2026-12-17): the member plan labels each run, the graphs give N along the collectors
    if (detailed) {
      S.push(...sectionTables(plan, D, acts));
      const td = tdTable(out, cs, levels[0]); // the TD runs are at 1.0: exact × the 1.0E-level factor (walls above scale by Ω₀ at the diaphragm level)
      if (td) S.push(td);
      if (cs.offset) {
        const names = cs.offset.passes[0].lines.map(l => l.name);
        S.push({ title: 'Closure solver (kip, 1.0' + u + ', entered sense)', table: {
          headers: ['Pass', ...names, 'Largest residual', 'Open runs', 'Status'],
          rows: cs.offset.passes.map(p => [String(p.pass), ...names.map(n => kip((p.lines.find(x => x.name === n) || {}).P)), kip(p.maxRes), String(p.open || 0), status(p.open ? 'NG' : 'OK')]) } });
      }
      const ab = (cs.above || []).filter(a => a.V && a.kind !== 'adjacent');
      const pts = (cs.above || []).filter(a => a.V && a.kind === 'adjacent');
      const lvName = L => (L.key === 'E' ? '1.0E level' : L.key === 'D' ? 'Diaphragm' : L.key === 'C' ? 'Collector' : 'ASD');
      if (pts.length) {
        const kc = comboFactor(cs.kind, 'ASD');
        S.push({ title: 'Loads from an adjacent diaphragm', table: {
          headers: ['Load', 'Grid', 'Applied as a line load', 'V (kip, 1.0' + u + ')', ...levels.map(L => lvName(L) + ' (kip / klf, ASD)')],
          rows: pts.map(a => [a.mark, a.line, adjacentSpanText(a), kip(a.V), ...levels.map(L => kip(a.V * kc * L.kL) + ' / ' + (a.V * kc * L.kL / 1000 / (a.to - a.from)).toFixed(3))]) } });
      }
      if (ab.length) {
        const kc = comboFactor(cs.kind, 'ASD');
        S.push({ title: 'Walls of the story above; V from ' + (src.swd || 'linked Shear Wall Design'), table: {
          headers: ['Wall', 'Line', 'Goes', 'V (kip, 1.0' + u + ')', ...levels.map(L => lvName(L) + ' (kip, ASD)'), 'Into the floor, diaphragm (plf, ASD)'],
          rows: ab.map(a => { const f = L => kc * (L.key === 'D' ? (fl.transfer ?? 2.5) : L.kL);
            return [a.mark || '(unnamed)', a.line, a.kind === 'transfer' ? 'into this diaphragm' : 'down its line', kip(a.V), ...levels.map(L => kip(a.V * f(L))), fmt.plf(a.V * f(D) / Math.max(1e-9, a.to - a.from))]; }) } });
      }
    }
    endCase();
  }
  // checks: one numbered list with the status word (guide §5); its own heading ends the last case block
  const list = [...fails.map(c => ['NG', c.msg]), ...warns.map(c => ['WARN', c.msg])];
  S.push({ heading: 'Checks', pageBreakBefore: detailed, table: { headers: ['No.', 'Status', 'Check'], colWidths: [0.06, 0.08, 0.86], roomy: true,
    rows: list.length ? list.map(([w, m], i) => [String(i + 1), status(w), m]) : [['1', status('OK'), 'All checks passed: every case balances and every member run closes, in both senses.']] } });
  return S;
}
