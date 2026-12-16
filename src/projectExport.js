// Export one project as a JSON file (user 2026-12-15, DA tools item 1): the project row and every item row exactly as
// the database returns them — calculations, archived ones, the hidden page-order row — so the file can be loaded into
// another database with scripts/da/importProject.mjs (new ids there; this file is never changed). Read-only: exporting
// writes nothing. Pure, so it runs in tests; the database read is exportProjectRows in db.js.

export const EXPORT_FORMAT = 'design-item-hub-project';
export const EXPORT_VERSION = 1;

export function buildProjectExport(project, items, now = new Date()) {
  if (!project || !project.project_number) throw new Error('No project row to export.');
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    project,
    items: [...(items || [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id))),
  };
}

// e.g. "26032 653 Melville 2026-12-16.json" (characters a file name cannot hold are dropped)
export function exportFileName(project, now = new Date()) {
  const name = [project.display_number || project.project_number, project.name].filter(Boolean).join(' ').replace(/[\\/:*?"<>|]+/g, '').trim();
  return `${name} ${now.toISOString().slice(0, 10)}.json`;
}

// Offer the export as a download in the browser
export function downloadJson(fileName, data) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
