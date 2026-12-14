// Shear Wall Design: are the line loads from the linked Diaphragm Analysis items current? (user 2026-12-10; pure)
//
// On 26011-Main (2026-11) SWD kept weeks-old loads and nothing said so: a DA case that fails or is paused sends no line
// force (null, diaphragmAnalysis linkLineForces), a DA with plan errors sends none, and SWD skips both.
// One entry per linked DA item that needs attention:
//   kind 'daFails'    — the DA does not pass (plan errors or a failed check). The fix is in the DA (user 2026-12-10:
//                       "Update" must not make that go away): failures listed, held loads listed with the values this
//                       item still uses, its changed loads are NOT applied by Update (applyLinks skips it) until it passes
//   kind 'notUpdated' — the DA passes and sent new loads; "Update from linked items" applies them
// The item form (red panel), the project list (red badge) and the PDF (first section) show them as lists.
// Nothing is blocked and no calc value changes. Only SWD items that tick a DA item can have any.

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const kip = v => { const n = parseFloat(v); return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) + ' k' : '— (none entered)'; };
const fmt = v => { const n = parseFloat(v); return v === '' || v == null ? '—' : Number.isFinite(n) ? (Math.round(n * 1000) / 1000).toFixed(3) : String(v); }; // 3 decimals: a change of a few lb shows

// A linked DA source (the ref extract) that does not pass: plan errors, a failed check, or a held case
export function daSourceFails(src) {
  return !!src && ((src.failures || []).length > 0 || src.planErrors > 0 || (src.lineForces || []).some(lf => lf.E === null || lf.W === null));
}

// sources: the resolved diaphragmSources ref ([{ id, level, lineForces, planErrors, failures }]);
// changes: linkDiff(inputs, linked); nameOf(id): the DA item's name.
// → [{ kind, sourceId, source, level, failures: [text], held: [{ title, rows: [text] }], pending: [text], message }]
export function daLinkProblems(inputs, sources, changes, nameOf = () => 'Diaphragm Analysis') {
  const pending = new Map(), pendingLines = new Map(); // lineIds: which lines a problem touches (the line lock)
  for (const c of changes || []) {
    if (!c.daLoad) continue;
    if (!pending.has(c.sourceId)) pending.set(c.sourceId, []);
    pending.get(c.sourceId).push(c.label.replace(' (kip)', '') + ': ' + fmt(c.from) + ' → ' + fmt(c.to) + ' k');
    if (!pendingLines.has(c.sourceId)) pendingLines.set(c.sourceId, new Set());
    if (c.lineId) pendingLines.get(c.sourceId).add(c.lineId);
  }
  const out = [];
  for (const src of sources || []) {
    const source = nameOf(src.id);
    const lvl = (inputs.levels || []).find(l => same(l.name, src.level));
    if (!lvl) continue; // not matched to a level here: the tick already says so (Loading)
    const rows = pending.get(src.id) || [];
    if (!daSourceFails(src)) {
      if (rows.length) out.push({ kind: 'notUpdated', sourceId: src.id, source, level: lvl.name || '', failures: [], held: [], pending: rows, lineIds: [...(pendingLines.get(src.id) || [])],
        message: rows.length + ' line load' + (rows.length !== 1 ? 's' : '') + ' changed — press "Update from linked items"' });
      continue;
    }
    // held: per load kind and SWD direction, the lines whose force is null (all lines when the plan has errors)
    const held = [], heldLines = new Set();
    if (src.planErrors > 0) held.push({ title: 'All line loads at ' + (lvl.name || '?') + ' (nothing is analysed) — this item still uses:', rows: entered(inputs, lvl) });
    else {
      const groups = new Map();
      for (const lf of src.lineForces || []) {
        const dir = (inputs.directions || []).find(d => d.id === lf.swdDirId);
        const line = dir && (dir.lines || []).find(l => l.id === lf.swdLineId);
        if (!line) continue;
        for (const [k, key, word] of [['E', 'seismic', 'Seismic'], ['W', 'wind', 'Wind']]) {
          if (lf[k] !== null) continue;
          const g = groups.get(k + dir.id) || { title: word + ' line loads along ' + (dir.name || '?') + ' at ' + (lvl.name || '?') + ' are held — this item still uses:', rows: [] };
          g.rows.push((line.name || '?') + ' = ' + kip(((line.levelLoads || {})[lvl.id] || {})[key]));
          heldLines.add(line.id);
          groups.set(k + dir.id, g);
        }
      }
      held.push(...groups.values());
    }
    const failures = (src.failures || []).length ? src.failures : [src.planErrors + ' plan error' + (src.planErrors !== 1 ? 's' : '')];
    // lines touched: the held ones and the ones with changed loads; every line when the plan has errors or a check fails
    // without holding a line
    const touched = new Set([...heldLines, ...(pendingLines.get(src.id) || [])]);
    out.push({ kind: 'daFails', sourceId: src.id, source, level: lvl.name || '', failures, held, pending: rows,
      lineIds: src.planErrors > 0 || !heldLines.size ? null : [...touched],
      message: 'does not pass — fix it in the Diaphragm Analysis item (' + failures.length + ' failing check' + (failures.length !== 1 ? 's' : '') + ')' });
  }
  return out;
}

// the 1.0E / 1.0W loads entered at a level, per line (what the item still uses while a DA sends nothing)
function entered(inputs, lvl) {
  const rows = [];
  for (const d of inputs.directions || []) for (const line of d.lines || []) {
    const e = (line.levelLoads || {})[lvl.id];
    if (!e) continue;
    rows.push((d.name || '?') + ' ' + (line.name || '?') + ': 1.0E = ' + kip(e.seismic) + ', 1.0W = ' + kip(e.wind));
  }
  return rows;
}

// Flat rows [label, text] for the PDF and tooltips: the same content as the form panel
export function daProblemRows(problems) {
  const rows = [];
  for (const p of problems || []) {
    if (p.kind === 'daFails') {
      rows.push([p.source, 'Does not pass — fix it in the Diaphragm Analysis item:']);
      p.failures.forEach(f => rows.push(['', '✗ ' + f]));
      for (const h of p.held) { rows.push(['', h.title]); h.rows.forEach(r => rows.push(['', '    ' + r])); }
      if (p.pending.length) rows.push(['', p.pending.length + ' other line load' + (p.pending.length !== 1 ? 's' : '') + ' changed there; they are updated once it passes.']);
    } else {
      rows.push([p.source, 'Line loads changed, not updated here (press "Update from linked items"):']);
      p.pending.forEach(r => rows.push(['', '    ' + r]));
    }
  }
  return rows;
}
