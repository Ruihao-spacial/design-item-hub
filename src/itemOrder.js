// Calculation order on the project page (user 2026-12-14, item 5; no database change, user 2026-12-15).
// The order is kept in one hidden row per project in the items table (type ORDER_TYPE, inputs.order = item ids top
// first) — written only when someone drags or adds a calculation, so no other row (its date, its history) changes.
//   - no order row (projects from before): newest first, as before;
//   - with an order row: the ids in its list in that order, then the calculations not in it, oldest first — so a new
//     calculation goes to the bottom. Saving or recalculating an item never moves it.
// Pure, so it runs in tests.

export const ORDER_TYPE = 'project_order';
const time = (it) => new Date(it.createdAt || 0).getTime() || 0;

export function sortItems(items, order) {
  if (!Array.isArray(order)) return [...items].sort((a, b) => time(b) - time(a));
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ra = rank.has(a.id), rb = rank.has(b.id);
    if (ra !== rb) return ra ? -1 : 1;
    return ra ? rank.get(a.id) - rank.get(b.id) : time(a) - time(b);
  });
}

// The ids in their new order when the item `dragId` is dropped before `beforeId` (null = at the end)
export function moveItem(ids, dragId, beforeId) {
  const out = ids.filter(id => id !== dragId);
  const at = beforeId ? out.indexOf(beforeId) : -1;
  if (at < 0) out.push(dragId); else out.splice(at, 0, dragId);
  return out;
}

// The order row of a project (inserted when missing)
export function orderRow(projectNumber, ids) {
  return { project_number: projectNumber, type: ORDER_TYPE, label: 'Calculation order (project page)', custom_name: null,
    inputs: { order: ids }, outputs: {}, refs: {}, schema_version: 1, calc_version: 'order-v1', archived: false, revisions: [] };
}
