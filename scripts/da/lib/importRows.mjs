// Exported project rows → rows for the local database under new ids. Pure, so it runs in tests.
import crypto from 'node:crypto';

// exp = { project, items }; every source item id is replaced by a new one everywhere in the rows (refs, the SWD
// planLink.sourceId, the project-order list, …). Rows keep their definition and results exactly; owner = userId.
export function remapExport(exp, { userId, projectNumber = null, makeId = () => crypto.randomUUID() } = {}) {
  if (!exp || !exp.project || !Array.isArray(exp.items)) throw new Error('Expected { project, items } — an export of one project.');
  const number = projectNumber || exp.project.project_number;
  const idMap = new Map(exp.items.map(r => [r.id, makeId()]));
  let text = JSON.stringify(exp.items);
  for (const [o, n] of idMap) text = text.split(o).join(n);
  const rows = JSON.parse(text).map(r => ({ ...r, project_number: number, entered_by: userId }));
  const project = { ...exp.project, project_number: number, display_number: projectNumber ? number : (exp.project.display_number || number), created_by: userId };
  return { project, rows, idMap };
}
