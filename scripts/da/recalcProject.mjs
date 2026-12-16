#!/usr/bin/env node
// Recalculate a whole project in the LOCAL database, the way the app's buttons would, and show what changes.
//
//   node scripts/da/recalcProject.mjs <project>            recalculate + "Update from linked items" until nothing
//                                                         changes; print the report (nothing saved)
//   node scripts/da/recalcProject.mjs <project> --write    … and save every item that changed (app's save, revision
//                                                         kept; refused if an item changed since it was read)
//   --update all                                          apply the linked-value updates of EVERY item, not only
//                                                         Shear Wall Design (default: SWD only; the others are listed)
//
// Report: the link updates of each pass (e.g. Shear Wall Design line loads from the DA items), each DA item's closure
// and line forces, Shear Wall Design failed checks before → after, and the list of items that would be saved.
import fs from 'node:fs';
import { loadProject, saveItems, localUser } from './lib/localDb.mjs';
import { recalc, settleLinks, saveLabel, canon, summarizeDa, summarizeSwd, levelName, calculable } from './lib/project.mjs';

const args = process.argv.slice(2);
const project = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--update');
if (!project) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  process.exit(1);
}
try {
  const items = loadProject(project);
  const before = new Map(items.map(it => [it.id, { inputs: canon(it.inputs), outputs: canon(it.outputs), o: it.outputs }]));
  const name = it => it.type === 'diaphragm_analysis' ? 'DA ' + levelName(it) : (it.customName || it.label);

  const { passes, settled, pending } = settleLinks(items, { types: args.includes('--update') && args[args.indexOf('--update') + 1] === 'all' ? 'all' : ['shear_wall_design'] });
  console.log(`== ${project}: ${items.filter(calculable).length} calculations recalculated`);
  if (!passes.length) console.log('  no linked values to update');
  for (const p of passes) {
    console.log(`  update pass ${p.pass}:`);
    for (const c of p.changes) console.log(`    ${name(c.item)} — ${c.label}: ${c.from} → ${c.to}`);
  }
  if (!settled) console.log('  WARNING: linked values still changing after the last pass — check the chain');
  if (pending.length) {
    console.log('  pending linked-value updates NOT applied (press Update in that item, or use --update all):');
    for (const c of pending) console.log(`    ${name(c.item)} — ${c.label}: ${c.from} → ${c.to}`);
  }

  for (const it of items.filter(i => i.type === 'diaphragm_analysis' && calculable(i))) {
    console.log(`\n== DA ${levelName(it)} (${it.id.slice(0, 8)})`);
    for (const l of summarizeDa(it.outputs)) console.log(l);
  }
  for (const it of items.filter(i => i.type === 'shear_wall_design' && calculable(i))) {
    console.log(`\n== ${name(it)}`);
    const b = summarizeSwd(before.get(it.id).o), a = summarizeSwd(it.outputs);
    a.forEach((l, i) => console.log(l === b[i] ? l : `${b[i]}   →\n${l}`));
  }

  const changed = items.filter(calculable).filter(it => {
    const b = before.get(it.id);
    return b.inputs !== canon(it.inputs) || b.outputs !== canon(it.outputs);
  });
  console.log(`\n== ${changed.length} item(s) differ from the database${changed.length ? ':' : ''}`);
  for (const it of changed) {
    const b = before.get(it.id);
    console.log(`  ${name(it)} — ${[b.inputs !== canon(it.inputs) ? 'inputs (linked values)' : '', b.outputs !== canon(it.outputs) ? 'results' : ''].filter(Boolean).join(' + ')}`);
  }
  if (args.includes('--write') && changed.length) {
    const user = localUser();
    const upd = saveItems(changed.map(it => ({ item: it, label: saveLabel(it) })), user);
    console.log(`\nSaved ${Object.keys(upd).length} item(s) to the local database as ${user.email}.`);
  } else if (changed.length) console.log('\nNothing saved (add --write to save).');
} catch (e) {
  console.error('Error: ' + e.message);
  process.exit(2);
}
