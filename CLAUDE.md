# Design Item Hub — working rules

Start with README.md, then the module's backlog ("Next session — start here").

## PDF reports
Every calculator prints a PDF through its `pdfSections(inputs, outputs, ctx)` (drawn by `src/pdf.js`).
Rules and checklists: `docs/pdf-report-guide.md`.
- A change that adds, removes or renames an input or result in a module must update that module's PDF in the same
  change, or say in the change why it does not print. Run the guide's "New feature checklist".
- A new module runs the guide's "New module checklist" before it ships.
- Presentation changes to Shear Wall Design never change definitions, results, the form or the screen
  (`npm run swd:freeze -- --check`: only `pdf` parts may differ).
