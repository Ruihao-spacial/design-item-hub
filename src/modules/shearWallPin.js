// Shear Wall Design: "Pin current design" (user 2026-12-10, 26011-Main lesson 6). Writes every automatic pick of the
// current results as an override, so a later load update cannot resize what is drawn — the engineer then changes only
// what is flagged. Done by script on 26011-Main (2026-11-30); this is the same set. Pure: (inputs, outputs) → copy.
//
// Pinned (only where the override is empty and the pick exists):
//   wall      nailing → nailingPattern (not WSWH panels); HD / strap → anchorageLeft/RightOverride (not WSWH);
//             end posts → postLeft/RightOverride; FTAO strap → ftaoStrapOverride; FTAO jamb posts → jambPostOverride
//             (one field for every jamb: only when all jambs have the same post)
//   WSWH      anchor → wswhAnchorOverride (one field for both ends: only when both ends use the same Table 06 row)
//   posts     support post HD / strap → anchorageOverride; post → postOverride
//   beams     support HD / strap → supports[].anchorageOverride
// Existing overrides are never touched. skipped lists what could not be pinned (one field for different picks).

const isWswhWall = w => w && w.systemType === 'wswh';
const postIdOf = p => (p ? p.postId || p.id || null : null); // post results carry postId (computePostCapacity)

// onlyLineId: pin one line (the line lock, user 2026-12-10); omitted = every line
export function pinDesign(inputs, outputs, onlyLineId = null) {
  const copy = JSON.parse(JSON.stringify(inputs || {}));
  const counts = { nailing: 0, holdowns: 0, posts: 0, anchors: 0, ftao: 0, supportPosts: 0, beamSupports: 0 };
  const skipped = [];
  const lines = (outputs && outputs.perDirection || []).flatMap(d => d.perLine || []);
  const defLines = (copy.directions || []).flatMap(d => d.lines || []);
  const set = (obj, key, value, count) => {
    if (!obj || obj[key] || !value) return;
    obj[key] = value;
    counts[count]++;
  };
  for (const ln of lines) {
    if (onlyLineId && ln.lineId !== onlyLineId) continue;
    const line = defLines.find(l => l.id === ln.lineId);
    if (!line) continue;
    for (const wr of (ln.perLevel || []).flatMap(pl => pl.walls || [])) {
      const w = (line.walls || []).find(x => x.id === wr.wallId);
      if (!w || w.systemType === 'smf') continue; // moment frame: nothing to pin (design deferred)
      const mark = wr.mark || w.mark || w.id;
      if (isWswhWall(w)) {
        const a = wr.anchorageLeft, b = wr.anchorageRight;
        const ids = [a, b].map(x => x && x.rowId).filter(Boolean);
        if (ids.length && !w.wswhAnchorOverride) {
          if (new Set(ids).size === 1 && ids.length === [a, b].filter(Boolean).length) set(w, 'wswhAnchorOverride', ids[0], 'anchors');
          else skipped.push(mark + ': WSWH anchors differ at the two ends (' + ids.join(' / ') + ') — one override field');
        }
        continue;
      }
      set(w, 'nailingPattern', wr.nailing && wr.nailing.id, 'nailing');
      set(w, 'anchorageLeftOverride', wr.anchorageLeft && wr.anchorageLeft.id, 'holdowns');
      set(w, 'anchorageRightOverride', wr.anchorageRight && wr.anchorageRight.id, 'holdowns');
      set(w, 'postLeftOverride', postIdOf(wr.postLeft), 'posts');
      set(w, 'postRightOverride', postIdOf(wr.postRight), 'posts');
      const f = wr.ftao;
      if (f && f.method === 'ftao') {
        set(w, 'ftaoStrapOverride', f.strap && f.strap.id, 'ftao');
        const jids = (f.jambs || []).map(j => postIdOf(j.post)).filter(Boolean);
        if (jids.length && !w.jambPostOverride) {
          if (new Set(jids).size === 1 && jids.length === (f.jambs || []).length) set(w, 'jambPostOverride', jids[0], 'ftao');
          else skipped.push(mark + ': FTAO jamb posts differ (' + [...new Set(jids)].join(' / ') + ') — one override field');
        }
      }
    }
    for (const pp of ln.postPaths || []) {
      const p = (line.supportPosts || []).find(x => x.id === pp.postId);
      set(p, 'anchorageOverride', pp.anchorage && pp.anchorage.id, 'supportPosts');
      set(p, 'postOverride', postIdOf(pp.post), 'supportPosts');
    }
    for (const bt of ln.beamTransfers || []) {
      const b = (line.beams || []).find(x => x.id === bt.beamId);
      for (const sr of bt.supports || []) {
        const s = b && (b.supports || []).find(x => x.id === sr.supportId);
        set(s, 'anchorageOverride', sr.anchorage && sr.anchorage.id, 'beamSupports');
      }
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { inputs: copy, counts, total, skipped };
}

// The design values a pin must not change: every pick and every force / ratio / drift — everything except the fields
// that only say how a pick was made (manual / auto / drift basis, override flags). Checks: their pass / fail status
// only — the selection check G11 lists "strength nailing passes" for auto picks and "manual nailing" for pinned ones.
// passes: iterations of the deflection split (fewer once the nailing is fixed; the shares are the same)
const BASIS_KEYS = new Set(['nailingBasis', 'anchorageBasis', 'override', 'strengthNailing', 'requested', 'raised', 'postRaised', 'driftSizing', 'passes']);
export function designFingerprint(outputs) {
  return JSON.stringify(outputs, (k, v) => (BASIS_KEYS.has(k) ? undefined
    : k === 'checks' && Array.isArray(v) ? v.map(c => (c && c.id ? c.id + ':' + c.status : c)) : v));
}

// === Design lock (user 2026-12-10) ===
// Pin locks the design: inputs.designLock = { at, fp } with fp = designHash(results). Locked while the results are the
// same and no linked Diaphragm Analysis item has a problem (loads changed / does not pass); broken otherwise — the
// reasons say why. A change that alters the results asks first (the form: unlock and keep, or undo).

// FNV-1a 32-bit, hex — a short stamp of designFingerprint (not security, only "same results?")
export function designHash(outputs) {
  const s = designFingerprint(outputs);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export const newDesignLock = (outputs, at = new Date().toISOString()) => ({ at, fp: designHash(outputs) });

// daProblems: linkProblems of the item (shearWallDaStatus.js). → { state: 'none' | 'locked' | 'broken', at, reasons }
export function lockState(inputs, outputs, daProblems = []) {
  const lock = inputs && inputs.designLock;
  if (!lock || !lock.fp) return { state: 'none', at: null, reasons: [] };
  const reasons = [];
  if (outputs && designHash(outputs) !== lock.fp) reasons.push('Results changed since the design was locked');
  for (const p of daProblems || []) {
    reasons.push(p.source + ': ' + (p.kind === 'daFails' ? 'does not pass' : 'line loads changed') + ' since the design was locked');
  }
  return { state: reasons.length ? 'broken' : 'locked', at: lock.at || null, reasons };
}

// Every override field the pin writes (and "Change all to auto" clears), per element kind
export const OVERRIDE_FIELDS = {
  wall: ['nailingPattern', 'anchorageLeftOverride', 'anchorageRightOverride', 'postLeftOverride', 'postRightOverride', 'wswhAnchorOverride', 'ftaoStrapOverride', 'jambPostOverride'],
  supportPost: ['anchorageOverride', 'postOverride'],
  beamSupport: ['anchorageOverride'],
};

// "Change all to auto": every override back to Auto (hand-picked ones too, user 2026-12-10) and the lock removed.
// Returns a copy and how many fields were cleared.
// onlyLineId: that line only (its overrides and its lock; the design lock stays); omitted = every line, every lock.
export function unpinAll(inputs, onlyLineId = null) {
  const copy = JSON.parse(JSON.stringify(inputs || {}));
  let cleared = 0;
  const clear = (o, keys) => { for (const k of keys) if (o && o[k]) { o[k] = ''; cleared++; } };
  for (const d of copy.directions || []) for (const line of d.lines || []) {
    if (onlyLineId && line.id !== onlyLineId) continue;
    for (const w of line.walls || []) clear(w, OVERRIDE_FIELDS.wall);
    for (const p of line.supportPosts || []) clear(p, OVERRIDE_FIELDS.supportPost);
    for (const b of line.beams || []) for (const s of b.supports || []) clear(s, OVERRIDE_FIELDS.beamSupport);
    delete line.designLock;
  }
  if (!onlyLineId) delete copy.designLock;
  return { inputs: copy, cleared };
}

// Overrides set now (for the "Change all to auto" count)
export function overrideCount(inputs, onlyLineId = null) {
  return unpinAll(inputs, onlyLineId).cleared;
}

// === Line lock (user 2026-12-10): one line locked on its own (line.designLock = { at, fp }, fp = lineHash) ===
const lineOut = (outputs, lineId) => ((outputs && outputs.perDirection) || []).flatMap(d => d.perLine || []).find(l => l.lineId === lineId) || null;
export function lineHash(outputs, lineId) { return designHash(lineOut(outputs, lineId)); }
export const newLineLock = (outputs, lineId, at = new Date().toISOString()) => ({ at, fp: lineHash(outputs, lineId) });
// daProblems with lineIds (null = every line, e.g. plan errors) — only the ones that touch this line break its lock
export function lineLockState(line, outputs, daProblems = []) {
  const lock = line && line.designLock;
  if (!lock || !lock.fp) return { state: 'none', at: null, reasons: [] };
  const reasons = [];
  if (outputs && lineHash(outputs, line.id) !== lock.fp) reasons.push('Results of this line changed since it was locked');
  for (const p of daProblems || []) {
    if (p.lineIds && !p.lineIds.includes(line.id)) continue;
    reasons.push(p.source + ': ' + (p.kind === 'daFails' ? 'does not pass' : 'line loads changed') + ' since the line was locked');
  }
  return { state: reasons.length ? 'broken' : 'locked', at: lock.at || null, reasons };
}
// Locked lines (for the project list): [{ line, state }]
export function lineLocks(inputs, outputs, daProblems = []) {
  return (inputs.directions || []).flatMap(d => d.lines || []).filter(l => l.designLock).map(l => ({ line: l, ...lineLockState(l, outputs, daProblems) }));
}
