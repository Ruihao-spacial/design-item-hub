// DA layout as text — diaphragms, TDs, openings and walls-above collectors of one Diaphragm Analysis item, written by
// grid name so an engineer can read and edit it. Pure (no database), so it runs in tests.
//
//   # comment
//   diaphragm D1 x E/C.3 (6.5-14.25, 6.87-26.95) (2.33-14.25, 26.95-35.23)
//   td TD4 x 3/3.9 (14.25-34.25, 9.25-19.9) loads auto
//   td TD1 y D/C (14.25-28.7, 19.9-35.23) loads C.5:- 3:+ B:both overhangs 1>2
//   opening OP1 (2.33-14.25, 26.95-35.23)
//   collector 2 F D          walls above on SWD line 2: collector from grid F to grid D
//   collector 3 own          … each wall into the diaphragm under it (may be combined with from / to)
//   collector A.9 1 @35.03   an end on a diaphragm edge: @ + plan coordinate
//
// Rules:
// - The text is the WHOLE layout: applying it replaces every diaphragm, TD, opening and collector of the item. Grids,
//   outline, loads, walls and setup are never touched.
// - dir = load direction (x ↔ / y ↕). Pieces / regions are (x1-x2, y1-y2) in plan feet.
// - A grid name that exists on both axes is written x:NAME or y:NAME.
// - Optional diaphragm settings as key=value: blocked=true|false, sheathing=…, chordCut=…, bandSplit=….
// - A diaphragm / TD / opening keeps its id when its mark (and dir) matches one already in the item.

const NUM = '-?\\d+(?:\\.\\d+)?';
const PIECE = new RegExp(`\\(\\s*(${NUM})\\s*(?:-|\\.\\.)\\s*(${NUM})\\s*,\\s*(${NUM})\\s*(?:-|\\.\\.)\\s*(${NUM})\\s*\\)`, 'g');
const DG_KEYS = ['blocked', 'sheathing', 'chordCut', 'bandSplit'];

export class LayoutError extends Error {}

function gridTools(grids) {
  const byId = new Map(grids.map(g => [g.id, g]));
  const name = id => { const g = byId.get(id); if (!g) return '?' + id; const twin = grids.some(o => o !== g && o.name === g.name); return twin ? g.axis + ':' + g.name : g.name; };
  const id = (nm, ln) => {
    const m = /^([xy]):(.+)$/.exec(nm);
    const hits = grids.filter(g => g.name === (m ? m[2] : nm) && (!m || g.axis === m[1]));
    if (!hits.length) throw new LayoutError(`line ${ln}: no grid named "${nm}"`);
    if (hits.length > 1) throw new LayoutError(`line ${ln}: grid "${nm}" is on both axes — write x:${nm} or y:${nm}`);
    return hits[0].id;
  };
  return { name, id };
}

const piecesOf = (s, ln, what) => {
  const out = [...s.matchAll(PIECE)].map(m => m.slice(1, 5));
  if (!out.length) throw new LayoutError(`line ${ln}: ${what} needs at least one (x1-x2, y1-y2)`);
  for (const [x1, x2, y1, y2] of out) if (!(+x1 < +x2) || !(+y1 < +y2)) throw new LayoutError(`line ${ln}: (${x1}-${x2}, ${y1}-${y2}) — write the smaller value first`);
  return out;
};

// Parse the text against the DA item's grids (and the linked SWD item, for collector line names).
// Returns { diaphragms, tds, openings, collectors } in a neutral form (grid ids, string numbers).
export function parseLayout(text, inputs, swdInputs) {
  const g = gridTools(inputs.grids || []);
  const swdLines = swdInputs ? (swdInputs.directions || []).flatMap(d => d.lines || []) : [];
  const out = { diaphragms: [], tds: [], openings: [], collectors: {} };
  const seen = new Set();
  text.split(/\r?\n/).forEach((raw, i) => {
    const ln = i + 1, line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const [kw, ...rest] = line.split(/\s+/);
    const body = rest.join(' ');
    const key = k => { if (seen.has(k)) throw new LayoutError(`line ${ln}: ${k} appears twice`); seen.add(k); };
    if (kw === 'diaphragm' || kw === 'td') {
      const m = /^(\S+)\s+([xy])\s+(\S+?)\/(\S+)\s+(.*)$/.exec(body);
      if (!m) throw new LayoutError(`line ${ln}: write "${kw} <mark> <x|y> <support>/<support> (x1-x2, y1-y2) …"`);
      const [, mark, dir, s1, s2, tail] = m;
      key(kw + ' ' + dir + ' ' + mark);
      const supports = [g.id(s1, ln), g.id(s2, ln)];
      const after = tail.replace(PIECE, ' ').trim();
      if (kw === 'diaphragm') {
        const parts = piecesOf(tail, ln, 'a diaphragm');
        const opts = {};
        for (const tok of after.split(/\s+/).filter(Boolean)) {
          const kv = /^(\w+)=(.*)$/.exec(tok);
          if (!kv || !DG_KEYS.includes(kv[1])) throw new LayoutError(`line ${ln}: unknown diaphragm setting "${tok}" (allowed: ${DG_KEYS.join(', ')})`);
          opts[kv[1]] = kv[1] === 'blocked' ? (kv[2] === 'true' ? true : kv[2] === 'false' ? false : null) : kv[2];
        }
        out.diaphragms.push({ mark, dir, supports, parts, opts });
      } else {
        const parts = piecesOf(tail, ln, 'a TD');
        if (parts.length !== 1) throw new LayoutError(`line ${ln}: a TD has exactly one region`);
        const toks = after.split(/\s+/).filter(Boolean);
        let mode = 'auto', loads = [], overhangs = [], sect = null;
        for (const tok of toks) {
          if (tok === 'loads' || tok === 'overhangs') { sect = tok; continue; }
          if (sect === 'loads') {
            if (tok === 'auto') { mode = 'auto'; continue; }
            const lm = /^(.+):(-|\+|both)$/.exec(tok);
            if (!lm) throw new LayoutError(`line ${ln}: load line "${tok}" — write GRID:- , GRID:+ or GRID:both, or "auto"`);
            mode = 'manual'; loads.push({ gridId: g.id(lm[1], ln), side: lm[2] });
          } else if (sect === 'overhangs') {
            for (const pair of tok.split(',').filter(Boolean)) {
              const om = /^(.+)>(.+)$/.exec(pair);
              if (!om) throw new LayoutError(`line ${ln}: overhang "${pair}" — write FROM>TO (grid names)`);
              overhangs.push({ at: '', fromId: g.id(om[1], ln), toId: g.id(om[2], ln) });
            }
          } else throw new LayoutError(`line ${ln}: unexpected "${tok}" (TD options: loads …, overhangs …)`);
        }
        out.tds.push({ mark, dir, supports, region: parts[0], loadsMode: mode, loads, overhangs });
      }
    } else if (kw === 'opening') {
      const m = /^(\S+)\s+(.*)$/.exec(body);
      if (!m) throw new LayoutError(`line ${ln}: write "opening <name> (x1-x2, y1-y2)"`);
      key('opening ' + m[1]);
      const parts = piecesOf(m[2], ln, 'an opening');
      if (parts.length !== 1) throw new LayoutError(`line ${ln}: an opening has exactly one rectangle`);
      out.openings.push({ name: m[1], region: parts[0] });
    } else if (kw === 'collector') {
      const [lineName, ...toks] = rest;
      if (!lineName || !toks.length) throw new LayoutError(`line ${ln}: write "collector <SWD line> <from> <to>" or "collector <SWD line> own"`);
      const hits = swdLines.filter(l => l.name === lineName);
      if (!swdInputs) throw new LayoutError(`line ${ln}: collectors need the linked Shear Wall Design item`);
      if (hits.length !== 1) throw new LayoutError(`line ${ln}: ${hits.length ? 'several' : 'no'} Shear Wall Design line named "${lineName}"`);
      key('collector ' + lineName);
      const c = {};
      const ends = toks.filter(t => t !== 'own');
      if (toks.includes('own')) c.own = true;
      if (ends.length && ends.length !== 2) throw new LayoutError(`line ${ln}: a collector has two ends (from to)`);
      ends.forEach((e, j) => { const k = j ? 'to' : 'from'; if (e.startsWith('@')) { if (!new RegExp(`^${NUM}$`).test(e.slice(1))) throw new LayoutError(`line ${ln}: edge "${e}" — write @ + a number`); c[k + 'At'] = e.slice(1); } else c[k + 'Id'] = g.id(e, ln); });
      out.collectors[hits[0].id] = c;
    } else throw new LayoutError(`line ${ln}: unknown keyword "${kw}" (diaphragm, td, opening, collector)`);
  });
  return out;
}

// The DA item's current layout as text
export function dumpLayout(inputs, swdInputs, title = '') {
  const g = gridTools(inputs.grids || []);
  const pc = p => `(${p.x1}-${p.x2}, ${p.y1}-${p.y2})`;
  const L = [];
  if (title) L.push('# ' + title);
  L.push('# Diaphragm Analysis layout — the whole layout: applying it replaces every diaphragm, TD, opening and collector.');
  // stored order kept (a round trip changes nothing); a header where the load direction changes
  let last = null;
  const head = dir => { if (dir !== last) { L.push('', `# load along ${dir} (${dir === 'x' ? '↔' : '↕'})`); last = dir; } };
  if ((inputs.diaphragms || []).length) L.push('', '# diaphragms');
  for (const d of inputs.diaphragms || []) {
    head(d.dir);
    const opts = DG_KEYS.filter(k => d[k] !== undefined && d[k] !== null && d[k] !== '').map(k => `${k}=${d[k]}`);
    L.push(['diaphragm', d.mark, d.dir, d.supports.map(g.name).join('/'), ...d.parts.map(pc), ...opts].join(' '));
  }
  last = null;
  if ((inputs.tds || []).length) L.push('', '# transfer diaphragms (TDs)');
  for (const t of inputs.tds || []) {
    head(t.dir);
    const loads = t.loadsMode === 'manual' && (t.loads || []).length ? t.loads.map(l => g.name(l.gridId) + ':' + l.side).join(' ') : 'auto';
    const ov = (t.overhangs || []).filter(o => o.fromId && o.toId).map(o => g.name(o.fromId) + '>' + g.name(o.toId));
    L.push(['td', t.mark, t.dir, t.supports.map(g.name).join('/'), pc(t), 'loads', loads, ...(ov.length ? ['overhangs', ov.join(',')] : [])].join(' '));
  }
  if ((inputs.openings || []).length) { L.push('', '# openings'); for (const o of inputs.openings) L.push(`opening ${o.name || o.id} ${pc(o)}`); }
  const ac = inputs.aboveCollectors || {};
  if (Object.keys(ac).length) {
    const lines = swdInputs ? (swdInputs.directions || []).flatMap(d => d.lines || []) : [];
    L.push('', '# walls above: collectors (by Shear Wall Design line)');
    for (const [lid, c] of Object.entries(ac)) {
      const nm = (lines.find(l => l.id === lid) || {}).name || lid;
      const end = k => c[k + 'Id'] ? g.name(c[k + 'Id']) : c[k + 'At'] !== undefined && c[k + 'At'] !== '' ? '@' + c[k + 'At'] : null;
      L.push(['collector', nm, ...(c.own ? ['own'] : []), ...[end('from'), end('to')].filter(Boolean)].join(' '));
    }
  }
  return L.join('\n') + '\n';
}

// New DA inputs with the parsed layout in place (ids kept by mark). makeId(prefix) gives fresh ids.
export function applyLayout(inputs, parsed, makeId) {
  const I = JSON.parse(JSON.stringify(inputs));
  const old = { dg: I.diaphragms || [], td: I.tds || [], op: I.openings || [] };
  const part = p => ({ id: makeId('dp'), x1: p[0], x2: p[1], y1: p[2], y2: p[3] });
  I.diaphragms = parsed.diaphragms.map(d => {
    const prev = old.dg.find(o => o.mark === d.mark && o.dir === d.dir);
    const base = prev ? { ...prev } : { blocked: null, chordCut: '', bandSplit: '', sheathing: '' };
    return { ...base, id: prev ? prev.id : makeId('dg'), dir: d.dir, mark: d.mark, parts: d.parts.map(part), supports: d.supports, ...d.opts };
  });
  I.tds = parsed.tds.map(t => {
    const prev = old.td.find(o => o.mark === t.mark && o.dir === t.dir);
    const base = prev ? { ...prev } : { engineer: { closureTol: '', regionClear: null, cantileverOk: null } };
    const [x1, x2, y1, y2] = t.region;
    return { ...base, id: prev ? prev.id : makeId('td'), x1, x2, y1, y2, dir: t.dir, mark: t.mark, supports: t.supports,
      loads: t.loads, loadsMode: t.loadsMode, overhangs: t.overhangs };
  });
  I.openings = parsed.openings.map(o => {
    const prev = old.op.find(x => (x.name || x.id) === o.name);
    const [x1, x2, y1, y2] = o.region;
    return { ...(prev || {}), id: prev ? prev.id : makeId('op'), name: o.name, x1, x2, y1, y2 };
  });
  I.aboveCollectors = parsed.collectors;
  return I;
}

// An id maker in the app's style (prefix-<time base36>-<n>)
export function idMaker(seed = Date.now()) {
  const stamp = seed.toString(36); let n = 0;
  return p => `${p}-${stamp}-${(n++).toString(36)}`;
}
