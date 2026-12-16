# SWD round 2026-12-16 — perpendicular beam, steel moment frame (design deferred), DA effects

Branch `swd-mf-crossbeam` (off master 4ad74fe). Plan: `~/.claude/plans/swd-moment-frame-cross-beam.md`.
Existing SWD / DA items are unchanged: both features are elements the engineer adds; an item without them runs the old code.

## Decisions (user 2026-12-16)
| # | Rule |
|---|------|
| A1 | A moment frame takes the **whole story shear of its line at its story**. Wood walls on the same line and story get 0 and a warning. Two frames at one story share it equally. |
| A2 | Column forces reported: gravity on the frame beam by statics **± V·h / L** (pinned-base single-bay estimate, marked approximate), every combination incl. Ω₀. |
| A3 | Frame type SMF / IMF / OMF (ASCE 7-22 Table 12.2-1 R / Ω₀ / C_d shown as information; the tool does not change the building R / Ω₀ / C_d). *Claude: the three steel moment-frame systems residential projects use.* |
| A4 | A frame may sit at **any story**: its columns go down like wall ends; walls / posts above landing between the columns sit on the frame beam (statics to the columns). |
| B1 | On a perpendicular beam land: wall ends, post bases, Point supports of transfer beams. *Claude: anything that can bear on a girder.* |
| B2 | "Lands on it" = within 0.1 ft of its position (no beam width). *Claude: the tolerance posts already use.* |
| B3 | Hardware at a wall end on a perpendicular beam: **today's rule** (strap above the ground story, holdown at the ground). |
| C1 | DA offset line of resistance with a frame: the **frame takes the whole group force**, the walls none. |
| C2 | DA collector on a frame line unloads **along the bay**, like a wall (no member-code change). |
| — | Two frames at one story share the story equally (frame stiffness not modelled; a note says so). *Claude.* |
| — | R / combination-of-systems note: names ASCE 7-22 Table 12.2-1 and says to check the building R / Ω₀ / C_d; no clause number (the tool changes nothing). *Claude.* |
| — | Perpendicular beam drawn as a deep section (9 × 22 px box with ×) hung below the floor line it carries; the hover ghost in "+ Perp. beam" mode is that section (user 2026-12-16). |
| — | Frame Ω₀ combinations use the **project Ω₀** (one set of combinations down the load path, so posts / walls below stay consistent); the frame-type Ω₀ (3) is used only for the reported "V Ω₀". *Claude: mixing two Ω₀ in one load path would break superposition at posts / walls under the frame.* |

## B. Perpendicular beam (beam into / out of the page)
- Data: `line.crossBeams: [{ id 'cb-n', mark 'XB-n', levelId, position, name }]` — `levelId` = the story whose walls it
  carries (it sits at the floor under that story, like a transfer beam). Absent = as before.
- Load path (`shearWallLoadPath.js`): receiver `cross_beam` after the in-plane beam, before foundation / post below;
  the load stops there; `crossBeamTransfers` per beam (loads, per-combo total, ASD / LRFD / Ω₀ envelopes,
  `omegaGoverns`). Key only present when the line has perpendicular beams.
- Checks: G7 (received, Σ loads), G8 / G9 count them with the base.
- UI: elevation **+ Perp. beam** tool, ⊠ symbol with mark and force (Ω₀ when it governs), panel (mark, name / grid,
  position, story, loads landing on it, delete), Find list, legend; Posts & Beams tab table; PDF Summary section
  "Perpendicular beams — beam design deferred".

## A. Steel moment frame (design deferred)
- Data: a wall row with `systemType: 'smf'`, `frameType: 'SMF' | 'IMF' | 'OMF'` (position = left column, length = bay).
  Choosing it renames SW-n → MF-n (same number). `src/modules/shearWallFrame.js`.
- Calc (`shearWallCalc.js`): `sharesAt` gives the frame the story (A1, both distribution methods); `frameWallResult`
  (method `'frame'`, end forces = computeWallTC with arm L, h = overturning height); no nailing / hardware / posts;
  no deflection — the story drift row says "moment frame: drift by the frame designer"; warning `frame_with_walls`.
- Load path: receiver `frame_beam` (lever rule into the two columns); columns deliver down like wall ends.
- Checks: G3 frame rule; G10 / G11 skip frames.
- UI: wall type "Steel moment frame (design deferred)", frame type select + note; elevation draws the frame (two
  columns + beam, blue) with "MF-1 SMF / design deferred"; schedule row "DEFERRED" (not counted as NG); Walls tab table
  "Moment frames — design deferred" + note; PDF Summary section; calc sheet rows; Pin skips frames; validation; copy
  to another story keeps the frame type.

## C. Diaphragm Analysis
- `tdWallLink.js`: `frameType` passed through; info note `link-frame` (frame takes the line, collector along the bay,
  R / Ω₀ / C_d to check); offset-line groups: frames take the whole group force (C1).
- `tdBasicShear.js`: wall shares carry `frame: true` for a frame; screens / PDF print "frame" / "moment frame (V only)"
  instead of plf. `tdPlanEditor.js`: blue frame, label "MF-1 SMF frame", Walls table "moment frame (SMF, design deferred)".
- Walls of the story above, TD inputs (supports, auto load lines), DA ↔ SWD status: a frame counts as a wall — no change.
- da-tools (`daTry`, `recalcProject`, `daDraft`): a frame is a wall to them (daDraft splits at a frame line).

## Proof
- Tests: `tests/swdCrossBeam.test.mjs` (7), `tests/swdMomentFrame.test.mjs` (6), `tests/daMomentFrame.test.mjs` (4) —
  hand values with ΣFy / ΣM, in `npm test`. Every other test passes.
- SWD freeze, repo (36 items) and local DB (42 items, baseline written from master): only the **interactive
  elevation** fingerprints differed (the new "+ Perp. beam" button); with the button removed every elevation is
  byte-identical to master. Definition, results, form, results page, PDF, PDF elevations: identical. Baseline
  rewritten 2026-12-16 for the button; `npm test` all green.
- DA: book doc unchanged (649 values); all 26 local DA items give identical results (master vs branch).
- `npx vite build` OK. CALC_VERSION (v27 / td-v19) and schema (13) not bumped: no existing result changes.

## Checklist (user) — test in the browser
SWD
- [ ] "+ Perp. beam": hovering shows a beam section (not a wall); click under a wall end that says "Unsupported" → the
      warning goes, a deep ⊠ section is drawn under the floor line with its mark (and ▲/▼ force with the preview on).
- [ ] Click the section: panel with Mark, Name / grid, Position, Story, the loads landing on it; Delete works; it is in "Find element…".
- [ ] Posts & Beams tab: "Perpendicular beams" table; PDF Summary: "Perpendicular beams — beam design deferred".
- [ ] Wall type → "Steel moment frame (design deferred)": mark becomes MF-n, frame type select + note, blue frame drawn.
- [ ] Walls tab: "Moment frames — design deferred" table; schedule row DEFERRED (line not NG for it); Drift tab row
      "moment frame: drift by the frame designer"; PDF Summary frame section.
- [ ] A wall above a frame bay: its ends land on the frame beam (no "add a post" warning); frame on an upper story over posts / walls.
- [ ] A wood wall beside a frame on the same line and story: warning, wall gets no shear.

Diaphragm Analysis (linked to that SWD item)
- [ ] Frame on the plan in blue, "MF-n SMF frame"; Walls table "moment frame (…)"; info note about the frame.
- [ ] Analysis line table / PDF show "frame" for it (no plf); an offset line with a frame: the frame takes the group force.

When happy: say so and I commit, push and open the PR.
