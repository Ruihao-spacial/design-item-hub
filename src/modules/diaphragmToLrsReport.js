// Diaphragm to LRS — PDF sections (Summary / Detailed). Built from calcAll() results only.
// Layout rules: docs/pdf-report-guide.md (design basis table, one worked row, ≤ 8 columns, numbered notes).
// Text is reshaped for print here only (x̄ → x_{c}: pdf.js cannot draw the combining bar; F_x → F_{x}; "k" → "kip").
import { renderDiaphragmDiagram, diagramSize } from './diaphragmToLrsDiagram.js';
import { fmt, LEVEL, status } from '../pdfFormat.js';

const E = LEVEL.E;
const KIP = '(kip, ' + E + ')';
const RED = [200, 40, 40];
const area = v => fmt.ft(v); // sf, 2 decimals (as on screen)
const REG = { span: 'back span', left: 'left overhang', right: 'right overhang' };
const kipCell = v => (v < 0 ? { t: fmt.kip(v), color: RED } : fmt.kip(v));
const markName = d => (d.mark ? d.label : '(unnamed)');
// calc strings (check details) → print form
const printText = s => String(s).replace(/x̄/g, 'x_{c}').replace(/F_x\b/g, 'F_{x}').replace(/(\d) k\b/g, '$1 kip');
const numbered = lines => lines.map((t, i) => (/^\s*\d+[.)]\s/.test(t) ? t : (i + 1) + '. ' + t)).join('\n');

// One lever-rule substitution with units: W (or P) at x_c (or x)
function leverText(r, x1, x2) {
  const uni = r.kind === 'uniform';
  const F = uni ? 'W' : 'P', X = uni ? 'x_{c}' : 'x', val = uni ? r.W : r.P, x = uni ? r.xbar : r.x, l = x2 - x1;
  return [
    'R1 = ' + F + '·(x₂ − ' + X + ')/l = ' + fmt.kip(val) + ' kip × (' + fmt.ft(x2) + ' − ' + fmt.ft(x) + ') ft / ' + fmt.ft(l) + ' ft = ' + fmt.kip(r.R1) + ' kip',
    'R2 = ' + F + '·(' + X + ' − x₁)/l = ' + fmt.kip(val) + ' kip × (' + fmt.ft(x) + ' − ' + fmt.ft(x1) + ') ft / ' + fmt.ft(l) + ' ft = ' + fmt.kip(r.R2) + ' kip',
  ];
}
const rowName = r => (r.kind === 'uniform' ? r.label + ' ' + fmt.ft(r.u) + '–' + fmt.ft(r.v) + ' ft' : r.label + (r.source ? ' from ' + r.source : ' (manual)'));

// Level — diaphragms: one row per part (geometry and line load)
function diaphragmTable(lv) {
  const rows = [];
  for (const d of lv.diaphragms) {
    const parts = d.parts && d.parts.length ? d.parts : [null];
    parts.forEach((p, i) => rows.push([i ? '' : markName(d), i ? '' : fmt.ft(d.L), i ? '' : fmt.ft(d.x1), i ? '' : fmt.ft(d.x2),
      p ? fmt.ft(p.a) + ' / ' + fmt.ft(p.b) + ' / ' + fmt.ft(p.c) : '—', p ? fmt.ft(p.d) : '—', p ? area(p.A) : '—', p ? fmt.plf(p.wPlf) : '—']));
  }
  return { headers: ['Mark', 'L (ft)', 'x₁ (ft)', 'x₂ (ft)', 'Part a / b / c (ft)', 'd (ft)', 'A (sf)', 'w (plf)'],
    rows, colWidths: [0.12, 0.1, 0.1, 0.1, 0.22, 0.1, 0.13, 0.13], roomy: true };
}

// Level — point loads (a reaction of another diaphragm, or entered)
function pointTable(lv) {
  const rows = [];
  for (const d of lv.diaphragms) for (const p of d.points || [])
    rows.push([markName(d), p.label, fmt.kip(p.P), fmt.ft(p.x), p.source ? 'reaction ' + p.source : 'entered' + (p.note ? ' (' + printText(p.note) + ')' : '')]);
  return rows.length ? { headers: ['Mark', 'Load', 'P ' + KIP, 'x (ft)', 'From'], rows, colWidths: [0.14, 0.1, 0.16, 0.14, 0.46], roomy: true } : null;
}

// Level — reactions to wall lines / other diaphragms
function reactionTable(lv) {
  const rows = [];
  for (const d of lv.diaphragms) {
    if (d.errors && d.errors.length) { rows.push([markName(d), { t: 'not solved: ' + d.errors.join('; '), color: RED }, '', '', '', '']); continue; }
    d.supports.forEach((s, i) => rows.push([i ? '' : markName(d), s.name, s.to || '—', fmt.kip(s.Rdist), fmt.kip(s.RP), kipCell(s.R)]));
  }
  return { headers: ['Mark', 'Reaction', 'To', 'R_{dist} ' + KIP, 'R_{P} ' + KIP, 'R ' + KIP],
    rows, colWidths: [0.14, 0.12, 0.2, 0.18, 0.18, 0.18], roomy: true };
}

// Level — wall line shears; the Σ row holds numbers only (the words go to the notes)
function shearTable(lv) {
  const rows = lv.lines.map(u => [u.label || '(unnamed)', fmt.kip(u.F),
    u.fromAbove.map(f => f.from + ' ' + fmt.kip(f.V) + (f.pct !== 100 ? ' (' + fmt.pct(f.pct) + ' %)' : '')).join(' + ') || '—',
    fmt.kip(u.V), u.goesTo.map(g => g.text).join(', ') || '—']);
  rows.push([{ t: 'Σ', bold: true }, { t: fmt.kip(lv.sumF), bold: true }, '', { t: fmt.kip(lv.sumV), bold: true }, '']);
  return { headers: ['Line', 'F ' + KIP, 'From above ' + KIP, 'V = F + above ' + KIP, 'Goes to'],
    rows, colWidths: [0.13, 0.14, 0.3, 0.17, 0.26], roomy: true };
}

// Method: each equation with one worked row (the first level / diaphragm / line that has one)
function methodRows(out) {
  let lv0 = null, dir0 = null, dg0 = null, u0 = null;
  for (const d of out.perDirection) for (const lv of d.perLevel) {
    if (!lv0 && lv.sumA > 0 && Number.isFinite(lv.fx)) { lv0 = lv; dir0 = d; }
    if (!dg0) dg0 = lv.diaphragms.find(x => !(x.errors && x.errors.length) && x.rows.length && x.parts.length && x.parts[0].d > 0);
    if (!u0) u0 = lv.lines.find(u => u.fromAbove.length);
  }
  const rows = [['Area load', 'q = F_{x} / ΣA' + (lv0 ? ' = ' + fmt.kip(lv0.fx) + ' kip × 1000 / ' + area(lv0.sumA) + ' sf = ' + fmt.psf(lv0.qPsf) + ' psf  (' + dir0.name + ', ' + lv0.name + ')' : '')
    + ';  ΣA = all diaphragm parts of the level and direction']];
  if (dg0) {
    const p = dg0.parts[0], r = dg0.rows[0], lt = leverText(r, dg0.x1, dg0.x2);
    rows.push(['Line load', 'w = q·d = ' + (p.wPlf / p.d).toFixed(2) + ' psf × ' + fmt.ft(p.d) + ' ft = ' + fmt.plf(p.wPlf) + ' plf  (' + markName(dg0) + ', ' + p.label + ')']);
    rows.push(['Reactions', 'lever rule for each piece / point load, l = x₂ − x₁; ΣR = ΣW + ΣP']);
    rows.push(['', lt[0] + '  (' + markName(dg0) + ', ' + rowName(r) + ')']);
    rows.push(['', lt[1]]);
  } else {
    rows.push(['Line load', 'w = q·d on each part (d = depth)']);
    rows.push(['Reactions', 'R1 = W·(x₂ − x_{c})/l,  R2 = W·(x_{c} − x₁)/l for each piece / point load; ΣR = ΣW + ΣP']);
  }
  rows.push(['Story shear', 'V = F + from above' + (u0 ? ' = ' + fmt.kip(u0.F) + ' + ' + fmt.kip(u0.fromAbove.reduce((s, f) => s + f.V, 0)) + ' = ' + fmt.kip(u0.V) + ' kip  (line ' + u0.label + ')' : '')]);
  return rows;
}

export function diaphragmPdfSections(inputs, out, ctx) {
  const detailed = inputs.pdfReport === 'detailed';
  const sections = [];
  const elfId = inputs.refs && inputs.refs.elfSource;
  const src = elfId ? 'from ' + ((ctx && ctx.source ? ctx.source(elfId) : null) || 'the linked ELF item') : 'entered';
  const dirs = out.perDirection;

  sections.push({ title: 'Design basis', table: {
    headers: ['Parameter', 'Value', 'Unit', 'Ref'],
    rows: [
      ['Diaphragm', 'flexible: each diaphragm a beam on two supports (statics)', '—', 'ASCE 7-22 §12.3.1.1'],
      ['Load', 'seismic story force, ' + E, '—', 'ASCE 7-22 §12.8.3'],
      ...out.levels.map(lv => ['F_{x}, ' + lv.name, fmt.kip(lv.fx), 'kip', src]),
      ['Directions', dirs.map(d => d.name).join(', ') || '—', '—', '—'],
    ], colWidths: [0.2, 0.42, 0.08, 0.3], roomy: true } });
  sections.push({ title: 'Method', rows: methodRows(out) });
  if (detailed) sections.push({ title: 'Variables', rows: [
    ['L', 'diaphragm length (ft); x measured from its left end'], ['x₁, x₂', 'support positions R1, R2 (ft); l = x₂ − x₁ = back span'],
    ['a, b, c', 'part start, loaded length, remainder: a + b + c = L (ft)'], ['d', 'part depth (ft); A = b·d (sf)'],
    ['w', 'line load q·d (plf)'], ['W, x_{c}', 'piece resultant w·length (kip) at its mid-point (ft)'], ['P', 'point load (kip)'],
    ['x₂ − x_{c}, x_{c} − x₁', 'lever arms of a load about R1 / R2 (ft); a load on an overhang has a negative lever (its reaction reverses)'],
    ['R_{dist}, R_{P}', 'reaction from uniform parts / point loads (kip)'],
    ['F, V', 'level force of a line (kip); story shear V = F + from above (kip)'],
  ] });
  sections.push({ title: 'Levels', table: {
    headers: ['Level', 'Tag', ...dirs.flatMap(d => ['ΣA ' + d.name + ' (sf)', 'q ' + d.name + ' (psf)'])],
    rows: out.levels.map(lv => [lv.name, lv.tag || '—', ...dirs.flatMap(d => { const p = d.perLevel.find(x => x.levelId === lv.id); return [area(p.sumA), fmt.psf(p.qPsf)]; })]),
    roomy: true } });
  const bad = dirs.flatMap(d => d.checks.filter(c => c.status === 'fail').map(c => d.name + ' ' + c.id));
  sections.push({ title: 'Checks', rows: [['D1–D9, all directions', bad.length ? { t: 'NG: ' + bad.join(', '), color: RED } : status('OK')]] });
  const userNotes = String(inputs.notes || '').split('\n').map(s => s.trim()).filter(Boolean);
  if (userNotes.length) sections.push({ title: 'Notes', text: numbered(userNotes) });

  for (const d of dirs) {
    const dir = inputs.directions.find(x => x.id === d.id) || {};
    const lineName = id => ((dir.lines || []).find(l => l.id === id) || {}).name || '(unnamed)';
    sections.push({ heading: 'Direction ' + d.name, title: 'Wall lines', pageBreakBefore: true, rows: [
      ['Wall lines', (dir.lines || []).map(l => l.name || '(unnamed)').join(', ') || '—'],
      ['Merged lines', (dir.groups || []).filter(g => (g.lineIds || []).length > 1).map(g => g.lineIds.map(lineName).join('+')
        + (g.levelIds && g.levelIds.length ? ' at ' + g.levelIds.map(id => (inputs.levels.find(l => l.id === id) || {}).name).join(', ') : ' (all levels)')).join('; ') || '—'],
    ] });
    const notes = [];
    for (const lv of d.perLevel) {
      if (!lv.diaphragms.length && !lv.lines.length) continue;
      if (lv.diaphragms.length) {
        sections.push({ title: lv.name + ' — diaphragms', table: diaphragmTable(lv) });
        const pt = pointTable(lv);
        if (pt) sections.push({ title: lv.name + ' — point loads', table: pt });
        sections.push({ title: lv.name + ' — reactions', table: reactionTable(lv) });
      }
      if (lv.lines.length) {
        sections.push({ title: lv.name + ' — wall line shears', table: shearTable(lv) });
        if (lv.ended) notes.push(lv.name + ': shear ending at this level (resisted here or at the foundation) = ' + fmt.kip(lv.ended) + ' kip.');
        notes.push(lv.name + ': ΣF = F_{x} + Σ manual P = ' + fmt.kip(lv.fx) + ' + ' + fmt.kip(lv.sumManual || 0) + ' = ' + fmt.kip((lv.fx || 0) + (lv.sumManual || 0)) + ' kip.');
      }
      if (!detailed) continue;
      for (const dg of lv.diaphragms) {
        if (dg.errors && dg.errors.length) continue;
        const sz = diagramSize(dg);
        sections.push({ title: lv.name + ', ' + markName(dg) + ' — beam (L ' + fmt.ft(dg.L) + ' ft, l ' + fmt.ft(dg.l) + ' ft)', pageBreakBefore: false,
          elevation: { renderFn: () => renderDiaphragmDiagram(dg), width: sz.width, height: sz.height } });
        sections.push({ title: markName(dg) + ' — reactions by load (lever rule)', table: {
          headers: ['Load', 'w (plf)', 'W or P ' + KIP, 'x_{c} or x (ft)', 'x₂ − x_{c} (ft)', 'x_{c} − x₁ (ft)', 'R1 ' + KIP, 'R2 ' + KIP],
          rows: [...dg.rows.map(r => [rowName(r) + (r.region !== 'span' ? ' (' + REG[r.region] + ')' : ''),
            r.kind === 'uniform' ? fmt.plf(r.w * 1000) : '—', fmt.kip(r.kind === 'uniform' ? r.W : r.P), fmt.ft(r.kind === 'uniform' ? r.xbar : r.x),
            fmt.ft(r.lever1), fmt.ft(r.lever2), kipCell(r.R1), kipCell(r.R2)]),
          [{ t: 'Σ', bold: true }, '', { t: fmt.kip((dg.sumW || 0) + (dg.sumP || 0)), bold: true }, '', '', '', { t: fmt.kip(dg.supports[0].R), bold: true }, { t: fmt.kip(dg.supports[1].R), bold: true }]],
          colWidths: [0.26, 0.09, 0.11, 0.1, 0.11, 0.11, 0.11, 0.11], roomy: true } });
        if (dg.rows.length) sections.push({ title: markName(dg) + ' — lever rule, first load (the other rows the same way)',
          rows: leverText(dg.rows[0], dg.x1, dg.x2).map((t, i) => [i ? '' : rowName(dg.rows[0]), t]) });
      }
    }
    if (detailed) sections.push({ title: 'Checks', table: { headers: ['Check', 'What', 'Status', 'Details'],
      rows: d.checks.map(c => [c.id, printText(c.label), status(c.status === 'pass' ? 'OK' : 'NG'), c.items.map(printText).join('; ') || '—']),
      colWidths: [0.08, 0.4, 0.08, 0.44] } });
    if (notes.length) sections.push({ title: 'Notes', text: numbered(notes) });
  }
  return sections;
}
