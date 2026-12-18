import { el, clearEl, formatDate, showToast } from '../utils.js';
import { updateProjectStatus, deleteProject, archiveItem, restoreItem, listItems, cloneProject, duplicateItem, setItemOrder, exportProjectRows } from '../db.js';
import { buildProjectExport, exportFileName, downloadJson } from '../projectExport.js';
import { moveItem } from '../itemOrder.js';
import { DESIGN_ITEM_MODULES, getModule } from '../modules/registry.js';
import { exportItemPdf, exportProjectPdf, brandPref } from '../pdf.js';
import { linkChanges, linkProblems, currentOutputs, withResultsCache } from '../results.js';
import { daProblemRows } from '../modules/shearWallDaStatus.js';

export async function renderProjectDetail(container, state, handlers) {
  const { onBack, onOpenItem, onAddItem, onDeleted, onCloned } = handlers;
  clearEl(container);
  const p = state.currentProject;
  if (!p) { onBack(true); return; }

  // onBack(true) = the all-projects page (fixed 2026-12-10: onBack() reopened this project page)
  container.appendChild(el('div', { className: 'breadcrumb' },
    el('a', { href: '#', onClick(e) { e.preventDefault(); onBack(true); } }, 'Projects'),
    el('span', { className: 'sep' }, '/'),
    el('span', { className: 'mono', style: { fontWeight: '600' } }, p.displayNumber || p.projectNumber),
  ));

  const statusSelect = el('select', { className: 'form-select', 'aria-label': 'Project status', style: { width: 'auto', fontSize: '0.8rem', padding: '0.2rem 0.4rem' },
    async onInput(e) {
      const previousStatus = p.status;
      const nextStatus = e.target.value;
      e.target.disabled = true;
      try {
        await updateProjectStatus(p.projectNumber, nextStatus);
        p.status = nextStatus;
        showToast('Status updated.', 'success');
      } catch (error) {
        console.error('Failed to update project status:', error);
        e.target.value = previousStatus;
        showToast('Project status could not be updated.', 'error');
      } finally {
        e.target.disabled = false;
      }
    },
  });
  ['active', 'complete', 'archived'].forEach((s) => {
    const opt = el('option', { value: s }, s.charAt(0).toUpperCase() + s.slice(1));
    if (p.status === s) opt.selected = true;
    statusSelect.appendChild(opt);
  });

  container.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem', flexWrap: 'wrap' } },
    el('h1', null, p.name || 'Untitled'),
    el('span', { className: 'mono', style: { color: 'var(--ink-secondary)', fontSize: '0.95rem' } }, p.displayNumber || p.projectNumber),
    statusSelect,
  ));

  let items = [];
  try {
    items = await listItems(p.projectNumber);
  } catch (error) {
    console.error('Failed to load calculations:', error);
    container.appendChild(el('div', { className: 'error-banner', role: 'alert' }, 'Calculations could not be loaded. Refresh the page to try again.'));
    showToast('Calculations could not be loaded.', 'error');
  }
  // left while the list was loading ("Projects" / an item clicked): do not draw over the page now shown (2026-12-10)
  if (state.view !== 'project-detail' || state.currentProject !== p) return;
  state.items = items;
  const activeItems = items.filter((it) => !it.archived);
  const archivedItems = items.filter((it) => it.archived);

  container.appendChild(el('div', { className: 'section-header' },
    el('h3', null, 'Calculations (' + activeItems.length + ')'),
    el('div', { style: { display: 'flex', gap: '0.5rem' } },
      activeItems.length ? el('button', { className: 'btn btn-sm', 'data-printproject': '1', title: 'One PDF of the calculations you tick, in this order', onClick() { showPrintProjectModal(p, activeItems, items); } }, 'Print Project…') : null,
      el('button', { className: 'btn btn-primary btn-sm', onClick() { showAddCalcModal(onAddItem); } }, '+ Add Calculation')),
  ));

  if (activeItems.length === 0) {
    container.appendChild(el('div', { className: 'panel' },
      el('div', { className: 'empty-state', style: { padding: '2rem 1rem' } }, el('p', null, 'No calculations yet. Add a design item to this project.')),
    ));
  } else {
    const panel = el('div', { className: 'panel' });
    // drag to reorder (user 2026-12-14, item 5): grab ⋮⋮ and drop on another row (upper half = before it, lower half =
    // after it). Saving or recalculating never moves a calculation.
    let dragId = null;
    const clearMarks = () => panel.querySelectorAll('.item-row').forEach(r => { r.style.boxShadow = ''; });
    const dropAt = (row, e) => { const r = row.getBoundingClientRect(); return e.clientY > r.top + r.height / 2 ? 'after' : 'before'; };
    async function reorder(targetId, where) {
      const ids = activeItems.map(it => it.id);
      const rest = ids.filter(id => id !== dragId), k = rest.indexOf(targetId);
      if (k < 0) return;
      const next = moveItem(ids, dragId, where === 'after' ? (rest[k + 1] ?? null) : targetId);
      if (next.every((id, j) => id === ids[j])) return; // dropped where it was
      try {
        await setItemOrder(p.projectNumber, next);
        await renderProjectDetail(container, state, handlers);
      } catch (error) {
        console.error('Failed to reorder calculations:', error);
        showToast('The order could not be saved: ' + (error.message || 'unknown error'), 'error');
      }
    }
    withResultsCache(() => activeItems.forEach((item, rowIndex) => {
      const mod = getModule(item.type);
      const isStale = mod && item.calcVersion !== mod.calcVersion;
      // DA line loads are reported by linkProblems (red badge, user 2026-12-10); other upstream changes stay yellow
      const problems = mod ? linkProblems(mod, item, items) : [];
      const changes = mod ? linkChanges(mod, item, items).filter(c => !c.daLoad) : [];
      const problemBadge = problems.length ? el('span', { className: 'badge badge-fail', 'data-linkproblems': '1',
        title: daProblemRows(problems).map(([a, b]) => (a ? a + ': ' : '  ') + b).join('\n') + '\nOpen the item for details.' },
        problems.some(p => p.kind === 'daFails') ? 'Linked DA fails' : 'DA loads not updated') : null;
      // an item that does not pass by its own checks (user 2026-12-10: a failing Diaphragm Analysis shows it here too)
      let failing = null;
      if (mod && mod.failingSummary) { try { failing = mod.failingSummary(currentOutputs(mod, item, items) || {}); } catch (e) { failing = null; } }
      const failBadge = failing ? el('span', { className: 'badge badge-fail', 'data-itemfails': '1', title: failing.tip }, failing.text) : null;
      // design lock (user 2026-12-10): 🔒 locked / 🔓 lock broken
      let lock = null;
      if (mod && mod.lockBadge) { try { lock = mod.lockBadge(((mod.migrate ? mod.migrate({ ...item }) : item).inputs) || {}, currentOutputs(mod, item, items), problems); } catch (e) { lock = null; } }
      const lockBadge = lock ? el('span', { className: 'badge ' + (lock.fail ? 'badge-fail' : 'badge-pass'), 'data-lockbadge': lock.fail ? 'broken' : 'locked', title: lock.tip }, lock.text) : null;
      const changesTip = changes.slice(0, 4).map(c => c.source + ': ' + c.label + (c.missing ? '' : ' ' + c.from + ' → ' + c.to)).join('\n')
        + (changes.length > 4 ? '\n+' + (changes.length - 4) + ' more' : '') + '\nOpen the item and click "Update from linked items".';
      const handle = el('span', { className: 'item-drag', draggable: 'true', 'data-draghandle': item.id, title: 'Drag to reorder', 'aria-label': 'Drag to reorder',
        style: { cursor: 'grab', padding: '0 0.4rem', color: 'var(--ink-tertiary)', userSelect: 'none', alignSelf: 'center', fontSize: '1rem' },
        onDragstart(e) { dragId = item.id; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.id); } catch { /* stand-in DOM */ } },
        onDragend() { dragId = null; clearMarks(); } }, '⋮⋮');
      panel.appendChild(el('div', { className: 'item-row item-row-ordered', 'data-itemid': item.id,
        onDragover(e) { if (!dragId || dragId === item.id) return; e.preventDefault(); clearMarks(); e.currentTarget.style.boxShadow = dropAt(e.currentTarget, e) === 'after' ? 'inset 0 -3px 0 var(--accent)' : 'inset 0 3px 0 var(--accent)'; },
        onDragleave(e) { e.currentTarget.style.boxShadow = ''; },
        onDrop(e) { if (!dragId || dragId === item.id) return; e.preventDefault(); const where = dropAt(e.currentTarget, e); clearMarks(); reorder(item.id, where); } },
        // row number (user 2026-12-15): easier to locate a calculation (same numbers as Print Project)
        el('span', { className: 'item-rownum mono', 'data-rownum': String(rowIndex + 1), style: { minWidth: '2rem', alignSelf: 'center', color: 'var(--ink-tertiary)', fontSize: '0.85rem', textAlign: 'right', paddingRight: '0.5rem' } }, String(rowIndex + 1)),
        el('button', { className: 'item-info item-open-button', type: 'button', 'aria-label': 'Open calculation ' + (item.customName || item.label || (mod ? mod.label : item.type)), onClick() { onOpenItem(item); } },
          el('div', { className: 'item-title' },
            item.customName || item.label || (mod ? mod.label : item.type),
            el('span', { className: 'badge badge-type' }, mod ? mod.label : item.type),
            isStale ? el('span', { className: 'badge badge-stale', title: mod && mod.regenerateResults
              ? 'Saved with an older calc version. Results shown are recalculated with the current version; re-save to refresh the saved record.'
              : 'Saved with an older calc version — re-save to update the results.' }, 'Stale') : null,
            changes.length ? el('span', { className: 'badge badge-stale', title: changesTip }, 'Upstream changed') : null,
            lockBadge,
            problemBadge,
            failBadge,
          ),
          el('div', { className: 'item-meta' }, el('span', null, item.enteredBy || '—'), el('span', null, formatDate(item.createdAt))),
        ),
        el('div', { className: 'item-actions' },
          el('button', { className: 'btn btn-ghost btn-sm', title: 'Export PDF', 'aria-label': 'Export calculation as PDF', async onClick() {
            try { await exportItemPdf(p, item, mod, { items, brand: brandPref.get() }); } catch (error) { console.error('Failed to export PDF:', error); showToast('PDF export failed.', 'error'); }
          } }, 'PDF'),
          el('button', { className: 'btn btn-ghost btn-sm', title: 'Duplicate (copy in this project, same links)', 'aria-label': 'Duplicate calculation',
            async onClick(e) {
              const button = e.currentTarget;
              button.disabled = true;
              try {
                await duplicateItem(item, mod ? mod.label : item.type);
                showToast('Calculation duplicated.', 'success');
                await renderProjectDetail(container, state, handlers);
              } catch (error) {
                console.error('Failed to duplicate calculation:', error);
                showToast('Calculation could not be duplicated.', 'error');
                button.disabled = false;
              }
            } }, 'Duplicate'),
          el('button', { className: 'btn btn-ghost btn-sm btn-danger', title: 'Archive',
            async onClick() {
              try {
                await archiveItem(item.id);
                showToast('Item archived.', 'success');
                await renderProjectDetail(container, state, handlers);
              } catch (error) {
                console.error('Failed to archive calculation:', error);
                showToast('Calculation could not be archived.', 'error');
              }
            } }, 'Archive'),
        ),
        handle, // grab bar at the right end of the row, always shown (user 2026-12-15)
      ));
    }));
    container.appendChild(panel);
  }

  if (archivedItems.length > 0) {
    const details = el('details', { style: { marginTop: '1.5rem' } },
      el('summary', { style: { cursor: 'pointer', fontSize: '0.85rem', color: 'var(--ink-secondary)', fontWeight: '500' } }, 'Archived (' + archivedItems.length + ')'));
    const archPanel = el('div', { className: 'panel', style: { marginTop: '0.5rem' } });
    archivedItems.forEach((item) => {
      const mod = getModule(item.type);
      archPanel.appendChild(el('div', { className: 'item-row', style: { opacity: '0.6' } },
        el('div', { className: 'item-info' },
          el('div', { className: 'item-title' }, item.label || (mod ? mod.label : item.type), el('span', { className: 'badge badge-archived' }, 'Archived')),
          el('div', { className: 'item-meta' }, el('span', null, item.enteredBy || '—'), el('span', null, formatDate(item.createdAt))),
        ),
        el('div', { className: 'item-actions', style: { opacity: '1' } },
          el('button', { className: 'btn btn-ghost btn-sm',
            async onClick() {
              try {
                await restoreItem(item.id);
                showToast('Item restored.', 'success');
                await renderProjectDetail(container, state, handlers);
              } catch (error) {
                console.error('Failed to restore calculation:', error);
                showToast('Calculation could not be restored.', 'error');
              }
            } }, 'Restore'),
        ),
      ));
    });
    details.appendChild(archPanel);
    container.appendChild(details);
  }

  container.appendChild(el('div', { style: { marginTop: '2rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
    el('button', { className: 'btn btn-sm', onClick() { showCloneProjectModal(p, items.length, onCloned); } }, 'Clone Project'),
    // Export Project (DA tools item 1, user 2026-12-15): the project as a JSON file, read-only — load it into another
    // (e.g. local) database with scripts/da/importProject.mjs
    el('button', { className: 'btn btn-sm', 'data-exportproject': '1', title: 'Download this project and all its calculations as a JSON file (nothing is changed)',
      async onClick() {
        try {
          const { project, items: rows } = await exportProjectRows(p.projectNumber);
          const now = new Date();
          downloadJson(exportFileName(project, now), buildProjectExport(project, rows, now));
          showToast('Project exported (' + rows.length + ' rows).', 'success');
        } catch (error) {
          console.error('Failed to export project:', error);
          showToast('Project could not be exported.', 'error');
        }
      } }, 'Export Project (JSON)'),
    el('button', { className: 'btn btn-danger btn-sm',
      async onClick() {
        if (!confirm('Delete project ' + (p.displayNumber || p.projectNumber) + ' and all its calculations? This cannot be undone.')) return;
        try {
          await deleteProject(p.projectNumber);
          showToast('Project deleted.', 'success');
          onDeleted();
        } catch (error) {
          console.error('Failed to delete project:', error);
          showToast('Project could not be deleted.', 'error');
        }
      },
    }, 'Delete Project'),
  ));
}

function showCloneProjectModal(p, itemCount, onCloned) {
  let number = '';
  let name = (p.name || 'Untitled') + ' (copy)';
  let submitting = false;
  const previouslyFocused = document.activeElement;
  const close = () => {
    document.removeEventListener('keydown', onEscape);
    backdrop.remove();
    previouslyFocused?.focus?.();
  };
  const onEscape = (e) => { if (e.key === 'Escape') close(); };
  const backdrop = el('div', { className: 'modal-backdrop', onClick(e) { if (e.target === backdrop) close(); } });
  const numInput = el('input', { id: 'clone-project-number', className: 'form-input mono', type: 'text', placeholder: 'e.g. 24-105', required: 'true', onInput(e) { number = e.target.value; } });
  const nameInput = el('input', { id: 'clone-project-name', className: 'form-input', type: 'text', value: name, onInput(e) { name = e.target.value; } });

  async function submit() {
    if (submitting) return;
    if (!number.trim()) { showToast('Project number is required.', 'warning'); return; }
    submitting = true;
    cloneButton.disabled = true;
    let result;
    try {
      result = await cloneProject(p, number.trim(), name.trim());
    } catch (error) {
      console.error('Failed to clone project:', error);
      result = { success: false, error: 'Project could not be cloned. Please try again.' };
    }
    submitting = false;
    cloneButton.disabled = false;
    if (result.success) {
      close();
      showToast('Project ' + number.trim() + ' created with ' + result.count + ' calculation' + (result.count === 1 ? '' : 's') + '.', 'success');
      onCloned(result.projectNumber);
    } else {
      showToast(result.error || 'Project could not be cloned. Please try again.', 'error');
    }
  }

  const cloneButton = el('button', { className: 'btn btn-primary', type: 'submit' }, 'Clone');
  const dialog = el('form', { className: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'clone-project-title', onSubmit(e) { e.preventDefault(); submit(); } },
    el('div', { className: 'modal-header' }, el('h3', { id: 'clone-project-title' }, 'Clone Project ' + (p.displayNumber || p.projectNumber)), el('button', { className: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': 'Close clone project dialog', onClick: close }, '×')),
    el('div', { className: 'modal-body' },
      el('p', { style: { marginTop: '0', fontSize: '0.85rem', color: 'var(--ink-secondary)' } },
        'Copies all ' + itemCount + ' calculation' + (itemCount === 1 ? '' : 's') + ' (archived ones stay archived). Links between them point to the copies.'),
      el('div', { className: 'form-group' }, el('label', { className: 'form-label', htmlFor: 'clone-project-number' }, 'New Project Number'), numInput),
      el('div', { className: 'form-group' }, el('label', { className: 'form-label', htmlFor: 'clone-project-name' }, 'Project Name'), nameInput),
    ),
    el('div', { className: 'modal-footer' },
      el('button', { className: 'btn', type: 'button', onClick: close }, 'Cancel'),
      cloneButton,
    ),
  );
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onEscape);
  numInput.focus();
}

// Project print (user 2026-12-14, item 6): tick the calculations to print; one PDF in the page order with a cover sheet
export function showPrintProjectModal(p, activeItems, items) {
  const previouslyFocused = document.activeElement;
  const close = () => { document.removeEventListener('keydown', onEscape); backdrop.remove(); previouslyFocused?.focus?.(); };
  const onEscape = (e) => { if (e.key === 'Escape') close(); };
  const backdrop = el('div', { className: 'modal-backdrop', onClick(e) { if (e.target === backdrop) close(); } });
  const ticks = new Map(activeItems.map(it => [it.id, true]));
  const body = el('div', { className: 'modal-body', 'data-printlist': '1' });
  const count = el('span', { style: { fontSize: '0.85rem', color: 'var(--ink-secondary)' } });
  const printBtn = el('button', { className: 'btn btn-primary btn-sm', type: 'button', 'data-printgo': '1', async onClick() {
    const chosen = activeItems.filter(it => ticks.get(it.id)).map(it => ({ item: it, mod: getModule(it.type) })).filter(e => e.mod);
    if (!chosen.length) return;
    printBtn.disabled = true; printBtn.textContent = 'Printing…';
    try { await exportProjectPdf(p, chosen, { items, brand: brandBox.checked }); close(); }
    catch (error) { console.error('Project print failed:', error); showToast('The project PDF could not be made.', 'error'); printBtn.disabled = false; printBtn.textContent = 'Print'; }
  } }, 'Print');
  const brandBox = el('input', { type: 'checkbox', checked: brandPref.get(), 'data-pdfbrand': '1', onChange(e) { brandPref.set(e.target.checked); } });
  const refreshCount = () => { const n = [...ticks.values()].filter(Boolean).length; count.textContent = n + ' of ' + activeItems.length + ' ticked'; printBtn.disabled = !n; };
  const boxes = [];
  activeItems.forEach((it, i) => {
    const mod = getModule(it.type);
    const cb = el('input', { type: 'checkbox', checked: true, 'data-printitem': it.id, onChange(e) { ticks.set(it.id, e.target.checked); refreshCount(); } });
    boxes.push(cb);
    body.appendChild(el('label', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0.3rem 0', cursor: 'pointer' } },
      cb, el('span', { className: 'mono', style: { width: '1.5rem', color: 'var(--ink-tertiary)' } }, String(i + 1)),
      el('span', null, it.customName || it.label || (mod ? mod.label : it.type)),
      el('span', { className: 'badge badge-type' }, mod ? mod.label : it.type)));
  });
  const setAll = v => { boxes.forEach((b, i) => { b.checked = v; ticks.set(activeItems[i].id, v); }); refreshCount(); };
  refreshCount();
  backdrop.appendChild(el('div', { className: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'print-project-title' },
    el('div', { className: 'modal-header' }, el('h3', { id: 'print-project-title' }, 'Print Project ' + (p.displayNumber || p.projectNumber)), el('button', { className: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': 'Close print dialog', onClick: close }, '×')),
    el('p', { style: { fontSize: '0.82rem', color: 'var(--ink-secondary)', margin: '0 1rem' } },
      'One PDF: a cover sheet with the contents, then each ticked calculation in the order of the project page, as its own Export PDF prints it (its Summary / Detailed choice; results recalculated now).'),
    body,
    el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0 1rem 1rem' } },
      el('button', { className: 'btn btn-ghost btn-sm', type: 'button', onClick() { setAll(true); } }, 'All'),
      el('button', { className: 'btn btn-ghost btn-sm', type: 'button', onClick() { setAll(false); } }, 'None'),
      count, el('span', { style: { marginLeft: 'auto' } }),
      el('label', { style: { fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' } }, brandBox, 'Spacial brand'), printBtn),
  ));
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onEscape);
  printBtn.focus();
}

function showAddCalcModal(onAddItem) {
  const previouslyFocused = document.activeElement;
  const close = () => {
    document.removeEventListener('keydown', onEscape);
    backdrop.remove();
    previouslyFocused?.focus?.();
  };
  const onEscape = (e) => { if (e.key === 'Escape') close(); };
  const backdrop = el('div', { className: 'modal-backdrop', onClick(e) { if (e.target === backdrop) close(); } });
  const body = el('div', { className: 'modal-body' });
  DESIGN_ITEM_MODULES.forEach((mod) => {
    body.appendChild(el('button', {
      className: 'btn', style: { width: '100%', justifyContent: 'flex-start', marginBottom: '0.5rem', padding: '0.7rem 1rem' },
      onClick() { close(); onAddItem(mod.id); },
    }, el('span', { className: 'badge badge-type', style: { marginRight: '0.5rem' } }, mod.label.slice(0, 3).toUpperCase()), mod.label));
  });
  backdrop.appendChild(el('div', { className: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'add-calculation-title' },
    el('div', { className: 'modal-header' }, el('h3', { id: 'add-calculation-title' }, 'Add Calculation'), el('button', { className: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': 'Close add calculation dialog', onClick: close }, '×')),
    body,
  ));
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onEscape);
  body.querySelector('button')?.focus();
}
