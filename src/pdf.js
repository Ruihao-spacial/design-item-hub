import { jsPDF } from 'jspdf';
import { formatDate } from './utils.js';
import { currentOutputs, linkProblems, withResultsCache } from './results.js';
import { daProblemRows } from './modules/shearWallDaStatus.js';
import { richRuns } from './richText.js';

// One calculation (Export PDF in the item form, PDF on a project-page row)
export async function exportItemPdf(project, item, mod, { saveToStorage = true, items = [], brand = false } = {}) {
  const { blob, item: printed } = await buildPdf(project, [{ item, mod }], { items, brand });
  download(blob, (project.displayNumber || project.projectNumber) + '_' + mod.id + '.pdf');
  if (saveToStorage) {
    try {
      const { uploadCalcSheet } = await import('./db.js'); // loaded here so buildPdf runs without the database (tests)
      await uploadCalcSheet(project.projectNumber, printed.id, blob);
    } catch (e) {
      console.error('Failed to archive PDF to storage:', e);
    }
  }
}

// Project print (user 2026-12-14, item 6): the ticked calculations in the page order in one PDF — a cover sheet with
// the contents (sheet numbers), then each calculation exactly as its own Export PDF prints it (its saved Summary /
// Detailed choice, results recalculated when printed). entries: [{ item, mod }].
export async function exportProjectPdf(project, entries, { items = [], brand = false } = {}) {
  const { blob } = await buildPdf(project, entries, { items, cover: true, brand });
  download(blob, (project.displayNumber || project.projectNumber) + '_project.pdf');
  return blob;
}

// "Spacial brand" export option (user 2026-12-17; rules in docs/pdf-report-guide.md, Brand): Inter (Regular 400,
// Medium 500, SemiBold 600 — no Bold / Italic), Super Dark Blue text, Spacial Blue titles and rules, company name in
// the header and footer. Off = the plain Helvetica look. Only the page styling changes, never the content.
const PLAIN = { brand: false, font: 'helvetica', ink: [26, 34, 51], accent: [29, 78, 216] };
const BRAND = { brand: true, font: 'Inter', ink: [2, 2, 18], accent: [23, 5, 229] }; // #020212, #1705E5
const BRAND_PREF = 'pdfBrand';
export const brandPref = {
  get() { try { return globalThis.localStorage?.getItem(BRAND_PREF) === '1'; } catch { return false; } },
  set(v) { try { globalThis.localStorage?.setItem(BRAND_PREF, v ? '1' : '0'); } catch { /* private mode */ } },
};
// Inter TTFs in public/fonts (SIL OFL, Inter-LICENSE.txt), fetched once on the first branded export.
// jsPDF style names: normal = Regular 400, bold = SemiBold 600, italic = Medium 500 (the brand has no italic).
const INTER = [['Inter-Regular.ttf', 'normal'], ['Inter-SemiBold.ttf', 'bold'], ['Inter-Medium.ttf', 'italic']];
let interData = null;
// Blue lockup on white (cropped from the brand sheet, public/brand/spacial-logo-blue.png, 1504 × 310 px)
const LOGO = { file: '/brand/spacial-logo-blue.png', aspect: 1504 / 310 };
async function loadInter() {
  if (!interData) {
    interData = Promise.all([...INTER.map(([f]) => '/fonts/' + f), LOGO.file].map(async (file) => {
      const res = await fetch(file);
      if (!res.ok) throw new Error('font ' + file + ': ' + res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    }));
    interData.catch(() => { interData = null; });
  }
  return interData;
}

function download(blob, filename) {
  // Trigger a direct browser download — this is a real website, not a
  // sandboxed artifact, so <a download> works normally here.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// The PDF of one or more calculations. Header / footer belong to the calculation on that page; "Sheet i of n" counts
// the whole file. Returns { blob, item } (item = the last one printed, migrated).
export async function buildPdf(project, entries, { items = [], cover = false, brand = false } = {}) {
  // The project-page PDF button passes the stored row — bring its definition up to the current schema first
  // (migrations are idempotent, so items already migrated by the form pass through unchanged)
  entries = entries.map(({ item, mod }) => ({ mod, item: mod.migrate && item ? mod.migrate({ ...item }) : item }));
  let item = cover ? null : entries[0].item, mod = cover ? null : entries[0].mod;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  let T = PLAIN;
  if (brand) {
    try {
      const data = await loadInter();
      INTER.forEach(([file, style], i) => { doc.addFileToVFS(file, data[i]); doc.addFont(file, 'Inter', style); });
      T = { ...BRAND, logo: 'data:image/png;base64,' + data[INTER.length] };
    } catch (e) { console.error('Brand font not loaded, printing the plain style:', e); }
  }
  doc.setFont(T.font, 'normal');
  let pageW = doc.internal.pageSize.getWidth();
  let pageH = doc.internal.pageSize.getHeight();
  const margin = 54;
  let contentW = pageW - 2 * margin;
  let orientation = 'portrait';
  // New page in the given orientation (sizes follow the page)
  function newPage(orient, next) {
    renderFooter();
    if (next) { item = next.item; mod = next.mod; }
    orientation = orient || orientation;
    doc.addPage('letter', orientation);
    pageNum++;
    pageW = doc.internal.pageSize.getWidth();
    pageH = doc.internal.pageSize.getHeight();
    contentW = pageW - 2 * margin;
    y = margin;
    renderHeader();
    if (next) curHeading = null;
    else if (curHeading) drawHeading(curHeading, true);
  }
  let y = margin;
  let pageNum = 1;

  const isPlaceholder = () => !!item && (item.calcVersion === 'PLACEHOLDER_v1' || item.outputs?.calcVersion === 'PLACEHOLDER_v1');

  // printed size of a drawing on the current page (fits the content width and the page height)
  function elevSize({ aspectRatio, width: fixedW, height: fixedH }) {
    const imgW = fixedW ? Math.min(fixedW, contentW) : contentW;
    const imgH = fixedW ? fixedH * (imgW / fixedW) : imgW * aspectRatio;
    const maxH = pageH - margin * 2 - 80 - (curHeading ? 32 : 0); // room for a repeated block heading
    return imgH > maxH ? { w: imgW * (maxH / imgH), h: maxH } : { w: imgW, h: imgH };
  }
  // A heading (e.g. "Wall line N-S / Line A") repeats at the top of every page of its block, "(continued)" after the
  // first (user 2026-12-17); the block ends at the next heading or the next calculation
  let curHeading = null;
  function drawHeading(text, cont) {
    doc.setFont(T.font, 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...T.ink);
    const w = drawRuns(runsOf(text), margin, y + 16, 15);
    doc.setFont(T.font, 'normal');
    if (cont) { doc.setFontSize(9); doc.setTextColor(120); doc.text('(continued)', margin + w + 8, y + 16); }
    doc.setDrawColor(...T.accent);
    doc.setLineWidth(1.2);
    doc.line(margin, y + 22, pageW - margin, y + 22);
    doc.setLineWidth(0.2);
    doc.setDrawColor(200);
    doc.setTextColor(...T.ink);
    y += 32;
  }
  function checkPage(needed) {
    if (y + needed > pageH - 72) newPage();
  }

  function renderHeader() {
    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.text('Project: ' + (project.displayNumber || project.projectNumber) + (T.brand ? ' · ' : ' — ') + project.name, margin, margin - 18);
    // the calculator's name in bold on every page of its calculation (user 2026-12-17), then the item's own name
    if (item) {
      const name = item.customName || item.label || '';
      doc.setFont(T.font, 'bold'); doc.setFontSize(9); doc.setTextColor(...T.ink);
      doc.text(mod.label, margin, margin - 8);
      const w = doc.getTextWidth(mod.label);
      doc.setFont(T.font, 'normal'); doc.setFontSize(8); doc.setTextColor(100);
      if (name && name !== mod.label) doc.text('·  ' + name, margin + w + 5, margin - 8);
    } else doc.text('Calculation package', margin, margin - 8);
    if (T.brand) { // logo lockup top right, 112 pt wide (brand minimum 150 px); "Sheet i of n" moves to the footer
      const lw = 112, lh = lw / LOGO.aspect;
      doc.addImage(T.logo, 'PNG', pageW - margin - lw, margin - 9 - lh, lw, lh, 'spacial-logo');
    }
    if (T.brand) doc.setDrawColor(...T.accent); else doc.setDrawColor(180);
    doc.line(margin, margin - 4, pageW - margin, margin - 4);
    doc.setDrawColor(200);
    if (isPlaceholder()) {
      doc.setFontSize(24);
      doc.setTextColor(220, 180, 60);
      doc.text('PLACEHOLDER', pageW / 2, pageH / 2, { align: 'center', angle: 45 });
      doc.setTextColor(0);
    }
  }

  function renderFooter() {
    doc.setFontSize(7);
    doc.setTextColor(140);
    const footY = pageH - 36;
    doc.line(margin, footY, pageW - margin, footY);
    if (!item) { doc.text('Date: ' + formatDate(new Date().toISOString()), margin + 160, footY + 12); doc.text('Checked: ____________', margin + 320, footY + 12); return; }
    doc.text('By: ' + (item.enteredBy || '—'), margin, footY + 12);
    doc.text('Date: ' + formatDate(item.updatedAt || item.createdAt), margin + 160, footY + 12);
    doc.text('Checked: ____________', margin + 320, footY + 12);
  }

  // === Rich text (subscripts, user request 2026-10-01): runs [{ t, sub }] from richText.js ===
  // A cell is a string, or { t, color: [r, g, b] } for a coloured value (D/C), or { t, bold: true } (governing value).
  const SUB_SCALE = 0.7;
  const cellText = (c) => (c != null && typeof c === 'object' && !Array.isArray(c) ? c.t : c);
  const cellColor = (c) => (c != null && typeof c === 'object' && c.color ? c.color : null);
  const cellBold = (c) => !!(c != null && typeof c === 'object' && c.bold);
  // The standard Helvetica font has no Greek, arrows or math signs (they printed as Á, ©, £, ´, !’ …). Those
  // characters are drawn with the standard Symbol font at their Symbol code (user review 2026-10-01).
  const SYM = { 'α': 'a', 'β': 'b', 'γ': 'g', 'δ': 'd', 'Δ': 'D', 'ε': 'e', 'θ': 'q', 'λ': 'l', 'μ': 'm', 'π': 'p', 'ρ': 'r',
    'σ': 's', 'Σ': 'S', 'τ': 't', 'φ': 'f', 'Φ': 'F', 'ψ': 'y', 'ω': 'w', 'Ω': 'W', '≤': '\u00A3', '≥': '\u00B3', '≈': '\u00BB',
    '∞': '\u00A5', '≠': '\u00B9', '√': '\u00D6', '←': '\u00AC', '↑': '\u00AD', '→': '\u00AE', '↓': '\u00AF', '⊥': '^', '−': '-', '∓': '\u00B1', '′': '\u00A2' };
  // segments of one run: { t, sym } (combining marks dropped)
  // Marks neither Helvetica nor Symbol can draw (found by the 2026-12-17 report reviews: they printed as & %Ä …) →
  // words or ASCII (guide §5). ≠ goes through the Symbol map. A combining bar (x̄) is still dropped: modules write x_{c}.
  const FALLBACK = { '⚠': 'Warning:', 'ⓘ': 'Note:', '✎': '*', '✓': 'OK', '✔': 'OK', '✗': 'X', '✘': 'X', '◄': '<', '►': '>',
    '▲': '^', '▼': 'v', '↔': '(E-W)', '↕': '(N-S)', '∝': '~', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
  const FALLBACK_RE = new RegExp('[' + Object.keys(FALLBACK).join('') + ']', 'g');
  function glyphSegs(t) {
    const out = [];
    for (const ch of String(t).replace(/\u0304/g, '').replace(FALLBACK_RE, (c) => FALLBACK[c])) {
      const sym = SYM[ch] != null;
      const c = sym ? SYM[ch] : ch;
      const last = out[out.length - 1];
      if (last && last.sym === sym) last.t += c; else out.push({ t: c, sym });
    }
    return out;
  }
  // Adobe Symbol glyph widths (em): jsPDF under-measures them, so text after an arrow overlapped it
  const SYM_W = { a: 0.631, b: 0.549, g: 0.411, d: 0.494, D: 0.612, e: 0.439, q: 0.521, l: 0.549, m: 0.576, p: 0.549, r: 0.549,
    s: 0.603, S: 0.592, t: 0.439, f: 0.521, F: 0.763, y: 0.686, w: 0.686, W: 0.768, '^': 0.658, '-': 0.549,
    '£': 0.549, '³': 0.549, '»': 0.549, '¥': 0.713, '¹': 0.549, 'Ö': 0.549, '¬': 0.987, '­': 0.603,
    '®': 0.987, '¯': 0.603, '±': 0.549, '¢': 0.247 };
  const symWidth = (t) => [...t].reduce((a, c) => a + (SYM_W[c] != null ? SYM_W[c] : 0.6), 0) * doc.getFontSize();
  function segWidth(seg) { return seg.sym ? symWidth(seg.t) : doc.getTextWidth(seg.t); }
  function runWidth(r, size) { doc.setFontSize(r.sub || r.sup ? size * SUB_SCALE : size); return glyphSegs(r.t).reduce((a, g) => a + segWidth(g), 0); }
  function drawRuns(runs, x, yBase, size) {
    let cx = x;
    const f = doc.getFont();
    for (const r of runs) {
      doc.setFontSize(r.sub || r.sup ? size * SUB_SCALE : size);
      for (const g of glyphSegs(r.t)) {
        if (g.sym) doc.setFont('symbol', 'normal');
        doc.text(g.t, cx, yBase + (r.sub ? size * 0.25 : r.sup ? -size * 0.35 : 0));
        cx += g.sym ? symWidth(g.t) : doc.getTextWidth(g.t);
        if (g.sym) doc.setFont(f.fontName, f.fontStyle);
      }
    }
    doc.setFontSize(size);
    return cx - x;
  }
  // Unicode subscript digits (Ω₀) → subscript runs
  const subDigits = (str) => String(str == null ? '' : str).replace(/[₀-₉]+/g, (m) => '_{' + [...m].map(c => String(c.charCodeAt(0) - 0x2080)).join('') + '}');
  const runsOf = (str, short) => richRuns(subDigits(str), short);
  // Word wrap over runs: returns lines, each an array of runs
  function wrapRuns(runs, width, size) {
    const words = [];
    for (const r of runs) {
      const parts = r.sub || r.sup ? [r.t] : r.t.split(/(\s+)/).filter(x => x !== '');
      for (const t of parts) words.push({ t, sub: r.sub, sup: r.sup });
    }
    const lines = [[]];
    let w = 0;
    for (const wd of words) {
      const ww = runWidth(wd, size);
      const isSpace = !wd.sub && !wd.sup && /^\s+$/.test(wd.t);
      if (w + ww > width && w > 0 && !isSpace) { lines.push([]); w = 0; }
      if (isSpace && w === 0) continue;
      // a single word longer than the width is split by characters
      if (ww > width && !wd.sub && !wd.sup) {
        for (const ch of doc.splitTextToSize(wd.t, width)) { if (w > 0) { lines.push([]); w = 0; } lines[lines.length - 1].push({ t: ch, sub: false }); w = runWidth({ t: ch }, size); }
        continue;
      }
      lines[lines.length - 1].push(wd); w += ww;
    }
    doc.setFontSize(size);
    return lines;
  }
  const anchors = {}; // section.anchor → page number (line index)
  let indexRefs = []; // { page, x, y, anchor } — page numbers written after all sections

  async function svgToCanvas(svgElement, w, h) {
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgElement);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const scale = 4; // ≈ 288 dpi on paper (2 = 144 dpi printed small text soft, user 2026-12-17)
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(url);
    return canvas;
  }

  renderHeader();
  const startSheet = []; // first sheet of each calculation (cover contents)
  let contentsRows = [];
  if (cover) {
    doc.setFontSize(16);
    doc.setTextColor(...T.ink);
    doc.text('Calculation package', margin, y + 16);
    y += 30;
    doc.setFontSize(10);
    for (const [k, v] of [['Project', (project.displayNumber || project.projectNumber) + ' — ' + (project.name || '')], ['Printed', formatDate(new Date().toISOString())], ['Calculations', String(entries.length)]]) {
      doc.setTextColor(75); doc.text(k, margin, y + 10); doc.setTextColor(...T.ink); doc.text(v, margin + 110, y + 10); y += 15;
    }
    y += 12;
    doc.setFontSize(9); doc.setTextColor(...T.accent); doc.text('Contents', margin, y + 10); y += 16;
    doc.setFontSize(8); doc.setTextColor(100);
    doc.text('#', margin, y + 8); doc.text('Calculation', margin + 24, y + 8); doc.text('Type', margin + 300, y + 8); doc.text('Sheet', pageW - margin - 40, y + 8);
    y += 12; doc.setDrawColor(200); doc.line(margin, y, pageW - margin, y); y += 2;
    doc.setTextColor(...T.ink);
    entries.forEach((e, i) => {
      checkPage(14);
      const name = e.item.customName || e.item.label || e.mod.label;
      doc.text(String(i + 1), margin, y + 9);
      doc.text(doc.splitTextToSize(name, 270)[0], margin + 24, y + 9);
      doc.text(e.mod.label, margin + 300, y + 9);
      contentsRows.push({ page: pageNum, y: y + 9, i });
      y += 13;
    });
  }
  for (let ei = 0; ei < entries.length; ei++) {
  if (cover || ei > 0) newPage('portrait', entries[ei]);
  startSheet[ei] = pageNum;
  doc.setFontSize(14);
  doc.setTextColor(...T.ink);
  if (T.brand) doc.setFont(T.font, 'bold');
  doc.text(mod.label, margin, y + 14);
  doc.setFont(T.font, 'normal');
  y += 28;


  // Same results the form shows: regenerated from the definition when the module opts in
  // (one results cache for both: a linked Diaphragm Analysis is recalculated once)
  const { outputs, problems } = withResultsCache(() => ({
    outputs: (mod.regenerateResults ? currentOutputs(mod, item, items) : item.outputs) || {},
    // Linked loads not current when printed (user 2026-12-10: Shear Wall Design ← Diaphragm Analysis) — first section, red
    problems: linkProblems(mod, item, items) }));
  // ctx.source(id): how a linked calculation is named in this PDF (guide §4) — "#n <name> (<type>)" in a project print
  // (n = its contents number), "<name> (<type>)" otherwise; null when the item is not in the project
  const ctx = { items, source(id) {
    const it = items.find(x => x.id === id);
    if (!it) return null;
    const n = cover ? entries.findIndex(e => e.item.id === id) : -1;
    const name = it.customName || it.label || it.type;
    return (n >= 0 ? '#' + (n + 1) + ' ' : '') + name;
  } };
  const sections = mod.pdfSections ? mod.pdfSections(item.inputs || {}, outputs, ctx) : [];
  if (problems.length) sections.unshift({ title: 'Line loads from Diaphragm Analysis — not current when printed',
    rows: daProblemRows(problems).map(([a, b]) => [a, { t: b, color: [200, 40, 40] }]) });
  for (const section of sections) {
    // a section that needs the other orientation (landscape elevations) always starts a new page in it
    if (section.heading) curHeading = null;
    const want = section.landscape ? 'landscape' : 'portrait';
    if (want !== orientation) newPage(want);
    else if (section.pageBreakBefore && y > margin) newPage();
    // a drawing keeps its title: room for the title and the whole drawing, else both go to the next page
    checkPage(section.elevation ? elevSize(section.elevation).h + 20 + 30 : 60);
    if (section.anchor) anchors[ei + ':' + section.anchor] = pageNum;
    if (section.heading) { drawHeading(section.heading, false); curHeading = section.heading; }
    doc.setFontSize(9);
    doc.setTextColor(...T.accent);
    if (T.brand && section.title) { // brand: larger SemiBold section title with a thin rule under it
      doc.setFont(T.font, 'bold');
      const tl = wrapRuns(runsOf(section.title), contentW, 10.5);
      tl.forEach((ln, i) => drawRuns(ln, margin, y + 10 + i * 13, 10.5)); // same height as the plain title (16 pt)
      doc.setFont(T.font, 'normal');
      y += 12 + (tl.length - 1) * 13;
      doc.setDrawColor(228); doc.setLineWidth(0.5); doc.line(margin, y, pageW - margin, y); doc.setLineWidth(0.2); doc.setDrawColor(200);
      y += 4;
    } else {
      const titleLines = wrapRuns(runsOf(section.title), contentW, 9);
      titleLines.forEach((ln, i) => drawRuns(ln, margin, y + 10 + i * 11, 9));
      y += 16 + (titleLines.length - 1) * 11;
    }
    doc.setTextColor(...T.ink);

    if (section.table) {
      const { headers, rows } = section.table;
      const colWidths = section.table.colWidths;
      let colStarts = [];
      if (colWidths) {
        let x = 0;
        colStarts = colWidths.map((w) => { const s = x; x += w * contentW; return s; });
      } else {
        const colW = contentW / headers.length;
        colStarts = headers.map((_, i) => i * colW);
      }
      const colW = (i) => {
        const next = i + 1 < colStarts.length ? colStarts[i + 1] : contentW;
        return next - colStarts[i] - 4;
      };
      doc.setFontSize(7);
      doc.setTextColor(100);
      // table.roomy (user 2026-12-17, SWD too congested): 9 pt body / 8 pt headers, more space between rows
      const HS = section.table.roomy ? 8 : 7, BS = section.table.roomy ? 9 : 8, LP = section.table.roomy ? 11.5 : 10, PAD = section.table.roomy ? 6 : 3, HP = HS + 1;
      doc.setFontSize(HS);
      const headLines = headers.map((h, i) => wrapRuns(runsOf(h, true), colW(i), HS));
      const headN = Math.max(1, ...headLines.map(l => l.length));
      // header row; drawn again at the top of each page the table continues on
      const drawHead = () => {
        doc.setFontSize(HS); doc.setTextColor(100);
        if (T.brand) { // brand: header row on a Light Blue band (#F0F6FF), Medium weight
          doc.setFillColor(240, 246, 255); doc.rect(margin - 3, y, contentW + 6, 4 + headN * HP, 'F');
          doc.setFont(T.font, 'italic'); doc.setTextColor(79);
        }
        headLines.forEach((lines, i) => lines.forEach((ln, li) => drawRuns(ln, margin + colStarts[i], y + HP + li * HP, HS)));
        y += 4 + headN * HP;
        if (T.brand) doc.setFont(T.font, 'normal');
        doc.setDrawColor(200);
        doc.line(margin, y, pageW - margin, y);
        y += 2;
        doc.setFontSize(8);
        doc.setTextColor(...T.ink);
      };
      checkPage(4 + headN * HP + 2 + 2 * LP + PAD); // never a header alone at a page foot
      drawHead();
      rows.forEach((row) => {
        const cells = row.cells || row;
        const cellLines = cells.map((cell, i) => wrapRuns(runsOf(cellText(cell) == null ? '' : String(cellText(cell))), colW(i), BS));
        const lineCount = Math.max(1, ...cellLines.map((l) => l.length));
        const rowH = lineCount * LP + PAD;
        const before = pageNum;
        checkPage(rowH);
        if (pageNum !== before) drawHead();
        cellLines.forEach((lines, i) => {
          const col = cellColor(cells[i]);
          const bold = cellBold(cells[i]);
          if (col) doc.setTextColor(...col);
          if (bold) doc.setFont(T.font, 'bold');
          lines.forEach((line, li) => drawRuns(line, margin + colStarts[i], y + BS + 1 + (PAD - 3) / 2 + li * LP, BS));
          if (bold) doc.setFont(T.font, 'normal');
          if (col) doc.setTextColor(...T.ink);
          if (section.lineIndex && i === cells.length - 1 && row.anchor) indexRefs.push({ page: pageNum, x: margin + colStarts[i], y: y + 9, anchor: ei + ':' + row.anchor });
        });
        y += rowH;
        if (section.table.roomy) { doc.setDrawColor(232); doc.line(margin, y - 1, pageW - margin, y - 1); doc.setDrawColor(200); } // light rule between rows
      });
      y += 6;
    } else if (section.rows && section.columns === 2) {
      // compact key/value block: two pairs per line (user 2026-12-17: the line front matter took too much space)
      doc.setFontSize(9);
      const half = contentW / 2, LW = 110, VW = half - LW - 10;
      for (let i = 0; i < section.rows.length; i += 2) {
        const pair = section.rows.slice(i, i + 2).map(r => ({ lab: wrapRuns(runsOf(String(r[0]), true), LW - 6, 9), val: wrapRuns(runsOf(cellText(r[1]) == null ? '' : String(cellText(r[1]))), VW, 9), col: cellColor(r[1]) }));
        const n = Math.max(...pair.map(p => Math.max(p.lab.length, p.val.length, 1)));
        checkPage(n * 11 + 3);
        pair.forEach((p, k) => {
          const x = margin + k * half;
          doc.setTextColor(75); p.lab.forEach((ln, li) => drawRuns(ln, x, y + 10 + li * 11, 9));
          doc.setTextColor(...(p.col || T.ink)); p.val.forEach((ln, li) => drawRuns(ln, x + LW, y + 10 + li * 11, 9));
        });
        doc.setTextColor(...T.ink);
        y += n * 11 + 3;
      }
      y += 4;
    } else if (section.rows) {
      doc.setFontSize(9);
      section.rows.forEach((row) => {
        const valLines = wrapRuns(runsOf(cellText(row[1]) == null ? '' : String(cellText(row[1]))), contentW - 160, 9);
        const h = Math.max(1, valLines.length) * 11 + 4;
        checkPage(h);
        doc.setTextColor(75);
        const lab = wrapRuns(runsOf(String(row[0]), true), 152, 9);
        lab.forEach((ln, li) => drawRuns(ln, margin, y + 10 + li * 11, 9));
        const col = cellColor(row[1]);
        doc.setTextColor(...(col || [26, 34, 51]));
        valLines.forEach((ln, li) => drawRuns(ln, margin + 160, y + 10 + li * 11, 9));
        doc.setTextColor(...T.ink);
        y += Math.max(h, lab.length * 11 + 4);
      });
      y += 4;
    } else if (section.text) {
      doc.setFontSize(8);
      // each "\n" starts a new line (numbered notes, one sentence per line)
      const lines = String(section.text).split('\n').flatMap(par => wrapRuns(runsOf(par), contentW, 8));
      lines.forEach((line) => {
        checkPage(12);
        drawRuns(line, margin, y + 9, 8);
        y += 11;
      });
      y += 4;
    } else if (section.equations) {
      const baseSize = 9;
      const subSize = 6;
      section.equations.forEach((eq) => {
        if (eq.desc) {
          checkPage(32);
          doc.setFont(T.font, 'bold');
          doc.setFontSize(8);
          doc.setTextColor(60);
          drawRuns(runsOf(eq.desc), margin, y + 10, 8); // markup C_{s} + Symbol map for ≤ ≥ Ω …
          y += 14;
        }
        checkPage(20);
        let curX = margin + 8;
        (eq.parts || []).forEach((p) => {
          const size = (p.sub || p.sup) ? subSize : baseSize;
          const yOff = p.sub ? 3 : (p.sup ? -4 : 0);
          doc.setFontSize(size);
          doc.setTextColor(...T.ink);
          if (p.greek) {
            doc.setFont('Symbol', 'normal');
            doc.text(p.t, curX, y + 10 + yOff);
            curX += doc.getTextWidth(p.t);
          } else {
            // non-greek parts go through the Symbol map too, so ≤ ≥ Ω … print (≥ printed as "e before)
            doc.setFont(T.font, p.bold ? 'bold' : 'normal');
            curX += drawRuns([{ t: p.t }], curX, y + 10 + yOff, size);
          }
        });
        if (eq.ref) {
          doc.setFont(T.font, 'italic');
          doc.setFontSize(7);
          doc.setTextColor(120);
          doc.text(eq.ref, pageW - margin, y + 10, { align: 'right' });
        }
        y += 18;
      });
      doc.setFont(T.font, 'normal'); // a desc-only last equation left the font bold for the next item
      y += 4;
    } else if (section.elevation) {
      const { renderFn } = section.elevation;
      const { w: finalW, h: finalH } = elevSize(section.elevation);
      checkPage(finalH + 20);
      try {
        const svgElement = renderFn(finalW);
        const canvas = await svgToCanvas(svgElement, finalW, finalH);
        doc.addImage(canvas, 'PNG', margin, y, finalW, finalH);
        y += finalH + 10;
      } catch (e) {
        console.error('PDF elevation render failed:', e);
        doc.setFontSize(8);
        doc.setTextColor(200, 60, 60);
        doc.text('[Elevation diagram could not be rendered]', margin, y + 10);
        y += 20;
      }
    }
  }
  } // entries

  renderFooter();

  // cover contents: the first sheet of each calculation
  for (const r of contentsRows) {
    doc.setPage(r.page);
    doc.setFontSize(8);
    doc.setTextColor(...T.ink);
    doc.text('Sheet ' + startSheet[r.i], doc.internal.pageSize.getWidth() - margin - 40, r.y);
  }

  // Line index: page numbers of the anchored sections, written on the index page(s) now that they are known
  for (const r of indexRefs) {
    if (anchors[r.anchor] == null) continue;
    doc.setPage(r.page);
    doc.setFontSize(8);
    doc.setTextColor(...T.ink);
    doc.text('Sheet ' + anchors[r.anchor], r.x, r.y);
  }

  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    pageW = doc.internal.pageSize.getWidth();
    doc.setFontSize(8);
    doc.setTextColor(100);
    if (T.brand) doc.text('Sheet ' + i + ' of ' + totalPages, pageW - margin, doc.internal.pageSize.getHeight() - 24, { align: 'right' });
    else doc.text('Sheet ' + i + ' of ' + totalPages, pageW - margin, margin - 18, { align: 'right' });
  }

  return { blob: doc.output('blob'), item };
}
