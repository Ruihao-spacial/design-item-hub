// Steel moment frame at a location, design deferred (user 2026-12-16, plan swd-moment-frame-cross-beam.md part A).
// Stored as a wall row: systemType 'smf', frameType 'SMF' | 'IMF' | 'OMF'; position = left column centreline, length =
// bay (column centrelines), levelId = its story. Rules (user 2026-12-16):
//   A1 the frame takes the whole story shear of its line at its story (two frames at one story share it equally); wood
//      walls on the same line and story get 0 and a warning;
//   A2 column forces reported: gravity on the frame beam by statics ± V·h / L (pinned-base single-bay estimate,
//      marked approximate), every combination incl. Ω₀ — the frame type's Ω₀;
//   A4 any story: the columns deliver down like wall ends (foundation, post, wall end, beam, perpendicular beam);
//      a wall / post above that lands on the frame beam between the columns goes to the columns by statics.
// No sizing, nailing, holdown or end post; no drift (by the frame designer).

// ASCE 7-22 Table 12.2-1, C. Moment-resisting frame systems (steel): R, Ω₀, C_d — shown as information only (the tool does
// not change the R / Ω₀ / C_d of the building)
export const FRAME_TYPES = [
  { id: 'SMF', label: 'Steel special moment frame (SMF)', R: 8, omega0: 3, Cd: 5.5 },
  { id: 'IMF', label: 'Steel intermediate moment frame (IMF)', R: 4.5, omega0: 3, Cd: 4 },
  { id: 'OMF', label: 'Steel ordinary moment frame (OMF)', R: 3.5, omega0: 3, Cd: 3 },
];
export const FRAME_DEFERRED = 'design deferred (forces for the frame designer)';
export const isFrame = (w) => !!w && w.systemType === 'smf';
export const frameTypeOf = (w) => FRAME_TYPES.find(t => t.id === (w && w.frameType)) || FRAME_TYPES[0];
export function frameLabel(w) { return frameTypeOf(w).id + ' — ' + FRAME_DEFERRED; }
