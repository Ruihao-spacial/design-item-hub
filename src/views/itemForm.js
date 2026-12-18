import { el, clearEl, formatDateTime, showToast } from '../utils.js';
import { saveItem, getItem } from '../db.js';
import { getModule } from '../modules/registry.js';
import { exportItemPdf, brandPref } from '../pdf.js';
import { validateEngineeringInputs } from '../validation.js';
import { currentOutputs, linkChanges, linkProblems, applyLinkUpdates, withResultsCache } from '../results.js';
import { refIdOf } from '../linkResolve.js';

// Refs for saving, read fresh from the database (same rules as refsFromItems: many / from 'inputs' / reverse —
// a reverse ref finds the item that links this one in the project's items, user 2026-12-10)
async function resolveRefs(mod, inputs, selfId, items) {
  const resolvedRefs = {};
  if (mod.refs && mod.refs.length && inputs && inputs.refs) {
    const one = async (ref, id) => {
      const refItem = id ? await getItem(id) : null;
      if (!refItem) return undefined;
      try {
        if (ref.from === 'inputs') {
          const upMod = getModule(refItem.type);
          const m = upMod && upMod.migrate ? upMod.migrate({ ...refItem }) : refItem;
          return ref.extract(m.inputs || {}, m);
        }
        return ref.extract(refItem.outputs || {}, refItem);
      } catch (e) { return undefined; }
    };
    for (const ref of mod.refs) {
      const v = ref.reverse ? refIdOf(ref, Array.isArray(inputs.refs[ref.key]) ? inputs.refs[ref.key][0] : inputs.refs[ref.key], selfId, items) : inputs.refs[ref.key];
      if (ref.many) {
        const list = [];
        for (const id of (Array.isArray(v) ? v : v ? [v] : [])) { const x = await one(ref, id); if (x !== undefined) list.push({ id, ...x }); }
        if (list.length) resolvedRefs[ref.key] = list;
      } else {
        const x = await one(ref, Array.isArray(v) ? v[0] : v);
        if (x !== undefined) resolvedRefs[ref.key] = x;
      }
    }
  }
  return resolvedRefs;
}

// Modules with regenerateResults treat the stored definition (inputs) as the source of truth:
// results are recalculated with the current calc instead of trusting the stored snapshot.
function withCurrentResults(mod, item, projectItems) {
  if (!mod.regenerateResults || !item) return item;
  return { ...item, outputs: currentOutputs(mod, item, projectItems) };
}

export async function renderItemForm(container, state, { moduleId, itemId, onBack, onSaved, onOpenItem }) {
  clearEl(container);
  const p = state.currentProject;
  if (!p) { onBack(); return; }

  const isNew = !itemId;
  let item = null;
  let mod;

  if (isNew) {
    mod = getModule(moduleId);
    if (!mod) { onBack(); return; }
  } else {
    item = await getItem(itemId);
    // left while the item was loading (e.g. "Projects" clicked): do not draw over the page now shown (2026-12-10)
    if (state.view !== 'item-form' || (state._itemId || null) !== itemId) return;
    if (!item) { onBack(); return; }
    mod = getModule(item.type);
    if (!mod) { onBack(); return; }
    if (mod.migrate) item = mod.migrate(item);
    item = withCurrentResults(mod, item, state.items || []);
  }

  container.classList.toggle('main-content--wide', !!mod.wideLayout);

  const newTitle = mod.noNewPrefix ? mod.label : 'New ' + mod.label;
  let customName = (!isNew && item.customName) ? item.customName : '';

  container.appendChild(el('div', { className: 'breadcrumb' },
    el('a', { href: '#', onClick(e) { e.preventDefault(); onBack(true); } }, 'Projects'),
    el('span', { className: 'sep' }, '/'),
    el('a', { href: '#', onClick(e) { e.preventDefault(); onBack(); } }, p.displayNumber || p.projectNumber),
    el('span', { className: 'sep' }, '/'),
    el('span', null, isNew ? newTitle : (customName || item.label || mod.label)),
  ));

  const nameRow = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' } },
    el('input', { className: 'form-input', style: { maxWidth: '720px', flex: '1 1 320px', fontWeight: '600', fontSize: '1.1rem' }, type: 'text',
      placeholder: mod.label, value: customName,
      onInput(e) { customName = e.target.value; markDirty(); } }),
    el('span', { className: 'badge badge-type' }, mod.label),
  );
  container.appendChild(nameRow);

  // Report toolbar at the top of every calculator (user request 2026-10-01): Export PDF, plus a report dropdown when
  // the module declares mod.pdfOptions = { key, label, options: [[value, label]] }. The dropdown writes inputs[key]
  // through the form hook (saved with the next Calculate & Save) and applies to this export straight away.
  const formHooks = {};
  let pdfChoice = null;
  const pdfToolbar = el('div', { className: 'pdf-toolbar', style: { display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'flex-end', marginBottom: '0.75rem', flexWrap: 'wrap' } });
  if (mod.pdfOptions) {
    const o = mod.pdfOptions;
    pdfChoice = (item && item.inputs && item.inputs[o.key]) || o.options[0][0];
    const sel = el('select', { className: 'form-select', style: { width: 'auto' }, onChange(e) {
      pdfChoice = e.target.value;
      if (formHooks.setInput) formHooks.setInput(o.key, pdfChoice);
    } });
    o.options.forEach(([v, label]) => sel.appendChild(el('option', { value: v, selected: v === pdfChoice }, label)));
    pdfToolbar.appendChild(el('label', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', display: 'flex', alignItems: 'center', gap: '0.35rem' } }, o.label, sel));
  }
  // "Spacial brand" tick (user 2026-12-17): branded page style for this export; remembered in this browser
  const brandBox = el('input', { type: 'checkbox', checked: brandPref.get(), 'data-pdfbrand': '1', onChange(e) { brandPref.set(e.target.checked); } });
  pdfToolbar.appendChild(el('label', { title: 'Print with the Spacial brand style (Inter font, brand colours, company name)',
    style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' } }, brandBox, 'Spacial brand'));
  pdfToolbar.appendChild(el('button', { className: 'btn btn-sm btn-primary', type: 'button', disabled: isNew,
    title: isNew ? 'Save the calculation first' : 'Export this calculation as a PDF', onClick: () => exportPdf() }, 'Export PDF'));
  container.appendChild(pdfToolbar);

  const dirtyBadge = el('span', { className: 'badge badge-stale', hidden: true, style: { fontSize: '0.78rem', transition: 'opacity 0.5s' } }, 'Unsaved changes');
  let savedTimer = null;
  function markDirty() {
    clearTimeout(savedTimer);
    dirtyBadge.hidden = false;
    dirtyBadge.className = 'badge badge-stale';
    dirtyBadge.textContent = 'Unsaved changes';
    dirtyBadge.style.opacity = '1';
  }
  function clearDirty() {
    clearTimeout(savedTimer);
    dirtyBadge.hidden = false;
    dirtyBadge.className = 'badge badge-pass';
    dirtyBadge.textContent = 'Saved';
    dirtyBadge.style.opacity = '1';
    savedTimer = setTimeout(() => { dirtyBadge.style.opacity = '0'; setTimeout(() => { dirtyBadge.hidden = true; }, 500); }, 2500);
  }

  // Linked values that changed in upstream items: list them, offer Update (fills the form, not saved) / Dismiss
  // Linked-load problems of this item as saved (a DA takes seconds): kept until the item is saved / updated again.
  // SWD's design lock breaks on them (user 2026-12-10).
  // One results cache for the form, kept until this item is saved again (a linked DA is calculated once, not once per
  // panel / tab / edit). The other items do not change while the form is open; this one only on save.
  let formResults = { self: undefined, map: null };
  const formPass = fn => {
    const self = (state.items || []).find(x => x.id === state._itemId) || null;
    if (!formResults.map || formResults.self !== self) formResults = { self, map: new Map() };
    return withResultsCache(fn, formResults.map);
  };
  let problemsCache = null;
  formHooks.linkProblems = () => {
    if (isNew || !item) return [];
    if (problemsCache && problemsCache.item === item && problemsCache.items === state.items) return problemsCache.out;
    const out = formPass(() => linkProblems(mod, item, state.items || []));
    problemsCache = { item, items: state.items, out };
    return out;
  };

  // Red panel (user 2026-12-10): linked loads that are not current — held / plan errors upstream / not updated
  const problemNotice = el('div', { className: 'panel', hidden: true, 'data-linkproblems': '1', style: { marginBottom: '0.75rem', borderColor: 'var(--fail)', borderWidth: '2px' } });
  container.appendChild(problemNotice);
  const linkNotice = el('div', { className: 'panel', hidden: true, style: { marginBottom: '0.75rem', borderColor: 'var(--stale)' } });
  container.appendChild(linkNotice);
  function updateFromLinks() {
    item = { ...item, inputs: applyLinkUpdates(mod, item.inputs, state.items || [], item.id) };
    linkNotice.hidden = true;
    renderModuleForm(item.inputs);
    markDirty();
    renderProblemNotice(true);
    showToast('Linked values updated — review, then Calculate & Save.', 'success');
  }
  // afterUpdate: the form holds updated values that are not saved yet — only the DA items that fail still apply.
  // Lists, one row each (user 2026-12-10). A DA that fails is fixed in the DA: its own button opens it; Update only
  // applies loads of DA items that pass.
  function renderProblemNotice(afterUpdate) {
    clearEl(problemNotice);
    let problems = formHooks.linkProblems();
    if (afterUpdate) problems = problems.filter(p => p.kind !== 'notUpdated');
    problemNotice.hidden = !problems.length;
    if (!problems.length) return;
    const body = el('div', { className: 'panel-body', style: { fontSize: '0.85rem' } },
      el('div', { style: { fontWeight: '700', color: 'var(--fail)', marginBottom: '0.35rem' } }, '✖ Line loads from Diaphragm Analysis are not current'));
    const ul = (rows, style) => el('ul', { style: { margin: '0.15rem 0 0.35rem', paddingLeft: '1.4rem', ...(style || {}) } }, ...rows.map(r => el('li', null, r)));
    const LIMIT = 6;
    for (const p of problems) {
      const sec = el('div', { 'data-problem': p.kind, style: { marginTop: '0.5rem' } });
      if (p.kind === 'daFails') {
        sec.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' } },
          el('span', { style: { fontWeight: '600', color: 'var(--fail)' } }, p.source + ' does not pass — fix it there first'),
          onOpenItem ? el('button', { className: 'btn btn-sm btn-primary', type: 'button', onClick() { onOpenItem(p.sourceId); } }, 'Open ' + p.source) : null));
        const shown = p.failures.slice(0, LIMIT);
        sec.appendChild(ul(shown.map(f => '✗ ' + f).concat(p.failures.length > LIMIT ? ['… ' + (p.failures.length - LIMIT) + ' more (its Checks tab)'] : []), { color: 'var(--fail)' }));
        for (const h of p.held) { sec.appendChild(el('div', { style: { marginTop: '0.25rem' } }, h.title)); sec.appendChild(ul(h.rows, { fontFamily: 'var(--font-mono, monospace)', fontSize: '0.8rem' })); }
        if (p.pending.length) sec.appendChild(el('div', { style: { color: 'var(--ink-secondary)', fontSize: '0.8rem' } },
          p.pending.length + ' other line load' + (p.pending.length !== 1 ? 's' : '') + ' changed there; they are updated once it passes.'));
      } else {
        sec.appendChild(el('div', { style: { fontWeight: '600' } }, p.source + ' — line loads changed, not updated here:'));
        sec.appendChild(ul(p.pending, { fontFamily: 'var(--font-mono, monospace)', fontSize: '0.8rem' }));
      }
      body.appendChild(sec);
    }
    if (problems.some(p => p.kind === 'notUpdated')) {
      body.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', marginTop: '0.5rem', flexWrap: 'wrap' } },
        el('button', { className: 'btn btn-sm btn-primary', type: 'button', onClick: updateFromLinks }, 'Update from linked items'),
        el('span', { style: { fontSize: '0.78rem', color: 'var(--ink-secondary)' } }, 'Takes the loads of the Diaphragm Analysis items that pass. An item that does not pass is fixed there first.')));
    }
    problemNotice.appendChild(body);
  }
  function renderLinkNotice() { formPass(renderLinkNotices); }
  function renderLinkNotices() {
    clearEl(linkNotice);
    renderProblemNotice();
    // DA line loads are listed in the red panel above (daLoad)
    const changes = isNew ? [] : linkChanges(mod, item, state.items || []).filter(c => !c.daLoad);
    linkNotice.hidden = !changes.length;
    if (!changes.length) return;
    const fmt = (v) => v == null || v === '' ? '—' : String(v);
    const body = el('div', { className: 'panel-body', style: { fontSize: '0.85rem' } },
      el('div', { style: { fontWeight: '600', marginBottom: '0.35rem' } }, '⚠ Linked values changed upstream'));
    const bySource = new Map();
    changes.forEach(c => { if (!bySource.has(c.source)) bySource.set(c.source, []); bySource.get(c.source).push(c); });
    for (const [source, list] of bySource) {
      body.appendChild(el('div', { style: { color: 'var(--ink-secondary)', marginTop: '0.25rem' } }, source + ':'));
      list.forEach(c => body.appendChild(el('div', { className: 'mono', style: { marginLeft: '1rem', fontSize: '0.8rem' } },
        c.missing ? c.label : c.label + '  ' + fmt(c.from) + ' → ' + fmt(c.to))));
    }
    body.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', marginTop: '0.5rem' } },
      el('button', { className: 'btn btn-sm btn-primary', type: 'button', onClick: updateFromLinks }, 'Update from linked items'),
      el('button', { className: 'btn btn-sm btn-ghost', type: 'button', onClick() { linkNotice.hidden = true; } }, 'Dismiss')));
    linkNotice.appendChild(body);
  }
  renderLinkNotice();

  const formBody = el('div', { className: 'panel-body' });
  container.appendChild(el('div', { className: 'panel' }, formBody));

  const showOutputs = !mod.noOutputSection;
  let outputSection = null;

  function renderOutputsInPlace(outputs) {
    if (!outputSection) return;
    if (!outputs) { outputSection.hidden = true; return; }
    outputSection.hidden = false;
    const body = outputSection.querySelector('.output-body');
    clearEl(body);
    // A results bug must never take the form down with it
    try {
      mod.renderOutputs(body, outputs);
    } catch (e) {
      console.error('Rendering results failed:', e);
      clearEl(body);
      body.appendChild(el('span', { className: 'badge badge-fail' }, 'Results could not be displayed — click Calculate & Save to refresh'));
    }
  }

  async function exportPdf() {
    if (!item) return;
    try {
      const forExport = mod.pdfOptions && pdfChoice ? { ...item, inputs: { ...(item.inputs || {}), [mod.pdfOptions.key]: pdfChoice } } : item;
      await exportItemPdf(p, forExport, mod, { items: state.items || [], brand: brandBox.checked });
    } catch (error) {
      console.error('Failed to export PDF:', error);
      showToast('PDF export failed.', 'error');
    }
  }

  if (showOutputs) {
    outputSection = el('div', { className: 'output-section', hidden: true },
      el('div', { className: 'output-header' },
        el('span', null, 'Results'),
      ),
      el('div', { className: 'output-body' }),
    );
    container.appendChild(outputSection);
    if (!isNew && item.outputs) renderOutputsInPlace(item.outputs);
  }

  const statusRow = el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', justifyContent: 'flex-end', marginTop: '0.5rem' } },
    dirtyBadge,
  );
  container.appendChild(statusRow);

  const projectItems = state.items || [];
  formHooks.itemId = state._itemId || null; // a module can leave its own item out of a list of project items
  // this item's definition as saved (the database copy, not the form) — SWD §4 compares the walls of shared lines with it
  formHooks.savedInputs = () => { const sv = (state.items || []).find(x => x.id === state._itemId); return sv ? (mod.migrate ? mod.migrate({ ...sv }) : sv).inputs || null : null; };
  // Results of another project item as they are now (recalculated from the saved items; user 2026-12-10: SWD reads its
  // linked DA items this way — no "open and save them once"). Kept until this item is saved again: a DA takes seconds,
  // so it is never recalculated per edit.
  const currentCache = new Map();
  formHooks.currentOutputsOf = (other) => {
    const otherMod = other && getModule(other.type);
    if (!otherMod) return other ? other.outputs || null : null;
    const selfSaved = (state.items || []).find(x => x.id === state._itemId) || null;
    const hit = currentCache.get(other.id);
    if (hit && hit.self === selfSaved && hit.other === other) return hit.out;
    const out = formPass(() => currentOutputs(otherMod, other, state.items || [])) || other.outputs || null;
    currentCache.set(other.id, { self: selfSaved, other, out });
    return out;
  };

  function renderModuleForm(formInputs) {
    clearEl(formBody);
    mod.renderForm(formBody, formInputs ? JSON.parse(JSON.stringify(formInputs)) : null, async (inputs) => {
      const validationErrors = validateEngineeringInputs(mod.id, inputs);
      if (validationErrors.length) {
        const visibleErrors = validationErrors.slice(0, 3).join(' ');
        const remainder = validationErrors.length > 3 ? ` (+${validationErrors.length - 3} more)` : '';
        showToast(`Complete the calculation before saving: ${visibleErrors}${remainder}`, 'error');
        return;
      }
      const resolvedRefs = await resolveRefs(mod, inputs, state._itemId || null, state.items || []);
      try {
        const savedId = await saveItem({ itemId: state._itemId, projectNumber: p.projectNumber, module: mod, inputs, resolvedRefs, customName });
        showToast(isNew ? 'Calculation saved.' : 'Calculation updated.', 'success');
        state._itemId = savedId;
        const saved = await getItem(savedId);
        // Keep the in-memory project list current so link checks see the saved values
        if (Array.isArray(state.items)) {
          const i = state.items.findIndex(x => x.id === savedId);
          if (i >= 0) state.items[i] = saved; else state.items.push(saved);
        }
        item = mod.migrate ? mod.migrate(saved) : saved;
        item = withCurrentResults(mod, item, state.items || []);
        renderOutputsInPlace(item.outputs);
        renderLinkNotice();
        clearDirty();
        onSaved(savedId, true);
      } catch (e) {
        showToast('Error saving: ' + (e.message || ''), 'error');
      }
    }, projectItems, () => { markDirty(); }, formHooks);
  }
  renderModuleForm(isNew ? null : item.inputs || {});

  if (!isNew && item.revisions && item.revisions.length > 0) {
    const revList = el('div', { style: { marginTop: '0.5rem', fontSize: '0.82rem' } });
    item.revisions.slice().reverse().forEach((rev) => {
      revList.appendChild(el('div', { style: { padding: '0.4rem 0', borderBottom: '1px solid var(--border-light)', color: 'var(--ink-secondary)' } },
        formatDateTime(rev.updatedAt) + ' by ' + (rev.updatedBy || '—')));
    });
    container.appendChild(el('details', { style: { marginTop: '1rem' } },
      el('summary', { style: { cursor: 'pointer', fontSize: '0.85rem', color: 'var(--ink-secondary)', fontWeight: '500' } }, 'Revision History (' + item.revisions.length + ')'),
      revList,
    ));
  }
}
