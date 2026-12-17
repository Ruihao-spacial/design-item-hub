# DA tools — try layouts and recalculate projects from the command line (local database)

Three small commands for working on Diaphragm Analysis (DA) layouts quickly. They use the app's own calculation code
(the same results as the app) and the **local** Supabase database only — there is no production path. They save
through the app's own save function (`public.save_item`), so a saved item keeps its revision history and its title,
exactly like **Calculate & Save** in the app. Nothing is saved unless `--write` is given.

Built 2026-12-15 (branch `da-tools`, merged to master with PR #13 the same day) from the project 26032 work: the roof chord fix (split the E / C.3 bay at line 3)
and the 2nd-floor opening were found with one-off scripts; these commands make that a few minutes' work.

## 1. Try layouts — `scripts/da/daTry.mjs`

```
node scripts/da/daTry.mjs 26032 Roof --dump > roof.txt          # the current layout, as text
node scripts/da/daTry.mjs 26032 Roof roof.txt roof-split.txt     # run each (nothing saved) and compare
node scripts/da/daTry.mjs 26032 Roof roof-split.txt --write      # save that layout to the local item
```

`<level>` is the DA item's level name (`Roof`, `"2nd Floor"`) or the start of its id. Each run prints, per load
direction: closes / open (and which member runs, by how much), the TD loads, the line forces (k at 1.0E, + in the load
direction, "HELD" when they are not sent to Shear Wall Design), the walls above and their collector forces, the errors
and warnings. A layout run uses the other items as they are — run `recalcProject` for the chain.

### Layout text

```
# comment
diaphragm D1 x E/C.3 (6.5-14.25, 6.87-26.95) (2.33-14.25, 26.95-35.23)
td TD4 x 3/3.9 (14.25-34.25, 9.25-19.9) loads auto
td TD1 y D/C (14.25-28.7, 19.9-35.23) loads C.5:- 3:+ B:both overhangs 1>2
opening OP1 (2.33-14.25, 26.95-35.23)
collector 2 F D          walls above on Shear Wall Design line 2: collector from grid F to grid D
collector 3 own          each wall into the diaphragm under it (may be combined with from / to)
collector A.9 1 @35.03   an end on a diaphragm edge: @ + plan coordinate
```

- The text is the **whole layout**: applying it replaces every diaphragm, TD, opening and collector of the item. Grids,
  outline, loads, walls and setup are never touched.
- `x` / `y` = the load direction (↔ / ↕). Supports `A/B` by grid name. Pieces and regions `(x1-x2, y1-y2)` in plan feet,
  smaller value first.
- TD load lines: `loads auto`, or `GRID:-`, `GRID:+`, `GRID:both`. Overhangs `FROM>TO` (grid names, comma separated).
- Diaphragm settings as `key=value`: `blocked=true|false`, `sheathing=…`, `chordCut=…`, `bandSplit=…`.
- A grid name used on both axes is written `x:NAME` / `y:NAME`.
- A diaphragm / TD / opening keeps its id when its mark (and direction) is already in the item.
- Errors name the line: `Layout: line 3: no grid named "C.6"`.
- `--dump` then the same file back gives the same layout and the same results (tested on 26998).

## 2. Recalculate a project — `scripts/da/recalcProject.mjs`

```
node scripts/da/recalcProject.mjs 26032            # report only
node scripts/da/recalcProject.mjs 26032 --write    # … and save every item that changed
```

Recalculates every calculation (upstream first), then does Shear Wall Design's **Update from linked items** and
recalculates again, until nothing changes (a DA change can ripple into the level below and back — 26032 needed two
passes after the roof fix). The report lists each pass's updates (e.g. `E-W E @ Roof 1.0E (kip): 0 → 2.9683`), each DA
item's closure and line forces, Shear Wall Design failed checks before → after, and the items that differ from the
database.

- Only **Shear Wall Design** is updated automatically. Pending updates of any other item (e.g. an ELF Ω₀ that differs
  from its Seismic Base Shear source) are listed, not applied — in the app they wait for that item's own Update.
  `--update all` applies them all.
- `--write` saves through `save_item` as the local user (`DA_USER_EMAIL` if there are several). Each save is refused —
  and nothing at all is saved — if an item changed since it was read.

## 3. Export a project (app) and import it here — `scripts/da/importProject.mjs`

```
node scripts/da/importProject.mjs export.json               # same project number (refused if it exists)
node scripts/da/importProject.mjs export.json --as 26032b   # another number
```

`export.json` = `{ project, items }`, the rows as the database returns them. Every source item id is replaced by a new
id **everywhere** (links in `inputs.refs`, SWD `planLink.sourceId`, the project-order row), so nothing points back at
the source; the rows are owned by the local user. Then run `recalcProject`.

The file comes from the **Export Project (JSON)** button at the bottom of a project page (read-only; it downloads
`<number> <name> <date>.json`, format `design-item-hub-project` v1: the project row and every item row as stored,
archived ones and the hidden order row included). Before the button existed, 26032 was read in the production tab and
brought over by the clipboard (2026-12-15, 1.43 MB, SHA-1 checked).

## 4. Why a run does not close — engine check `closure-why` (app and tools)

When a member run stays open, the Checks list (and `daTry`) now gives one extra line per open run: the residual split
by source — each diaphragm's basic field, each TD's field, each wall on the line, each wall of the story above — with
where along the line it enters, and up to three likely causes. Example (26032 Roof as first drawn):

```
why 3 (6.87–54.4) is open by -42 lb — −125 from TD TD5 (26.95–35.23), +83 from diaphragm D1 (31–35.23), …
→ TD TD5 is supported on line 3, but its reaction (-125 lb) stays in the line: 3 is an interior line of a diaphragm
  around 27.33–30.34, not an edge that carries the force away — make 3 an edge (split that diaphragm at 3) …
```

How: a member's force is ∫ q along the run, q = v_net(one side) − v_net(other side) − wall reactions, v_net = basic
field + Σ TD fields. Every term is linear, so `src/modules/tdExplain.js` integrates the same pieces at the same points
once per source; the parts add up to the residual (checked — a mismatch says "no breakdown"). It reports only; no value
changes (method rule: the closure check stays independent). Patterns named: a TD supported on a line that is interior
to a diaphragm there; a TD whose load on a line differs from the force arriving; a collector line cut into separate
runs by an opening; two lines open by equal and opposite amounts; otherwise the diaphragm whose edge force does not
return to zero (a step / overhang narrower than the diaphragm), or a wall above whose force is not carried.
Checked 2026-12-16: book doc unchanged (649 values), all 26 local DA items identical apart from the new rows, full
`npm test` green.

## 5. First draft from the outline and the walls — `scripts/da/daDraft.mjs`

```
node scripts/da/daDraft.mjs 26032 Roof                  # draft, rank, print the best layout (nothing saved)
node scripts/da/daDraft.mjs 26032 Roof --out draft.txt  # … as a layout file for daTry
node scripts/da/daDraft.mjs 26032 Roof --write          # … save it to the local item (replaces the layout)
```

Follows the modelling guide (rules 1–7; `src/modules/daDraft.js`, shared with the app's Auto draft button): bands across the depth where the sheathed width
changes (and where bounded wall-line grids end); one diaphragm per bay between the wall lines of a band group; a
chord-step TD at every edge step (full depth, deeper side, ≤ 4:1, snapped to a grid); an offset-line strut TD where a
grid of an offset line runs inside the diaphragm supported on its partner; collectors of the walls above on the
extent of the diaphragm under them. Where the guide leaves a choice (a one-line band: join a neighbour or a partner
line; sheathing past a group's outer line: overhang or a neighbour's bay) every combination is run by the engine, the
`closure-why` "split at line L" repair is applied, and the candidates are ranked: no errors, closes, real wall lines
over wall-less supports, less overhang, fewer TDs. A TD with an overhang waits for **your** cantilever review — the
draft never ticks it (it is ranked as if reviewed and says which TDs need it).

Checked 2026-12-16 against the engineers' own layouts (local DB): same line forces on 26032 Roof and 2nd Floor, book Ex 4.2 / 5.1 (openings inside the depth, notch split), 26996 2nd Floor (walls above on an interior line: split at the collector ends),
26994–26997, book Ex 3.3 / 3.5 / 4.1 / 4.3 / 8.1; 26999 2nd closes with slightly different forces. Not yet: 26998 /
26993 (many offset lines and bounded grids — supports that do not cross some diaphragms), 26999 Roof (one run open),
a wall-less collector line shared by the bands above and below (Ex 8.4). A draft is a starting point to
review, not a design.

### In the app: Plan tab → Diaphragms & TDs → Auto draft layout

The same draft from the DA page, under the page tabs of the Diaphragms & TDs page (user 2026-12-16, moved there 2026-12-17; `src/modules/daDraftPanel.js`, run in a worker `daDraftWorker.js`):

- pick **↕ y only / ↔ x only / Both**, then **Draft**. A direction not drafted keeps its diaphragms, TDs and
  walls-above collectors; drafted TD marks are numbered after the kept ones.
- if a drafted direction already has diaphragms or TDs, a pop-up asks before replacing them.
- while it runs: layouts tried per direction, and **Cancel**. Time limit 30 s per direction; past it the layouts tried
  so far are ranked and a note says so (26998 takes 40–135 s in full).
- the **top 3 layouts** of each direction as cards (closes / runs open, diaphragms, TDs, overhang, supports without
  walls, TDs to review, splits added). Option 1 is applied; a click swaps another one in.
- nothing is saved until **Calculate & Save**; **Undo draft** puts the layout back as it was.
- the cantilever review is never ticked: the TDs that need it are listed.

The card figures come from the one-direction trial run (the other direction as it was, or drafted first).

## Settings

- `DA_DB_CONTAINER` — the local database container (default `supabase_db_engineer-service-calculator`).
- `DA_USER_EMAIL` — the local user to save as, when there is more than one.

## Tests

`node tests/daTools.test.mjs` — no database (26998 fixtures): dump → parse → apply round trip with identical results,
an edit takes effect (TD9 removed opens line 8.8), the text format both ways, line-numbered errors, the link updates
settle and a second run changes nothing, project-order rows skipped, the import id remap. Not yet in `npm test`
(package.json is left alone on this branch; add it at the merge).

## Not built yet (plan, see the DA backlog)

- A project skill with the modelling rules, the repair patterns and these commands.
