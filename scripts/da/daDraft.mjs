#!/usr/bin/env node
// First-draft DA layout from the outline, openings and walls (LOCAL database) — a starting point to review.
//
//   node scripts/da/daDraft.mjs <project> <level>                 draft, run, print the best layout and the ranking
//   node scripts/da/daDraft.mjs <project> <level> --out draft.txt  … and write the best layout as a layout file
//   node scripts/da/daDraft.mjs <project> <level> --write          … and save it to the local item (replaces the layout)
//
// Rules and choices: src/modules/daDraft.js. Then refine with daTry and save; run recalcProject for the chain.
import fs from 'node:fs';
import { getModule } from '../../src/modules/registry.js';
import { loadProject, saveItems, localUser } from './lib/localDb.mjs';
import { dumpLayout } from './lib/layout.mjs';
import { draftLayout } from '../../src/modules/daDraft.js';
import { summarizeDa, findDa, swdOf, levelName, saveLabel } from './lib/project.mjs';

const args = process.argv.slice(2);
const opt = k => args.includes(k) ? args[args.indexOf(k) + 1] : null;
const [project, level] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!project || !level) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  process.exit(1);
}
try {
  const items = loadProject(project);
  const da = findDa(items, level), swd = swdOf(items, da);
  const t0 = Date.now();
  const { best, candidates, notes } = draftLayout(da, items);
  for (const dir of ['y', 'x']) {
    const cs = candidates[dir] || [];
    console.log(`\n== load along ${dir}: ${cs.length} candidate layouts tried`);
    cs.slice(0, 5).forEach((c, k) => console.log(`  ${k + 1}. ${c.s.closes ? 'CLOSES' : 'open  '}  errors ${c.s.errors}, open runs ${c.s.open === 99 ? '-' : c.s.open}, ${c.nDg} diaphragms, ${c.nTd} TDs, ${c.nPartner} wall-less support(s), overhang ${Math.round(c.overhang)} sf${c.repairs.length ? ' — ' + c.repairs.join('; ') : ''}${!c.s.closes && c.o ? ' [' + [...(c.o.errors || []).map(e => e.code), ...(c.o.checks || []).filter(q => q.code === 'closure-why').map(q => 'open ' + q.line)].slice(0, 4).join(', ') + ']' : ''}`));
  }
  const text = dumpLayout(best.inputs, swd && swd.inputs, `${project} — ${levelName(da)} — first draft (daDraft, ${new Date().toISOString().slice(0, 10)})`);
  console.log('\n== best layout\n' + text);
  console.log('== result' + (best.review.length ? ` — as it will be once you review the cantilever of ${best.review.join(', ')}` : ''));
  for (const l of summarizeDa(best.oReviewed)) console.log(l);
  if (notes.length) console.log('\n== notes\n' + [...new Set(notes)].map(n => '  ' + n).join('\n'));
  console.log(`\n(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (opt('--out')) { fs.writeFileSync(opt('--out'), text); console.log('written ' + opt('--out')); }
  if (args.includes('--write')) {
    const mod = getModule('diaphragm_analysis');
    const it = { ...da, inputs: best.inputs, outputs: best.o, calcVersion: mod.calcVersion, schemaVersion: mod.schemaVersion };
    const user = localUser();
    saveItems([{ item: it, label: saveLabel(it) }], user);
    console.log(`Saved to the local database as ${user.email}. Next: node scripts/da/recalcProject.mjs ${project}`);
  }
} catch (e) {
  console.error('Error: ' + (e.stack || e.message));
  process.exit(2);
}
