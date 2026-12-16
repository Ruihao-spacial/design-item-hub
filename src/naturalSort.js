// Natural order of names (user 2026-12-15: grid pickers and line lists "sorted in order"): numbers by value inside the
// name — 1, 1.5, 1.7, 2, 10 … A, A.8, B — letters case-blind. Used by every grid dropdown of DA and SWD and the SWD
// Setup line tabs.
export const compareNames = (a, b) => String(a ?? '').trim().localeCompare(String(b ?? '').trim(), undefined, { numeric: true, sensitivity: 'base' });
export const byName = (a, b) => compareNames(a && a.name, b && b.name);
