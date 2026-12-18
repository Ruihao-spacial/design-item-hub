# Engineer service calculator

Shared structural-engineering calculation tool, organized by project number. Each project holds multiple design-item calculations. Real-time shared data across the team via Supabase, deployed on Railway.

## Production

- **Application**: https://engineer-service-calculator-production.up.railway.app
- **Access**: invite-only Supabase email/password authentication
- **Runtime**: Railway with Railpack; Supabase provides Postgres, Auth, Realtime, and Storage
- **Administration**: in-app user creation, admin/member roles, deactivation, and an immutable work history

## Stack

- **Frontend**: Vanilla JS + Vite (no framework — keeps each design-item module a self-contained file)
- **Database + Auth**: Supabase (Postgres, Row Level Security, email/password auth, Realtime, Storage)
- **Hosting**: Railway (auto-deploys from this GitHub repo)
- **PDF export**: jsPDF (client-side)

## Modules

| Module | Files | Description |
|--------|-------|-------------|
| Flat Load Calculator | `flatLoadCalculator.js`, `flatLoadMaterials.js` | Dead/live load assembly builder with material library |
| Seismic Mass Takeoff | `seismicMassTakeoff.js` | Per-level seismic weight from Flat Load assemblies |
| Seismic Base Shear | `seismicBaseShear.js`, `seismicBaseShearTables.js` | ASCE 7-22 Cs calculator with seismic system dropdown |
| ELF Diaphragm & Collector | `elfDiaphragmCollector.js` | ASCE 7-22 §12.8/12.10 lateral force distribution. v2 (2026-11-10, user review): every column names its ASCE 7-22 equation / section; F_px,des / F_x (k_D, × 1.25 with the 25 % box); collector per §12.10.2.1 = max(Ω₀·F_x, Ω₀·F_px,des, 1.25·ρ·F_px,min) with F_c / F_px,des and F_c / F_x (k_C); light-frame diaphragm = Ω₀ − 0.5 (not < 2.0); linked to a Seismic Base Shear, the tick follows its "Flexible diaphragm" and that already-reduced Ω₀ is used as is (`omega0Reduced`, 2026-12-15); 25 % (§12.3.3.5) never on Ω₀ forces; new exception for structures braced entirely by wood light-frame shear walls (F_c = 1.25·ρ·F_px,des); result tables: three header rows (symbol on one line · unit · ASCE reference), equal column widths, everything centred, every symbol with its subscript / superscript on screen and in the PDF (rich-text markup `X^{sup}` added to `richText.js` / `pdf.js`); tests `tests/elf.test.mjs` |
| Diaphragm to LRS | `diaphragmToLrs.js`, `diaphragmToLrsCalc.js`, `diaphragmToLrsDiagram.js`, `diaphragmToLrsReport.js`, `diaphragmToLrsVerify.js`, `diaphragmToLrsMigrate.js` | Flexible diaphragms to the lines of resistance (seismic 1.0E): q = F_x / ΣA per level and direction (F_x linked from ELF), each diaphragm a 2-support beam with overhangs, any number of rectangular parts (a / b / d) and point loads (manual, or another diaphragm resting on it), one lever rule per piece (shown with its numbers per row), wall lines per direction, merged lines (e.g. R.4+R.5 as one line of resistance, per level), story shear down the building (Same / Split % / Ends here), Wall Line Shear Summary per level, checks D1–D9, PDF Summary / Detailed; stored data versioned and migrated without loss (`docs/data-durability.md`) |
| Diaphragm Analysis (id `diaphragm_analysis`) | `diaphragmAnalysis.js`, `tdPlanEditor.js`, `tdGeometry.js`, `tdModel.js`, `tdMigrate.js`, `tdTables.js`, `tdBasicShear.js`, `tdMembers.js`, `tdDerive.js`, `tdCalc.js` / `tdFlow.js`, `tdNet.js`, `tdClosure.js`, `tdViews.js`, `tdLimits.js`, `tdBookKeys.js`, `tdGridShare.js`, `tdReport.js` | Irregular wood diaphragms by the visual shear transfer method (EX-IRREG-2E): plan editor (grids, outline, openings, walls shared; diaphragms and transfer diaphragms per load direction; a diaphragm is one or more rectangles on the sheathing — never over an opening or outside the outline — analysed as one beam), loads on the Setup pages (seismic F_x / ΣA from ELF with display factors to F_px / collector level; wind as windward / leeward plf per face), a load case with a TD that has not run is paused; walls linked from Shear Wall Design (SWD takes its line loads back from it). Basic shear, line forces and wall shares, TD engine (skill wood-diaph-transfer, DRAFT) with inputs derived from the plan, net field and member force diagrams on every line with closure checks (Views 1–4), offset wall lines (one wall line name on several grids), collectors handing a concentrated load into the diaphragm spanning across them, and TD reaction splits, all solved by one general closure solver; opening and cut-chord rules chosen by a stiffness study (section M/H default for a chord cut in an opening, zero-shear rule for opening-edge members, warning on opening collectors). Phases 0–7 built + 2026-11-02 rules + 2026-11-03 closure solver and book case Ex 8.4 (9 book examples, 649 / 649 values; gap register G1–G10 in the backlog, study `docs/diaphragm-analysis-opening-study.md`); 2026-11-03 also: TD load lines found from the plan, offset lines and several SWD lines per grid for linked walls, editor pages / lock grids / pick corners; 2026-11-03 user test (project 26999): any number of TD load lines (superposed engine runs), load-line and offset-line rules, solver equilibrium with a FAILED gate, input checks (td-v10, `docs/diaphragm-analysis-fix-plan-2026-11-03.md`); 2026-11-04: TD overhangs picked by grid, one per support (both ends allowed), any number of TD loads anywhere from tip to tip (on a support, on an overhang), a case whose member runs do not close FAILS and is held from SWD (td-v11); 2026-11-05/06 (project 26997 / 26996, td-v12, PR #7): grids on N-S / E-W tabs that may stop early, one grid shared by all levels, no line-length check; **walls of the story above** — those that end at the floor are loads into the diaphragm with a distributor along their grid, those that continue add a drag on their line; force levels 1.0E / diaphragm k_D·own + Ω₀·above (×1.25 option) / collector k_C·(own + above); collector from–to per line (grids or diaphragm edges); DA = SWD wall shares verified for the capacity and deflection methods; 2026-11-06 … 11-09 (project 26998, td-v13 … td-v17, PR #8): plan messages grouped and numbered under the plan, Diaphragms / TDs tabs, analysis wall layers, modelling guide "How to draw diaphragms and TDs", a load-line wall inside a TD and walls on a bridged strut counted correctly, offset-line split guards (deflection only with a deflection for every wall; rounds settle), opt-in "each wall into the diaphragm under it" for walls above; 2026-11-10 (td-v18): every load case analysed in both senses (its own run), Analysis tab load combination LRFD / ASD (0.7E, 0.6W) on top of the force level, ρ note, View 4 hides N = 0 stretches, Envelope ±y (unit shear max |v|, members max T / max C); PDF (Phase 8, `tdReport.js`): Summary / Detailed at ASD, three force levels, both-sense envelopes, the Analysis tab's own drawings — guide `docs/diaphragm-analysis.md`, backlog `docs/diaphragm-analysis-backlog.md` |
| Shear Wall Design | `shearWallDesign.js`, `shearWallCalc.js`, `shearWallLoadPath.js`, `shearWallElevation.js`, `shearWallTypes.js`, `shearWallNailing.js`, `shearWallHardware.js`, `shearWallHardwareTab.js`, `shearWallOpenings.js`, `shearWallFtao.js`, `shearWallFtaoAdapter.js`, `shearWallDeflection.js`, `shearWallCombos.js`, `shearWallGravity.js`, `shearWallWswh.js`, `shearWallWswhData.js`, `shearWallChecks.js`, `shearWallCalcSheet.js`, `shearWallFrame.js` (steel moment frame), `shearWallPlanLink.js` (grid link with Diaphragm Analysis; walls that end at a floor are in `shearWallCalc.js` — both only for items linked to DA) | Multi-story shear wall analysis: nailing/hardware auto-select (HDUE minimum post), vertical load path through wall ends, posts at any story and transfer beams with user-defined supports (gravity on top carried down; support posts sized for max(ASD, Ω₀ ASD)), segmented walls (solid, full height — no openings) and FTAO walls with openings (APA T555), Simpson Strong-Wall WSWH (wood) and SSWH (steel; concrete, garage portal, wood floor, two-story stacked — `shearWallSswhData.js` generated by `npm run sswh:build`) panels (concrete / raised floor / two-story stacked, Table 06 SWH-AB anchors; stacked base M = V₁·h₁ + V₂·(h₂ + d) against the published first-story table; no tension check at the 2nd story — TSS kit), gravity loads D / L / Lr (point, full-line or partial uniform; plf or psf × trib; Flat Load link), wood species DF-L / SP / SPF / HF with a dimension-lumber grade (NDS 4A / 4B) and a posts & timbers grade (4D) — every post is designed as a column, F_c′ × A, with no sill bearing check (calc v25; sill crushing stays in the deflection Δ_c) — the species picks the DF/SP or SPF/HF hardware and nailing tables (generated from the reference .md files, shown with their sources on the Hardware tab), double holdowns / straps "(2)HDUE…" / "(2)MSTC…" (two of the same model: caps × 2, Δa = δ_LRFD × T / (2·T_LRFD); auto-picked only past the largest single, by strength or drift sizing; any double as an override), holdown / strap Δa = δ @ LRFD cap used directly (warning sign when T > LRFD cap), floor plate depth per story (Setup; the floor at the top of the story, plus a Ground row = 1st FF to TOC) added to the overturning height — hardware, chords and forces carried down use FTF + the depth below, h/b and deflection use FTF (calc v26), every ASCE 7-22 ASD / LRFD / Ω₀ combination (ASD designs; LRFD and Ω₀ reported), SDPWS 2021 deflection and story drift (auto nailing raised for drift, bypass per project / line), built-in equilibrium checks G1–G12, deflection distribution by equal δ (zero-share wall: holdown check + under-load warning, "Engineer reviewed — OK" per warning), wind drift vs h/n (report only), load cases + numbered combinations LC# (referred to by LC# everywhere), line results tabs Walls · Distribution · Posts & Beams · Drift · Forces · Checks (Summary / Detailed calc sheet per wall — one content list `wallSheetBlocks` drawn on screen and printed in the PDF), interactive SVG elevation (text size A− / A+ per browser, screen only; one shared drawing `drawElevationScene` for the tool and the PDF; Wall HW row under each wall; "(both)" / L: R: on narrow walls), PDF organised per wall line (Summary / Detailed; landscape elevations at a standard scale, end forces + hardware); **perpendicular beams** (beam into / out of the page, `line.crossBeams`: wall ends, post bases and beam Point supports land on it, loads reported incl. Ω₀, beam design deferred) and **steel moment frames** (wall type `smf`, SMF / IMF / OMF, design deferred: takes the whole story shear of its line, column forces ± V·h/L, any story; DA places it like a wall) — 2026-12-16, guide `docs/swd-moment-frame-cross-beam.md` |

**Cross-module data flow:** Diaphragm Analysis ⇄ Shear Wall Design (walls → DA; DA line forces → SWD line loads, one DA item per level). The link is set once, in SWD (Loading → "Line loads from Diaphragm Analysis"): the ticked DA item takes its walls from that SWD item (`src/linkResolve.js`, ref option `reverse`; a link stored in DA only still works). SWD shows a red panel / project-list badge / PDF first section when its DA loads are not current (DA held, DA does not pass → fix it there, loads not updated; `shearWallDaStatus.js`), and a note when a wall change affects lines that share load through a DA offset line. Flat Load Calculator → Seismic Mass Takeoff (per-assembly DL) → ELF (W, per-level). ELF → Diaphragm to LRS (F_x per level). Seismic Base Shear → ELF (Cs, SDS, Ie, Ω0, k auto-fill via ref). Seismic Base Shear → Shear Wall Design (Sds, Cd, Ie, Risk Category for drift; Ω₀; SDC for WSWH anchors). Flat Load Calculator → Shear Wall Design (assembly psf × trib for uniform gravity rows).

## Project structure

```
src/
  main.js                  — entry point
  app.js                   — router / app shell / auth state
  auth.js                  — Supabase auth wrappers
  admin.js                 — admin-only Edge Function client
  db.js                    — all Supabase database queries
  clone.js                 — Clone Project / Duplicate: item rows to insert, links remapped to the copies (pure, tested)
  pdf.js                   — PDF calc-sheet generation (frame, headings, tables, drawings, Spacial brand option)
  pdfFormat.js             — shared PDF number formats (kip / psf / plf / coefficients), status words, governing mark
  supabaseClient.js        — Supabase client init
  styles.css               — design tokens + all component styles
  utils.js                 — DOM helper (el), formatting, toasts
  modules/
    registry.js            — DESIGN_ITEM_MODULES array — register new modules here
    flatLoadCalculator.js  — dead/live load assembly builder
    flatLoadMaterials.js   — material library data for flat load calc
    seismicMassTakeoff.js  — per-level seismic weight takeoff
    seismicBaseShear.js    — ASCE 7-22 Cs calculator
    seismicBaseShearTables.js — Fa/Fv/TL lookup tables
    elfDiaphragmCollector.js  — ELF lateral force distribution
    diaphragmToLrs.js      — Diaphragm to LRS module UI (setup, direction tabs, level sub-tabs, diaphragm table + editor, summary, checks)
    diaphragmToLrsCalc.js  — its engine: parts cut at the supports, lever rule, diaphragm chain, line forces, story shear, checks D1–D9
    diaphragmToLrsDiagram.js — beam diagram of one diaphragm (tool and PDF)
    diaphragmToLrsReport.js — its PDF sections (Summary / Detailed)
    diaphragmToLrsVerify.js — its verification cases: resolver, comparison, Verification tab
    diaphragmToLrsMigrate.js — its stored data: schema stamp, migration steps, normalisation, no-loss helpers
    shearWallDesign.js     — shear wall module UI + PDF
    shearWallCalc.js       — shear wall calc engine (distribution, T/C per combo, CALC_VERSION)
    shearWallLoadPath.js   — vertical load path: wall ends, posts, transfer beams, audit
    shearWallElevation.js  — elevation: one shared scene (drawElevationScene) drawn by the interactive tool and the PDF
    shearWallTypes.js      — data model constructors + helpers
    shearWallNailing.js    — SDPWS 4.3A nailing table + auto-select
    shearWallHardware.js   — holdown/strap/FTAO strap catalogs + post design, species groups, table sources
    shearWallHardwareTab.js — Hardware tab: every design table with its source, DF/SP | SPF/HF toggle, ƒ calculated columns
    shearWallHardwareData.js — GENERATED by scripts/buildHardwareData.mjs from the Shared Drive hardware .md tables (HDUE, MSTC, nailing, FTAO straps, wood grades + sources)
    shearWallOpenings.js   — FTAO wall openings: geometry checks and piers (segmented walls have no openings)
    shearWallFtao.js       — FTAO engine (vendored from the ftao-shear-wall skill, APA T555)
    shearWallFtaoAdapter.js — builds FTAO engine input from a wall and runs it
    shearWallDeflection.js — SDPWS Eq. 4.3-1 deflection, ASCE 7 drift limits
    shearWallCombos.js     — ASCE 7-22 load combinations (factors on D / L / Lr / E / W; design vs reported groups)
    shearWallGravity.js    — gravity load rows (point / full / partial, psf × trib), statics to wall ends, loads to beams / posts
    shearWallWswh.js       — Simpson Strong-Wall WSWH lookup, stacked base check, Table 06 anchors
    shearWallWswhData.js   — WSWH tables, GENERATED by scripts/buildWswhData.mjs from the Shared Drive WSWH md tables
    shearWallChecks.js     — built-in equilibrium checks G1–G12 (story shear, gravity, statics, transfer, global, superposition)
    shearWallCalcSheet.js  — row builders of the per-wall calc sheet (definition, capacity, overturning per corner, load-case end forces, superposition, M_R / beam lever tables, deflection substitution, from-above references)
    shearWallVerify.js     — verification cases: resolve expected values in the results, compare, check status (runner, catalog, Verification tab)
  richText.js              — subscript markup X_{ab} (and X_ab in headers): DOM <sub> for the app, runs for the PDF
  views/
    login.js
    projectPicker.js
    projectDetail.js
    itemForm.js
    userManagement.js
    activityLog.js
scripts/
  upgradeShearWallItems.mjs — bulk-upgrade saved shear wall items (dry run by default)
  upgradeDlrsItems.mjs      — bulk-upgrade saved Diaphragm to LRS items (dry run; no-loss + results report)
  lib/shearWallLoadCheck.mjs — "does this saved item open?" check shared with the tests
  buildWswhData.mjs         — regenerate shearWallWswhData.js: node scripts/buildWswhData.mjs "<WSWH reference folder>"
  buildHardwareData.mjs     — regenerate shearWallHardwareData.js from the hardware reference .md files: npm run hardware:build (npm run hardware:check compares)
  casesDoc.mjs              — generate docs/shear-wall-test-cases.md (the verification case catalog)
  seedCases.mjs             — put the verification cases into the local project SW-VERIFY (dry run by default)
  dlrsCasesDoc.mjs          — generate docs/diaphragm-to-lrs-test-cases.md (Diaphragm to LRS case catalog)
  dlrsSeedCases.mjs         — put the Diaphragm to LRS cases into the local project DLRS-VERIFY (dry run by default)
tests/
  clone.test.mjs           — Clone Project / Duplicate: links remapped, definitions copied without loss, same results and link checks
  shearWall.test.mjs       — shear wall calc + regression + legacy-definition checks (npm test)
  shearWallPhase4.test.mjs — openings (segmented / FTAO), deflection & drift, LRFD, schema v6
  shearWallRound2.test.mjs — HDUE minimum post, Ω₀ combos, dead load by statics, WSWH, schema v7
  shearWallLiveLoad.test.mjs — D / L / Lr loads, ASCE 7-22 combos, beam / post gravity, Flat Load link, Distribution tab, reports, schema v8
  shearWallChecks.test.mjs — G1–G12 on every fixture; tampered results prove each check fires
  shearWallDrift.test.mjs  — drift sizing, sheathing governed by, drift bypass, schema v9
  shearWallCalcSheet.test.mjs — calc sheet tabs and sections; C3 / C4 / C5 agree with the tool on every fixture; S0–S7 breakdowns
  shearWallCases.test.mjs  — METHOD verification cases (design pinned): checks, hand-calc values, method agreement, render, goldens, guard (no selection outcomes)
  shearWallRules.test.mjs  — design SELECTION rules R1–R6, R8 and R9 as properties on every model (lightest nailing / HD / strap, posts ≥ minimum, overrides kept, support posts, WSWH anchors, equal-δ deflection distribution, engineer review of distribution warnings)
  diaphragmToLrs.test.mjs  — Diaphragm to LRS engine: lever rule vs every closed form (Cases 1, 4, 8, 24, 25, 26, A–M), random equilibrium, chain, loops, story shear
  diaphragmToLrsCases.test.mjs — its verification cases D01–D08 (D01 = the team spreadsheet) and beam checks B01–B19: values + checks, form / tabs / PDF render, goldens
  diaphragmToLrsBeamCheck.test.mjs — B01–B19 straight through solveBeam vs the hand calc (docs/diaphragm-to-lrs-beam-check.md)
  diaphragmToLrsMigrate.test.mjs — frozen old-schema fixtures (tests/fixtures/legacy-dlrs/): no value lost, same results, open / save / print; merged lines, D9
  dlrs-cases/              — Dxx-*.json cases; src/ hand-calc sources (closed forms), build / check; golden/
  shearWallReport.test.mjs — UI / report: subscripts, LC numbering, linked gravity (lateral DL, greyed out), tab order, schedules, Forces tab, PDF per wall line, wind drift limit, elevation scale / parts / notes, FTAO strap on the hardware elevation only; tool and PDF draw the same elevation (same labels at the same places); "(both)" / L: R:; 4 px label gap; PDF calc sheet = tool calc sheet
  shearWallStacked.test.mjs — stacked Strong-Wall base moment (C-L-SW26 p. 29), Table 07 M_allow, one floor depth, warnings
  shearWallSswh.test.mjs   — SSWH data, p. 29 example, concrete / portal / wood floor / stacked, factors, UI render
  shearWallFloorDepth.test.mjs — floor plate depth: reference T1–T6 (aligned and offset stacks, ground depth) with ΣFx / ΣFy / ΣM, strap table by depth, blank depth = unchanged
  shearWallWood.test.mjs   — hardware data = the reference .md files, species (DF/SP vs SPF/HF tables), NDS 4A / 4B / 4D posts, sill F_c⊥ from 4A / 4B, HDUE by wall width, δ @ LRFD cap used directly + warning, schema 13
  cases/                   — Vxx-*.json method cases (built); src/ hand-calc sources with pins, lib.mjs code tables, build / check; golden/
  rules/models/            — rule models (former selection cases V05, V06, V07, V16)
test/
  ftao.test.js             — FTAO engine regression vs APA T555 examples (node --test)
  fixtures/                — sample definitions, regression baseline, legacy/ saved definitions by schema
docs/
  shear-wall-backlog.md    — deferred shear wall items and gaps
  diaphragm-to-lrs.md      — Diaphragm to LRS calculator guide (method, use, data, files)
  diaphragm-to-lrs-backlog.md — Diaphragm to LRS decisions, review notes and open items
  diaphragm-to-lrs-test-cases.md — its verification catalog (generated)
supabase/
  config.toml              — Supabase CLI local dev config
  schema.sql               — full database schema, run once on a new Supabase project
  migrations/              — incremental schema changes
  functions/manage-users/  — server-side Supabase Auth administration
```

## First-time setup

### 1. Create a Supabase project

1. Go to [supabase.com](https://supabase.com), create a new project (free tier is enough to start).
2. Link the project with the Supabase CLI and run `supabase db push`. The migrations create the application tables, role-based Row Level Security, immutable audit history, realtime publication, and a private `calc-sheets` storage bucket.
3. In **Authentication → Providers**, confirm Email is enabled.
4. In **Authentication → Settings**, turn **off** "Enable email signups" (self-signup) — this is an invite-only team tool. Team members are added via invite (see below).
5. Copy your project's **URL** and **anon public key** from **Settings → API**.

### 2. Configure environment variables

```bash
cp .env.example .env
```

Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from step 1.

### 3. Install and run locally

```bash
npm install
npm run dev
```

### 4. Deploy user administration

```bash
supabase functions deploy manage-users
```

The function verifies the signed-in caller is an active administrator before using Supabase Auth's server-only administration API. Never place a service-role key in Vite environment variables.

### 5. Add team members

Public signup is disabled, so accounts are created by an admin:

- Sign in as an administrator and open **Users**.
- Create the account with a name, email, temporary password, and admin/member role.
- New accounts receive a profile and access record automatically. Administrators can deactivate access without deleting work attribution.

### 6. Deploy

- Push this repo to GitHub.
- Connect the repo to Railway (railway.app → New Project → Deploy from GitHub repo).
- In Railway's project settings, add the same environment variables as `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- Railway builds with Railpack via `npm run build` and serves the static output via `npm run start` (see `railway.json`).
- Every push to the connected branch auto-deploys.

## Adding a new design item module

1. Create `src/modules/yourModule.js` exporting an object with this shape (see `flatLoadCalculator.js` for a full example):

```js
export const yourModule = {
  id: 'your_module_id',
  label: 'Human-Readable Name',
  schemaVersion: 1,
  calcVersion: 'v1',
  refs: [],                          // cross-item references, if any
  fields: [],
  outputFields: [],
  migrate(item) { return item; },
  summaryLabel(inputs, outputs) { ... },
  calc(inputs, resolvedRefs) { ... },
  renderForm(container, existingInputs, onSave, projectItems, onInputChange) { ... },
  renderOutputs(container, outputs) { ... },
  pdfSections(inputs, outputs) { ... },
};
```

2. Register it in `src/modules/registry.js`:

```js
import { yourModule } from './yourModule.js';
export const DESIGN_ITEM_MODULES = [..., yourModule];
```

That's it — no changes needed to the app shell, project views, or PDF infrastructure.

## Cross-item references

A module can declare `refs` — what it can pull from other items in the same project (e.g. Seismic Mass Takeoff pulls per-assembly dead loads from a Flat Load Calculator item, and ELF pulls seismic weight from Mass Takeoff). The `extract(outputs)` function on each ref maps the source item's `outputs` into whatever shape the consuming module's `calc()` expects as `resolvedRefs`.

## Cloning

- **Clone Project** (project page, any active member): new project number + name; every calculation is copied, archived ones stay archived. Links between calculations (`inputs.refs`, copied in the `refs` column) point to the copies; a link to a deleted item is cleared. The definition, saved results and version stamps are copied as stored; `revisions` starts empty and the person cloning becomes `entered_by`. The new project's notes say where it came from. If the calculations cannot be inserted, the new project is deleted again.
- **Duplicate** (each calculation row): a copy in the same project named "<name> (copy)", with the same links. It copies the last saved version.
- Tests: `tests/clone.test.mjs`. Duplicating a calculation into another project (links re-picked there) is not built yet.

## Data model

The ordered files in `supabase/migrations/` are the authoritative schema. Summary:

- `projects` — one row per project number. `status` is `active` / `complete` / `archived`.
- `items` — one row per saved calculation. `type` matches a module id. `inputs`/`outputs` are `jsonb` — free-form, owned entirely by the module. `custom_name` for user-defined labels. `revisions` is a bounded array (last ~10 snapshots) for basic edit history.
- `user_access` — active status plus `admin` / `member` authorization, separate from editable profile data.
- `audit_log` — append-only database-authored history for project, calculation, profile, and access changes.
- Row Level Security: active members share engineering work; only active administrators can manage users and read the global audit log.

## Tests and upgrades

- `npm test` — shear wall calc checks, aligned-stacking regression, and every saved definition in `tests/fixtures/legacy/` must open (form tabs, results, PDF sections, elevations) under a stand-in DOM (`linkedom`, dev-only).
- Shear wall verification has three layers: (1) method cases pin their design as overrides and check loads, T/C, combos, stacking and deflection against a hand calc (the reviewed catalog); (2) selection rules R1–R8 are property tests (`tests/shearWallRules.test.mjs`, drift sizing in `tests/shearWallDrift.test.mjs`) that any valid design passes; (3) goldens are a change detector. A change to the selection logic never needs a hand-calc rewrite.
- Shear wall verification cases: `npm run cases:build [Vxx …]` (sources → JSON), `npm run cases:check [Vxx]` (every value vs the engine), `npm run cases:diff` (changed golden fields), `npm run cases:accept` (refresh goldens after review), `npm run cases:doc` (catalog `docs/shear-wall-test-cases.md`), `SB_EMAIL=… SB_PASSWORD=… npm run seed:cases [-- --apply]` (local project SW-VERIFY, one item per case with a Verification tab).
- Diaphragm to LRS cases: `npm run dlrs:cases:build`, `dlrs:cases:check`, `dlrs:cases:diff`, `dlrs:cases:accept`, `dlrs:cases:doc`, `SB_EMAIL=… SB_PASSWORD=… npm run dlrs:seed [-- --apply]` (local project DLRS-VERIFY).
- **Diaphragm Analysis user cases:** `tests/daCase26996.test.mjs` (DA = SWD wall by wall), `tests/daCase26998.test.mjs` (Roof + 2nd Floor close, td-v13 … td-v17), `tests/daDeflectionGroup.test.mjs` (offset line + deflection method), `tests/daSenses.test.mjs` (both senses, load combinations, ρ note, N = 0 stretches), `tests/daUi.test.mjs` (plan messages, Diaphragms / TDs tabs, analysis wall layers, collector tick); fixtures `tests/fixtures/da-user/`.
- **Round 2026-12 (PR #11):** `tests/daSwdLinkOnce.test.mjs` (link once from SWD), `tests/swdDaStatus.test.mjs` (DA loads not current), `tests/swdPin.test.mjs` (pin & lock, design and line locks), `tests/swdRound1210.test.mjs` (save without walls, wall DL from Flat Load, line from a DA grid, §4 shared-line note), `tests/daRound1210.test.mjs` (DA "use" button, support triangles, does-not-close sign, TD load fixes V3–V6).
- **Round 2026-12-14** (`tests/round1214.test.mjs`): DA load from an adjacent diaphragm (kips as a line load on a grid between two grids, `tdAdjacentLoads.js`), SWD wall height per line and story (`line.wallHeights`, `lineLevels` — the line is calculated with its own story heights; the box shows the story height by default, ✎ + warning when changed), transfer beam note "beam design deferred" (elevation legend, tables), Ω₀ mark on support posts sized by Ω₀ ASD (elevation + legend), T/C preview view kept across lines, calculation order on the project page (`src/itemOrder.js`: a hidden order row per project, no database change), project print (Print Project… → tick list → one PDF with a cover and contents, `buildPdf` / `exportProjectPdf` in `src/pdf.js`).
- **Round 2026-12-16 (PR #14):** `tests/swdCrossBeam.test.mjs` (perpendicular beam), `tests/swdMomentFrame.test.mjs` (moment frame, design deferred), `tests/daMomentFrame.test.mjs` (DA with a frame: own line, offset group, plan / PDF). Guide + browser checklist `docs/swd-moment-frame-cross-beam.md`.
- **Fixes 2026-12-15 (PR #12):** grid-exact snapped edges (`tests/diaphragmAnalysisPlan.test.mjs`, prod 26031 case), ELF ↔ Base Shear flexible-diaphragm link (`tests/elf.test.mjs`). Input widths: `styles.css` gives every number box room for -10.11 / 7.654 — new inline widths need not cover that.
- **SWD freeze** (2026-11-05): `tests/swdFreeze.test.mjs` (in `npm test`) fingerprints every SWD item kept in the repo — definition, results, form, results page, PDF sections, every elevation (interactive, with results, PDF forces / hardware) — against `tests/swd-freeze/baseline.json`; any difference fails. `npm run swd:freeze -- --write` rewrites the baseline (only after an accepted change). Local DB items (read only): `npm run swd:freeze -- --db --write <file>` before a change, `--db --check <file>` after; keep the file outside the repo (`supabase/backups/`, git-ignored). Library `scripts/lib/swdFreeze.mjs`.
- `SB_EMAIL=… SB_PASSWORD=… npm run upgrade:shearwall` — dry run over every saved Shear Wall Design item in the database from `.env`; add `-- --apply` to write the upgraded definition and regenerated results (previous version goes into `revisions`).

**Shear Wall Design stores the definition as the source of truth.** `items.inputs` (levels, lines, walls, beams, posts, loads) is authoritative; `items.outputs` is only a snapshot. The module sets `regenerateResults: true`, so `itemForm.js` recalculates results from the migrated definition on open and after save — old projects always show the current rules and visuals. When changing the definition shape: add a step to `DEFINITION_MIGRATIONS` in `shearWallDesign.js`, bump `schemaVersion`, and add a fixture of the previous version to `tests/fixtures/legacy/`. Bump `CALC_VERSION` in `shearWallCalc.js` on calc changes.

## DA tools (2026-12-16, PR #13)
Command-line tools for Diaphragm Analysis layouts on the **local** database (`scripts/da/`, guide `docs/da-tools.md`):
`daTry` (layout as text by grid name: dump / try / save), `recalcProject` (recalculate a project + SWD "Update from
linked items" until settled), `importProject` (load a file from the project page's **Export Project (JSON)** button
under new ids), `daDraft` (first-draft layout from the outline and walls — a first attempt the engineer finishes).
The DA engine adds a `closure-why` check: for each open member run, the residual split by source and likely causes
(information only). Tests: `node tests/daTools.test.mjs` (12; not in `npm test`).

**Auto draft layout** (2026-12-16, PR #15): the same draft from the DA page, Plan tab (top). Pick ↕ y only / ↔ x only /
Both (the other direction kept); a pop-up asks before replacing; runs in a worker (progress, Cancel, 30 s per direction);
the top 3 layouts per direction as cards, option 1 applied, a click swaps another in; nothing saved until Calculate &
Save; Undo draft. Code `src/modules/daDraft.js` (moved from `scripts/da/lib/draft.mjs`), `daDraftPanel.js`,
`daDraftWorker.js`; test `tests/daAutoDraft.test.mjs` (in `npm test`). Guide `docs/da-tools.md` §5.

## Names in order (2026-12-15)
Every grid dropdown in Diaphragm Analysis and Shear Wall Design lists grids in natural name order (1, 1.5, 1.7, 2, 10 …
A, A.8, B; `src/naturalSort.js`). SWD Setup → Lateral Loading has one tab per direction with its lines in that order; a
line name typed on a direction tab shows on its tab at once.

## Calculation order (project page)
Each row starts with its number (1, 2, …; the same numbers as Print Project). Drag ⋮⋮ at the right end of a calculation row to move it. No database change: the order is one hidden row per project in
`items` (type `project_order`, `inputs.order` = item ids top first; `src/itemOrder.js`). `listItems` leaves it out of
every list; only a drag (or adding a calculation to a project that has no order yet) writes it, so no calculation's
date or history changes — the activity log shows "Calculation order (project page)" edited. No order row = newest first
(as before); a new calculation goes to the bottom; Clone Project copies the order.

## Stored data rules

Saved projects must survive later UI and logic changes without bugs or lost input. The rules are in
`docs/data-durability.md`:
- P1 inputs only;
- P2 ids;
- P3 version stamp;
- P4 migration steps that keep unknown fields;
- P5 normalise;
- P6 frozen fixtures;
- P7 upgrade script.

Diaphragm to LRS is the reference implementation (`diaphragmToLrsMigrate.js`, `npm run upgrade:dlrs`).

## Known limitations / open items

- **Diaphragm to LRS**: guide `docs/diaphragm-to-lrs.md`, backlog `docs/diaphragm-to-lrs-backlog.md` (start with "Next session — start here").
- **Shear Wall Design backlog**: see `docs/shear-wall-backlog.md` (start with "Next session — start here"; updated 2026-12-17: PR #14 perpendicular beam + moment frame merged 2026-12-16 — user browser checklist still to do).
- **Diaphragm Analysis backlog**: see `docs/diaphragm-analysis-backlog.md` ("Next session — start here", updated 2026-12-15: export review, adjacent load on an offset wall line; TD load fixes V3–V6 merged; rule: fixes in method terms, the member-run closure stays an independent check).
- **PDF export** (`src/pdf.js`, all calculators; rules for every report and new module: `docs/pdf-report-guide.md`): rebuilt at every click from the saved inputs (results recalculated; unsaved edits are not printed); a new result shows only where the module's `pdfSections` prints it. Project print (project page → Print Project…) puts the ticked calculations in one PDF. The Export PDF button sits in a toolbar at the top of every calculator (`itemForm.js`); a module that declares `pdfOptions = { key, label, options }` gets a report dropdown next to it (Shear Wall: Summary / Detailed). Sections may set `heading` (large wall-line title), `landscape`, `pageBreakBefore`; table cells may be `{ t, color }`; text supports `_{…}` subscripts and Greek / arrow / math signs (drawn with the PDF Symbol font).

- **No real-time edit locking**: Postgres writes are last-writer-wins. The audit ledger preserves every committed mutation, while the calculation's convenience revision array remains capped.
- **PDF format** (2026-12-17, PR #18): every report follows `docs/pdf-report-guide.md` (design basis table, method
  with worked numbers, kip + level tags, sources named, headings repeated per page, OK / WARN / NG). Optional
  "Spacial brand" tick at Export PDF / Print Project (Inter in `public/fonts`, logo `public/brand`). Open follow-ups:
  listed at the end of the guide.
