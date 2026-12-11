// Reverse links (user 2026-12-10, "link once from SWD"): an item whose link is set in the OTHER item.
// Diaphragm Analysis (DA) uses the Shear Wall Design (SWD) item that ticked it (SWD → Loading → "Line loads from
// Diaphragm Analysis", inputs.refs.diaphragmSources), so the engineer links the two once, in SWD.
// Pure, no imports: used by results.js, the item form (save path) and the DA form.
//
// A ref declares  reverse: { type: 'shear_wall_design', key: 'diaphragmSources' }  and keeps its stored id
// (inputs.refs[ref.key]) as before. The id used:
//   1. the stored id, when that item still ticks this one;
//   2. else the one item of `type` that ticks this one;
//   3. several tick it and none is stored → ambiguous: the stored id if any (legacy, unchanged), else none;
//   4. nothing ticks it → the stored id (legacy link set in DA only — results as before), else none.
// how: 'linked' (1, 2) | 'ambiguous' (3) | 'legacy' (4, stored) | 'none'

const refList = v => (Array.isArray(v) ? v : v ? [v] : []);

export function reverseRefId(selfId, storedId, items, reverse) {
  const tickers = !selfId ? [] : (items || []).filter(it => it && it.type === reverse.type && !it.archived
    && refList(((it.inputs || {}).refs || {})[reverse.key]).includes(selfId));
  const ids = tickers.map(t => t.id);
  if (storedId && ids.includes(storedId)) return { id: storedId, how: 'linked', ids };
  if (ids.length === 1) return { id: ids[0], how: 'linked', ids };
  if (ids.length > 1) return { id: storedId || null, how: 'ambiguous', ids };
  if (storedId) return { id: storedId, how: 'legacy', ids };
  return { id: null, how: 'none', ids };
}

// The id a ref resolves to: reverse refs through reverseRefId, others as stored
export function refIdOf(ref, storedId, selfId, items) {
  return ref && ref.reverse ? reverseRefId(selfId, storedId, items, ref.reverse).id : storedId;
}
