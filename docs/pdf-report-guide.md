# PDF report guide

Rules for every calculation PDF (`pdfSections` in each module, drawn by `src/pdf.js`). A new module follows them
before it ships. The aim: a plan checker can follow every number without the app or a calculator.

## 1. Page frame (pdf.js, same for every module)
- Header: project number and name, calculation name, code basis (e.g. "CBC 2025 / ASCE 7-22"), Sheet i of n.
- Footer: By, Date, Checked, Revision.
- One style for header and footer on every sheet. Modules do not draw their own.

## 2. Order inside a calculation
1. Design basis: one table Parameter | Value | Unit | Ref — inputs, options (as statements) and the values taken
   from other calculations (with their source). First section of every module.
2. Method: each equation with one worked substitution (one row, real numbers), in Summary as well as Detailed.
3. Results tables.
4. Notes: one numbered list (`text` with one note per line) at the end of each block — no loose text between tables.
- A repeated block (wall line, load case, level, direction) starts with `heading`; pdf.js repeats it on every page of
  the block. Titles inside the block never repeat the heading.

## 3. Values
- Every value has a unit and, where a code sets it, a reference. A parameter list uses
  Parameter | Value | Unit | Ref.
- Units go in the column header, not in every cell.
- Headers are short: symbol and unit. Put code references in a row under the header or in the notes.
- Precision: the same value prints the same on every sheet — use `src/pdfFormat.js` (`fmt.*`), never toFixed:
  - forces: kip, 2 decimals, written "kip" (never "k"); the same force in kip in every module. lb only for catalog
    hardware / panel capacities and the loads checked against them.
  - loads: psf and plf, 1 decimal (unit shear v too)
  - lengths: ft, 2 decimals; deflections in, 3 decimals
  - coefficients (S_DS, C_vx …): 3 decimals; C_s and its bounds 4; factors (R, Ω₀, C_d, I_e, ρ, k) 2
- Every force header says its level: 1.0E, 1.0W, ASD, Ω₀ ASD or LRFD (e.g. "F_x (kip, 1.0E)").
- Numbers are right-aligned in table columns.

## 4. Traceability
- A value from another calculation names its source, using the Print Project numbers:
  "W = 223.3 kip (from #2 Seismic Mass Takeoff)".
- Totals say what they add up ("D + L, unfactored"), so they are not read as a load combination.

## 5. Symbols and marks
- Subscripts and superscripts use the markup in `richText.js` (`S_{DS}`, `h_x^{k}`). No plain-text forms
  such as `Omega0` or `hn^x`.
- Only characters `pdf.js` can draw: Helvetica plus its Symbol map (Greek, ≤ ≥ ≈, arrows). Any other
  character prints as garbage (e.g. `◄` printed as `%Ä`). Add a character to the map, or use words.
- Status: the words OK / WARN / NG (coloured), in a Status column — no ✓ ✗ ⚠ or arrows ("← used").
- Governing value: bold plus "(governs)" (`governs()` in pdfFormat.js). Not a special glyph.
- Titles in sentence case ("Roof — wall schedule"), block pattern "Level — thing".
- Options print as design-basis statements with their reason, not as Yes / No toggles.

## 6. Tables
- No empty columns: drop a column that is blank in every row.
- No placeholder names: a blank element name prints as "(unnamed)" and shows a warning in the tool.
- Each result appears in one place. Do not repeat a table in another format.
- Nothing in a heading or table title is repeated in the table: no Level column under "Roof — …", no line name
  inside a line's tables, no "(FTAO)" after the mark when a Type column says it, no unit in cells when the header has it.
- A table has at most about 8 columns; split wider ones (e.g. "sheathing and forces" / "hardware").
- Main tables use `roomy: true`.

## 6a. Drawings
- Landscape page, fitted to the width; title above; legend and caption directly under the drawing.
- Print shows names and the drawing's own values only; values that are in a table are not repeated on the drawing.

## Open follow-ups (2026-12-17, after PR #18)
1. Browser check: Export PDF and Print Project, with and without the Spacial brand tick (fonts / logo load from the
   deployed site; all review prints were made in node).
2. Base Shear: the flexible-diaphragm Ω₀ row cites Table 12.2-1 footnote "b" — engineer to confirm the letter for
   ASCE 7-22.
3. ELF notes: "forces are strength level (1.0E); Ω₀ items are the overstrength effect (§12.4.3)" — engineer to confirm.
4. Base Shear: S_DS, S_D1, T_a print in both the design basis table and the Method — keep them in the Method only.
5. Flat Load: the last page can hold a single note line.
6. Diaphragm Analysis member plan: a few run labels cross a neighbouring member where members are dense.

## New module checklist
- [ ] Sections follow the order in §2
- [ ] Every value has a unit and a reference (§3)
- [ ] Values from other items name their source with `ctx.source(id)` (§4; `pdfSections(inputs, outputs, ctx)`)
- [ ] Only characters pdf.js can draw; governing values marked in words or bold (§5)
- [ ] No empty columns or placeholder text (§6); tables ≤ about 8 columns, `roomy: true` for the main ones
- [ ] Printed plain and with Spacial brand ticked, and looked at

## New feature checklist (every change to an existing module)
A result shows in the PDF only where the module's `pdfSections` prints it. Nothing adds it automatically.
- [ ] Every new input or result: printed in the PDF (Summary, Detailed or both), or the change says why not.
- [ ] Removed or renamed fields: removed or renamed in the PDF too.
- [ ] The PDF still follows §1–§6 (units, refs, sources, no new glyphs).
- [ ] A test asserts the new PDF content (Shear Wall Design: the freeze baseline shows the PDF change; rewrite it only
      when nothing but the `pdf` parts changed).
- [ ] The engineer looks at the printed page before merge (layout sign-off).

## 7. Brand (optional, "Spacial brand" tick at export)
The Export PDF toolbar and the Print Project dialog have a **Spacial brand** tick (remembered per browser). Off = the
plain style. On = the rules below, from the Spacial Brand Hub. Only the page styling changes, never the content.
- Font: Inter only (public/fonts, SIL OFL), three weights: Regular 400 body, Medium 500 labels, SemiBold 600 titles.
  No Bold 700, no italic. Greek and math signs still use the Symbol map (§5).
- Colours: text Super Dark Blue #020212; section titles, heading rules and the header rule Spacial Blue #1705E5;
  supporting text greys (#4F4F4F, #797979). Status colours only for status (OK / NG / warning), never decoration.
- Logo: the blue lockup on white (public/brand/spacial-logo-blue.png), top right of every sheet, 112 pt wide; never
  stretched, recoloured or redrawn. "Sheet i of n" moves to the footer.
- Wording: the company is "Spacial"; sentence case for titles; no em dashes or exclamation marks in frame text. Do not
  write "code-compliant", "approved", "certified" or "stamped": say which checks ran.
- Not applied yet: print body ≥ 9 pt (tables print at 8 pt; raising it adds pages) and sentence case in module section
  titles (module text, not the frame).
