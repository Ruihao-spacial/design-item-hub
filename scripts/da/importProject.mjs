#!/usr/bin/env node
// Load an exported project (JSON) into the LOCAL database under new item ids.
//
//   node scripts/da/importProject.mjs <export.json>               same project number (refused if it exists locally)
//   node scripts/da/importProject.mjs <export.json> --as 26032b   under another project number
//
// <export.json> = { project: <projects row>, items: [<items rows>] } (the rows as the database returns them, e.g. read
// in the app's own tab). Every old item id is replaced by its new id EVERYWHERE in the rows — links in inputs.refs, the
// SWD grid link's planLink.sourceId, the project-order row's list — so nothing points back at the source. The items are
// owned by the local user. Then: node scripts/da/recalcProject.mjs <project>
import fs from 'node:fs';
import { localUser, insertProject } from './lib/localDb.mjs';
import { remapExport } from './lib/importRows.mjs';

const args = process.argv.slice(2);
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--as');
const as = args.includes('--as') ? args[args.indexOf('--as') + 1] : null;
if (!file) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  process.exit(1);
}
try {
  const exp = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  const user = localUser();
  const { project, rows, idMap } = remapExport(exp, { userId: user.id, projectNumber: as });
  insertProject(project, rows);
  console.log(`Imported project ${project.project_number} "${project.name}" — ${rows.length} rows, owned by ${user.email}:`);
  for (const r of rows) console.log(`  ${r.id}  ${r.type}  ${r.custom_name || r.label}`);
  console.log(`(${idMap.size} ids replaced; no source id left: ${!rows.some(r => [...idMap.keys()].some(o => JSON.stringify(r).includes(o)))})`);
  console.log(`Next: node scripts/da/recalcProject.mjs ${project.project_number}`);
} catch (e) {
  console.error('Error: ' + e.message);
  process.exit(2);
}
