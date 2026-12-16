#!/usr/bin/env node
// Try Diaphragm Analysis layouts on a project in the LOCAL database.
//
//   node scripts/da/daTry.mjs <project> <level> --dump              print the item's current layout (edit it, save as .txt)
//   node scripts/da/daTry.mjs <project> <level> a.txt [b.txt …]      run each layout (nothing saved) and compare
//   node scripts/da/daTry.mjs <project> <level> a.txt --write        save that layout to the local item (app's save,
//                                                                    revision kept), then run recalcProject for the chain
//
// <level> = the DA item's level name (e.g. Roof, "2nd Floor") or the start of its id. Layout format: scripts/da/lib/layout.mjs.
// Other items are not recalculated here — a layout run uses them as they are (run recalcProject for the whole chain).
import fs from 'node:fs';
import { getModule } from '../../src/modules/registry.js';
import { currentOutputs } from '../../src/results.js';
import { loadProject, saveItems, localUser } from './lib/localDb.mjs';
import { parseLayout, dumpLayout, applyLayout, idMaker, LayoutError } from './lib/layout.mjs';
import { summarizeDa, findDa, swdOf, levelName, saveLabel } from './lib/project.mjs';

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const [project, level, ...files] = args.filter(a => !a.startsWith('--'));
if (!project || !level || (!files.length && !flags.has('--dump'))) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  process.exit(1);
}
try {
  const items = loadProject(project);
  const da = findDa(items, level), swd = swdOf(items, da);
  const mod = getModule('diaphragm_analysis');
  if (flags.has('--dump')) { process.stdout.write(dumpLayout(da.inputs, swd && swd.inputs, `${project} — ${levelName(da)}`)); process.exit(0); }
  if (flags.has('--write') && files.length !== 1) throw new Error('--write takes exactly one layout file');
  const mk = idMaker();
  const results = [];
  for (const f of files) {
    const parsed = parseLayout(fs.readFileSync(f, 'utf8'), da.inputs, swd && swd.inputs);
    const inputs = applyLayout(da.inputs, parsed, mk);
    const it = { ...da, inputs };
    const o = currentOutputs(mod, it, items.map(x => x.id === da.id ? it : x));
    const closes = !!o && (o.checks || []).filter(c => c.code === 'closure').every(c => c.ok) && !(o.errors || []).length;
    results.push({ f, it, o, closes, nTd: inputs.tds.length });
    console.log(`\n== ${f} — ${project} ${levelName(da)}: ${parsed.diaphragms.length} diaphragms, ${parsed.tds.length} TDs, ${parsed.openings.length} openings`);
    for (const l of summarizeDa(o)) console.log(l);
  }
  if (results.length > 1) {
    console.log('\n== comparison');
    for (const r of results) console.log(`  ${r.closes ? 'CLOSES' : 'open  '}  ${r.nTd} TDs  ${r.f}`);
  }
  if (flags.has('--write')) {
    const r = results[0];
    if (!r.closes) console.log('\nNote: this layout does not close; saving anyway as asked.');
    r.it.outputs = r.o;
    r.it.calcVersion = mod.calcVersion; r.it.schemaVersion = mod.schemaVersion;
    const user = localUser();
    const upd = saveItems([{ item: r.it, label: saveLabel(r.it) }], user);
    console.log(`\nSaved to the local database as ${user.email}: ${levelName(da)} (${da.id}) at ${upd[da.id].updated_at}.`);
    console.log(`Next: node scripts/da/recalcProject.mjs ${project}   (recalculate the chain, update Shear Wall Design)`);
  }
} catch (e) {
  console.error(e instanceof LayoutError ? 'Layout: ' + e.message : 'Error: ' + e.message);
  process.exit(2);
}
