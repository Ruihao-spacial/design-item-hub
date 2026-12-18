// Shared PDF number formats and marks (docs/pdf-report-guide.md §3, §5; user 2026-12-17: every module prints the
// same quantity the same way). Use these in every pdfSections — never toFixed directly for these quantities.
const ok = v => v !== '' && v !== null && v !== undefined && Number.isFinite(+v);
const fix = (v, dp) => (ok(v) ? (+v).toFixed(dp) : '—');

export const fmt = {
  kip: v => fix(v, 2),                        // forces: kip, 2 decimals (write the unit "kip", never "k")
  kipFromLb: v => (ok(v) ? fix(+v / 1000, 2) : '—'),
  lb: v => (ok(v) ? Math.round(+v).toLocaleString('en-US') : '—'), // only catalog hardware capacities / panel loads
  psf: v => fix(v, 1),                        // area loads
  plf: v => fix(v, 1),                        // line loads and unit shears v
  ft: v => fix(v, 2),                         // lengths, heights, positions
  inch: v => fix(v, 3),                       // deflections, drift
  coef: v => fix(v, 3),                       // S_S, S_1, S_MS, S_M1, S_DS, S_D1, C_vx …
  cs: v => fix(v, 4),                         // C_s and its bounds (carried into ELF)
  factor: v => fix(v, 2),                     // R, Ω₀, C_d, I_e, ρ, k, load factors
  pct: v => fix(v, 1),                        // shares
  dc: v => fix(v, 2),                         // demand / capacity
  sec: v => fix(v, 2),                        // periods
};

// Force level tag for headers: "F_x (kip, 1.0E)", "N (kip, ASD)", "(kip, Ω₀ ASD)"
export const LEVEL = { E: '1.0E', W: '1.0W', ASD: 'ASD', OMEGA: 'Ω₀ ASD', LRFD: 'LRFD' };

// Status words and governing mark (guide §5): OK / WARN / NG in words with colour; governing = bold + "governs"
const RGB = { OK: [21, 128, 61], WARN: [180, 83, 9], NG: [220, 38, 38] };
export const status = word => ({ t: word, color: RGB[word] || undefined });
export const governs = text => ({ t: text + ' (governs)', bold: true });
