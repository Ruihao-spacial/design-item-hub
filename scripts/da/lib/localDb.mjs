// Local Supabase database access for the DA tools (scripts/da). LOCAL ONLY — there is no production path here.
// Reads and writes go through `docker exec … psql` on the local database container, so no keys are needed.
// Writes use the app's own save function public.save_item (as the given local user), so the item keeps its revision
// history and its title, exactly as a "Calculate & Save" in the app; each save is refused when the item changed since
// it was read (updated_at guard).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

export const DB_CONTAINER = process.env.DA_DB_CONTAINER || 'supabase_db_engineer-service-calculator';

function psql(sql, { at = true } = {}) {
  const args = ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
  if (at) args.push('-At');
  const r = spawnSync('docker', args, { input: sql, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (r.error) throw new Error('docker / psql not reachable: ' + r.error.message);
  if (r.status !== 0) throw new Error('psql failed: ' + (r.stderr || r.stdout).trim());
  return r.stdout;
}

// A dollar-quoted literal whose tag cannot occur in the text
export function lit(s) {
  const text = String(s);
  let tag;
  do tag = '$da' + crypto.randomBytes(4).toString('hex') + '$'; while (text.includes(tag));
  return tag + text + tag;
}

// DB row → the item shape the app uses (src/db.js mapItemRow), plus the raw updated_at for the save guard
export function toItem(row) {
  return {
    id: row.id, projectNumber: row.project_number, type: row.type, label: row.label, customName: row.custom_name || '',
    inputs: row.inputs || {}, outputs: row.outputs || {}, refs: row.refs || {}, schemaVersion: row.schema_version,
    calcVersion: row.calc_version, archived: row.archived, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function loadProject(projectNumber) {
  const out = psql(`select coalesce(json_agg(t order by t.created_at), '[]') from (select * from public.items where project_number = ${lit(projectNumber)}) t;`);
  const rows = JSON.parse(out.trim() || '[]');
  if (!rows.length) throw new Error(`No items for project ${projectNumber} in the local database.`);
  return rows.map(toItem);
}

export function projectExists(projectNumber) {
  return psql(`select count(*) from public.projects where project_number = ${lit(projectNumber)};`).trim() !== '0';
}

// The local user to save as: DA_USER_EMAIL, else the only active user
export function localUser() {
  const email = process.env.DA_USER_EMAIL;
  const rows = psql(`select u.id || '|' || u.email from auth.users u join public.user_access a on a.user_id = u.id where a.active${email ? ` and u.email = ${lit(email)}` : ''};`).trim().split('\n').filter(Boolean);
  if (rows.length !== 1) throw new Error(rows.length ? 'Several active local users — set DA_USER_EMAIL.' : 'No active local user found.');
  const [id, mail] = rows[0].split('|');
  return { id, email: mail };
}

// Save items through public.save_item as `user`. saves: [{ item, label }] — item.updatedAt is the value read; a save is
// refused (whole transaction rolled back) when the row changed since. Returns { id: { updated_at, label, revisions } }.
export function saveItems(saves, user, { rollback = false } = {}) {
  if (!saves.length) return {};
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated' });
  let sql = 'begin;\n';
  sql += `select set_config('request.jwt.claims', ${lit(claims)}, true), set_config('request.jwt.claim.sub', ${lit(user.id)}, true);\n`;
  for (const { item } of saves) {
    sql += `do $g$ begin if (select updated_at from public.items where id = '${item.id}') is distinct from ${lit(item.updatedAt)}::timestamptz then raise exception 'Item ${item.id} changed since it was read — nothing saved'; end if; end $g$;\n`;
  }
  sql += 'set local role authenticated;\n';
  for (const { item, label } of saves) {
    sql += `select public.save_item('${item.id}', ${lit(label)}, ${item.customName ? lit(item.customName) : 'null'}, ${lit(JSON.stringify(item.inputs))}::jsonb, ${lit(JSON.stringify(item.outputs || {}))}::jsonb, ${lit(JSON.stringify(item.inputs.refs || item.refs || {}))}::jsonb, ${item.schemaVersion ?? 'null'}, ${lit(item.calcVersion || '')});\n`;
  }
  sql += 'reset role;\n';
  sql += `select coalesce(json_object_agg(i.id, json_build_object('updated_at', i.updated_at, 'label', i.label, 'revisions', (select count(*) from public.item_revisions r where r.item_id = i.id))), '{}') from public.items i where i.id in (${saves.map(s => `'${s.item.id}'`).join(', ')});\n`;
  sql += rollback ? 'rollback;\n' : 'commit;\n'; // rollback: a full trial of the save that leaves the database as it was
  const out = psql(sql).trim().split('\n').filter(Boolean);
  return JSON.parse(out[out.length - 1] || '{}');
}

// Insert a whole project (rows already shaped for the items table). Refused when the project number is taken.
export function insertProject(project, rows) {
  if (projectExists(project.project_number)) throw new Error(`Project ${project.project_number} already exists in the local database.`);
  let sql = 'begin;\n';
  sql += `insert into public.projects (project_number, display_number, name, status, notes, created_by) values (${lit(project.project_number)}, ${lit(project.display_number || project.project_number)}, ${lit(project.name || '')}, ${lit(project.status || 'active')}, ${lit(project.notes || '')}, '${project.created_by}');\n`;
  for (const r of rows) {
    sql += `insert into public.items (id, project_number, type, label, custom_name, inputs, outputs, refs, schema_version, calc_version, archived, revisions, entered_by) values ('${r.id}', ${lit(r.project_number)}, ${lit(r.type)}, ${lit(r.label || '')}, ${r.custom_name == null ? 'null' : lit(r.custom_name)}, ${lit(JSON.stringify(r.inputs || {}))}::jsonb, ${lit(JSON.stringify(r.outputs || {}))}::jsonb, ${lit(JSON.stringify(r.refs || {}))}::jsonb, ${r.schema_version ?? 'null'}, ${lit(r.calc_version || '')}, ${r.archived ? 'true' : 'false'}, ${lit(JSON.stringify(r.revisions || []))}::jsonb, '${r.entered_by}');\n`;
  }
  sql += 'commit;\n';
  psql(sql);
}
