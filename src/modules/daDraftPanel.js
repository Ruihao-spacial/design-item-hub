// Auto draft layout (DA Plan tab → Diaphragms & TDs page, under the page tabs; user 2026-12-16, moved 2026-12-17): draft the diaphragms and TDs of y, x or both from the outline and
// the walls (daDraft.js), show the top 3 layouts of each direction, the first one applied; a click swaps another in.
// Asks before it replaces a direction that has diaphragms or TDs. Nothing is saved until Calculate & Save; Undo draft
// puts the layout back as it was before the draft.
//
// The draft runs in a worker (daDraftWorker.js: it can run the engine hundreds of times); without Worker (tests) it
// runs here. daDraft.js imports the registry, so it is only ever loaded on demand from this module.
import { el } from '../utils.js';

const DIR_LABEL = { y: '↕ y', x: '↔ x' };
const BUDGET_MS = 30000; // per direction: past it the layouts tried so far are ranked (a note says so)
const clone = v => JSON.parse(JSON.stringify(v));

export function newDraftState() {
  return { dirs: 'both', run: null, result: null };
}

// The draft run. payload = { daItem, items, dirs, budgetMs }. Resolves { options, notes } (null if cancelled).
function startDraft(payload, onProgress) {
  let worker = null, cancelled = false;
  const promise = new Promise((resolve, reject) => {
    if (typeof Worker !== 'undefined') {
      worker = new Worker(new URL('./daDraftWorker.js', import.meta.url), { type: 'module' });
      worker.onmessage = e => {
        const m = e.data || {};
        if (m.type === 'progress') onProgress(m.dir, m.n);
        else { worker.terminate(); if (m.type === 'done') resolve({ options: m.options, notes: m.notes }); else reject(new Error(m.message)); }
      };
      worker.onerror = e => { worker.terminate(); reject(new Error(e.message || 'the draft stopped')); };
      worker.postMessage(payload);
    } else {
      setTimeout(() => import('./daDraft.js').then(({ draftLayout }) => {
        if (cancelled) return resolve(null);
        const r = draftLayout(payload.daItem, payload.items, { dirs: payload.dirs, budgetMs: payload.budgetMs, onProgress });
        resolve({ options: r.options, notes: r.notes });
      }).catch(reject), 0);
    }
  });
  return { promise, cancel() { cancelled = true; if (worker) worker.terminate(); } };
}

// ctx = { inputs, state, selfId, projectItems, refresh }
export function renderDraftPanel(ctx) {
  const { inputs, state, refresh } = ctx;
  const box = el('div', { 'data-autodraft': '1', style: { border: '1px solid var(--border)', borderRadius: '6px', padding: '0.5rem 0.7rem', marginBottom: '0.8rem', background: 'var(--surface)' } });
  const dirsOf = k => k === 'both' ? ['y', 'x'] : [k];
  const self = () => ({ id: ctx.selfId || 'draft-self', type: 'diaphragm_analysis', inputs: clone(inputs) });
  const project = me => {
    const its = (ctx.projectItems || []).filter(it => !it.archived).map(it => it.id === me.id ? me : it);
    return its.some(it => it.id === me.id) ? its : [...its, me];
  };

  // put the picked option of each drafted direction in the layout
  async function apply() {
    const r = state.result;
    const { composeDraft } = await import('./daDraft.js');
    const me = self();
    const picks = {};
    for (const d of r.dirs) picks[d] = (r.options[d] || [])[r.pick[d]] || { diaphragms: [], tds: [] };
    const out = composeDraft(me, project(me), picks);
    inputs.diaphragms = out.inputs.diaphragms;
    inputs.tds = out.inputs.tds;
    inputs.aboveCollectors = out.inputs.aboveCollectors;
    r.review = out.review;
    refresh(true);
  }

  function draft() {
    const dirs = dirsOf(state.dirs);
    const nDg = (inputs.diaphragms || []).filter(d => dirs.includes(d.dir)).length, nTd = (inputs.tds || []).filter(t => dirs.includes(t.dir)).length;
    if (nDg + nTd) {
      const what = dirs.map(d => DIR_LABEL[d]).join(' and ');
      const ask = `Replace the current ${what} layout (${nDg} diaphragm${nDg === 1 ? '' : 's'}, ${nTd} TD${nTd === 1 ? '' : 's'}) with a draft?\n\nNothing is saved until Calculate & Save, and Undo draft puts it back.`;
      if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(ask)) return;
    }
    const before = { diaphragms: clone(inputs.diaphragms || []), tds: clone(inputs.tds || []), aboveCollectors: clone(inputs.aboveCollectors || {}) };
    const me = self();
    const progress = { y: 0, x: 0 };
    const job = startDraft({ daItem: me, items: clone(project(me)), dirs, budgetMs: BUDGET_MS }, (d, n) => { progress[d] = n; if (state.run === job) refresh(false); });
    job.progress = progress;
    job.dirs = dirs;
    state.run = job;
    state.result = null;
    refresh(false);
    return job.promise.then(res => {
      if (state.run !== job) return; // cancelled
      state.run = null;
      if (!res) { refresh(false); return; }
      state.result = { dirs, options: res.options, notes: res.notes, pick: { y: 0, x: 0 }, before, review: [] };
      return apply();
    }, err => {
      if (state.run !== job) return;
      state.run = null;
      state.result = { dirs, options: {}, notes: [], pick: {}, before: null, review: [], error: err.message };
      refresh(false);
    });
  }

  const head = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' } },
    el('strong', { style: { fontSize: '0.9rem', marginRight: '0.3rem' } }, 'Auto draft layout'),
    ...[['y', DIR_LABEL.y + ' only'], ['x', DIR_LABEL.x + ' only'], ['both', 'Both']].map(([k, t]) =>
      el('button', { type: 'button', className: 'btn btn-sm' + (state.dirs === k ? ' btn-primary' : ' btn-ghost'), 'data-draftdir': k, disabled: !!state.run,
        onClick() { state.dirs = k; refresh(false); } }, t)),
    el('button', { type: 'button', className: 'btn btn-sm', 'data-draftgo': '1', disabled: !!state.run, style: { marginLeft: '0.3rem' }, onClick() { draft(); } }, 'Draft'),
    el('span', { style: { fontSize: '0.75rem', color: 'var(--ink-tertiary)' } }, 'from the outline and the walls — a starting point to review'));
  box.appendChild(head);

  if (state.run) {
    const p = state.run.progress;
    box.appendChild(el('div', { style: { marginTop: '0.5rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.6rem' } },
      el('span', null, 'Drafting… ' + state.run.dirs.map(d => DIR_LABEL[d] + ': ' + p[d] + ' layouts tried').join(' · ')),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick() { state.run.cancel(); state.run = null; refresh(false); } }, 'Cancel')));
    return box;
  }

  const r = state.result;
  if (!r) return box;
  if (r.error) {
    box.appendChild(el('div', { style: { marginTop: '0.5rem', color: 'var(--fail)', fontSize: '0.85rem' } }, '⚠ The draft stopped: ' + r.error));
    return box;
  }
  for (const d of r.dirs) {
    const opts = r.options[d] || [];
    const row = el('div', { style: { marginTop: '0.5rem' } }, el('div', { style: { fontSize: '0.8rem', fontWeight: 600, marginBottom: '0.25rem' } }, 'Load along ' + DIR_LABEL[d]));
    if (!opts.length) row.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-tertiary)' } }, 'No layout (no wall lines at this level for this direction).'));
    const cards = el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } });
    opts.forEach((o, k) => {
      const on = r.pick[d] === k;
      const lines = [
        o.nDg + ' diaphragm' + (o.nDg === 1 ? '' : 's') + ' · ' + o.nTd + ' TD' + (o.nTd === 1 ? '' : 's'),
        o.overhang > 0 ? 'overhang ' + o.overhang + ' sf' : null,
        o.nPartner ? o.nPartner + ' support' + (o.nPartner === 1 ? '' : 's') + ' without walls' : null,
        o.review ? o.review + ' TD' + (o.review === 1 ? '' : 's') + ' to review (cantilever)' : null,
        ...(o.repairs || []).map(x => x.replace(/ \(closure-why.*\)$/, '')),
        o.why && o.why.length ? o.why.join(', ') : null,
      ].filter(Boolean);
      cards.appendChild(el('button', { type: 'button', 'data-draftopt': d + k, title: on ? 'In the layout now' : 'Use this layout',
        style: { textAlign: 'left', minWidth: '12rem', padding: '0.4rem 0.6rem', borderRadius: '6px', cursor: 'pointer', background: 'var(--bg, #fff)', font: 'inherit',
          border: on ? '2px solid var(--accent)' : '1px solid var(--border)' },
        onClick() { if (r.pick[d] !== k) { r.pick[d] = k; apply(); } } },
        el('div', { style: { fontWeight: 600, fontSize: '0.85rem' } }, 'Option ' + (k + 1) + (on ? ' (in use)' : '') + ' ',
          el('span', { style: { color: o.closes ? 'var(--pass)' : 'var(--fail)' } }, o.closes ? '✓ closes' : '✗ ' + (o.open != null ? o.open + ' run' + (o.open === 1 ? '' : 's') + ' open' : 'does not run'))),
        ...lines.map(t => el('div', { style: { fontSize: '0.75rem', color: 'var(--ink-secondary)' } }, t))));
    });
    row.appendChild(cards);
    box.appendChild(row);
  }
  if (r.review && r.review.length) box.appendChild(el('div', { style: { marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--warn, #b45309)' } },
    'Cantilever review needed (TDs tab → "Reviewed — limits met"): ' + r.review.join(', ') + '. Until then those cases stay paused.'));
  const notes = (r.notes || []).filter(n => !/^cantilever review needed/.test(n));
  if (notes.length) box.appendChild(el('ul', { style: { margin: '0.4rem 0 0 1.1rem', padding: 0, fontSize: '0.75rem', color: 'var(--ink-tertiary)' } }, ...[...new Set(notes)].map(n => el('li', null, n))));
  box.appendChild(el('div', { style: { marginTop: '0.5rem', display: 'flex', gap: '0.4rem', alignItems: 'center' } },
    r.before ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick() {
      inputs.diaphragms = r.before.diaphragms; inputs.tds = r.before.tds; inputs.aboveCollectors = r.before.aboveCollectors;
      state.result = null; refresh(true);
    } }, 'Undo draft') : null,
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick() { state.result = null; refresh(false); } }, 'Close'),
    el('span', { style: { fontSize: '0.75rem', color: 'var(--ink-tertiary)' } }, 'Not saved yet: Calculate & Save keeps it.')));
  return box;
}
