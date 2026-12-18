import { el, clearEl, numOrBlank, sameNumber, showToast } from '../utils.js';
import { sortedOpenings } from './shearWallOpenings.js';
import {
  resetIds, resetWallNum, resetElementNums, defaultInputs,
  newLevel, newWallDLType, newLine, newWallId, nextWallMark,
  wallOpeningDefaults, wallSystemDefaults, deflectionDefaults, projectV7Defaults, projectV8Defaults, projectV9Defaults, projectV12Defaults, newOpeningId,
  lineLevels, lineHeightOverride,
} from './shearWallTypes.js';
import { calcAll, CALC_VERSION, DISTRIBUTION_METHODS, lineDistribution, lineDriftMode, DEFAULT_OMEGA0, omega0Of, windLimitDen, transferOn, endsAtFloorIds } from './shearWallCalc.js';
import { renderElevation, renderElevationForPdf, pdfElevationAspect, planPdfElevation, pdfElevationPartSize, setElevationPlan, setElevationTransfer } from './shearWallElevation.js';
import { daLinkProblems, daSourceFails } from './shearWallDaStatus.js';
import { pinDesign, designHash, newDesignLock, lockState, unpinAll, overrideCount, lineHash, newLineLock, lineLockState, lineLocks } from './shearWallPin.js';
import { gridChoicesForDir, lineFromGrid } from './shearWallPlanLink.js';
import { planLinkOn, sourcesWithPlan, defaultSourceId, adoptPlanLink, dropPlanLink, planLinkStale, refreshPlanLink, planViewOf, moveLineStart, originsBySource, planLineLength, syncLineLength } from './shearWallPlanLink.js';
import { NAILING_TABLE, SHEATHING_TYPES, FOOTNOTE_10_NOTE, sheathingLabel } from './shearWallNailing.js';
import { renderHardwareTab as renderHardwareTabView, hardwareAppendixSections } from './shearWallHardwareTab.js';
import { lrfdCap, getGradeById, woodBasis, sillProps, SPECIES, speciesOf, dimGrades, ptGrades, groupLabel, strapSpanOf } from './shearWallHardware.js';
import { DRIFT_ROWS, driftLimit } from './shearWallDeflection.js';
import { fmt, LEVEL, status } from '../pdfFormat.js';
import { WSWH_NOTES, SSWH_NOTES, WSWH_FC, conditionLabel, lateralDeferred, DEFERRED_TEXT } from './shearWallWswh.js';
// Strong-Wall family of a wall result: 'SSWH' only for steel panels (WSWH results carry no family field)
const famOf = (w) => (w && w.wswh && w.wswh.family) || 'WSWH';
const lineFamilies = (ln) => [...new Set(ln.perLevel.flatMap(pl => pl.walls.filter(w => w.method === 'wswh').map(famOf)))];
const famTitle = (fams) => 'Strong-Wall ' + (fams.length ? fams.join(' / ') : 'WSWH');
import { assemblyLoads, assemblyPsf, assemblyDead } from './shearWallGravity.js';
import { comboDefs, loadCaseRows, lcRef } from './shearWallCombos.js';
import { rich } from '../richText.js';
import { byName, compareNames } from '../naturalSort.js';
import { evaluateCase, fmtValue } from './shearWallVerify.js';
import { wallDefinitionRows, capacityRows, nailingTraceRows, cornerOverturningRows, loadCaseEnds, superpositionRows, SUPERPOSITION_HEADERS, hardwareTraceRows, caseKeysOf,
  resistingMomentRows, beamLeverTable, deflectionSubstitutionRows, aboveSourceRefs } from './shearWallCalcSheet.js';

// Values copied from a linked Seismic Base Shear item
const BASE_SHEAR_FIELDS = [['sds', 'Sds'], ['cd', 'Cd'], ['ie', 'Ie'], ['riskCategory', 'Risk Category'], ['omega0', 'Ω₀'], ['seismicDesignCategory', 'SDC']];
// Line loads from linked Diaphragm Analysis items: [{ entry, key: 'seismic' | 'wind', value, label }] for every
// level / line the items give a force for (matched by level name and by this item's direction / line ids).
const r4 = v => Math.round((Number(v) || 0) * 1e4) / 1e4;

function diaphragmLoadValues(inputs, sources, create = false) {
  const out = [];
  for (const src of sources || []) {
    const lvl = (inputs.levels || []).find(l => String(l.name || '').trim().toLowerCase() === String(src.level || '').trim().toLowerCase());
    if (!lvl) continue;
    for (const lf of src.lineForces || []) {
      const dir = (inputs.directions || []).find(d => d.id === lf.swdDirId);
      const line = dir && (dir.lines || []).find(l => l.id === lf.swdLineId);
      if (!line) continue;
      let entry = (line.levelLoads || {})[lvl.id];
      if (!entry) {
        entry = { seismic: '', wind: '' };
        if (create) { if (!line.levelLoads) line.levelLoads = {}; line.levelLoads[lvl.id] = entry; } // only Update writes
      }
      const where = (dir.name || '?') + ' ' + (line.name || '?') + ' @ ' + (lvl.name || '?');
      const at = { sourceId: src.id, lineId: line.id, levelName: lvl.name || '', dirName: dir.name || '', lineName: line.name || '' };
      if (Number.isFinite(lf.E)) out.push({ entry, key: 'seismic', value: Math.round(lf.E * 1e4) / 1e4, label: where + ' 1.0E (kip)', ...at });
      if (Number.isFinite(lf.W)) out.push({ entry, key: 'wind', value: Math.round(lf.W * 1e4) / 1e4, label: where + ' 1.0W (kip)', ...at });
    }
  }
  return out;
}

const sameValue = (a, b) => (typeof b === 'number' ? sameNumber(a, b, 0.0005) : String(a || '') === String(b || ''));
// Gravity rows linked to a Flat Load assembly: { where: 'Line · Level · load n', ld }
function linkedGravityRows(inputs) {
  const out = [];
  for (const d of inputs.directions || []) for (const ln of d.lines || []) {
    for (const [lvlId, gl] of Object.entries(ln.gravityLoads || {})) {
      ((gl && gl.loads) || []).forEach((ld, i) => {
        if (!ld.assemblyId || ld.shape === 'point') return;
        const lvl = (inputs.levels || []).find(l => l.id === lvlId) || {};
        out.push({ where: (ln.name || 'Line') + ' · ' + (lvl.name || 'Level') + ' · load ' + (i + 1), ld });
      });
    }
  }
  return out;
}

export const shearWallDesign = {
  id: 'shear_wall_design',
  label: 'Shear Wall Design',
  schemaVersion: 13,
  calcVersion: CALC_VERSION,
  noNewPrefix: true,
  noOutputSection: false,

  refs: [
    { key: 'baseShearSource', label: 'Seismic Base Shear', sourceType: 'seismic_base_shear',
      extract: (outputs) => ({ sds: outputs.sds, cd: outputs.cd, ie: outputs.ie, riskCategory: outputs.riskCategory, omega0: outputs.omega0, seismicDesignCategory: outputs.seismicDesignCategory }) },
    { key: 'flatLoadSource', label: 'Flat Load Calculator', sourceType: 'flat_load_calculator',
      extract: (outputs) => ({ perTab: outputs.perTab }) },
    // Optional (2026-10-29): line loads per level from Diaphragm Analysis items, one per level. Only adds a load
    // source — the copied values go into line.levelLoads like typed ones; the calc is unchanged.
    { key: 'diaphragmSources', label: 'Diaphragm Analysis', sourceType: 'diaphragm_analysis', many: true,
      // planGrids / planLines (user 2026-11-05): read only by the grid link (shearWallPlanLink.js), after "Adopt plan grids"
      // planErrors / failures (user 2026-12-10): a DA that does not pass (plan errors, a failed check) — linkProblems
      // lists them, Update skips its loads until it passes
      extract: (outputs) => ({ level: outputs.level, lineForces: outputs.lineForces || [], planErrors: (outputs.errors || []).length,
        failures: [...(outputs.errors || []).map(e => e.msg), ...(outputs.checks || []).filter(c => !c.ok && !c.warn).map(c => c.msg)],
        sharedLines: outputs.sharedLines || [],
        planGrids: outputs.planGrids || null, gridsFrom: outputs.gridsFrom || null,
        planLines: (outputs.wallLink && outputs.wallLink.lines) || [] }) },
  ],
  fields: [],
  outputFields: [],

  // Definition (inputs) is the source of truth — results are always regenerated from it
  regenerateResults: true,
  wideLayout: true, // item form uses the wide page so the elevation has room

  migrate(item) { return migrateDefinition(item); },

  // Sds / Cd / Ie / Risk Category copied from the Base Shear item that no longer match it
  // Flat Load: uniform gravity rows linked to an assembly whose D / L / Lr (psf × trib) changed
  linkDiff(inputs, linked) {
    const bs = linked.baseShearSource;
    const out = bs ? BASE_SHEAR_FIELDS.filter(([k]) => bs[k] != null && !sameValue(inputs[k], bs[k]))
      .map(([k, label]) => ({ refKey: 'baseShearSource', label, from: inputs[k], to: bs[k] })) : [];
    const tabs = linked.flatLoadSource && linked.flatLoadSource.perTab;
    if (tabs) {
      for (const { where, ld } of linkedGravityRows(inputs)) {
        const asm = tabs.find(t => t.id === ld.assemblyId);
        if (!asm) { out.push({ refKey: 'flatLoadSource', label: where + ' — assembly no longer in Flat Load', from: ld.D, to: null, missing: true }); continue; }
        const v = ld.perArea ? assemblyPsf(asm) : assemblyLoads(asm, ld.trib);
        const unit = ld.perArea ? ' psf' : ' plf';
        for (const c of ['D', 'L', 'Lr']) {
          if (!sameNumber(parseFloat(ld[c]) || 0, v[c], 0.005)) out.push({ refKey: 'flatLoadSource', label: where + ' (' + (asm.name || 'assembly') + ') ' + c + unit, from: ld[c] || 0, to: v[c] });
        }
      }
      // wall dead load types linked to an assembly (user 2026-12-10): psf = its dead load
      for (const t of inputs.wallDLTypes || []) {
        if (!t.assemblyId) continue;
        const asm = tabs.find(a => a.id === t.assemblyId);
        const where = 'Wall DL type ' + (t.name || '?');
        if (!asm) { out.push({ refKey: 'flatLoadSource', label: where + ' — assembly no longer in Flat Load', from: t.psf, to: null, missing: true }); continue; }
        const v = r4(assemblyDead(asm));
        if (!sameNumber(parseFloat(t.psf) || 0, v, 0.005)) out.push({ refKey: 'flatLoadSource', label: where + ' (' + (asm.name || 'assembly') + ') psf', from: t.psf || 0, to: v });
      }
    }
    for (const c of diaphragmLoadValues(inputs, linked.diaphragmSources)) {
      // daLoad: a DA line load (linkProblems lists it as "not updated", user 2026-12-10)
      if (!sameNumber(parseFloat(c.entry[c.key]) || 0, c.value, 0.00005)) out.push({ refKey: 'diaphragmSources', label: c.label, from: c.entry[c.key] || 0, to: c.value, daLoad: true, sourceId: c.sourceId, lineId: c.lineId });
    }
    // grid link (only after "Adopt plan grids"): the copy of the plan grids / diaphragm stretches is out of date
    if (planLinkStale(inputs, linked.diaphragmSources)) out.push({ refKey: 'diaphragmSources', label: 'Plan grids and diaphragm stretches (grid link)', from: 'copy', to: 'changed in Diaphragm Analysis' });
    return out;
  },

  // Project list (user 2026-12-10): 🔒 locked / 🔓 lock broken (with why) — null when the design was never locked
  lockBadge(inputs, outputs, problems) {
    const ls = lockState(inputs || {}, outputs, problems);
    if (ls.state !== 'none') return ls.state === 'locked' ? { text: '🔒 Locked', fail: false, tip: 'Design locked' + (ls.at ? ' ' + String(ls.at).slice(0, 10) : '') }
      : { text: '🔓 Lock broken', fail: true, tip: ls.reasons.join('\n') };
    // line locks only (user 2026-12-10)
    const ll = lineLocks(inputs || {}, outputs, problems);
    if (!ll.length) return null;
    const broken = ll.filter(x => x.state === 'broken');
    const name = x => 'line ' + (x.line.name || x.line.id);
    return broken.length ? { text: '🔓 Line lock broken', fail: true, tip: broken.map(x => name(x) + ': ' + x.reasons.join('; ')).join('\n') }
      : { text: '🔒 ' + ll.length + ' line' + (ll.length !== 1 ? 's' : '') + ' locked', fail: false, tip: 'Locked: ' + ll.map(name).join(', ') };
  },

  // Line loads from DA that are not current: held / plan errors / not updated (shearWallDaStatus.js, user 2026-12-10)
  linkProblems(inputs, linked, changes, nameOf) {
    return daLinkProblems(inputs, linked.diaphragmSources, changes, nameOf);
  },

  applyLinks(inputs, linked) {
    // a DA that does not pass is fixed there, not here (user 2026-12-10): its loads wait until it passes
    const passing = (linked.diaphragmSources || []).filter(src => !daSourceFails(src));
    for (const c of diaphragmLoadValues(inputs, passing, true)) c.entry[c.key] = String(c.value);
    refreshPlanLink(inputs, linked.diaphragmSources); // grid link only (no-op otherwise)
    const bs = linked.baseShearSource;
    if (bs) for (const [k] of BASE_SHEAR_FIELDS) if (bs[k] != null) inputs[k] = String(bs[k]);
    const tabs = linked.flatLoadSource && linked.flatLoadSource.perTab;
    if (tabs) {
      for (const { ld } of linkedGravityRows(inputs)) {
        const asm = tabs.find(t => t.id === ld.assemblyId);
        if (!asm) continue; // missing assemblies are left for the engineer
        const v = ld.perArea ? assemblyPsf(asm) : assemblyLoads(asm, ld.trib);
        ld.D = String(v.D); ld.L = v.L ? String(v.L) : ''; ld.Lr = v.Lr ? String(v.Lr) : '';
      }
      for (const t of inputs.wallDLTypes || []) {
        const asm = t.assemblyId && tabs.find(a => a.id === t.assemblyId);
        if (asm) t.psf = String(r4(assemblyDead(asm))); // missing assemblies are left for the engineer
      }
    }
    return inputs;
  },

  summaryLabel(inputs) {
    let wallCount = 0, beamCount = 0, postCount = 0;
    (inputs.directions || []).forEach(d => (d.lines || []).forEach(ln => {
      wallCount += (ln.walls || []).length;
      beamCount += (ln.beams || []).length;
      postCount += (ln.supportPosts || []).length;
    }));
    const lineCount = (inputs.directions || []).reduce((s, d) => s + (d.lines || []).length, 0);
    let label = 'Shear Walls — ' + wallCount + ' wall' + (wallCount !== 1 ? 's' : '') + ', ' + lineCount + ' line' + (lineCount !== 1 ? 's' : '');
    if (beamCount) label += ', ' + beamCount + ' beam' + (beamCount !== 1 ? 's' : '');
    if (postCount) label += ', ' + postCount + ' post' + (postCount !== 1 ? 's' : '');
    return label;
  },

  calc(inputs) { return calcAll(inputs); },

  // Report dropdown next to the top Export PDF button (itemForm.js)
  pdfOptions: { key: 'pdfReport', label: 'PDF report', options: [['summary', 'Summary'], ['detailed', 'Detailed']] },

  renderForm(container, existingInputs, onSave, projectItems, onInputChange, hooks) {
    const inputs = existingInputs && existingInputs.directions ? existingInputs : defaultInputs();
    if (hooks) hooks.setInput = (key, value) => { inputs[key] = value; if (onInputChange) onInputChange(); };
    if (!inputs.refs) inputs.refs = {};
    resetIds(inputs);
    resetWallNum(inputs);
    resetElementNums(inputs);
    clearEl(container);

    let activeTopTab = 'summary';
    let activeResultTab = 'walls';
    let activeReport = 'summary'; // line results Walls tab: 'summary' | 'detailed'
    let activeForcesKey = 'governing'; // line results Forces tab: LC key or 'governing' (ASD envelope)
    const activeDetail = {}; // Detailed report tabs: { level, type, mark }
    let refreshLineResults = null; // set by the open line tab
    let resultsTimer = null;
    let activeDirLineTabs = {};
    let elevationHandle = null;
    let refreshSharedNote = null; // §4: the shared-line note of the open line tab
    const hardwareView = { species: null, wswhLoad: 'S' }; // Hardware tab toggles (not saved)
    let setupDirTab = null; // Setup → Lateral Loading: the direction tab shown (user 2026-12-15; not saved)
    const elevationView = {}; // elevation view kept across line changes: zoom, preview on, Forces / Hardware, combination (not saved)

    function notifyChange() {
      if (lockGuard()) return; // locked: the engineer decides first (unlock and keep, or undo)
      if (onInputChange) onInputChange();
      if (refreshSharedNote) refreshSharedNote();
      if (refreshLineResults) { clearTimeout(resultsTimer); resultsTimer = setTimeout(() => refreshLineResults && refreshLineResults(), 400); }
    }

    function renderAll() {
      clearEl(container);
      if (elevationHandle) { elevationHandle.destroy(); elevationHandle = null; }
      refreshLineResults = null;
      refreshSharedNote = null;

      refreshLockState();
      const lock = renderLockBar();
      const tabBar = el('div', { style: { display: 'flex', gap: '2px', marginBottom: '1rem', borderBottom: '2px solid var(--border)', paddingBottom: '0' } });

      const tabBtn = (key, label) => {
        const active = activeTopTab === key;
        return el('button', {
          className: 'btn btn-sm' + (active ? ' btn-primary' : ''), type: 'button',
          style: { borderRadius: '6px 6px 0 0', marginBottom: '-2px', borderBottom: active ? '2px solid var(--accent)' : '2px solid transparent' },
          onClick() { activeTopTab = key; renderAll(); },
        }, label);
      };
      tabBar.appendChild(tabBtn('summary', 'Summary / Config'));
      for (const dir of inputs.directions) {
        tabBar.appendChild(tabBtn('dir-' + dir.id, dir.name || 'Direction'));
      }
      tabBar.appendChild(tabBtn('hardware', 'Hardware'));
      if (inputs.verification) tabBar.appendChild(tabBtn('verification', 'Verification ' + (inputs.verification.id || '')));
      tabBar.appendChild(lock.chip); // design lock, right end of the tab row
      container.appendChild(tabBar);

      const body = el('div');
      if (activeTopTab === 'summary') {
        body.appendChild(renderSummaryTab());
      } else if (activeTopTab === 'hardware') {
        body.appendChild(renderHardwareTab());
      } else if (activeTopTab === 'verification' && inputs.verification) {
        body.appendChild(renderVerificationTab(inputs));
      } else {
        const dir = inputs.directions.find(d => 'dir-' + d.id === activeTopTab);
        if (dir) body.appendChild(renderDirectionTab(dir));
      }
      container.appendChild(body);

      container.appendChild(el('div', { style: { marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-light)' } },
        el('div', { className: 'form-group' },
          el('label', { className: 'form-label' }, 'Notes'),
          el('textarea', { className: 'form-input', rows: 3, placeholder: 'Design notes, assumptions, etc.', value: inputs.notes || '', style: { resize: 'vertical' },
            onInput(e) { inputs.notes = e.target.value; notifyChange(); } })),
        el('div', { style: { display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '0.5rem' } },
          el('button', { className: 'btn btn-primary', type: 'button', onClick() { onSave(inputs); } }, 'Calculate & Save')),
      ));
    }

    // === Design lock and line locks (user 2026-12-10, shearWallPin.js) ===
    // The design lock (chip at the right end of the top tab row) covers every line; a line lock (chip at the right end of
    // that line's tab row) covers one line. A change that alters locked results asks first (unlock and keep, or undo); a
    // linked DA that changed or fails breaks the locks it touches at once. Confirms happen in place; messages are toasts.
    let lockAsk = null;            // inline confirm: { scope: 'all' | lineId, kind: 'pin' | 'auto', res }
    let guardSnapshot = null;      // the definition while some lock holds (Undo restores it)
    let intact = { all: false, lines: [] }; // the locks that held at the last render
    let lockModalOpen = false;
    let lastOut = null;            // results of the last render (lock states)
    const clone = x => JSON.parse(JSON.stringify(x));
    const daProblemsNow = () => (hooks && hooks.linkProblems ? hooks.linkProblems() || [] : []);
    const calcNow = () => { try { return calcAll(clone(inputs)); } catch (e) { return null; } };
    const allLines = () => (inputs.directions || []).flatMap(d => d.lines || []);
    const lineById = id => allLines().find(l => l.id === id) || null;
    function setInputs(next) { for (const k of Object.keys(inputs)) if (!(k in next)) delete inputs[k]; Object.assign(inputs, next); }
    // called by renderAll: lock states of this render and the snapshot Undo goes back to
    function refreshLockState() {
      lastOut = (inputs.designLock || allLines().some(l => l.designLock)) ? calcNow() : null;
      const probs = lastOut ? daProblemsNow() : [];
      intact = { all: !!inputs.designLock && lockState(inputs, lastOut, probs).state === 'locked',
        lines: allLines().filter(l => l.designLock && lineLockState(l, lastOut, probs).state === 'locked').map(l => l.id) };
      if (!lockModalOpen) guardSnapshot = intact.all || intact.lines.length ? clone(inputs) : null;
    }
    const stateOf = (line) => (line ? lineLockState(line, lastOut, daProblemsNow()) : lockState(inputs, lastOut, daProblemsNow()));
    // elevation badge of a line: its own lock, else the design lock
    const lockInfoFor = (line) => (line && line.designLock ? { ...stateOf(line), line: true } : inputs.designLock ? stateOf(null) : { state: 'none', reasons: [] });

    // notifyChange guard: true = the change waits for the engineer's answer (modal)
    function lockGuard() {
      if (!guardSnapshot || lockModalOpen) return false;
      const out = calcNow();
      const breaks = [];
      if (intact.all && inputs.designLock && (!out || designHash(out) !== inputs.designLock.fp)) breaks.push({ scope: 'all', label: 'the design' });
      for (const id of intact.lines) {
        const l = lineById(id);
        if (l && l.designLock && (!out || lineHash(out, id) !== l.designLock.fp)) breaks.push({ scope: id, label: 'line ' + (l.name || id) });
      }
      if (!breaks.length) { guardSnapshot = clone(inputs); return false; } // notes, reviews …: Undo keeps them
      showUnlockModal(breaks);
      return true;
    }
    function showUnlockModal(breaks) {
      if (typeof document === 'undefined' || !document.body) return;
      lockModalOpen = true;
      const close = () => { lockModalOpen = false; backdrop.remove(); };
      const names = breaks.map(b => b.label).join(' and ');
      const backdrop = el('div', { className: 'modal-backdrop', 'data-unlockmodal': '1' });
      backdrop.appendChild(el('div', { className: 'modal', role: 'dialog', 'aria-modal': 'true' },
        el('div', { className: 'modal-header' }, el('h3', null, '🔒 ' + names.charAt(0).toUpperCase() + names.slice(1) + (breaks.length > 1 ? ' are' : ' is') + ' locked')),
        el('div', { className: 'modal-body' }, el('p', null, 'This change alters the results of ' + names + ' — ' + (breaks.length > 1 ? 'they' : 'it') + ' will be unlocked.'),
          el('p', { style: { fontSize: '0.85rem', color: 'var(--ink-secondary)' } }, 'Undo puts the definition back as it was when locked.')),
        el('div', { className: 'modal-footer' },
          el('button', { className: 'btn btn-ghost', type: 'button', 'data-unlockundo': '1', onClick() {
            close(); setInputs(clone(guardSnapshot)); showToast('Change undone — still locked.', 'success'); renderAll();
          } }, 'Undo'),
          el('button', { className: 'btn btn-primary', type: 'button', 'data-unlockkeep': '1', onClick() {
            close();
            for (const b of breaks) { if (b.scope === 'all') delete inputs.designLock; else { const l = lineById(b.scope); if (l) delete l.designLock; } }
            showToast(names.charAt(0).toUpperCase() + names.slice(1) + ' unlocked — your change is kept.', 'success');
            if (onInputChange) onInputChange(); renderAll();
          } }, 'Unlock and keep the change'))));
      document.body.appendChild(backdrop);
    }

    // The lock chip: line = null → the design lock (top tab row); a line → that line's lock (its tab row).
    // data-* names: the design chip data-lockbar / data-pinstart …, a line chip data-linelock / data-linepinstart …
    function renderLockBar(line = null) {
      const scope = line ? line.id : 'all';
      const P = line ? 'data-line' : 'data-';
      const ls = stateOf(line);
      const who = line ? 'Line ' + (line.name || '') : '';
      const color = ls.state === 'locked' ? 'var(--pass, #15803d)' : ls.state === 'broken' ? 'var(--fail)' : 'var(--ink-secondary)';
      const chip = el('div', { [line ? 'data-linelock' : 'data-lockbar']: ls.state, style: { marginLeft: 'auto', display: 'flex', gap: '0.4rem', alignItems: 'center', alignSelf: 'center', fontSize: '0.8rem', paddingBottom: '2px', whiteSpace: 'nowrap' } });
      const sm = (attrs, label) => el('button', { type: 'button', className: 'btn btn-sm', ...attrs }, label);
      const toast = (text, bad) => showToast(text, bad ? 'error' : 'success');
      const ask = lockAsk && lockAsk.scope === scope ? lockAsk : null;
      const hasLock = line ? !!line.designLock : !!inputs.designLock;
      if (!ask) {
        chip.appendChild(el('span', { [P + 'lockstatus']: '1', style: { fontWeight: 700, color, cursor: 'help' },
          title: ls.state === 'locked' ? 'Every pick' + (line ? ' of this line' : '') + ' is pinned; a change that alters ' + (line ? 'its' : 'the') + ' results asks first.'
            : ls.state === 'broken' ? 'The lock no longer holds:\n• ' + ls.reasons.join('\n• ') : 'Pin & lock writes every automatic pick' + (line ? ' of this line' : '') + ' as an override and locks ' + (line ? 'the line' : 'the design') + '.' },
          (ls.state === 'locked' ? '🔒 ' + (who ? who + ' locked' : 'Locked') + (ls.at ? ' ' + String(ls.at).slice(0, 10) : '')
            : ls.state === 'broken' ? '🔓 ' + (who ? who + ' lock broken' : 'Lock broken') : '🔓 ' + (who ? who + ' not locked' : 'Not locked'))
          + (!line && allLines().some(l => l.designLock) ? ' · 🔒 ' + allLines().filter(l => l.designLock).length + ' line' + (allLines().filter(l => l.designLock).length !== 1 ? 's' : '') : '')));
        if (ls.state !== 'locked') chip.appendChild(sm({ className: 'btn btn-sm btn-primary', [P + 'pinstart']: '1', onClick() {
          let res; try { res = pinDesign(inputs, calcAll(clone(inputs)), line ? line.id : null); } catch (e) { res = null; }
          if (!res) { toast('Could not read the current picks.', true); return; }
          lockAsk = { scope, kind: 'pin', res }; renderAll();
        } }, (ls.state === 'broken' ? 'Pin & lock again' : line ? 'Pin & lock line' : 'Pin & lock') + '…'));
        if (ls.state === 'broken') chip.appendChild(sm({ className: 'btn btn-sm btn-ghost', [P + 'lockremove']: '1', onClick() {
          if (line) delete line.designLock; else delete inputs.designLock;
          toast('Lock removed.'); if (onInputChange) onInputChange(); renderAll(); } }, 'Remove lock'));
        // Unlock (user 2026-12-10): the lock goes, the pinned overrides stay. Top chip: every lock (design and lines).
        const lineLocked = allLines().filter(l => l.designLock);
        if (line ? ls.state === 'locked' : ls.state === 'locked' || lineLocked.length) chip.appendChild(sm({ className: 'btn btn-sm btn-ghost', [P + 'unlock']: '1',
          title: line ? 'Remove the lock of this line; its pinned picks stay as overrides'
            : 'Remove every lock (the design' + (lineLocked.length ? ' and ' + lineLocked.length + ' line' + (lineLocked.length !== 1 ? 's' : '') : '') + '); the pinned picks stay as overrides',
          onClick() {
            if (line) delete line.designLock; else { delete inputs.designLock; for (const l of allLines()) delete l.designLock; } // the locks now, not when drawn
            toast(line ? 'Line ' + (line.name || '') + ' unlocked — its picks stay pinned.' : 'All unlocked — the picks stay pinned.');
            if (onInputChange) onInputChange(); renderAll();
          } }, line ? 'Unlock' : (ls.state === 'locked' && !lineLocked.length ? 'Unlock' : 'Unlock all')));
        if (overrideCount(inputs, line ? line.id : null) || hasLock) chip.appendChild(sm({ [P + 'autostart']: '1', onClick() {
          lockAsk = { scope, kind: 'auto', res: unpinAll(inputs, line ? line.id : null) }; renderAll(); } }, 'All to auto…'));
      } else if (ask.kind === 'pin') {
        const r = ask.res, c = r.counts;
        const parts = [['nailing', c.nailing], ['holdowns / straps', c.holdowns], ['end posts', c.posts], ['Strong-Wall anchors', c.anchors], ['FTAO strap / jamb posts', c.ftao], ['isolated posts (HD + post)', c.supportPosts], ['beam supports', c.beamSupports]]
          .filter(([, k]) => k).map(([k, v]) => k + ' ' + v);
        chip.appendChild(el('span', { [P + 'lockask']: 'pin', style: { fontWeight: 600, cursor: 'help' },
          title: (r.total ? 'Pins: ' + parts.join(', ') + '.' : 'Every pick is already an override.') + (r.skipped.length ? '\nNot pinned (one override field for different picks): ' + r.skipped.join('; ') : '') },
          r.total ? 'Pin ' + r.total + ' picks & lock' + (line ? ' line' : '') + '?' : 'Lock ' + (line ? 'the line' : 'the design') + '?'));
        chip.appendChild(sm({ className: 'btn btn-sm btn-primary', [P + 'pinconfirm']: '1', onClick() {
          const res = ask.res; lockAsk = null;
          const before = calcAll(clone(inputs)), after = calcAll(clone(res.inputs));
          if (designHash(after) !== designHash(before)) { toast('Not pinned: the pinned design would differ from the current one (please report this).', true); renderAll(); return; }
          if (line) {
            setInputs(res.inputs);
            const l = lineById(line.id); if (l) l.designLock = newLineLock(after, line.id);
          } else setInputs({ ...res.inputs, designLock: newDesignLock(after) });
          toast('Pinned ' + res.total + ' picks and locked' + (line ? ' line ' + (line.name || '') : '') + ' — same design values. Save to keep it.');
          if (onInputChange) onInputChange(); renderAll();
        } }, line ? 'Pin & lock line' : 'Pin & lock'));
        chip.appendChild(sm({ className: 'btn btn-sm btn-ghost', [P + 'lockcancel']: '1', onClick() { lockAsk = null; renderAll(); } }, 'Cancel'));
      } else {
        const n = ask.res.cleared;
        // a line back to auto changes the design too: the design lock goes with it
        const unlocks = line ? (inputs.designLock ? ' & unlock (line and design)' : line.designLock ? ' & unlock' : '') : (inputs.designLock || allLines().some(l => l.designLock) ? ' & unlock' : '');
        chip.appendChild(el('span', { [P + 'lockask']: 'auto', style: { fontWeight: 600, cursor: 'help' },
          title: 'Every override' + (line ? ' of this line' : '') + ' goes back to Auto, including ones picked by hand' + (unlocks ? ', and the lock' + (unlocks.includes('and design') ? 's are' : ' is') + ' removed' : '') + '. The automatic picks may differ from what is drawn now.' },
          n + ' override' + (n !== 1 ? 's' : '') + ' → Auto' + unlocks + '?'));
        chip.appendChild(sm({ className: 'btn btn-sm btn-primary', [P + 'autoconfirm']: '1', onClick() {
          const res = ask.res; lockAsk = null;
          if (line) delete res.inputs.designLock; // the design changes with the line
          setInputs(res.inputs);
          toast(res.cleared + ' override' + (res.cleared !== 1 ? 's' : '') + ' back to Auto' + (line ? ' on line ' + (line.name || '') : '') + ' — not locked. Save to keep it.');
          if (onInputChange) onInputChange(); renderAll();
        } }, 'All to auto'));
        chip.appendChild(sm({ className: 'btn btn-sm btn-ghost', [P + 'lockcancel']: '1', onClick() { lockAsk = null; renderAll(); } }, 'Cancel'));
      }
      return { chip, state: ls };
    }

    function renderSummaryTab() {
      const sec = el('div');

      sec.appendChild(el('div', { className: 'section-header' }, 'Global Configuration'));
      const row1 = el('div', { style: { display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '0.75rem' } });
      const loadTypeBtns = el('div', { style: { display: 'flex', gap: '2px' } });
      ['seismic', 'wind', 'both'].forEach(lt => {
        loadTypeBtns.appendChild(el('button', {
          className: 'btn btn-sm' + (inputs.loadType === lt ? ' btn-primary' : ''), type: 'button',
          onClick() { inputs.loadType = lt; notifyChange(); renderAll(); },
        }, lt.charAt(0).toUpperCase() + lt.slice(1)));
      });
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Load Type'), loadTypeBtns));
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'S', el('sub', null, 'DS')),
        el('input', { className: 'form-input mono', type: 'number', step: 'any', value: numOrBlank(inputs.sds), style: { width: '80px' },
          onChange(e) { inputs.sds = e.target.value; notifyChange(); } })));
      const thicknessBtn = (v, label) => el('button', {
        className: 'btn btn-sm' + (inputs.wallThickness === v ? ' btn-primary' : ''), type: 'button',
        onClick() { inputs.wallThickness = v; notifyChange(); renderAll(); },
      }, label);
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Default Wall'),
        el('div', { style: { display: 'flex', gap: '2px' } }, thicknessBtn('4', '2x4'), thicknessBtn('6', '2x6'))));
      // Wood (schema 13, user 2026-10-13): species (sets the DF/SP or SPF/HF hardware tables), the dimension-lumber
      // grade (NDS Table 4A / 4B: studs, plates, 2x / 4x posts) and the posts & timbers grade (Table 4D: 6x6, 8x6)
      const wood = woodBasis(inputs);
      const woodSelect = (list, value, width, onPick) => {
        const sel = el('select', { className: 'form-select', style: { width }, onChange(e) { onPick(e.target.value); } });
        list.forEach(o => sel.appendChild(el('option', { value: o.id, selected: o.id === value }, o.label)));
        return sel;
      };
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Species (hardware ' + groupLabel(wood.group) + ')'),
        woodSelect(SPECIES, wood.species, '200px', (id) => {
          const sp = speciesOf(id);
          inputs.species = id; inputs.woodGrade = sp.defaults[0]; inputs.postGrade = sp.defaults[1];
          notifyChange(); renderAll();
        })));
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Grade — dimension lumber (NDS ' + wood.dim.table + ')'),
        woodSelect(dimGrades(wood.species), wood.dim.id, '200px', (id) => { inputs.woodGrade = id; notifyChange(); })));
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Grade — posts & timbers 6x6, 8x6 (NDS 4D)'),
        woodSelect(ptGrades(wood.species), wood.pt.id, '200px', (id) => { inputs.postGrade = id; notifyChange(); })));
      const distSelect = el('select', { className: 'form-select', style: { width: '270px' },
        onChange(e) { inputs.distribution = e.target.value; notifyChange(); } });
      DISTRIBUTION_METHODS.forEach(m => {
        const opt = el('option', { value: m.id }, m.label);
        if ((inputs.distribution || 'capacity') === m.id) opt.selected = true;
        distSelect.appendChild(opt);
      });
      row1.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } },
        el('label', { className: 'form-label' }, 'Wall Distribution (default)'), distSelect));
      sec.appendChild(row1);
      sec.appendChild(renderDeflectionSettings());
      sec.appendChild(renderGravitySettings());
      sec.appendChild(renderWswhSettings());

      sec.appendChild(el('div', { style: { fontWeight: '500', fontSize: '0.85rem', marginBottom: '0.25rem' } }, 'Wall Dead Load Types'));
      // Flat Load link (user 2026-12-10): a type may take its psf from a Flat Load assembly (the dead load; wall assemblies
      // listed first) — the column shows only when a Flat Load item is linked (Gravity Loads above)
      const asms = flatLoadAssemblies();
      const WALL_TYPES = ['extWall', 'intWall'];
      const asmOrder = [...asms.filter(a => WALL_TYPES.includes(a.type)), ...asms.filter(a => !WALL_TYPES.includes(a.type))];
      const wdtTbl = el('table', { className: 'dynamic-table', style: { fontSize: '0.85rem', maxWidth: asms.length ? '640px' : '360px' } });
      wdtTbl.appendChild(el('tr', null, el('th', null, 'Name'), asms.length ? el('th', null, 'Flat Load assembly') : null, el('th', null, 'PSF'), el('th', { className: 'row-actions' }, '')));
      (inputs.wallDLTypes || []).forEach((t, i) => {
        const linkedAsm = t.assemblyId ? asms.find(a => a.id === t.assemblyId) : null;
        const asmSel = !asms.length ? null : el('select', { className: 'form-select', 'data-wdtassembly': t.id, style: { width: '240px', fontSize: '0.8rem' }, onChange(e) {
          if (e.target.value) { t.assemblyId = e.target.value; const a = asms.find(x => x.id === t.assemblyId); if (a) { t.psf = String(r4(assemblyDead(a))); if (!t.name) t.name = a.name || ''; } }
          else delete t.assemblyId;
          notifyChange(); renderAll();
        } }, el('option', { value: '' }, '— typed —'),
        ...asmOrder.map(a => el('option', { value: a.id, selected: a.id === t.assemblyId }, (a.name || 'Assembly') + ' — D ' + r4(assemblyDead(a)) + ' psf')),
        ...(t.assemblyId && !linkedAsm ? [el('option', { value: t.assemblyId, selected: true }, '(no longer in Flat Load)')] : []));
        wdtTbl.appendChild(el('tr', null,
          el('td', null, el('input', { type: 'text', value: t.name || '', style: { width: '120px' }, onInput(e) { t.name = e.target.value; notifyChange(); } })),
          asmSel ? el('td', null, asmSel) : null,
          el('td', null, el('input', { type: 'number', step: 'any', value: numOrBlank(t.psf), style: { width: '70px' }, disabled: !!linkedAsm,
            title: linkedAsm ? 'From Flat Load: ' + (linkedAsm.name || 'assembly') + ' dead load (pick "— typed —" to enter it here)' : '',
            onChange(e) { t.psf = e.target.value; notifyChange(); } })),
          el('td', { className: 'row-actions' }, el('button', { className: 'btn btn-ghost btn-sm', type: 'button',
            onClick() { inputs.wallDLTypes.splice(i, 1); notifyChange(); renderAll(); } }, '×')),
        ));
      });
      sec.appendChild(wdtTbl);
      sec.appendChild(el('button', { className: 'btn btn-sm', type: 'button', style: { marginTop: '0.25rem', marginBottom: '1rem' },
        onClick() { inputs.wallDLTypes.push(newWallDLType('', '')); notifyChange(); renderAll(); } }, '+ Wall DL Type'));

      sec.appendChild(el('div', { className: 'section-header' }, 'Levels (top to bottom)'));
      const lvlTbl = el('table', { className: 'dynamic-table', style: { fontSize: '0.85rem' } });
      lvlTbl.appendChild(el('tr', null, el('th', null, ''), el('th', null, 'Level Name'), el('th', null, 'Ftf (ft)'), el('th', null, 'Elev (ft)'), el('th', { title: 'Floor framing at the top of the story: its top plate to the FF above (in). Added to the overturning height of the walls above.' }, 'Floor plate depth (in)'), el('th', null, 'Anchorage'), el('th', { className: 'row-actions' }, '')));
      let elevAccum = 0;
      const elevations = [];
      for (let i = inputs.levels.length - 1; i >= 0; i--) { elevAccum += parseFloat(inputs.levels[i].floorToFloor) || 0; elevations[i] = elevAccum; }
      inputs.levels.forEach((lvl, i) => {
        const isBottom = i === inputs.levels.length - 1;
        if (!lvl.floorClearSpan) lvl.floorClearSpan = '16';
        if (!lvl.anchorageType) lvl.anchorageType = 'auto';
        // Floor plate depth (user 2026-11-10): the floor at the TOP of this story; the top level has none. A blank depth keeps
        // the strap table stored with the story above (floorClearSpan, items saved before the depth existed).
        const above = i > 0 ? inputs.levels[i - 1] : null;
        const spanCell = !above ? el('span', { className: 'mono', title: 'Top level: no floor plate above' }, '—')
          : el('span', null, el('input', { type: 'number', step: 'any', min: '0', value: numOrBlank(lvl.floorPlateDepth), placeholder: '0',
            title: 'Blank = 0 (strap table of ' + (above.name || 'the level above') + ': ' + (above.floorClearSpan || '16') + '" clear span)',
            style: { width: '70px' }, onChange(e) { lvl.floorPlateDepth = e.target.value; notifyChange(); renderAll(); } }), depthBlankNote(lvl.floorPlateDepth));
        const ancSel = el('select', { className: 'form-select', style: { width: '90px', fontSize: '0.8rem' },
          onChange(e) { lvl.anchorageType = e.target.value; notifyChange(); } });
        if (isBottom) {
          ancSel.appendChild(el('option', { value: 'holdown', selected: true }, 'Holdown'));
          ancSel.disabled = true;
        } else {
          [['auto', 'Strap'], ['holdown', 'Holdown']].forEach(([v, label]) => {
            const opt = el('option', { value: v }, label);
            if (lvl.anchorageType === v) opt.selected = true;
            ancSel.appendChild(opt);
          });
        }
        lvlTbl.appendChild(el('tr', null,
          el('td', null,
            el('button', { className: 'btn btn-ghost btn-sm', type: 'button', disabled: i === 0, onClick() { [inputs.levels[i - 1], inputs.levels[i]] = [inputs.levels[i], inputs.levels[i - 1]]; notifyChange(); renderAll(); } }, '▲'),
            el('button', { className: 'btn btn-ghost btn-sm', type: 'button', disabled: i === inputs.levels.length - 1, onClick() { [inputs.levels[i], inputs.levels[i + 1]] = [inputs.levels[i + 1], inputs.levels[i]]; notifyChange(); renderAll(); } }, '▼')),
          el('td', null, el('input', { type: 'text', value: lvl.name || '', placeholder: 'Level name', onInput(e) { lvl.name = e.target.value; notifyChange(); } })),
          el('td', null, el('input', { type: 'number', step: 'any', value: numOrBlank(lvl.floorToFloor), placeholder: '0', style: { width: '70px' }, onChange(e) { lvl.floorToFloor = e.target.value; notifyChange(); renderAll(); } })),
          el('td', { className: 'mono' }, elevations[i] != null ? elevations[i].toFixed(1) : '—'),
          el('td', null, spanCell),
          el('td', null, ancSel),
          el('td', { className: 'row-actions' }, el('button', { className: 'btn btn-ghost btn-sm', type: 'button', onClick() { inputs.levels.splice(i, 1); notifyChange(); renderAll(); } }, '×')),
        ));
      });
      // Ground (not a level): 1st FF to TOC under the bottom story, added to its overturning height (inputs.groundDepth)
      lvlTbl.appendChild(el('tr', null,
        el('td', null, ''),
        el('td', null, el('span', { style: { fontWeight: '600' } }, 'Ground')),
        el('td', { className: 'mono' }, '—'),
        el('td', { className: 'mono' }, '0.0'),
        el('td', null, el('input', { type: 'number', step: 'any', min: '0', value: numOrBlank(inputs.groundDepth), placeholder: '0',
          title: '1st FF to TOC (in): cripple wall or interior wall on a raised floor; usually 0', style: { width: '70px' },
          onChange(e) { inputs.groundDepth = e.target.value; notifyChange(); renderAll(); } }), depthBlankNote(inputs.groundDepth)),
        el('td', null, ''), el('td', { className: 'row-actions' }, '')));
      sec.appendChild(lvlTbl);
      sec.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '0.35rem', maxWidth: '760px' } },
        'Ftf = FF to top plate (the wall height: aspect ratio, deflection, posts). Floor plate depth = floor framing at the top of the story (its top plate to the FF above). '
        + 'Ground = 1st FF to TOC (cripple wall, interior wall on a raised floor; usually 0). Overturning (hardware, chords, forces carried down) uses Ftf + the floor plate depth below the wall. '
        + 'The MSTC strap table is the smallest clear span (16 / 18 / 24") at least that depth.'));
      sec.appendChild(el('button', { className: 'btn btn-sm', type: 'button', style: { marginTop: '0.25rem', marginBottom: '1rem' },
        onClick() { inputs.levels.push(newLevel('')); notifyChange(); renderAll(); } }, '+ Level'));

      sec.appendChild(el('div', { className: 'section-header' }, 'Lateral Loading — All Lines (Unfactored, kips)'));
      sec.appendChild(renderDiaphragmLink());
      sec.appendChild(renderMasterLoadingTable());
      // load cases and combinations at the bottom, below the loading (user 2026-10-01)
      sec.appendChild(designBasisTables(inputs));

      return sec;
    }

    // Assemblies (perTab) of the linked Flat Load item, for the gravity load rows
    function flatLoadAssemblies() {
      const it = (projectItems || []).find(x => x.id === (inputs.refs || {}).flatLoadSource);
      return (it && it.outputs && it.outputs.perTab) || [];
    }

    // Gravity loads: Flat Load link (assembly psf × trib for uniform rows) and the LRFD live-load factor
    function renderGravitySettings() {
      const box = el('div', { style: { marginBottom: '1rem' } });
      box.appendChild(el('div', { className: 'section-header' }, 'Gravity Loads (D / L / Lr)'));
      const row = el('div', { style: { display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' } });
      const flItems = (projectItems || []).filter(it => it.type === 'flat_load_calculator' && !it.archived);
      const flSel = el('select', { className: 'form-select', style: { maxWidth: '480px' }, onChange(e) {
        if (e.target.value) inputs.refs.flatLoadSource = e.target.value; else delete inputs.refs.flatLoadSource;
        notifyChange(); renderAll();
      } });
      flSel.appendChild(el('option', { value: '' }, flItems.length ? '— None —' : 'No Flat Load item in project'));
      flItems.forEach(it => flSel.appendChild(el('option', { value: it.id, selected: inputs.refs.flatLoadSource === it.id }, it.custom_name || it.customName || it.label || 'Flat Load Calculator')));
      row.appendChild(el('div', { className: 'form-group', style: { marginBottom: 0 } }, el('label', { className: 'form-label' }, 'Link to Flat Load Calculator'), flSel));
      const half = el('input', { type: 'checkbox', checked: !!inputs.lrfdHalfL, onChange(e) { inputs.lrfdHalfL = e.target.checked; notifyChange(); renderAll(); } });
      row.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', paddingBottom: '0.4rem' } }, half,
        'LRFD: 0.5L in combos §2.3.1 (3), (4) and §2.3.6 (6) (Lo ≤ 100 psf; not garages or places of public assembly)'));
      box.appendChild(row);
      box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '0.35rem' } },
        'Loads are entered per line and level in each line tab (Gravity Loads, below the elevation): point loads in kips, uniform loads in plf, or in psf × a trib width. A linked uniform row uses the assembly dead psf (D) and live psf (Lr for a roof assembly, L otherwise) × its trib width; changes in the Flat Load item show an update notice.'));
      return box;
    }

    // Strong-Wall WSWH project settings: foundation f'c (panel + anchor tables), SDC and dwelling type (anchor criteria)
    // Foundation concrete strength (user 2026-12-10: no "WSWH" wording here) and the seismic design category the
    // Strong-Wall anchor tables need; SDC comes from the linked Seismic Base Shear item when there is one
    function renderWswhSettings() {
      const box = el('div', { style: { marginBottom: '1rem' } });
      box.appendChild(el('div', { className: 'section-header' }, 'Foundation concrete strength'));
      const row = el('div', { style: { display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' } });
      const field = (label, input) => el('div', { className: 'form-group', style: { marginBottom: 0 } }, el('label', { className: 'form-label' }, label), input);
      const fcSel = el('select', { className: 'form-select', 'data-foundationfc': '1', style: { width: '110px' }, onChange(e) { inputs.wswhFc = e.target.value; notifyChange(); } });
      WSWH_FC.forEach(v => fcSel.appendChild(el('option', { value: v, selected: String(inputs.wswhFc || '2500') === v }, v + ' psi')));
      const bsLinked = !!(inputs.refs || {}).baseShearSource;
      const sdcSel = el('select', { className: 'form-select', 'data-sdc': bsLinked ? 'linked' : 'typed', style: { width: '80px' }, disabled: bsLinked,
        title: bsLinked ? 'From the linked Seismic Base Shear item (a change there shows in the update notice)' : '',
        onChange(e) { inputs.seismicDesignCategory = e.target.value; notifyChange(); } });
      ['', 'A', 'B', 'C', 'D', 'E', 'F'].forEach(v => sdcSel.appendChild(el('option', { value: v, selected: String(inputs.seismicDesignCategory || '') === v }, v || '—')));
      const det = el('input', { type: 'checkbox', checked: !!inputs.detachedOneTwoFamily, onChange(e) { inputs.detachedOneTwoFamily = e.target.checked; notifyChange(); } });
      row.appendChild(field("Foundation f'c", fcSel));
      row.appendChild(field(bsLinked ? 'SDC (from Seismic Base Shear)' : 'SDC (anchor criteria)', sdcSel));
      row.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', paddingBottom: '0.4rem' } }, det, 'Detached one- / two-family dwelling'));
      box.appendChild(row);
      box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '0.35rem' } },
        'Used for the Simpson Strong-Wall panel anchors. ' + (bsLinked ? 'SDC comes from the linked Seismic Base Shear item. ' : 'Link a Seismic Base Shear item (Deflection & Drift) to take SDC from it. ')
        + 'Anchors (Table 06, cracked concrete): SDC A–B any row; SDC C seismic (E) rows unless a detached one- / two-family dwelling; SDC D–F (or blank) E rows. The lightest footing (smallest W, then embedment) that carries T is used.'));
      return box;
    }

    // Sheathing (Ga), Base Shear link (Sds, Cd, Ie, Risk Category), drift limit row, service wind factor
    function renderDeflectionSettings() {
      const box = el('div', { style: { marginBottom: '1rem' } });
      box.appendChild(el('div', { className: 'section-header' }, 'Deflection & Drift'));
      const row = el('div', { style: { display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' } });
      const field = (label, input) => el('div', { className: 'form-group', style: { marginBottom: 0 } }, el('label', { className: 'form-label' }, ...[].concat(label)), input);
      const select = (key, options, width) => {
        const s = el('select', { className: 'form-select', style: { width }, onChange(e) { inputs[key] = e.target.value; notifyChange(); } });
        options.forEach(([v, label]) => { const o = el('option', { value: v }, label); if (String(inputs[key] || '') === v) o.selected = true; s.appendChild(o); });
        return s;
      };
      const numInput = (key, width, placeholder) => el('input', { className: 'form-input mono', type: 'number', step: 'any', value: numOrBlank(inputs[key]), placeholder: placeholder || '', style: { width },
        onChange(e) { inputs[key] = e.target.value; notifyChange(); } });

      row.appendChild(field('Sheathing (Ga)', select('sheathing', SHEATHING_TYPES.map(t => [t.id, t.label]), '110px')));

      const bsItems = (projectItems || []).filter(it => it.type === 'seismic_base_shear' && !it.archived);
      const linkSel = el('select', { className: 'form-select', style: { maxWidth: '480px' }, onChange(e) {
        if (e.target.value) {
          inputs.refs.baseShearSource = e.target.value;
          const linked = bsItems.find(it => it.id === e.target.value);
          if (linked && linked.outputs) for (const [k] of BASE_SHEAR_FIELDS) if (linked.outputs[k] != null) inputs[k] = String(linked.outputs[k]);
        } else {
          delete inputs.refs.baseShearSource;
        }
        notifyChange(); renderAll();
      } });
      linkSel.appendChild(el('option', { value: '' }, bsItems.length ? '— None —' : 'No Base Shear item in project'));
      bsItems.forEach(it => {
        const o = el('option', { value: it.id }, (it.custom_name || it.customName || it.label || 'Seismic Base Shear') + (it.outputs ? ' (Cd=' + it.outputs.cd + ')' : ''));
        if (inputs.refs.baseShearSource === it.id) o.selected = true;
        linkSel.appendChild(o);
      });
      row.appendChild(field('Link to Seismic Base Shear', linkSel));
      row.appendChild(field(['C', el('sub', null, 'd')], numInput('cd', '60px')));
      row.appendChild(field(['I', el('sub', null, 'e')], numInput('ie', '60px')));
      row.appendChild(field(['Ω', el('sub', null, '0'), ' (forces only)'], numInput('omega0', '60px', String(DEFAULT_OMEGA0))));
      row.appendChild(field('Risk Cat.', select('riskCategory', [['', '—'], ['I', 'I'], ['II', 'II'], ['III', 'III'], ['IV', 'IV']], '70px')));
      row.appendChild(field('Drift limit (Table 12.12-1)', select('driftRow', DRIFT_ROWS.map(r => [r.id, r.label]), '260px')));
      if (inputs.loadType === 'wind' || inputs.loadType === 'both') {
        row.appendChild(field(['Service wind α', el('sub', null, 's')], numInput('alphaS', '70px', 'blank = skip')));
        row.appendChild(field(['Wind drift limit h', el('sub', null, 'sx'), ' / n (report only)'], numInput('windDriftLimit', '60px', '400')));
      }
      box.appendChild(row);
      const byp = el('input', { type: 'checkbox', checked: !!inputs.driftBypass, onChange(e) { inputs.driftBypass = e.target.checked; notifyChange(); renderAll(); } });
      box.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', marginTop: '0.4rem' } }, byp,
        'Bypass the drift check (report only): no drift upsizing of the nailing, and drift NG does not fail a line. Each line can override this.'));
      const lim = driftLimit(inputs.driftRow, inputs.riskCategory);
      box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '0.35rem' } },
        'Deflection per SDPWS 2021 Eq. 4.3-1 at 1.0E (ρ = 1), ' + sheathingLabel(inputs.sheathing) + ' Ga. δx = Cd·δxe/Ie; allowable Δa = '
        + (lim != null ? lim + '·h_sx' : '— (set Risk Category)') + '. When the drift check is on, auto nailing is raised until every story passes (walls then show "governed by drift"). Linked values show an update notice when the Base Shear item changes.'));
      return box;
    }

    // Diaphragm Analysis items (one per level) that supply the line loads. Only written when one is ticked.
    // A linked DA item's results as they are now (recalculated from the saved items, once per save) — from the item form
    // (user 2026-12-10: no "open and save it once"); its stored results when the form gives no hook (tests, old callers)
    function daOutputs(it) {
      return hooks && hooks.currentOutputsOf ? hooks.currentOutputsOf(it) : (it && it.outputs) || null;
    }
    // New line from a plan grid (user 2026-12-10): the grids of the linked DA items (or the adopted copy) across this
    // direction that no line uses yet; null when there are none (not linked / no grids)
    function linkedDaSources() {
      const ids = (inputs.refs || {}).diaphragmSources || [];
      if (!ids.length) return [];
      const ref = shearWallDesign.refs.find(r => r.key === 'diaphragmSources');
      return diaphragmItems().filter(it => ids.includes(it.id)).map(it => ({ id: it.id, ...ref.extract(daOutputs(it) || {}),
        gridsFrom: (((it.inputs || {}).refs || {}).gridSource) || null }));
    }
    function gridAddSelect(dir, after) {
      if (!planLinkOn(inputs) && !((inputs.refs || {}).diaphragmSources || []).length) return null;
      const { grids, total } = gridChoicesForDir(inputs, dir, planLinkOn(inputs) ? [] : linkedDaSources());
      if (!total) return null;
      // every grid across this direction already has a line: shown greyed so the picker is not missed
      if (!grids.length) return el('select', { className: 'form-select', 'data-gridline': dir.id, disabled: true, style: { width: 'auto', fontSize: '0.8rem' },
        title: 'Every grid across ' + (dir.name || 'this direction') + ' already has a line' }, el('option', { value: '' }, '+ ' + (dir.name || 'Line') + ' from grid… (all ' + total + ' grids used)'));
      return el('select', { className: 'form-select', 'data-gridline': dir.id, style: { width: 'auto', fontSize: '0.8rem' },
        title: 'Add a line on a grid of the Diaphragm Analysis plan: named after the grid' + (planLinkOn(inputs) ? ', its start and length from the grid' : ', its length from the grid'),
        onChange(e) {
          const g = grids.find(x => x.name === e.target.value);
          if (!g) return;
          const nw = lineFromGrid(inputs, newLine(''), g);
          dir.lines.push(nw);
          if (after) after(nw);
          notifyChange(); renderAll();
        } }, el('option', { value: '' }, '+ ' + (dir.name || 'Line') + ' from grid…'), ...grids.map(g => el('option', { value: g.name }, 'Grid ' + g.name)));
    }

    function diaphragmItems() {
      return (projectItems || []).filter(it => (it.type === 'diaphragm_analysis' || it.type === 'transfer_diaphragm') && !it.archived);
    }
    function linkedLoadLevels() {
      const ids = (inputs.refs || {}).diaphragmSources || [];
      const names = diaphragmItems().filter(it => ids.includes(it.id)).map(it => String(((it.inputs || {}).level || {}).name || '').trim().toLowerCase());
      return new Set((inputs.levels || []).filter(l => names.includes(String(l.name || '').trim().toLowerCase())).map(l => l.id));
    }
    function renderDiaphragmLink() {
      const items = diaphragmItems();
      const box = el('div', { style: { margin: '0 0 0.75rem' } });
      if (!items.length) return box;
      const ids = (inputs.refs || {}).diaphragmSources || [];
      box.appendChild(el('div', { style: { fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' } }, 'Line loads from Diaphragm Analysis (one item per level)'));
      for (const it of items) {
        const lvName = ((it.inputs || {}).level || {}).name || '';
        const match = (inputs.levels || []).some(l => String(l.name || '').trim().toLowerCase() === String(lvName).trim().toLowerCase());
        const cb = el('input', { type: 'checkbox', checked: ids.includes(it.id), onChange(e) {
          if (!inputs.refs) inputs.refs = {};
          const next = (inputs.refs.diaphragmSources || []).filter(x => x !== it.id);
          if (e.target.checked) next.push(it.id);
          if (next.length) inputs.refs.diaphragmSources = next; else delete inputs.refs.diaphragmSources;
          notifyChange(); renderAll();
        } });
        box.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem' } }, cb,
          (it.custom_name || it.customName || it.label || 'Diaphragm Analysis') + ' — level "' + (lvName || '?') + '"',
          match ? null : el('span', { style: { color: 'var(--fail)' } }, ' (no level of this name here)'),
          // a ticked DA that does not pass (user 2026-12-10): fixed there; its loads are not taken until it passes
          ids.includes(it.id) && daSourceFails(shearWallDesign.refs.find(r => r.key === 'diaphragmSources').extract(daOutputs(it) || {}))
            ? el('span', { 'data-dafails': '1', style: { color: 'var(--fail)', fontWeight: 600 } }, ' — does not pass: fix it there (its loads wait until it passes)') : null));
      }
      box.appendChild(el('div', { style: { fontSize: '0.78rem', color: 'var(--ink-tertiary)', marginTop: '0.25rem' } },
        'Ticked: the 1.0E / 1.0W line loads of that level come from the Diaphragm Analysis item (greyed out below), and that item takes its walls from this one — one tick links both ways. A change there shows an update notice here. Lines and levels are matched by name.'));
      if (ids.length || planLinkOn(inputs)) box.appendChild(renderPlanGridLink(items.filter(it => ids.includes(it.id))));
      if (ids.length && transferOn(inputs)) { const tb = renderTransferBalance(items.filter(it => ids.includes(it.id))); if (tb) box.appendChild(tb); }
      return box;
    }

    // B4 (user 2026-11-05, step 7): per floor, the story shear this item hands to the diaphragm (walls that end at the
    // floor) against what that level's Diaphragm Analysis item took (its transferIn). Shown only when something is handed.
    function renderTransferBalance(ticked) {
      let out;
      try { out = calcAll(JSON.parse(JSON.stringify(inputs))); } catch (e) { return null; }
      const handed = (out.perDirection || []).flatMap(d => (d.perLine || []).flatMap(l => (l.transfer || []).map(t => ({ ...t, line: l.lineName }))));
      if (!handed.length) return null;
      const box = el('div', { 'data-transferbalance': '1', style: { marginTop: '0.5rem', fontSize: '0.8rem' } });
      box.appendChild(el('div', { style: { fontWeight: 600, marginBottom: '0.2rem' } }, 'Walls that end at a floor → diaphragm (transfer balance, 1.0E)'));
      const floors = [...new Set(handed.map(t => t.belowName))];
      for (const fl of floors) {
        const h = handed.filter(t => t.belowName === fl);
        const sumH = h.reduce((a, t) => a + (t.E || 0), 0);
        const da = ticked.find(it => String(((it.inputs || {}).level || {}).name || '').trim().toLowerCase() === String(fl).trim().toLowerCase());
        const daOut = da ? daOutputs(da) : null;
        const took = daOut && Array.isArray(daOut.transferIn) ? daOut.transferIn.filter(t => t.kind === 'E').reduce((a, t) => a + (t.V || 0), 0) : null;
        const ok = took !== null && Math.abs(took - sumH) <= Math.max(0.005, 0.001 * Math.abs(sumH));
        box.appendChild(el('div', { style: { color: took === null ? 'var(--warn, #b45309)' : ok ? 'var(--ink-secondary)' : 'var(--fail)' } },
          fl + ': handed over ' + sumH.toFixed(2) + ' k (lines ' + [...new Set(h.map(t => t.line))].join(', ') + ') · '
          + (took === null ? 'no ticked Diaphragm Analysis item of level "' + fl + '" takes it' : (da.custom_name || da.customName || da.label || 'Diaphragm Analysis') + ' took ' + took.toFixed(2) + ' k ' + (ok ? '✓' : '✗ — check that item (its walls above / collectors)'))));
      }
      return box;
    }

    // Grid link (user 2026-11-05): copy the plan grids of a linked DA item, fix each line's start on the plan, draw the
    // crossing grids and each level's diaphragm stretch on the elevations. Written only when the engineer adopts it.
    function renderPlanGridLink(ticked) {
      const ref = shearWallDesign.refs.find(r => r.key === 'diaphragmSources');
      // gridsFrom: the DA item whose grids this one uses (shared grids), from its definition (also for items saved before)
      const sources = sourcesWithPlan(ticked.map(it => { const o = daOutputs(it) || {}; return { id: it.id, name: it.custom_name || it.customName || it.label || 'Diaphragm Analysis', ...ref.extract(o),
        gridsFrom: (((it.inputs || {}).refs || {}).gridSource) || o.gridsFrom || null }; }));
      // levels that share one grid are one choice: the owner, named with the levels that use its grids
      const choices = sources.filter(s => !sources.some(o => o.id === s.gridsFrom))
        .map(s => ({ ...s, users: sources.filter(o => o.gridsFrom === s.id) }));
      const choiceName = c => c.name + ' — level "' + (c.level || '?') + '"' + (c.users.length ? ', shared with ' + c.users.map(u => u.name).join(', ') : '');
      const box = el('div', { 'data-gridlink': '1', style: { marginTop: '0.5rem', padding: '0.5rem', border: '1px dashed var(--border)', borderRadius: '6px' } });
      box.appendChild(el('div', { style: { fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' } }, 'Plan grids (grid link with Diaphragm Analysis)'));
      const note = t => el('div', { style: { fontSize: '0.78rem', color: 'var(--ink-tertiary)', marginTop: '0.25rem' } }, t);
      if (!planLinkOn(inputs)) {
        if (!sources.length) { box.appendChild(note('The ticked Diaphragm Analysis items have no grids yet — draw them there first.')); return box; }
        let pick = defaultSourceId(inputs, sources);
        if (!choices.some(c => c.id === pick)) pick = choices.length ? choices[0].id : pick;
        const sel = choices.length > 1
          ? el('select', { className: 'form-select', 'data-gridsource': '1', style: { width: 'auto' }, onChange(e) { pick = e.target.value; } },
            ...choices.map(c => el('option', { value: c.id, selected: c.id === pick }, choiceName(c))))
          : el('span', { 'data-gridsource': '1', style: { fontSize: '0.82rem', fontWeight: 600 } }, choices.length ? choiceName(choices[0]) : '—');
        box.appendChild(el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } }, el('span', { style: { fontSize: '0.82rem' } }, 'Grids from'), sel,
          el('button', { type: 'button', className: 'btn btn-sm btn-primary', 'data-adoptgrids': '1', onClick() { if (adoptPlanLink(inputs, sources, pick)) { notifyChange(); renderAll(); } } }, 'Adopt plan grids')));
        if (choices.length > 1) box.appendChild(note('These levels have grids of their own. To use one grid for all levels, open a Diaphragm Analysis item → Grids & outline → "shared from" another item.'));
        box.appendChild(note("Adopt: each line gets a fixed start on the plan (the start that Diaphragm Analysis uses today, so no wall moves), the elevations show the grids that cross the line and each level's diaphragm stretch, and the line length becomes only how far the line is drawn. Nothing changes until you adopt."));
        return box;
      }
      const src = choices.find(c => c.id === inputs.planLink.sourceId) || sources.find(s => s.id === inputs.planLink.sourceId);
      box.appendChild(el('div', { style: { fontSize: '0.82rem' } }, 'Grids from ' + (src ? (src.users ? choiceName(src) : src.name + ' (level "' + (src.level || '?') + '")') : 'a Diaphragm Analysis item that is not ticked now — the copy is kept')
        + ' · ' + inputs.planLink.grids.length + " grids. Each line's start is set in its line header (\"Starts at\")."));
      const differ = [];
      for (const d of inputs.directions || []) for (const line of d.lines || []) {
        const start = parseFloat(line.planOrigin);
        const off = originsBySource(sources).filter(o => o.lineId === line.id && Number.isFinite(start) && Math.abs(o.origin - start) > 1e-4);
        if (off.length) differ.push((line.name || '?') + ': ' + off.map(o => o.level + ' ' + o.origin).join(', ') + ' (start here ' + start + ')');
      }
      if (differ.length) box.appendChild(el('div', { style: { fontSize: '0.78rem', color: 'var(--warn, #b45309)', marginTop: '0.25rem' } },
        'Diaphragm Analysis still shows another start for: ' + differ.join('; ') + ' — save this item so Diaphragm Analysis takes the start from here.'));
      box.appendChild(el('button', { type: 'button', className: 'btn btn-ghost btn-sm', style: { marginTop: '0.35rem' }, 'data-dropgrids': '1',
        onClick() { dropPlanLink(inputs); notifyChange(); renderAll(); } }, 'Remove grid link'));
      box.appendChild(note('Remove: the copy and the line starts are deleted; positions stay as they are (Diaphragm Analysis goes back to its own line origins).'));
      return box;
    }

    function renderMasterLoadingTable() {
      const linkedLv = linkedLoadLevels();
      const showE = inputs.loadType === 'seismic' || inputs.loadType === 'both';
      const showW = inputs.loadType === 'wind' || inputs.loadType === 'both';
      const tbl = el('table', { className: 'dynamic-table', style: { fontSize: '0.85rem' } });
      const hdr = el('tr', null, el('th', null, 'Dir'), el('th', null, 'Line'), el('th', null, 'Level'));
      if (showE) hdr.appendChild(el('th', null, '1.0E (kip)'));
      if (showW) hdr.appendChild(el('th', null, '1.0W (kip)'));
      hdr.appendChild(el('th', { className: 'row-actions' }, ''));
      tbl.appendChild(hdr);

      // one tab per direction (user 2026-12-15): N-S / E-W, each with its lines in natural order of their names
      if (!inputs.directions.some(d => d.id === setupDirTab)) setupDirTab = (inputs.directions[0] || {}).id || null;
      const shownDirs = inputs.directions.filter(d => d.id === setupDirTab);
      const dirTabs = el('div', { 'data-setupdirtabs': '1', style: { display: 'flex', gap: '2px', marginBottom: '0.5rem' } },
        ...inputs.directions.map(d => el('button', { type: 'button', 'data-setupdir': d.id, className: 'btn btn-sm' + (d.id === setupDirTab ? ' btn-primary' : ''),
          onClick() { setupDirTab = d.id; renderAll(); } }, (d.name || 'Direction') + ' (' + d.lines.length + ')')));

      for (const dir of shownDirs) {
        for (const line of [...dir.lines].sort(byName)) {
          if (!line.levelLoads) line.levelLoads = {};
          for (let li = 0; li < inputs.levels.length; li++) {
            const lvl = inputs.levels[li];
            if (!line.levelLoads[lvl.id]) line.levelLoads[lvl.id] = { seismic: '', wind: '' };
            const entry = line.levelLoads[lvl.id];
            const isFirstLvl = li === 0;
            const nameCell = isFirstLvl
              ? el('td', null, el('input', { type: 'text', value: line.name || '', placeholder: 'Line name', style: { width: '100px', fontWeight: '500' },
                  onInput(e) { line.name = e.target.value; notifyChange(); },
                  onChange() { renderAll(); } })) // re-sorted once the name is entered
              : el('td');
            const row = el('tr', null,
              el('td', { style: { color: isFirstLvl ? 'var(--ink)' : 'var(--ink-tertiary)', fontWeight: isFirstLvl ? '500' : 'normal' } }, isFirstLvl ? (dir.name || '?') : ''),
              nameCell,
              el('td', null, lvl.name || '?'));
            const fromDa = linkedLv.has(lvl.id);
            const daTitle = fromDa ? 'From the linked Diaphragm Analysis item of this level' : '';
            if (showE) row.appendChild(el('td', null, el('input', { type: 'number', step: 'any', value: numOrBlank(entry.seismic), disabled: fromDa, title: daTitle, style: { width: '80px' }, onChange(e) { entry.seismic = e.target.value; notifyChange(); } })));
            if (showW) row.appendChild(el('td', null, el('input', { type: 'number', step: 'any', value: numOrBlank(entry.wind), disabled: fromDa, title: daTitle, style: { width: '80px' }, onChange(e) { entry.wind = e.target.value; notifyChange(); } })));
            row.appendChild(el('td', { className: 'row-actions' }));
            tbl.appendChild(row);
          }
        }
        if (dir.lines.length === 0) {
          const span = showE && showW ? 6 : 5;
          tbl.appendChild(el('tr', null, el('td', { colSpan: span, style: { color: 'var(--ink-tertiary)', fontStyle: 'italic' } }, dir.name + ': no lines yet')));
        }
      }

      const wrapper = el('div');
      wrapper.appendChild(dirTabs);
      wrapper.appendChild(el('div', { className: 'table-scroll' }, tbl));

      const addBtns = el('div', { style: { display: 'flex', gap: '0.5rem', marginTop: '0.5rem' } });
      for (const dir of shownDirs) {
        addBtns.appendChild(el('button', { className: 'btn btn-sm', type: 'button',
          onClick() { dir.lines.push(newLine('')); notifyChange(); renderAll(); } },
          '+ ' + (dir.name || 'Direction') + ' Line'));
        const gs = gridAddSelect(dir);
        if (gs) addBtns.appendChild(gs);
      }
      wrapper.appendChild(addBtns);
      return wrapper;
    }

    function renderHardwareTab() {
      return renderHardwareTabView(inputs, hardwareView, renderAll);
    }

    function renderDirectionTab(dir) {
      const sec = el('div');
      const hdr = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem', flexWrap: 'wrap' } });
      hdr.appendChild(el('strong', null, 'Direction:'));
      hdr.appendChild(el('input', { className: 'form-input', type: 'text', value: dir.name || '', style: { width: '80px', fontWeight: '600' },
        onInput(e) { dir.name = e.target.value; notifyChange(); renderAll(); } }));
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0, marginLeft: '0.5rem' } }, 'ρ ='));
      hdr.appendChild(el('input', { className: 'form-input mono', type: 'number', step: 'any', value: numOrBlank(dir.rho), style: { width: '60px' },
        onChange(e) { dir.rho = e.target.value; notifyChange(); } }));
      sec.appendChild(hdr);

      if (dir.lines.length === 0) {
        sec.appendChild(el('div', { className: 'empty-state', style: { padding: '2rem', textAlign: 'center' } }, 'No gridlines yet. Add one from the Summary tab or below.'));
        sec.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem' } },
          el('button', { className: 'btn btn-sm', type: 'button', onClick() { dir.lines.push(newLine('')); notifyChange(); renderAll(); } }, '+ Add Line'),
          gridAddSelect(dir)));
        return sec;
      }

      const lineTabKey = 'dir-' + dir.id;
      if (!activeDirLineTabs[lineTabKey] || !dir.lines.find(l => l.id === activeDirLineTabs[lineTabKey])) {
        activeDirLineTabs[lineTabKey] = dir.lines[0].id;
      }

      const lineBar = el('div', { style: { display: 'flex', gap: '2px', marginBottom: '0.75rem', flexWrap: 'wrap' } });
      for (const line of dir.lines) {
        const isActive = activeDirLineTabs[lineTabKey] === line.id;
        lineBar.appendChild(el('button', {
          className: 'btn btn-sm' + (isActive ? ' btn-primary' : ''), type: 'button', 'data-linetab': line.id,
          onClick() { activeDirLineTabs[lineTabKey] = line.id; renderAll(); },
        }, line.name || line.id));
      }
      lineBar.appendChild(el('button', { className: 'btn btn-sm btn-ghost', type: 'button',
        onClick() { dir.lines.push(newLine('')); const nw = dir.lines[dir.lines.length - 1]; activeDirLineTabs[lineTabKey] = nw.id; notifyChange(); renderAll(); } }, '+'));
      const gsel = gridAddSelect(dir, nw => { activeDirLineTabs[lineTabKey] = nw.id; });
      if (gsel) lineBar.appendChild(gsel);
      // line lock (user 2026-12-10): right end of this line's tab row
      const lockLine = dir.lines.find(l => l.id === activeDirLineTabs[lineTabKey]);
      if (lockLine) lineBar.appendChild(renderLockBar(lockLine).chip);
      sec.appendChild(lineBar);

      const activeLine = dir.lines.find(l => l.id === activeDirLineTabs[lineTabKey]);
      if (activeLine) sec.appendChild(renderLineContent(activeLine, dir));

      return sec;
    }

    function previewTC(line, dir) {
      if (!elevationHandle) return;
      const outputs = calcAll(inputs);
      const dirOut = (outputs.perDirection || []).find(d => d.dirId === dir.id);
      if (!dirOut) return;
      const lineOut = (dirOut.perLine || []).find(l => l.lineId === line.id);
      if (!lineOut) return;
      elevationHandle.showResults(lineOut);
    }

    // §4 (user 2026-12-14): a line that shares load with other lines through a DA offset line of resistance — when the
    // walls of that group differ from the saved item, the DA loads of every line in it change after saving
    function sharedLineNote(line) {
      if (!((inputs.refs || {}).diaphragmSources || []).length) return null;
      const groups = [];
      for (const src of linkedDaSources()) for (const g of src.sharedLines || []) if (g.lineIds.includes(line.id)) groups.push({ ...g, source: src.id });
      if (!groups.length) return null;
      const saved = hooks && hooks.savedInputs ? hooks.savedInputs() : null;
      const lineOf = (def, id) => ((def && def.directions) || []).flatMap(d => d.lines || []).find(l => l.id === id);
      const wallsKey = (def, id) => JSON.stringify(((lineOf(def, id) || {}).walls || []).map(w => [w.id, w.levelId, w.position, w.length, w.nailingPattern, w.systemType, w.method, w.wswhWidth, w.openings]));
      const changed = groups.filter(g => !saved || g.lineIds.some(id => wallsKey(inputs, id) !== wallsKey(saved, id)));
      if (!changed.length) return null;
      const names = [...new Set(changed.flatMap(g => g.lineIds.map(id => (lineOf(inputs, id) || {}).name || id)))];
      const daName = id => { const it = diaphragmItems().find(x => x.id === id); return it ? (it.custom_name || it.customName || it.label || 'Diaphragm Analysis') : 'Diaphragm Analysis'; };
      return el('div', { 'data-sharednote': line.id, style: { margin: '0 0 0.5rem', padding: '0.35rem 0.6rem', borderLeft: '3px solid var(--stale, #b7791f)', background: 'var(--stale-bg, #fffbeb)', fontSize: '0.8rem' } },
        '⚠ Lines ' + names.join(', ') + ' share their load through the offset line of resistance ' + [...new Set(changed.map(g => g.name))].join(', ')
        + ' (' + [...new Set(changed.map(g => daName(g.source)))].join(', ') + '). A wall change on one of them changes the Diaphragm Analysis loads of all of them: '
        + 'after saving, press "Update from linked items", then check every line of the group.');
    }

    // Item 2 (user 2026-12-14): wall height of this line per story; blank = the story's floor-to-floor height (Setup)
    // Item 2 (user 2026-12-14 / 12-15): wall height of this line per story. The box shows the height in use (the story's
    // floor-to-floor height by default), so the arrows step from it; a value different from the story height is an
    // override — ✎ beside it and a warning under the row. The elevation and preview follow without a page redraw.
    let lineElevLevels = null; // the open line's elevation levels (private array, refreshed on a height change)
    function lineHeightRow(line, dir) {
      const wrap = el('div', { 'data-lineheights': line.id, style: { marginBottom: '0.5rem' } });
      const row = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.85rem' } });
      const warn = el('div', { 'data-lineheightwarn': line.id, style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '0.25rem' } });
      row.appendChild(el('span', { className: 'form-label', style: { marginBottom: 0 },
        title: 'Height of the walls of this line at each story: overturning, h/b, deflection, story drift, wall weight, post length and the elevation. Default = the story floor-to-floor height (Setup).' }, 'Wall height (ft):'));
      const pens = {};
      const fillWarn = () => {
        const own = inputs.levels.filter(l => lineHeightOverride(line, l.id) != null);
        for (const l of inputs.levels) pens[l.id].hidden = lineHeightOverride(line, l.id) == null;
        warn.hidden = !own.length;
        warn.textContent = own.length ? 'ⓘ Wall height set for this line: ' + own.map(l => (l.name || '?') + ' ' + lineHeightOverride(line, l.id) + ' ft (story ' + (numOrBlank(l.floorToFloor) || '—') + ' ft)').join(', ')
          + '. The results of this line use it.' : '';
      };
      for (const lvl of inputs.levels) {
        pens[lvl.id] = el('span', { 'data-lineheightpen': lvl.id, title: 'Changed on this line (story ' + (numOrBlank(lvl.floorToFloor) || '—') + ' ft)', style: { color: 'var(--accent)' } }, '✎');
        const shown = lineHeightOverride(line, lvl.id) ?? numOrBlank(lvl.floorToFloor);
        row.appendChild(el('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '0.25rem' } }, (lvl.name || '?') + ' ',
          el('input', { className: 'form-input mono', type: 'number', step: '0.5', min: '0', 'data-lineheight': lvl.id, value: shown ?? '',
            title: 'Story height ' + (numOrBlank(lvl.floorToFloor) || '—') + ' ft', style: { width: '70px' },
            onChange(e) {
              const v = parseFloat(e.target.value), story = parseFloat(lvl.floorToFloor);
              if (!line.wallHeights) line.wallHeights = {};
              if (!(v > 0) || (Number.isFinite(story) && Math.abs(v - story) < 1e-9)) {
                delete line.wallHeights[lvl.id];
                if (!(v > 0)) e.target.value = numOrBlank(lvl.floorToFloor) ?? '';
              } else line.wallHeights[lvl.id] = String(v);
              if (!Object.keys(line.wallHeights).length) delete line.wallHeights;
              fillWarn();
              notifyChange();
              if (lineElevLevels && elevationHandle) {
                lineElevLevels.splice(0, lineElevLevels.length, ...lineLevels(inputs.levels, line));
                elevationHandle.drawSVG();
                if (elevationHandle.hasResults) previewTC(line, dir);
              }
            } }), pens[lvl.id]));
      }
      wrap.appendChild(row);
      wrap.appendChild(warn);
      fillWarn();
      return wrap;
    }

    function renderLineContent(line, dir) {
      const panel = el('div', { style: { border: '1px solid var(--border-light)', borderRadius: '6px', padding: '0.75rem' } });
      // the note follows every edit (the elevation editor changes walls without a full redraw)
      const sharedSlot = el('div', { 'data-sharedslot': line.id });
      const fillShared = () => { clearEl(sharedSlot); const n = sharedLineNote(line); if (n) sharedSlot.appendChild(n); };
      fillShared();
      refreshSharedNote = fillShared;
      panel.appendChild(sharedSlot);

      const hdr = el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem', flexWrap: 'wrap' } });
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 } }, 'Line Name:'));
      hdr.appendChild(el('input', { className: 'form-input', type: 'text', value: line.name || '', placeholder: 'Line name', style: { width: '120px', fontWeight: '600' },
        onInput(e) {
          line.name = e.target.value; notifyChange();
          // the line's tab and the results title follow the name as it is typed (user 2026-12-15)
          for (const b of container.querySelectorAll('[data-linetab="' + line.id + '"]')) b.textContent = line.name || line.id;
          for (const t of container.querySelectorAll('[data-lineresultstitle="' + line.id + '"]')) t.textContent = 'Line Results — ' + (dir.name || '') + ' / ' + (line.name || '');
        } }));
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 } }, 'Length (ft):'));
      // grid link (adopted): the length comes from the plan — start to the end of the longest diaphragm stretch on the line
      const planLen = planLinkOn(inputs) ? planLineLength(inputs, line) : null;
      if (planLen !== null) hdr.appendChild(el('span', { className: 'mono', 'data-planlength': line.id, title: 'From the plan: line start to the end of the longest diaphragm stretch on this line over all levels (Diaphragm Analysis), never shorter than the farthest element' }, String(planLen) + ' (plan)'));
      else hdr.appendChild(el('input', { className: 'form-input mono', type: 'number', step: 'any', value: numOrBlank(line.totalLength), style: { width: '80px' },
        onChange(e) { line.totalLength = e.target.value; notifyChange(); if (elevationHandle) elevationHandle.drawSVG(); } }));
      // grid link (only after "Adopt plan grids"): the line start on the plan; moving it keeps every element in place
      if (planLinkOn(inputs)) {
        const L = inputs.planLink.lines[line.id];
        const axisTxt = L ? (L.axis === 'x' ? 'y' : 'x') : 'plan';
        const setStart = v => { if (!Number.isFinite(parseFloat(v))) return; moveLineStart(line, v); syncLineLength(inputs, line); notifyChange(); renderAll(); };
        hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 }, title: 'Plan coordinate of position 0 of this line (' + axisTxt + '). Walls, posts, beams and loads keep their place on the plan when it changes.' }, 'Starts at ' + axisTxt + ':'));
        hdr.appendChild(el('input', { className: 'form-input mono', type: 'number', step: 'any', 'data-linestart': line.id, value: line.planOrigin ?? '', style: { width: '70px' },
          onChange(e) { setStart(e.target.value); } }));
        const crossAll = L ? inputs.planLink.grids.filter(g => g.axis === (L.axis === 'x' ? 'y' : 'x') && !g.ref).sort(byName) : [];
        if (crossAll.length) hdr.appendChild(el('select', { className: 'form-select', style: { width: 'auto', fontSize: '0.8rem' }, title: 'Start the line at a grid',
          onChange(e) { if (e.target.value !== '') setStart(e.target.value); } },
          el('option', { value: '' }, 'at grid…'), ...crossAll.map(g => el('option', { value: String(g.at) }, g.name + ' (' + g.at + ')'))));
        if (!L) hdr.appendChild(el('span', { style: { fontSize: '0.75rem', color: 'var(--fail)' } }, 'no grid for this line in the copied plan'));
      }
      const ltSel = el('select', { className: 'form-select', style: { width: '80px', fontSize: '0.8rem' },
        onChange(e) { line.wallThickness = e.target.value; notifyChange(); } });
      ltSel.appendChild(el('option', { value: '' }, 'Default'));
      [['4', '2x4'], ['6', '2x6']].forEach(([v, label]) => {
        const opt = el('option', { value: v }, label);
        if (line.wallThickness === v) opt.selected = true;
        ltSel.appendChild(opt);
      });
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 } }, 'Wall:'));
      hdr.appendChild(ltSel);
      const distSel = el('select', { className: 'form-select', style: { width: '170px', fontSize: '0.8rem' },
        onChange(e) {
          line.distribution = e.target.value; notifyChange();
          if (elevationHandle && elevationHandle.hasResults) previewTC(line, dir);
        } });
      const projDefault = DISTRIBUTION_METHODS.find(m => m.id === lineDistribution(inputs, {})) || DISTRIBUTION_METHODS[0];
      [['', 'Default (' + (projDefault.id === 'deflection' ? 'Deflection' : 'Capacity') + ')'], ['capacity', 'Wall capacity'], ['deflection', 'Deflection (equal δ)']].forEach(([v, label]) => {
        const opt = el('option', { value: v }, label);
        if ((line.distribution || '') === v) opt.selected = true;
        distSel.appendChild(opt);
      });
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 } }, 'Distribution:'));
      hdr.appendChild(distSel);
      const driftSel = el('select', { className: 'form-select', style: { width: '190px', fontSize: '0.8rem' },
        onChange(e) { line.driftBypass = e.target.value; notifyChange(); if (elevationHandle && elevationHandle.hasResults) previewTC(line, dir); } });
      const projDrift = lineDriftMode(inputs, {});
      [['', 'Default (' + (projDrift === 'bypass' ? 'bypass' : 'check & size') + ')'], ['check', 'Check & size for drift'], ['bypass', 'Bypass (report only)']].forEach(([v, label]) =>
        driftSel.appendChild(el('option', { value: v, selected: (line.driftBypass || '') === v }, label)));
      hdr.appendChild(el('label', { className: 'form-label', style: { marginBottom: 0 } }, 'Drift:'));
      hdr.appendChild(driftSel);
      const previewBtn = el('button', { className: 'btn btn-sm', type: 'button',
        onClick() {
          if (elevationHandle && elevationHandle.hasResults) {
            elevationHandle.clearResults();
            previewBtn.textContent = 'Preview T/C';
          } else {
            previewTC(line, dir);
            previewBtn.textContent = 'Clear Preview';
          }
        } }, 'Preview T/C');
      hdr.appendChild(previewBtn);

      const copyFromSel = el('select', { className: 'form-select', style: { width: 'auto', minWidth: '110px', fontSize: '0.8rem' } });
      copyFromSel.appendChild(el('option', { value: '' }, 'Copy from…'));
      inputs.levels.forEach(lvl => {
        const wallCount = (line.walls || []).filter(w => w.levelId === lvl.id).length;
        if (wallCount > 0) copyFromSel.appendChild(el('option', { value: lvl.id }, (lvl.name || '?') + ' (' + wallCount + ')'));
      });
      const copyToSel = el('select', { className: 'form-select', style: { width: '90px', fontSize: '0.8rem' } });
      copyToSel.appendChild(el('option', { value: '' }, '→ to…'));
      inputs.levels.forEach(lvl => { copyToSel.appendChild(el('option', { value: lvl.id }, lvl.name || '?')); });
      const copyBtn = el('button', { className: 'btn btn-sm', type: 'button', onClick() {
        const fromId = copyFromSel.value;
        const toId = copyToSel.value;
        if (!fromId || !toId || fromId === toId) return;
        const sourceWalls = (line.walls || []).filter(w => w.levelId === fromId);
        if (!sourceWalls.length) return;
        for (const sw of sourceWalls) {
          line.walls.push({
            id: newWallId(), mark: nextWallMark(), levelId: toId,
            position: sw.position, length: sw.length,
            wallDLTypeId: sw.wallDLTypeId || '', nailingPattern: sw.nailingPattern || '',
            ...wallOpeningDefaults(),
            method: sw.method || 'segmented', narrowPier: !!sw.narrowPier,
            openings: (sw.openings || []).map(o => ({ ...o, id: newOpeningId() })),
            ...wallSystemDefaults(),
            systemType: sw.systemType || 'sheathed', wswhWidth: sw.wswhWidth || '18', wswhJoist: sw.wswhJoist || '12',
            wswhFloorDepth: sw.wswhFloorDepth || '12',
            ...(sw.systemType === 'smf' ? { frameType: sw.frameType || 'SMF' } : {}), // moment frame copied as a frame
            // a WSWH copied to an upper story becomes the 2nd-story panel of a stack
            wswhCondition: toId === inputs.levels[inputs.levels.length - 1].id ? (sw.wswhCondition === 'stackedUpper' ? 'concrete' : sw.wswhCondition || 'concrete') : 'stackedUpper',
          });
        }
        notifyChange(); renderAll();
      } }, 'Copy');
      hdr.appendChild(copyFromSel);
      hdr.appendChild(copyToSel);
      hdr.appendChild(copyBtn);

      hdr.appendChild(el('button', { className: 'btn btn-sm btn-danger', type: 'button', style: { marginLeft: 'auto' },
        onClick() { const idx = dir.lines.indexOf(line); if (idx >= 0) dir.lines.splice(idx, 1); notifyChange(); renderAll(); } }, 'Remove Line'));
      panel.appendChild(hdr);
      panel.appendChild(lineHeightRow(line, dir));

      const elevContainer = el('div');
      panel.appendChild(elevContainer);
      if (elevationHandle) { elevationHandle.destroy(); elevationHandle = null; }
      setElevationPlan(line, planViewOf(inputs, line)); // grid link layer (null = none)
      setElevationTransfer(line, transferOn(inputs) ? () => endsAtFloorIds(inputs, line, inputs.levels) : null); // walls that end at the floor (linked items)
      lineElevLevels = [...lineLevels(inputs.levels, line)]; // private copy: a height change refreshes it in place
      elevationHandle = renderElevation(elevContainer, line, lineElevLevels, inputs.wallDLTypes, {
        // transfer to the diaphragm below (step 4): null for unlinked items, bottom-story walls
        transferInfo(w) {
          if (!transferOn(inputs)) return null;
          const i = inputs.levels.findIndex(l => l.id === w.levelId), below = inputs.levels[i + 1];
          if (i < 0 || !below) return null;
          const continues = (line.walls || []).some(x => x.levelId === below.id);
          return { mode: continues ? 'tick' : 'auto', belowName: below.name || 'level below' };
        },

        onWallChange() {}, onGravityChange() {},
        viewState: elevationView,
        lockInfo: () => lockInfoFor(line),
        flatLoadAssemblies: () => flatLoadAssemblies(),
        designContext: () => ({ wallThickness: inputs.wallThickness, wood: woodBasis(inputs), loadType: inputs.loadType,
          wswhFc: inputs.wswhFc, sdc: inputs.seismicDesignCategory, detached: !!inputs.detachedOneTwoFamily, bottomLevelId: (inputs.levels[inputs.levels.length - 1] || {}).id }),
        onInputChange() {
          notifyChange();
          // Preview results go stale on every edit — recompute while the preview is shown
          if (elevationHandle && elevationHandle.hasResults) previewTC(line, dir);
        },
      });

      // Item 7 (user 2026-12-14): the T/C preview stays on when the line (or any tab) changes
      if (elevationView.preview) { previewTC(line, dir); if (elevationHandle && elevationHandle.hasResults) previewBtn.textContent = 'Clear Preview'; }

      // This line's results (all reports for the line), recalculated from the current definition
      const resultsBox = el('div', { style: { marginTop: '1rem', borderTop: '2px solid var(--border)', paddingTop: '0.75rem' } });
      panel.appendChild(resultsBox);
      refreshLineResults = () => {
        clearEl(resultsBox);
        resultsBox.appendChild(el('div', { className: 'section-header', 'data-lineresultstitle': line.id, style: { marginTop: 0 } }, 'Line Results — ' + (dir.name || '') + ' / ' + (line.name || '')));
        let out;
        try { out = calcAll(inputs); } catch (e) {
          console.error('Line results failed:', e);
          resultsBox.appendChild(el('span', { className: 'badge badge-fail' }, 'Results could not be calculated — check the inputs'));
          return;
        }
        const dirOut = (out.perDirection || []).find(d => d.dirId === dir.id);
        const lnOut = dirOut && dirOut.perLine.find(l => l.lineId === line.id);
        if (!lnOut) return;
        try {
          renderLineResults(resultsBox, lnOut, dirOut, { tab: activeResultTab, onTab(t) { activeResultTab = t; refreshLineResults(); },
            report: activeReport, onReport(r) { activeReport = r; refreshLineResults(); },
            forcesKey: activeForcesKey, onForcesKey(k) { activeForcesKey = k; refreshLineResults(); },
            detail: activeDetail, onDetail(patch) {
              // a new level / type resets the lower tabs
              if (patch.level) { delete activeDetail.type; delete activeDetail.mark; }
              if (patch.type) delete activeDetail.mark;
              Object.assign(activeDetail, patch); refreshLineResults();
            },
            onReview(w, on) {
              // engineer review of a distribution warning, stored in the line definition (schema v11)
              const list = (line.distReviewed || []).filter(r => r.key !== w.key);
              if (on) list.push({ key: w.key, message: w.message, date: new Date().toISOString().slice(0, 10) });
              line.distReviewed = list;
              notifyChange(); refreshLineResults();
            },
            defs: { inputs, line } });
        } catch (e) {
          console.error('Rendering line results failed:', e);
          resultsBox.appendChild(el('span', { className: 'badge badge-fail' }, 'Results could not be displayed'));
        }
      };
      refreshLineResults();

      return panel;
    }

    renderAll();
  },

  // Project summary only — each line's full results are in its tab (direction → line)
  renderOutputs(container, outputs) {
    if (!outputs || !outputs.perDirection) return;
    clearEl(container);
    // Saved results from an older calc version have a different shape — don't render them
    if (outputs.calcVersion !== CALC_VERSION) {
      container.appendChild(el('div', { style: { marginBottom: '0.75rem' } },
        el('span', { className: 'badge badge-stale' }, 'Results are from an older calc version — click Calculate & Save to refresh')));
      return;
    }
    const all = { walls: 0, failing: 0, warned: 0, issues: 0, driftNG: 0, depthBlank: 0 };
    const rows = [];
    for (const dir of outputs.perDirection) {
      for (const ln of dir.perLine) {
        const st = lineStats(ln);
        all.walls += st.walls; all.failing += st.failing; all.warned += st.warned; all.issues += st.issues; all.depthBlank += st.depthBlank;
        if (st.drift === 'NG') all.driftNG++;
        all.checksFailed = (all.checksFailed || 0) + st.checksFailed;
        rows.push([dir.dirName, ln.lineName, String(st.walls), st.walls ? st.maxDC.toFixed(2) : '—',
          ln.distribution && ln.distribution.method === 'deflection' ? 'Deflection' : 'Capacity',
          st.drift || '—', String(st.issues), st.checksFailed ? st.checksFailed + ' NG' : 'OK', lineStatusBadge(st)]);
      }
    }
    container.appendChild(el('div', { style: { marginBottom: '0.5rem' } }, lineStatusBadge({ ...all, drift: all.driftNG ? 'NG' : null })));
    container.appendChild(el('div', { style: { fontSize: '0.85rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem' } },
      'Full results for each wall line are in its tab above (direction → line), below the elevation.'));
    container.appendChild(simpleTable(['Direction', 'Line', 'Walls', 'Max D/C', 'Distribution', 'Drift', 'Load path issues', 'Checks', 'Status'], rows, [2, 3, 6]));
    container.appendChild(renderMethodFootnotes());
  },

  // Always built from the definition — stored results are only a snapshot
  // PDF report (user 2026-10-01): organised per wall line — every table belongs to one line. Front pages hold only what
  // is common to all lines (design data, levels, load cases, LC#, line index). Summary = schedules; Detailed = + calcs.
  pdfSections(inputs, _outputs, ctx = {}) {
    const sections = [];
    const outputs = calcAll(inputs);
    const detailed = (inputs.pdfReport || 'summary') === 'detailed';
    const P = (rows) => rows.map(r => (r.cells || r).map(pdfCell));
    const wood = woodBasis(inputs);
    const sourceOf = (id) => (id && typeof ctx.source === 'function' ? ctx.source(id) : null);

    // === Front pages ===
    // Design data (guide §2): one Parameter | Value | Unit | Ref table; values copied from a linked Seismic Base Shear
    // name their source
    const bsId = (inputs.refs || {}).baseShearSource;
    const bsFrom = bsId ? ' (from ' + (sourceOf(bsId) || 'Seismic Base Shear') + ')' : '';
    const num = (f, v) => (v === '' || v == null ? '—' : f(v));
    const lim = driftLimit(inputs.driftRow, inputs.riskCategory);
    const configRows = [
      ['Report', detailed ? 'Detailed (schedules + calcs per wall line)' : 'Summary (schedules per wall line)', '', ''],
      ['Load type', inputs.loadType || '—', '', ''],
      ['S_{DS}', num(fmt.coef, inputs.sds) + bsFrom, 'g', 'ASCE 7-22 §11.4.5'],
      ['C_{d}', num(fmt.factor, inputs.cd) + bsFrom, '', 'ASCE 7-22 Table 12.2-1'],
      ['I_{e}', num(fmt.factor, inputs.ie) + bsFrom, '', 'ASCE 7-22 Table 1.5-2'],
      ['Ω_{0} (forces only)', fmt.factor(omega0Of(inputs)) + bsFrom, '', 'ASCE 7-22 Table 12.2-1'],
      ['Risk category', (inputs.riskCategory || '—') + bsFrom, '', 'ASCE 7-22 Table 1.5-1'],
      ...(inputs.seismicDesignCategory ? [['Seismic design category', inputs.seismicDesignCategory + bsFrom, '', 'ASCE 7-22 §11.6']] : []),
      ['Default wall framing', String(inputs.wallThickness || '4'), 'in', ''],
      ['Species', wood.speciesLabel + ' (hardware tables ' + groupLabel(wood.group) + ')', '', 'NDS 2018'],
      ['Grade, dimension lumber', wood.dim.label + ' (studs, plates, 2x / 4x posts)', '', 'NDS 2018 Table ' + wood.dim.table],
      ['Grade, posts and timbers', wood.pt.label + ' (6x6, 8x6 posts)', '', 'NDS 2018 Table 4D'],
      ['Sheathing (G_{a})', sheathingLabel(inputs.sheathing), '', 'SDPWS 2021 Table 4.3A'],
      ['Sill plate F_{c⊥} (crushing in Δ_{c}), 2x4 / 2x6', sillProps(wood, '4').Fcperp + ' / ' + sillProps(wood, '6').Fcperp + ' (' + wood.dim.label + ')', 'psi', 'NDS 2018 Table ' + wood.dim.table],
      ['Drift limit', (DRIFT_ROWS.find(r => r.id === inputs.driftRow) || DRIFT_ROWS[0]).label + (lim != null ? ': ' + lim + '·h_{sx}' : ''), '', 'ASCE 7-22 Table 12.12-1'],
    ];
    if (inputs.loadType !== 'seismic') {
      configRows.push(['Service wind α_{s}', inputs.alphaS || '— (wind deflection not computed)', '', '']);
      configRows.push(['Wind drift limit', 'h_{sx} / ' + windLimitDen(inputs) + ' (serviceability, report only)', '', 'ASCE 7-22 Commentary CC.2.2']);
    }
    configRows.push(['Design standards', 'Shear walls SDPWS 2021; wood members and hardware NDS 2018; loads ASCE 7-22', '', '']);
    sections.push({ title: 'Design data', table: { headers: ['Parameter', 'Value', 'Unit', 'Ref'], rows: configRows, colWidths: [0.3, 0.38, 0.07, 0.25], roomy: true } });
    if (inputs.levels && inputs.levels.length) {
      let elev = 0;
      const rows = [];
      for (let i = inputs.levels.length - 1; i >= 0; i--) { const h = parseFloat(inputs.levels[i].floorToFloor); elev += h || 0; rows.unshift([inputs.levels[i].name || '?', Number.isFinite(h) ? fmt.ft(h) : '—', fmt.ft(elev)]); }
      sections.push({ title: 'Levels (top to bottom)', table: { headers: ['Level', 'Floor-to-floor (ft)', 'Elevation (ft)'], rows, roomy: true } });
    }
    // (user 2026-12-17: no all-lines lateral loading table here — each line section has its own)
    sections.push({ title: 'Load cases (unfactored)', table: { headers: LOAD_CASE_HEADERS, rows: loadCaseTableRows(inputs), colWidths: [0.1, 0.35, 0.55], roomy: true } });
    // long role sentences → a short role in the cell and a numbered note under the table (user 2026-12-17: tables too dense)
    const roleNotes = [];
    const lcRows = lcTableRows(inputs).map(r => {
      const role = String(r[4] == null ? '' : r[4]);
      if (role.length <= 30) return r;
      let n = roleNotes.indexOf(role);
      if (n < 0) { roleNotes.push(role); n = roleNotes.length - 1; }
      return [...r.slice(0, 4), role.split(/ — |; | \(/)[0] + ' (' + (n + 1) + ')'];
    });
    sections.push({ title: 'Load combinations', table: { headers: LC_HEADERS, rows: lcRows, colWidths: [0.08, 0.12, 0.4, 0.16, 0.24], roomy: true } });
    // one numbered list: the role notes (numbered from the table), then the load combination basis
    sections.push(...notesSections([...roleNotes, ...sentenceLines(designBasisNote(inputs)).split('\n').filter(Boolean)]));
    if (!outputs || !outputs.perDirection) return sections;
    const lines = outputs.perDirection.flatMap(dir => dir.perLine.map(ln => ({ dir, ln })));
    const statusOf = (st) => (st.failing || st.issues || st.drift === 'NG' || st.checksFailed ? 'NG' : st.warned || st.distWarnings || st.windDriftNG || st.depthBlank ? 'WARN' : 'OK');
    sections.push({ title: 'Wall lines', table: {
      headers: ['Direction', 'Line', 'Walls', 'Status'], colWidths: [0.25, 0.35, 0.15, 0.25], roomy: true,
      rows: lines.map(({ dir, ln }) => {
        const st = lineStats(ln), s = statusOf(st);
        return [dir.dirName, ln.lineName, String(st.walls), status(s)];
      }) } });
    // line loads copied from linked Diaphragm Analysis items (guide §4): 'lineId|level name' → source name
    const daFrom = {};
    for (const id of (inputs.refs || {}).diaphragmSources || []) {
      const it = (ctx.items || []).find(x => x.id === id), o = (it && it.outputs) || {};
      const name = sourceOf(id);
      if (!name) continue;
      for (const lf of o.lineForces || []) daFrom[lf.swdLineId + '|' + String(o.level || '').trim().toLowerCase()] = name;
    }

    // === One section per wall line ===
    // (user 2026-12-17: too congested) titles drop the line name — the line heading carries it (only the pages of
    // their own, elevation and wall calc sheets, keep it); per-line tables print roomy and ≤ ~8 columns; long cell text
    // moves to numbered notes under the table
    const R = (table) => ({ ...table, roomy: true });
    for (const { dir, ln } of lines) {
      const lst = lineStats(ln);
      const prefix = dir.dirName + ' / ' + ln.lineName;
      const T = (name) => name;
      const TL = (name) => prefix + ' — ' + name;
      const inLine = (inputs.directions || []).flatMap(d => d.lines || []).find(l => l.id === ln.lineId) || {};
      // 1. status + distribution warnings
      // user 2026-12-17: summary, line definition and lateral loads in one two-column block; notes in one list
      // the summary's Distribution row (approach + result) replaces the definition's setting row (no repeat)
      const defRows = lineDefinitionRows(inputs, dir, inLine).filter(r => r[0] !== 'Distribution').map(r => (/^ρ \(direction/.test(r[0]) ? ['ρ', r[1]] : r));
      const loadRows2 = (inputs.levels || []).map(lvl => { const e = (inLine.levelLoads || {})[lvl.id] || {};
        const from = daFrom[inLine.id + '|' + String(lvl.name || '').trim().toLowerCase()];
        return ['Lateral load, ' + (lvl.name || '?'), fmt.kip(e.seismic) + ' kip ' + LEVEL.E + ' / ' + fmt.kip(e.wind) + ' kip ' + LEVEL.W + (from ? ' (from ' + from + ')' : '')] });
      sections.push({ heading: 'Wall line ' + prefix, title: 'Line summary', anchor: 'line:' + ln.lineId, pageBreakBefore: true, columns: 2, rows: [
        ['Status', status(statusOf(lst))],
        ['Walls', lst.walls + (lst.failing ? ' (' + lst.failing + ' failing)' : '') + (lst.warned ? ', ' + lst.warned + ' h/b warning' : '')],
        ['Max sheathing D/C', lst.walls ? fmt.dc(lst.maxDC) : '—'],
        ['Distribution', distributionText(ln)],
        ['Story drift', (lst.drift || '—') + (ln.driftSizing ? ' — ' + (ln.driftSizing.mode === 'bypass' ? 'check bypassed (report only)' : 'check on') : '')
          + (lst.windDriftNG ? '; wind drift over h/' + ((ln.drift && ln.drift.windLimitDen) || 400) + ' at ' + lst.windDriftNG + ' level(s) (report only)' : '')],
        ...(ln.driftSizing && ln.driftSizing.note ? [['Drift sizing', ln.driftSizing.note]] : []),
        ['Load path issues', String(lst.issues)],
        ['Equilibrium checks', lst.checksFailed ? lst.checksFailed + ' failed' : 'all pass'],
        ...defRows, ...loadRows2,
      ] });
      const ws = distWarningsOf(ln);
      if (ws.length) sections.push({ title: T('Distribution warnings'), rows: ws.map(w => [(w.level === 'big' ? 'WARNING — walls carry more than designed' : 'Warning — ' + (w.elementMark || ''))
        + (w.reviewed ? ' — engineer reviewed OK' + (w.reviewDate ? ' ' + w.reviewDate : '') : w.reviewStale ? ' — review stale (values changed)' : ''),
        w.reviewed ? w.message : { t: w.message, color: DC_RGB.warn }]) });
      const dwF = (ln.depthWarnings || []).filter(d => !d.ground), dwG = (ln.depthWarnings || []).filter(d => d.ground);
      // notes of the line, one numbered list (floor depth, assumptions, wall height); ground depth = a plain assumption
      const hOwn = (inputs.levels || []).filter(l => lineHeightOverride(inLine, l.id) != null);
      sections.push(...notesSections([
        ...dwF.map(dw => 'Floor plate depth not entered (' + (dw.levelName || '—') + '): ' + dw.message),
        ...dwG.map(dw => 'Assumption: ground depth (1st floor to top of concrete) not entered — 0 in used: the overturning height of the ' + (dw.levelName || '1st-story') + ' walls is the floor-to-floor height only.'),
        ...hOwn.map(l => 'Wall height set for this line, ' + (l.name || '—') + ': ' + lineHeightOverride(inLine, l.id) + ' ft (story height ' + (parseFloat(l.floorToFloor) || 0) + ' ft), used for the results of this line.'),
        ...(frameRows(ln).length ? sentenceLines(FRAME_NOTE).split('\n') : []),
        ...(ln.drift && ln.drift.missing ? ['Story drift: ' + ln.drift.missing] : []),
      ], 'Notes'));
      // walls: the openings (a long list) go to notes under the table
      const wdef = wallDefinitionTableRows(inputs, inLine);
      if (wdef.length) {
        // Grids column (user 2026-12-17): the cross grids each wall sits on / between — only for items that adopted the
        // Diaphragm Analysis plan grids (planViewOf); others keep x from the line start only
        const cross = (planViewOf(inputs, inLine) || {}).cross || [];
        if (cross.length) {
          const g = (inLine.walls || []).map(w => wallGridLabel(cross, parseFloat(w.position) || 0, (parseFloat(w.position) || 0) + (parseFloat(w.length) || 0)));
          sections.push({ title: T('Walls (definition)'), table: R({ headers: [...WALL_DEF_HEADERS.slice(0, 4), 'Grids', ...WALL_DEF_HEADERS.slice(4, 8)],
            rows: wdef.map((r, i) => [...r.slice(0, 4), g[i], ...r.slice(4, 8)]), colWidths: [0.09, 0.1, 0.12, 0.08, 0.1, 0.1, 0.08, 0.08, 0.25] }) });
        } else
        sections.push({ title: T('Walls (definition)'), table: R({ headers: WALL_DEF_HEADERS.slice(0, 8), rows: wdef.map(r => r.slice(0, 8)), colWidths: [0.1, 0.12, 0.13, 0.1, 0.12, 0.1, 0.1, 0.23] }) });
        sections.push(...notesSections(wdef.filter(r => r[8] && r[8] !== '—').map(r => r[0] + ' openings (from the wall\'s left end, ft): ' + r[8]), 'Wall openings'));
      }
      const ed = elementDefinitionRows(inputs, inLine);
      if (ed.length) sections.push({ title: T('Posts and beams (definition)'), table: R({ headers: ELEMENT_DEF_HEADERS, rows: ed, colWidths: [0.1, 0.1, 0.1, 0.25, 0.45] }) });
      // 2. this line's loading (lateral loads per level are in the Line summary)
      const gRows = gravityInputRows(inputs, inLine);
      if (gRows.length) sections.push({ title: T('Gravity loads'), table: R({ headers: GRAVITY_INPUT_HEADERS, rows: gRows, colWidths: [0.14, 0.05, 0.12, 0.17, 0.24, 0.28] }) });
      // shear distribution (share of the line load to each wall) before the wall schedule (user 2026-12-17)
      sections.push(...distributionSections(ln));
      // 3. wall schedule per level (* = manual override), in two tables: sheathing and forces / hardware
      for (const pl of ln.perLevel) {
        if (!pl.walls.length) continue;
        let manualA = false, manualB = false;
        const hasFtao = pl.walls.some(w => w.method === 'ftao');
        const rowsA = [], rowsB = [];
        wallScheduleRows(pl).forEach((r, i) => {
          const w = pl.walls[i], wIn = (inLine.walls || []).find(x => x.id === w.wallId) || {};
          const star = (c, on, b) => { if (!on) return c; if (b) manualB = true; else manualA = true; return typeof c === 'object' ? { ...c, t: c.t + ' *' } : c + ' *'; };
          // sheathed / FTAO walls: capacity and v in plf with 1 decimal (fmt.plf); panels (lb) and frames as on screen
          const plfWall = w.method !== 'wswh' && w.method !== 'frame';
          const nail = plfWall ? (w.nailing ? w.nailing.label : '?') + (w.effectiveCapacity != null ? ' — ' + fmt.plf(w.effectiveCapacity) + ' plf' : '') : r[2];
          const vCell = plfWall ? dcCell(fmt.plf(w.unitShear_ASD) + ' (' + fmt.dc(w.dcRatio) + ')', w.dcRatio)
            : w.method === 'frame' ? 'V ' + fmt.kip(w.share_1E) + ' kip ' + LEVEL.E + ' / ' + fmt.kip(w.share_1W) + ' kip ' + LEVEL.W : r[4];
          rowsA.push([r[0], star(nail, !!wIn.nailingPattern), r[3], vCell, r[5], r[6], r[11]]);
          // FTAO strap (user 2026-12-17: the hardware elevation, its only place in the Summary, is no longer printed)
          const st = w.method === 'ftao' && w.ftao ? w.ftao.strap : null;
          const ftao = w.method !== 'ftao' ? '—' : st ? star(dcCell(st.id + ' (' + f2(w.ftao.strapDC) + ')', w.ftao.strapDC), st.override, true) : OVER();
          rowsB.push([r[0], star(r[7], !!wIn.anchorageLeftOverride, true), star(r[8], !!wIn.anchorageRightOverride, true),
            ...(hasFtao ? [ftao] : []), star(r[9], !!wIn.postLeftOverride, true), star(r[10], !!wIn.postRightOverride, true)]);
        });
        // the story shear V is in the shear distribution title above
        sections.push({ title: T(pl.levelName + ' — wall schedule, sheathing and forces') + (manualA ? ' — * = manual override' : ''),
          table: R({ headers: WALL_SCHEDULE_PDF_A, rows: P(rowsA), colWidths: [0.12, 0.2, 0.14, 0.14, 0.15, 0.15, 0.1] }) });
        sections.push({ title: T(pl.levelName + ' — wall schedule, hardware') + (manualB ? ' — * = manual override' : ''),
          table: hasFtao
            ? R({ headers: WALL_SCHEDULE_PDF_B_FTAO, rows: P(rowsB), colWidths: [0.12, 0.18, 0.18, 0.18, 0.17, 0.17] })
            : R({ headers: WALL_SCHEDULE_PDF_B, rows: P(rowsB), colWidths: [0.14, 0.22, 0.22, 0.21, 0.21] }) });
      }
      const wsRows = wswhRows(ln);
      if (wsRows.length) {
        // 10 columns → panel and capacity tables
        const fam = famTitle(lineFamilies(ln));
        sections.push({ title: T(fam + ' — panels'), table: R({ headers: [WSWH_HEADERS[0], WSWH_HEADERS[1], WSWH_HEADERS[2], WSWH_HEADERS[3], 'H_{e} (in)', WSWH_HEADERS[9]],
          rows: wsRows.map(r => [r[0], r[1], r[2], r[3], r[4], r[9]]), colWidths: [0.1, 0.1, 0.18, 0.22, 0.1, 0.3] }) });
        sections.push({ title: T(fam + ' — capacity'), table: R({ headers: [WSWH_HEADERS[0], 'P E / W (lb)', 'V_{ASD} / V_{allow} (lb)', 'D/C', 'Δ 1.0E (in)'],
          rows: wsRows.map(r => [r[0], r[5], r[6], r[7], r[8]]), colWidths: [0.14, 0.22, 0.3, 0.14, 0.2] }) });
        const stRows = wswhStackRows(ln);
        if (stRows.length) sections.push({ title: T('WSWH two-story stack (base moment)'), table: R({ headers: WSWH_STACK_HEADERS, rows: stRows }) });
        sections.push({ title: T('Strong-Wall notes'), text: wswhNoteLines(ln).join('\n') });
      }
      const mfRows = frameRows(ln).map(r => r.map(subMarkup));
      if (mfRows.length) {
        // 10 columns → story shears and column forces
        sections.push({ title: T('Moment frames — design deferred: story shear (forces for the frame designer)'),
          table: R({ headers: MF_HEADERS.slice(0, 7).map(h => h.replace(/^V ASD /, 'V ').replace(/^V Ω_\{0\} ASD /, 'V ').replace('(k)', h.includes('ASD') ? (h.includes('Ω') ? '(kip, Ω₀ ASD)' : '(kip, ASD)') : '(kip)')), rows: mfRows.map(r => r.slice(0, 7)), colWidths: [0.09, 0.17, 0.1, 0.14, 0.15, 0.18, 0.17] }) });
        sections.push({ title: T('Moment frames — column forces'),
          table: R({ headers: ['Frame', 'Story', 'Col. L T / C (kip, ASD)', 'Col. R T / C (kip, ASD)', 'Col. L / R T / C (kip, Ω₀ ASD)'], rows: mfRows.map(r => [r[0], r[2], r[7], r[8], r[9]]), colWidths: [0.12, 0.12, 0.2, 0.2, 0.36] }) });
      }
      // 4. posts & beams
      const pb = postsBeamsRows(ln);
      if (pb.length) sections.push({ title: T('Isolated posts and beam supports (ASD envelope, governing LC#)'), table: R({ headers: POSTS_BEAMS_HEADERS, rows: P(pb), colWidths: [0.16, 0.08, 0.06, 0.12, 0.12, 0.14, 0.14, 0.18] }) });
      // perpendicular beams (user 2026-12-16): in the Summary too — the beam designer needs these loads
      if (ln.crossBeamTransfers && ln.crossBeamTransfers.length) {
        sections.push({ title: T('Perpendicular beams — beam design deferred (loads that land on them; size the beam separately)'), table: R({ headers: XB_HEADERS, rows: crossBeamRows(ln).map(r => r.map(subMarkup)), colWidths: [0.13, 0.09, 0.06, 0.24, 0.11, 0.11, 0.14, 0.12] }) });
      }
      const audit = ln.loadPathAudit || { warnings: [], notes: [] };
      const nc = notCarriedSummary(audit.notes);
      const auditRows = audit.warnings.map(w => [w.elementMark + ' (' + w.levelName + ')', { t: w.message, color: DC_RGB.fail }])
        .concat(nc ? [['Note', nc]] : [])
        .concat((audit.notes || []).filter(n => n.type !== 'gravity_unsupported').map(n => [(n.elementMark || 'Note') + (n.levelName ? ' (' + n.levelName + ')' : ''), n.message]));
      if (auditRows.length) sections.push({ title: T('Load path warnings and notes'), rows: auditRows });
      // 6. drift summary (9 columns → 8: the drift sizing steps go to a note)
      const ds = P(driftSummaryRows(ln));
      if (ds.length) {
        sections.push({ title: T('Story drift — seismic'), table: R({ headers: DRIFT_SUMMARY_PDF, rows: ds.map(r => [String(r[0]).replace(/ \(seismic\)$/, ''), ...r.slice(1, 8)]),
          colWidths: [0.14, 0.11, 0.15, 0.11, 0.11, 0.11, 0.12, 0.15] }) });
        sections.push(...notesSections(['δ_{x} = C_{d}·δ_{xe} / I_{e} (ASCE 7-22 §12.8.6); Δ_{a} = allowable story drift (Table 12.12-1).',
          ...ds.filter(r => r[8] && r[8] !== '—').map(r => 'Drift sizing, ' + String(r[0]).replace(/ \(seismic\)$/, '') + ': ' + r[8])]));
      }
      const wd = windDriftRows(ln);
      if (wd.length) {
        sections.push({ title: T('Story drift — wind, service level (h_{sx} / ' + ((ln.drift && ln.drift.windLimitDen) || 400) + ', report only)'), table: R({ headers: WIND_DRIFT_PDF, rows: P(wd).map(r => [...r.slice(0, 4), String(r[4]).replace(/ \(h\/\d+\)$/, ''), ...r.slice(5)]), colWidths: [0.16, 0.11, 0.17, 0.12, 0.18, 0.12, 0.14] }) });
        sections.push(...notesSections(['δ_{w} = α_{s}·δ(1.0W); Δ_{allow} = h_{sx}·12 / n.']));
      }
      // (user 2026-12-17: no deflection warnings in the PDF — the tool still shows them)
      // Detailed: the overturning summary stays on the portrait pages of the line (user 2026-12-17: fewer pages)
      // 9 columns → the 1.0 loads and the ASD end forces
      if (detailed) for (const pl of ln.perLevel) {
        if (!pl.walls.length) continue;
        const ot = overturningSummaryRows(pl);
        sections.push({ title: T(pl.levelName + ' — overturning, 1.0 loads (incl. loads from above)'),
          table: R({ headers: OT_SUMMARY_HEADERS.slice(0, 6), rows: ot.map(r => (r.cells || r).slice(0, 6)), colWidths: [0.14, 0.16, 0.2, 0.16, 0.17, 0.17] }) });
        sections.push({ title: T(pl.levelName + ' — overturning, ASD governing end forces'),
          table: R({ headers: [OT_SUMMARY_HEADERS[0], ...OT_SUMMARY_HEADERS.slice(6)], rows: ot.map(r => { const c = r.cells || r; return [c[0], ...c.slice(6)]; }), colWidths: [0.16, 0.26, 0.26, 0.32] }) });
      }
      // 7. elevation — the end-force view only (user 2026-12-17: the hardware view stays on screen; its nailing,
      // HD / strap, post and WSWH anchor values are in the schedules above). The note goes before it, on the portrait page.
      if (inLine.id) {
        sections.push({ title: T('Elevation note'), text: sentenceLines('P = this element only; Σ = including the loads from the elements above. T = uplift (tension), C = compression, ASD level (kip). The governing LC# of each value is in the Forces tab / Detailed report.') });
        sections.push(...elevationSections(inputs, inLine, ln, 'forces', T('Elevation — end forces, ASD envelope (largest T and C over LC1–LC' + asdLcCount(inputs) + ' at each end)')));
      }
      if (!detailed) continue;

      // === Detailed: the calcs of this line ===
      // each wall's calc sheet = the tool's calc sheet (wallSheetBlocks), starting on a new page (keeps the line name)
      const sheetDefs = { inputs, line: inLine };
      for (const pl of ln.perLevel) for (const w of pl.walls) sections.push(...wallSheetPdfSections(w, pl, dir, ln, sheetDefs, TL));
      const dc = driftCalcRows(ln);
      if (dc.length) sections.push({ title: TL('Drift calc — numbers substituted'), table: R({ headers: DRIFT_CALC_HEADERS, rows: dc.map(r => (r.cells || r).map(subMarkup)) }) });
      const wdRows = wallDeflectionRows(ln);
      if (wdRows.length) sections.push({ title: T('Wall deflection (SDPWS Eq. 4.3-1)'), table: R({ headers: ['Wall', 'Case', 'v (plf)', 'G_{a} (k/in)', '8vh³/EAb', 'vh/1000G_{a}', 'Δ_{a} (in)', 'hΔ_{a}/b', 'δ (in)'], rows: wdRows, colWidths: [0.1, 0.12, 0.1, 0.11, 0.12, 0.13, 0.1, 0.11, 0.11] }) });
      const fr = forcesRows(ln, 'governing');
      if (fr.length) sections.push({ title: T('End forces — ASD envelope with the governing LC#'), table: R({ headers: FORCES_HEADERS, rows: P(fr), colWidths: [0.12, 0.1, 0.1, 0.16, 0.16, 0.12, 0.12, 0.12] }) });
      if (ln.wallDeliveries && ln.wallDeliveries.some(d => d.receiver.type !== 'foundation')) {
        sections.push({ title: T('Wall ends that land on a wall, post or beam'), table: R({ headers: WALL_END_HEADERS, rows: wallEndRows(ln), colWidths: [0.1, 0.14, 0.08, 0.12, 0.12, 0.44] }) });
      }
      if (ln.beamTransfers && ln.beamTransfers.length) {
        // 9 columns → 8: reaction T / C in one column
        sections.push({ title: T('Transfer beams — beam design deferred (reactions only; size the beam separately)'), table: R({ headers: ['Beam', 'Level', 'Span (ft)', 'Support (ft)', 'Type', 'R T / C (kip, ASD)', 'HD/Strap', 'Goes to'],
          rows: beamSupportRows(ln).map(r => [...r.slice(0, 5), r[5] === '—' && r[6] === '—' ? '—' : r[5] + ' / ' + r[6], r[7], r[8]]), colWidths: [0.09, 0.09, 0.08, 0.1, 0.08, 0.14, 0.17, 0.25] }) });
        const bl = beamLoadRows(ln);
        if (bl.length) sections.push({ title: T('Loads on transfer beams'), table: R({ headers: BEAM_LOAD_HEADERS, rows: bl, colWidths: [0.08, 0.08, 0.5, 0.18, 0.16] }) });
      }
      const checks = ln.checks || [];
      if (checks.length) sections.push({ title: T('Equilibrium checks G1–G12'), table: R({ headers: ['ID', 'Check', 'Result', 'Status'], colWidths: [0.07, 0.43, 0.35, 0.15],
        rows: checks.map(c => [c.id, c.title, checkSummaryText(c), c.status === 'fail' ? status('NG') : c.status === 'pass' ? status('OK') : String(c.status || '').toUpperCase()]) }) });
    }
    // Appendix (Detailed): the hardware and material data this design uses, with sources (user 2026-10-27)
    if (detailed) sections.push(...hardwareAppendixSections(inputs, outputs));
    return pdfKipUnits(sections);
  },
};

// === PDF-only helpers (user 2026-12-17: SWD PDF too congested) ===
// PDF wall schedule: sheathing and forces / hardware (the tool keeps the one WALL_SCHEDULE_HEADERS table)
const WALL_SCHEDULE_PDF_A = ['Mark', 'Nailing (cap)', 'Governed by', 'v (plf, ASD) (D/C)', 'T_{L} / T_{R} (kip, ASD)', 'C_{L} / C_{R} (kip, ASD)', 'Status'];
const WALL_SCHEDULE_PDF_B = ['Mark', 'HD/Strap L (D/C)', 'HD/Strap R (D/C)', 'Post L (D/C)', 'Post R (D/C)'];
const WALL_SCHEDULE_PDF_B_FTAO = ['Mark', 'HD/Strap L (D/C)', 'HD/Strap R (D/C)', 'FTAO strap (D/C)', 'Post L (D/C)', 'Post R (D/C)'];
const DRIFT_SUMMARY_PDF = ['Level', 'h_{sx} (ft)', 'Governing wall', 'δ_{xe} (in)', 'δ_{x} (in)', 'Δ_{a} (in)', 'δ_{x} / Δ_{a}', 'Status'];
const WIND_DRIFT_PDF = ['Level', 'h_{sx} (ft)', 'Governing wall', 'δ_{w} (in)', 'Δ_{allow} (in)', 'δ_{w} / Δ_{allow}', 'Status'];
// Forces in kip (guide §3): the shared screen headers write "(k)" — the PDF writes "kip" and the force level.
// Calc sheet cells stay as on screen (the calc sheet test: PDF cells = tool cells); their headers and titles follow.
const PDF_KIP_HEADERS = {
  'ΣT (k) — LC': 'ΣT (kip, ASD) — LC', 'ΣC (k) — LC': 'ΣC (kip, ASD) — LC', 'ΣT (k)': 'ΣT (kip, ASD)', 'ΣC (k)': 'ΣC (kip, ASD)',
  'T (k)': 'T (kip, ASD)', 'C (k)': 'C (kip, ASD)', 'Cap (k)': 'Cap (kip, ASD)', 'T (k) — LC': 'T (kip, ASD) — LC', 'C (k) — LC': 'C (kip, ASD) — LC',
  'D / L / Lr (k)': 'D / L / Lr (kip, unfactored)', 'ASD T / C (k)': 'T / C (kip, ASD)',
  'V 1.0E / W (k)': 'V (kip, 1.0E / 1.0W)', 'OTM 1.0 = V·h (k·ft)': 'OTM = V·h (kip·ft, 1.0E / 1.0W)',
  'R_D L / R (k)': 'R_{D} L / R (kip, unfactored)', 'R_L L / R (k)': 'R_{L} L / R (kip, unfactored)', 'R_Lr L / R (k)': 'R_{Lr} L / R (kip, unfactored)',
  'ASD T L / R (k)': 'T L / R (kip, ASD)', 'ASD C L / R (k)': 'C L / R (kip, ASD)', 'Ω_{0} ASD T / C (k)': 'T / C (kip, Ω₀ ASD)', 'LRFD T / C (k)': 'T / C (kip, LRFD)',
};
const kipHead = (h) => (typeof h !== 'string' ? h : PDF_KIP_HEADERS[h] || h.replace(/\(k\)/g, '(kip)').replace(/\(k,/g, '(kip,').replace(/\bk·ft\b/g, 'kip·ft').replace(/\(k\/in\)/g, '(kip/in)'));
const kipText = (t) => String(t).replace(/(\d) k(?=$|[\s,;)\/])/g, '$1 kip').replace(/(\d) k·ft\b/g, '$1 kip·ft');
const kipCell = (c) => (typeof c === 'string' ? kipText(c) : c && typeof c === 'object' && typeof c.t === 'string' ? { ...c, t: kipText(c.t) } : c);
function pdfKipUnits(sections) {
  return sections.map(x => {
    const y = { ...x };
    if (typeof y.title === 'string') y.title = kipText(kipHead(y.title));
    if (y.table) y.table = { ...y.table, headers: (y.table.headers || []).map(kipHead), ...(y.sheetOf ? {} : { rows: y.table.rows.map(r => (r.cells ? { ...r, cells: r.cells.map(kipCell) } : r.map(kipCell))) }) };
    if (y.rows && !y.sheetOf) y.rows = y.rows.map(r => r.map(kipCell));
    if (typeof y.text === 'string' && !y.sheetOf) y.text = kipText(y.text);
    return y;
  });
}
// Numbered notes under a table (one per line)
function notesSections(lines, title = 'Notes') {
  return lines.length ? [{ title, text: lines.map((l, i) => (i + 1) + '. ' + l).join('\n') }] : [];
}
// Prose → one sentence per line
function sentenceLines(text) {
  return String(text || '').split(/(?<=[.)])\s+(?=[A-ZΣΩρδΔ])/).join('\n');
}
// Calc-sheet text writes variables as V_E, R_D, OTM_E, h_sx, δxe: give them subscript markup for the PDF
// (only a letter / Greek symbol followed by _ and letters or digits; wall marks keep their text)
function subMarkup(c) {
  if (typeof c !== 'string') return c;
  return c.replace(/([A-Za-zδΔΩ])_([A-Za-z0-9]+)/g, '$1_{$2}').replace(/δx(e?)(?![A-Za-z_])/g, (m, e) => 'δ_{x' + e + '}');
}

// PDF elevation sections of one line (user 2026-10-01): landscape pages, a standard horizontal scale (the largest of
// 1/4", 3/16", 1/8" = 1'-0" that keeps the line within 2 parts), split in gaps between elements when it does not fit.
const PDF_LANDSCAPE_W = 792 - 2 * 54;            // letter landscape content width (pt), as in pdf.js
const PDF_LANDSCAPE_IMG_H = 612 - 2 * 54 - 80;    // tallest image pdf.js places without reducing it
function elevationSections(inputs, line, ln, mode, title) {
  const levels = lineLevels(inputs.levels || [], line); // the line's own wall heights (item 2)
  setElevationPlan(line, planViewOf(inputs, line)); // grid link layer (null = none)
  setElevationTransfer(line, transferOn(inputs) ? () => endsAtFloorIds(inputs, line, inputs.levels || []) : null);
  const plan = planPdfElevation(line, PDF_LANDSCAPE_W);
  const n = plan.parts.length;
  return plan.parts.map((part, i) => {
    const view = { pxPerFt: plan.pxPerFt, x0: part.x0, x1: part.x1 };
    const size = pdfElevationPartSize(line, levels, ln, mode, view);
    const reduced = size.h > PDF_LANDSCAPE_IMG_H;
    const tail = ' — horizontal scale ' + plan.scaleLabel + (reduced ? ' (reduced to fit the page height)' : '')
      + (n > 1 ? ' — part ' + (i + 1) + ' of ' + n + ' (' + trimNum(part.x0) + '–' + trimNum(part.x1) + ' ft)' + (part.throughElement ? ', cut through an element (no gap)' : '') : '');
    return { title: title + tail, landscape: true, pageBreakBefore: i === 0, elevation: {
      renderFn: () => renderElevationForPdf(line, levels, inputs.wallDLTypes || [], ln, 0, mode, view),
      width: size.w, height: size.h } };
  });
}

// Number of ASD combinations of the project (elevation title: LC1–LCn)
function asdLcCount(inputs) { return projectComboDefs(inputs).filter(d => d.group === 'asd').length; }

// Line definition (PDF line section): length, ρ, wall thickness, distribution, drift check
function lineDefinitionRows(inputs, dir, line) {
  const dist = lineDistribution(inputs, line);
  const drift = lineDriftMode(inputs, line);
  return [
    ['Line length', (parseFloat(line.totalLength) || 0) + ' ft'],
    ['ρ (direction ' + (dir.dirName || '') + ')', String(dir.rho != null ? dir.rho : 1)],
    ['Wall framing', (line.wallThickness || inputs.wallThickness || '4') + '"' + (line.wallThickness ? ' (line setting)' : ' (project default)')],
    ['Distribution', ((DISTRIBUTION_METHODS.find(m => m.id === dist) || {}).label || dist) + (line.distribution ? ' (line setting)' : ' (project default)')],
    ['Drift check', (drift === 'bypass' ? 'bypassed — report only' : 'on') + (line.driftBypass ? ' (line setting)' : ' (project default)')],
    // item 2: only when the line has its own wall height (other lines: rows as before)
    ...(inputs.levels || []).filter(l => lineHeightOverride(line, l.id) != null).map(l =>
      ['Wall height — ' + (l.name || '?'), lineHeightOverride(line, l.id) + ' ft (line setting; story ' + (parseFloat(l.floorToFloor) || 0) + ' ft)']),
  ];
}
// Walls as entered (PDF line section)
// (user 2026-12-17: wall length with 2 decimals; opening locations; no manual overrides — the schedule marks them *)
// Cross grids of a wall from x0 to x1 (ft from the line start): "2–4" spanned, "at 3" on one grid, "2–3" between two
function wallGridLabel(cross, x0, x1) {
  const tol = 0.01, on = cross.filter(c => c.x >= x0 - tol && c.x <= x1 + tol);
  const pair = (a, b) => (compareNames(a, b) <= 0 ? a + '–' + b : b + '–' + a); // "3–4", whichever way the line runs
  if (on.length >= 2) return pair(on[0].name, on[on.length - 1].name);
  if (on.length === 1) return 'at ' + on[0].name;
  const before = cross.filter(c => c.x < x0).pop(), after = cross.find(c => c.x > x1);
  return before && after ? pair(before.name, after.name) : before ? 'past ' + before.name : after ? 'before ' + after.name : '—';
}
export const WALL_DEF_HEADERS = ['Mark', 'Level', 'Type', 'x (ft)', 'Length (ft)', 'h (ft)', 'h/b', 'Wall DL', 'Openings (from the wall\'s left end, ft)'];
function wallDefinitionTableRows(inputs, line) {
  const lvlOf = (id) => lineLevels(inputs.levels || [], line).find(l => l.id === id) || {};
  const dlOf = (id) => (inputs.wallDLTypes || []).find(t => t.id === id);
  return (line.walls || []).map(w => {
    const lv = lvlOf(w.levelId), h = parseFloat(lv.floorToFloor) || 0, L = parseFloat(w.length) || 0;
    const type = w.systemType === 'wswh' ? 'WSWH' : w.systemType === 'sswh' ? 'SSWH' : (w.method === 'ftao' ? 'FTAO' : 'Segmented');
    const dl = dlOf(w.wallDLTypeId || w.dlTypeId);
    const ops = w.method !== 'ftao' || w.systemType === 'wswh' || w.systemType === 'sswh' ? [] : sortedOpenings(w).map((o, j) => 'O' + (j + 1) + ' at ' + o.offset.toFixed(2) + ', ' + o.width.toFixed(2) + ' wide, sill ' + o.sill.toFixed(2) + ' / head ' + o.head.toFixed(2));
    return [w.mark || '?', lv.name || '?', type, String(parseFloat(w.position) || 0), L.toFixed(2), String(h), L > 0 ? (h / L).toFixed(2) : '—',
      dl ? (dl.name || '') + ' ' + dl.psf + ' psf' : '—', ops.join('; ') || '—'];
  });
}
// Support posts and beams as entered (PDF line section)
export const ELEMENT_DEF_HEADERS = ['Element', 'Type', 'Level', 'Position (ft)', 'Supports / overrides'];
function elementDefinitionRows(inputs, line) {
  const lvl = (id) => ((inputs.levels || []).find(l => l.id === id) || {}).name || '?';
  const rows = (line.supportPosts || []).map(pp => [pp.mark || '?', 'Post', lvl(pp.levelId), String(parseFloat(pp.position) || 0),
    [pp.postOverride && 'post ' + pp.postOverride, pp.anchorageOverride && 'HD/strap ' + pp.anchorageOverride].filter(Boolean).join('; ') || '—']);
  for (const b of line.beams || []) {
    const x0 = parseFloat(b.position) || 0, L = parseFloat(b.length) || 0;
    rows.push([b.mark || '?', 'Beam', lvl(b.levelId), x0 + ' – ' + (x0 + L), (b.supports || []).map(sp => (sp.type === 'post' ? 'post' : 'point') + ' at ' + (parseFloat(sp.position) || 0) + ' ft').join(', ') || 'no supports']);
  }
  return rows;
}

// Gravity load rows of a line as entered (PDF line section)
export const GRAVITY_INPUT_HEADERS = ['Level', '#', 'Shape', 'Position / span (ft)', 'D / L / Lr', 'Flat Load link'];
function gravityInputRows(inputs, line) {
  const rows = [];
  for (const lvl of inputs.levels || []) {
    const loads = (((line.gravityLoads || {})[lvl.id] || {}).loads) || [];
    loads.forEach((ld, i) => {
      const unit = ld.shape === 'point' ? 'k' : ld.perArea ? 'psf × ' + (ld.trib || 0) + ' ft' : 'plf';
      const where = ld.shape === 'point' ? 'x = ' + (ld.position || 0) : ld.shape === 'full' ? 'full line' : (ld.start || 0) + '–' + (ld.end || 0);
      rows.push([lvl.name || '?', String(i + 1), ld.shape || 'partial', where, [ld.D || 0, ld.L || 0, ld.Lr || 0].join(' / ') + ' ' + unit,
        ld.assemblyId ? ld.assemblyId + ' (D = lateral DL)' : '—']);
    });
  }
  return rows;
}

// === Per-line results (shown in each line's tab; the bottom Results section only summarizes) ===

function lineStats(ln) {
  let walls = 0, failing = 0, warned = 0, maxDC = 0;
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      walls++;
      maxDC = Math.max(maxDC, w.dcRatio || 0);
      if (w.method === 'frame') continue; // design deferred: neither OK nor NG here
      if (wallFails(w) || !(w.anchorageLeft && w.anchorageRight && w.postLeft && w.postRight)) failing++;
      else if (w.hOverBFlag) warned++;
    }
  }
  const issues = (ln.loadPathAudit && ln.loadPathAudit.warnings.length) || 0;
  const driftRowsE = ((ln.drift && ln.drift.rows) || []).filter(r => r.seismic && r.seismic.pass != null);
  const bypass = ln.driftSizing && ln.driftSizing.mode === 'bypass';
  const drift = !driftRowsE.length ? null : driftRowsE.every(r => r.seismic.pass) ? 'OK' : bypass ? 'NG (bypassed)' : 'NG';
  // distribution warnings (zero-share wall, walls carrying more than designed): a warning, not a failure;
  // the ones an engineer marked reviewed OK no longer count (a stale review counts again)
  const dws = (ln.distribution && ln.distribution.warnings) || [];
  const distWarnings = dws.filter(w => !w.reviewed).length, distReviewed = dws.filter(w => w.reviewed).length;
  // wind drift over its serviceability limit: a warning, never a failure (report only)
  const windDriftNG = ((ln.drift && ln.drift.rows) || []).filter(r => r.wind && r.wind.pass === false).length;
  // floor plate depth left blank on Setup (user 2026-12-10): a warning, never a failure; a blank Ground row is only a
  // note (usually 0 — slab on grade), it does not count here
  const depthBlank = (ln.depthWarnings || []).filter(d => !d.ground).length;
  return { walls, failing, warned, maxDC, issues, drift, checksFailed: ln.checksFailed || 0, distWarnings, distReviewed, windDriftNG, depthBlank };
}

// Setup: a blank floor plate depth row (user 2026-12-10) — warns until a depth (or 0) is entered
function depthBlankNote(v) {
  if (!(v == null || String(v).trim() === '')) return null;
  return el('span', { style: { fontSize: '0.75rem', color: 'var(--fail)', marginLeft: '0.35rem' }, title: 'Overturning uses Ftf only (d = 0) until a depth is entered; enter 0 if there is none' }, 'not entered');
}

function lineStatusBadge(st) {
  const bad = st.failing > 0 || st.issues > 0 || st.drift === 'NG' || st.checksFailed > 0;
  const text = st.walls + ' wall' + (st.walls !== 1 ? 's' : '')
    + (st.checksFailed ? ' — ' + st.checksFailed + ' equilibrium check' + (st.checksFailed !== 1 ? 's' : '') + ' failed' : '')
    + (st.failing ? ' — ' + st.failing + ' failing' : '')
    + (st.warned ? ' — ' + st.warned + ' h/b warning' : '')
    + (st.distWarnings ? ' — ' + st.distWarnings + ' distribution warning' + (st.distWarnings !== 1 ? 's' : '') : '')
    + (st.distReviewed ? ' — ' + st.distReviewed + ' distribution warning' + (st.distReviewed !== 1 ? 's' : '') + ' reviewed OK by engineer' : '')
    + (st.issues ? ' — ' + st.issues + ' load path issue' + (st.issues !== 1 ? 's' : '') : '')
    + (st.drift === 'NG' ? ' — drift NG' : st.drift === 'NG (bypassed)' ? ' — drift NG (bypassed, report only)' : '')
    + (st.windDriftNG ? ' — wind drift over h/n (report only)' : '')
    + (st.depthBlank ? ' — floor plate depth not entered' : '')
    + (!bad && !st.warned && !st.distWarnings && !st.windDriftNG && !st.depthBlank && st.drift !== 'NG (bypassed)' ? ' — all passing' : '');
  return el('span', { className: 'badge ' + (bad ? 'badge-fail' : st.warned || st.distWarnings || st.windDriftNG || st.depthBlank || st.drift === 'NG (bypassed)' ? 'badge-stale' : 'badge-pass') }, text);
}

// Distribution warnings of a line, the under-load one (walls carrying more than designed) first
function distWarningsOf(ln) {
  const ws = (ln.distribution && ln.distribution.warnings) || [];
  return [...ws.filter(w => w.level === 'big'), ...ws.filter(w => w.level !== 'big')];
}
// Banner with the distribution warnings (line results header and Distribution tab); null when none.
// Open warnings are amber with an "Engineer reviewed — OK" button (state.onReview); reviewed ones are shown small with
// the date and an Undo button. A review whose warning has changed since is stale and asks for a new review.
function distWarningBanner(ln, state = {}) {
  const ws = distWarningsOf(ln);
  if (!ws.length) return null;
  const open = ws.filter(w => !w.reviewed), done = ws.filter(w => w.reviewed);
  const wrap = el('div');
  const btn = (label, w, on, primary) => (state.onReview
    ? el('button', { className: 'btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost'), type: 'button', style: { marginLeft: '0.5rem' },
      onClick() { state.onReview(w, on); } }, label)
    : null);
  if (open.length) {
    const box = el('div', { style: { border: '2px solid var(--stale)', background: 'var(--stale-bg)', borderRadius: '6px', padding: '0.5rem 0.75rem', margin: '0.35rem 0 0.5rem' } });
    for (const w of open) {
      box.appendChild(el('div', { style: w.level === 'big'
        ? { fontWeight: '700', fontSize: '0.95rem', color: 'var(--stale)', marginBottom: '0.35rem' }
        : { fontSize: '0.85rem', marginBottom: '0.35rem' } },
        '⚠ ' + w.message,
        w.reviewStale ? el('span', { style: { fontWeight: '600', marginLeft: '0.35rem' } }, ' (reviewed ' + (w.reviewDate || '') + ', but the values changed since — review again)') : null,
        btn('Engineer reviewed — OK', w, true, true)));
    }
    wrap.appendChild(box);
  }
  if (done.length) {
    const box = el('div', { style: { border: '1px solid var(--border)', borderRadius: '6px', padding: '0.35rem 0.75rem', margin: '0.35rem 0 0.5rem', fontSize: '0.8rem', color: 'var(--ink-secondary)' } });
    for (const w of done) {
      box.appendChild(el('div', { style: { marginBottom: '0.25rem' } },
        el('span', { className: 'badge badge-pass', style: { marginRight: '0.4rem' } }, '✓ Engineer reviewed — OK' + (w.reviewDate ? ' ' + w.reviewDate : '')),
        w.message, btn('Undo review', w, false, false)));
    }
    wrap.appendChild(box);
  }
  return wrap;
}

const subHead = (text) => el('div', { style: { fontWeight: '500', fontSize: '0.85rem', marginTop: '0.5rem', marginBottom: '0.25rem' } }, rich(text));
const emptyNote = (text) => el('div', { style: { fontSize: '0.85rem', color: 'var(--ink-tertiary)', fontStyle: 'italic', padding: '0.5rem 0' } }, text);

// What sizes a wall's sheathing nailing: strength (lightest pattern carrying the shear), drift (raised until the
// story drift passes), manual (override), or the panel / engine for WSWH
export function sheathingGovernsText(w) {
  if (w.method === 'frame') return 'Moment frame (deferred)';
  if (w.method === 'wswh') return famOf(w) + ' panel';
  if (w.nailingBasis === 'manual') return 'Manual';
  if (w.nailingBasis === 'drift') return 'Drift (strength: ' + ((w.strengthNailing && w.strengthNailing.label) || '?') + ')';
  return 'Strength';
}

// Wall schedule (Walls → Summary and the PDF; user review 2026-10-01): capacity next to the nailing, D/C with v and
// with every HD / strap / post (coloured), T and C at the left / right ends
export const WALL_SCHEDULE_HEADERS = ['Mark', 'Level', 'Nailing (cap)', 'Sheathing governed by', 'v plf (D/C)', 'T_L / T_R (k)', 'C_L / C_R (k)',
  'HD/Strap L (D/C)', 'HD/Strap R (D/C)', 'Post L (D/C)', 'Post R (D/C)', 'Status'];
const OVER = () => dcCell('OVER', 9);
export function wallScheduleRows(pl) {
  return pl.walls.map(w => {
    const lt = w.dcGoverning === 'wind' ? 'W' : 'E';
    const ancDrift = (side) => w.anchorageBasis && w.anchorageBasis[side] && w.anchorageBasis[side].basis === 'drift';
    const hw = (a, dc, side) => (a ? dcCell(a.id + (dc != null ? ' (' + dc.toFixed(2) + ')' : '') + (ancDrift(side) ? ' drift' : ''), dc) : OVER());
    const post = (pp, dc) => (pp ? dcCell(pp.postLabel + (dc != null ? ' (' + dc.toFixed(2) + ')' : ''), dc) : OVER());
    const [tL, tR, cL, cR] = hwT(w);
    if (w.method === 'frame') {
      const na = '— (frame)';
      return [w.mark + ' (' + w.frame.type + ')', pl.levelName, 'Steel moment frame — design deferred', sheathingGovernsText(w), 'V ' + f2(w.share_1E) + ' k E / ' + f2(w.share_1W) + ' k W',
        f2(tL) + ' / ' + f2(tR), f2(cL) + ' / ' + f2(cR), na, na, na, na, 'DEFERRED'];
    }
    const isPanel = w.method === 'wswh';
    const nail = isPanel ? (w.nailing ? w.nailing.label : famOf(w)) + ' — ' + f0(w.wswh.Vcap[lt]) + ' lb'
      : (w.nailing ? w.nailing.label : '?') + (w.effectiveCapacity != null ? ' — ' + w.effectiveCapacity.toFixed(0) + ' plf' : '');
    const v = isPanel ? f0(w.wswh.Vd[lt]) + ' lb' : w.unitShear_ASD.toFixed(0);
    const allPass = w.dcRatio <= 1.0 && w.anchorageLeft && w.anchorageRight && w.postLeft && w.postRight;
    const status = !allPass || wallFails(w) ? dcCell('NG', 9) : w.hOverBFlag ? dcCell('WARN', 0.9) : dcCell('OK', 0);
    return [w.mark + (w.method === 'ftao' ? ' (FTAO)' : isPanel ? ' (WSWH)' : ''), pl.levelName, nail, sheathingGovernsText(w),
      dcCell(v + ' (' + w.dcRatio.toFixed(2) + ')', w.dcRatio),
      lateralDeferred(w) ? DEFERRED_TEXT : f2(tL) + ' / ' + f2(tR),
      lateralDeferred(w) ? f2(cL) + ' / ' + f2(cR) + ' gravity only' : f2(cL) + ' / ' + f2(cR),
      hw(w.anchorageLeft, w.anchorageDCLeft, 'left'), hw(w.anchorageRight, w.anchorageDCRight, 'right'),
      post(w.postLeft, w.postDCLeft), post(w.postRight, w.postDCRight), status];
  });
}
function wallScheduleTable(pl) { return simpleTable(WALL_SCHEDULE_HEADERS, wallScheduleRows(pl), []); }

// Walls tab. Summary: schedule + overturning summary per level. Detailed: schedule + every wall's
// calc in the style of its type (sheathed / pier, FTAO, WSWH), in wall order.
function lineTabWalls(ln, dirOut, state) {
  const box = el('div');
  const detailed = state.report === 'detailed';
  const toggle = el('div', { style: { display: 'flex', gap: '2px', alignItems: 'center', marginBottom: '0.5rem' } },
    el('span', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginRight: '0.35rem' } }, 'Report:'),
    ...[['summary', 'Summary'], ['detailed', 'Detailed']].map(([k, label]) => el('button', {
      className: 'btn btn-sm' + ((state.report || 'summary') === k ? ' btn-primary' : ''), type: 'button',
      onClick() { if (state.onReport) state.onReport(k); } }, label)));
  box.appendChild(toggle);
  if (!ln.perLevel.some(pl => pl.walls.length)) { box.appendChild(emptyNote('No walls in this line yet.')); return box; }
  if (detailed) { box.appendChild(renderWallTabs(ln, dirOut, state)); return box; }
  for (const pl of ln.perLevel) {
    if (!pl.walls.length) continue;
    box.appendChild(subHead(pl.levelName + ' — story shear ' + pl.storyShear_1E.toFixed(2) + ' k (1.0E)' + (pl.storyShear_1W ? ', ' + pl.storyShear_1W.toFixed(2) + ' k (1.0W)' : '')));
    box.appendChild(wallScheduleTable(pl));
    box.appendChild(el('div', { style: { fontSize: '0.8rem', fontWeight: '500', margin: '0.25rem 0' } }, 'Overturning — loads used for the end forces (ASD governing incl. loads from above)'));
    box.appendChild(simpleTable(OT_SUMMARY_HEADERS, overturningSummaryRows(pl), []));
  }
  if (ln.perLevel.some(pl => pl.walls.some(w => w.method === 'wswh'))) box.appendChild(wswhSection(ln));
  const mf = frameRows(ln);
  if (mf.length) {
    box.appendChild(subHead('Moment frames — design deferred (forces for the frame designer)'));
    box.appendChild(simpleTable(MF_HEADERS, mf, [4, 5, 6, 7, 8]));
    box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem', lineHeight: '1.5' } }, FRAME_NOTE));
  }
  return box;
}

// Moment frames of a line (user 2026-12-16): design deferred — the forces for the frame designer. Column forces = the
// frame's end forces (gravity by statics ± V·h / L, approximate) incl. loads landing on it from above; ASD envelope and Ω₀ ASD.
export const MF_HEADERS = ['Frame', 'Type (R / Ω_{0} / C_{d})', 'Story', 'Columns at (ft)', 'V 1.0E / 1.0W (k)', 'V ASD 0.7ρE / 0.6W (k)', 'V Ω_{0} ASD 0.7Ω_{0}E (k)', 'Col. L T / C (k)', 'Col. R T / C (k)', 'Col. Ω_{0} ASD L / R T / C (k)'];
export function frameRows(ln) {
  const rows = [];
  for (const pl of ln.perLevel) for (const w of pl.walls) {
    if (w.method !== 'frame') continue;
    const f = w.frame, [tL, tR, cL, cR] = hwT(w), o = (w.omega && w.omega.asd) || {};
    rows.push([w.mark, f.type + ' (' + f.R + ' / ' + f.omega0 + ' / ' + f.Cd + ')', pl.levelName, f2(w.position) + ' / ' + f2(w.position + w.length),
      f2(f.V.E) + ' / ' + f2(f.V.W), f2(f.Vasd.E) + ' / ' + f2(f.Vasd.W), f2(f.Vomega.asd),
      f2(tL) + ' / ' + f2(cL), f2(tR) + ' / ' + f2(cR), f2(o.tL || 0) + ' / ' + f2(o.cL || 0) + ' · ' + f2(o.tR || 0) + ' / ' + f2(o.cR || 0)]);
  }
  return rows;
}
export const FRAME_NOTE = 'Moment frames — design deferred: each takes the whole story shear of its line at its story (walls beside it get none); column forces = gravity on the frame beam by statics ± V·h / L (pinned-base single-bay estimate, approximate), incl. walls / posts landing on the frame beam; the Ω₀ combinations use the project Ω₀ (V Ω₀ uses the frame type Ω₀). Frame members, connections, base and drift by the frame designer. R / Ω₀ / C_d = ASCE 7-22 Table 12.2-1 (information only — check the building R / Ω₀ / C_d for a combination of systems).';

// Strong-Wall panels of a line: panel table, stacked base check, notes
function wswhSection(ln) {
  const box = el('div');
  box.appendChild(subHead(famTitle(lineFamilies(ln)) + ' panels'));
  box.appendChild(simpleTable(WSWH_HEADERS, wswhRows(ln), [4, 5, 6, 7, 8]));
  const st = wswhStackRows(ln);
  if (st.length) {
    box.appendChild(subHead('Two-story stack — base moment check (C-L-SW26 p. 50 n.8)'));
    box.appendChild(simpleTable(WSWH_STACK_HEADERS, st, [2, 3, 4, 5]));
  }
  const nb = el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem', lineHeight: '1.6' } });
  wswhNoteLines(ln).forEach(n => nb.appendChild(el('div', null, 'ⓘ ' + n)));
  box.appendChild(nb);
  return box;
}

// === Distribution of the story shear to the walls ===
const LT_NAME = { E: '1.0E (seismic)', W: '1.0W (wind)' };
const wallTypeOf = (w) => (w.method === 'frame' ? 'Moment frame (' + w.frame.type + ')' : w.method === 'wswh' ? famOf(w) : w.method === 'ftao' ? 'FTAO' : 'Segmented');
const loadTypesOf = (ln) => ['E', 'W'].filter(lt => ln.perLevel.some(pl => (lt === 'E' ? pl.storyShear_1E : pl.storyShear_1W) > 0));
const shareOf = (w, lt) => (lt === 'E' ? w.shareExact_1E : w.shareExact_1W) || 0;

export const CAP_DIST_HEADERS = ['Wall', 'Type', 'L (ft)', 'Capacity basis (ASD)', 'Weight = cap × L (lb)', 'Relative stiffness = weight / Σ', 'V (k)'];
// Distribution table headers with the load case in the V column (user 2026-10-01: V 1.0E / 1.0W)
export const capDistHeaders = (lt) => CAP_DIST_HEADERS.slice(0, 6).concat('V_{1.0' + lt + '} (k)');
export const deflDistHeaders = (lt) => DEFL_DIST_HEADERS.slice(0, 5).concat('V_{1.0' + lt + '} (k)');
// Capacity method (SDPWS 4.3.3.4.1): V_i = V × weight_i / Σ weight
export function capacityDistRows(pl, lt) {
  const V = lt === 'E' ? pl.storyShear_1E : pl.storyShear_1W;
  const tot = pl.walls.reduce((a, w) => a + ((w.capWeight || {})[lt] || 0), 0);
  const rows = pl.walls.map(w => {
    const wt = (w.capWeight || {})[lt] || 0;
    let basis;
    if (w.hbNotPermitted) basis = 'h/b ' + w.hOverB + ' > 3.5 — not a shear wall';
    else if (w.method === 'frame') basis = 'moment frame — takes the whole story (rule)';
    else if (pl.walls.some(x => x.method === 'frame')) basis = 'beside a moment frame — no share';
    else if (w.method === 'wswh') basis = w.wswh.ok ? (w.wswh.role === 'stackedLower' ? 'V₀ ' : 'V_allow ') + f0(w.wswh.Vcap[lt]) + ' lb (' + w.wswh.evalModel + ')' : 'not tabulated — no shear';
    else if (w.method === 'ftao') basis = 'FTAO engine V_cap,ASD, ' + (w.nailing ? w.nailing.label : '');
    else {
      const cap = lt === 'E' ? w.seismicCap : w.windCap, rf = w.hbReductionFactor || 1;
      basis = (w.nailing ? w.nailing.label : '') + ': ' + cap + ' plf' + (rf < 1 ? ' × h/b ' + rf.toFixed(3) + ' = ' + f0(cap * rf) + ' plf' : '');
    }
    return [w.mark, wallTypeOf(w), w.length.toFixed(2), basis, f0(wt), tot > 0 ? (wt / tot * 100).toFixed(1) + '%' : '—', f2(shareOf(w, lt))];
  });
  rows.push({ cells: ['Σ', '', '', 'story shear V = ' + f2(V) + ' k', f0(tot), tot > 0 ? '100%' : '—', f2(pl.walls.reduce((a, w) => a + shareOf(w, lt), 0))], style: { fontWeight: '600' } });
  return rows;
}

// δ at zero own share and k = V/δ removed (user 2026-10-01); δ(0) stays in the zero-share warning and in G3
export const DEFL_DIST_HEADERS = ['Wall', 'Type', 'δ at its share — SDPWS Eq. 4.3-1, 1.0 level (end forces own + from above)', 'δ at share (in)', 'Relative stiffness = V_{i} / V', 'V (k)'];
// Stiffness basis of a wall for the deflection method
function stiffnessBasis(w, lt) {
  if (w.hbNotPermitted) return 'not a shear wall';
  if (w.method === 'frame') return 'moment frame — takes the whole story (not in the equal-δ split)';
  if (w.method === 'wswh') return w.wswh.ok ? 'WSWH table: δ(V) = Δ_LRFD ' + f2(w.wswh.DcapL[lt]) + ' in × V / V_LRFD ' + f0(w.wswh.VcapL[lt]) + ' lb'
    + (w.wswh.role === 'stackedLower' ? ' (stacked base: × M / M_allow,LRFD, upper panel held)' : '') : 'not tabulated';
  if (w.method === 'ftao') return 'FTAO engine: δ(V) = SDPWS Eq. 4.3-1 over the APA T555 pier cases (average), 1.0 level';
  const d = (w.stiffnessDefl || {})[lt];
  if (!d) return '— (no deflection: missing post / nailing Ga)';
  const g = d.dirs.reduce((a, b) => (b.delta > a.delta ? b : a));
  return 'Eq. 4.3-1, v = ' + d.v + ' plf, Ga ' + d.Ga + ' k/in, A ' + d.A + ' in²: 8vh³/EAb ' + f4(g.t1) + ' + vh/1000Ga ' + f4(g.t2)
    + ' + hΔa/b ' + f4(g.t3) + ' (Δa = HD slip ' + f4(g.dHD) + ' + crushing ' + f4(g.dC) + ') = ' + f3(g.delta) + ' in (' + g.dir + ')';
}
// dist = the line's distribution result (story δ*, each wall's δ at zero own share); optional
export function deflectionDistRows(pl, lt, dist) {
  const lvl = ((dist && dist.levels) || []).find(l => l.levelId === pl.levelId && l.loadType === lt);
  const V = lt === 'E' ? pl.storyShear_1E : pl.storyShear_1W;
  const rows = pl.walls.map(w => {
    const dS = ((w.deltaShare || {})[lt]) || 0, Vw = shareOf(w, lt);
    const lw = lvl && lvl.walls.find(x => x.wallId === w.wallId);
    const zero = lw && lw.zeroShare;
    // free split (no V ≥ 0 limit, information only) where the story has a zero-share wall
    const free = lw && lw.freeShare != null ? ' (free ' + f2(lw.freeShare) + ')' : '';
    return [w.mark, wallTypeOf(w), stiffnessBasis(w, lt), zero ? 'no share (see warning)' : dS > 0 ? f3(dS) : '—',
      V > 0 ? (100 * Vw / V).toFixed(1) + '%' : '—', f2(Vw) + free];
  });
  const freeTxt = lvl && lvl.free ? '; free split (shares without the V ≥ 0 limit, not used for design): δ = ' + f3(lvl.free.delta) + ' in' : '';
  rows.push({ cells: ['Σ', '', 'story δ* = ' + (lvl ? f3(lvl.delta) + ' in (every wall with a share)' : '—') + '; story shear V = ' + f2(V) + ' k' + freeTxt, '', V > 0 ? '100%' : '—',
    f2(pl.walls.reduce((a, w) => a + shareOf(w, lt), 0))], style: { fontWeight: '600' } });
  return rows;
}

// Holdown / strap check of each zero-share wall at a level (estimate: other walls held, set the override to confirm)
export const REMEDY_HEADERS = ['Wall', 'Holdown / strap (both ends)', 'Post', 'δ at zero own share (in)', 'Share it would take (k)'];
export function remedyRows(pl, lt, dist) {
  const lvl = ((dist && dist.levels) || []).find(l => l.levelId === pl.levelId && l.loadType === lt);
  if (!lvl) return [];
  return lvl.walls.filter(w => w.zeroShare && w.remedy).flatMap(w => (w.remedy.length ? w.remedy.map(r => [w.mark, r.anchorage, r.post, f3(r.delta0), f2(r.share)])
    : [[w.mark, 'no larger holdown / strap in the catalog', '', '', '']]));
}
function distributionIntro(ln) {
  const d = ln.distribution;
  if (d && d.method === 'deflection') {
    return 'Deflection method: walls at a level deflect equally (rigid diaphragm). Each wall\'s δ is SDPWS Eq. 4.3-1 at its share, with its end forces (own + from the walls above) as in the rest of the calc; the shares are the ones where every wall gives the same δ* and Σ V = the story shear. A wall that the forces from above already displace more than δ* takes no share (noted). The line is recalculated until the shares stop moving (0.001 k). Shown: the final split — ' + distributionText(ln) + '.';
  }
  return 'Capacity method (SDPWS 4.3.3.4.1): each wall takes V × weight_i / Σ weight, weight = ASD unit shear capacity × length (h/b factor applied; FTAO: engine V_cap,ASD; WSWH: tabulated V_allow).';
}
function lineTabDistribution(ln, state = {}) {
  const box = el('div');
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem' } }, distributionIntro(ln)));
  const defl = ln.distribution && ln.distribution.method === 'deflection';
  const banner = distWarningBanner(ln, state);
  if (banner) box.appendChild(banner);
  let any = false;
  for (const pl of ln.perLevel) {
    if (!pl.walls.length) continue;
    for (const lt of loadTypesOf(ln)) {
      any = true;
      box.appendChild(subHead(pl.levelName + ' — ' + LT_NAME[lt] + ', V = ' + f2(lt === 'E' ? pl.storyShear_1E : pl.storyShear_1W) + ' k'));
      box.appendChild(defl ? detailTable(deflDistHeaders(lt), deflectionDistRows(pl, lt, ln.distribution)) : detailTable(capDistHeaders(lt), capacityDistRows(pl, lt)));
      const rem = defl ? remedyRows(pl, lt, ln.distribution) : [];
      if (rem.length) {
        box.appendChild(subHead(pl.levelName + ' — holdown check of the zero-share wall (estimate: other walls held; set the override and recalculate to confirm)'));
        box.appendChild(detailTable(REMEDY_HEADERS, rem));
      }
    }
  }
  if (!any) box.appendChild(emptyNote('No story shear in this line.'));
  return box;
}
// PDF sections of the distribution tables of a line (user 2026-12-17): ONE table per level under one header, a row
// per wall with V_E and V_W side by side. The share % prints once when every wall's E and W shares agree (0.1 %),
// otherwise as Share E / Share W. The deflection method's Eq. 4.3-1 substitution goes to numbered notes under it.
function distributionSections(ln) {
  const out = [{ title: 'Shear distribution', text: sentenceLines(distributionIntro(ln)) }];
  const defl = ln.distribution && ln.distribution.method === 'deflection';
  const lts = loadTypesOf(ln);
  const bold = (c) => ({ t: String(c == null ? '' : c), bold: true });
  const pct = (c) => String(c == null ? '' : c).replace(/%$/, '');
  const both = (a, b) => (a === b ? a : a + ' / ' + b);
  // "6" o.c.: 312 plf" and "6" o.c.: 437 plf" → "6" o.c.: 312 / 437 plf"
  const basisEW = (a, b) => {
    if (a === b) return a;
    const ma = /^(.*): (\d+) plf$/.exec(a), mb = /^(.*): (\d+) plf$/.exec(b);
    return ma && mb && ma[1] === mb[1] ? ma[1] + ': ' + ma[2] + ' / ' + mb[2] + ' plf' : a + ' / ' + b;
  };
  for (const pl of ln.perLevel) {
    if (!pl.walls.length || !lts.length) continue;
    const Vof = (lt) => (lt === 'E' ? pl.storyShear_1E : pl.storyShear_1W);
    const by = {}, notes = [], rem = [];
    for (const lt of lts) {
      by[lt] = (defl ? deflectionDistRows(pl, lt, ln.distribution) : capacityDistRows(pl, lt)).map(r => r.cells || r);
      if (defl) {
        by[lt].slice(0, -1).forEach(c => notes.push(c[0] + ', 1.0' + lt + ': ' + c[2]));
        const lvl = ((ln.distribution.levels) || []).find(l => l.levelId === pl.levelId && l.loadType === lt);
        by[lt].delta = lvl ? f3(lvl.delta) : '—';
        if (lvl && lvl.free) notes.push('1.0' + lt + ': free split (shares without the V ≥ 0 limit, not used for design): δ = ' + f3(lvl.free.delta) + ' in');
        rem.push(...remedyRows(pl, lt, ln.distribution).map(r => ['1.0' + lt, ...r]));
      }
    }
    const shareCol = defl ? 4 : 5, vCol = defl ? 5 : 6;
    const n = by[lts[0]].length;
    const sameShare = lts.length < 2 || by.E.every((c, i) => pct(c[shareCol]) === pct(by.W[i][shareCol]));
    const shareHeads = sameShare ? ['Share (%)'] : lts.map(lt => 'Share ' + lt + ' (%)');
    const vHeads = lts.map(lt => 'V_{' + lt + '} (kip, ' + LEVEL[lt] + ')');
    const rows = [];
    for (let i = 0; i < n; i++) {
      const last = i === n - 1, c0 = by[lts[0]][i];
      const shares = sameShare ? [pct(c0[shareCol])] : lts.map(lt => pct(by[lt][i][shareCol]));
      const vs = lts.map(lt => by[lt][i][vCol]);
      let r;
      if (defl) r = [c0[0], last ? '' : c0[1], ...lts.map(lt => (last ? 'δ* = ' + by[lt].delta : by[lt][i][3])), ...shares, ...vs];
      else {
        const basis = last ? '' : lts.length < 2 ? c0[3] : basisEW(by.E[i][3], by.W[i][3]);
        const w = lts.map(lt => by[lt][i][4]).reduce((a, b) => both(a, b));
        // Type drops when the shares need two columns (it is in the wall definition table)
        r = [c0[0], ...(sameShare ? [last ? '' : c0[1]] : []), last ? '' : c0[2], basis, lts.length < 2 ? w : by.E[i][4] + ' / ' + by.W[i][4], ...shares, ...vs];
      }
      rows.push(last ? r.map(bold) : r);
    }
    const ew = lts.length < 2 ? '' : ', E / W';
    const headers = defl
      ? ['Wall', 'Type', ...lts.map(lt => 'δ_{' + lt + '} at share (in)'), ...shareHeads, ...vHeads]
      : ['Wall', ...(sameShare ? ['Type'] : []), 'L (ft)', 'Capacity basis (ASD)' + ew, 'w = cap × L (lb)' + ew, ...shareHeads, ...vHeads];
    // fixed text columns, the rest shared by the number columns
    const lead = defl ? [0.12, 0.18] : sameShare ? [0.1, 0.12, 0.08, 0.26, 0.15] : [0.1, 0.08, 0.3, 0.16];
    const nNum = headers.length - lead.length, left = 1 - lead.reduce((x, y) => x + y, 0);
    out.push({ title: pl.levelName + ' — shear distribution (V = ' + lts.map(lt => fmt.kip(Vof(lt)) + ' kip ' + LEVEL[lt]).join(', ') + ')',
      table: { headers, rows, colWidths: [...lead, ...Array(nNum).fill(+(left / nNum).toFixed(3))], roomy: true } });
    if (defl) out.push(...notesSections(notes, 'δ at share — SDPWS Eq. 4.3-1, 1.0 level (end forces own + from above)'));
    if (rem.length) out.push({ title: pl.levelName + ' — holdown check of the zero-share wall (estimate)', table: { headers: ['Case', ...REMEDY_HEADERS], rows: rem, roomy: true } });
  }
  return out;
}

// === Overturning: the loads used for the end forces of each wall ===
const OT_SUMMARY_HEADERS = ['Wall', 'V 1.0E / W (k)', 'OTM 1.0 = V·h (k·ft)', 'R_D L / R (k)', 'R_L L / R (k)', 'R_Lr L / R (k)', 'ASD T L / R (k)', 'ASD C L / R (k)', 'Governing LC T / C'];
const pairTxt = (a, b) => f2(a) + ' / ' + f2(b);
// Name of the combination giving the largest value of a field over the ASD group
function governingCombo(w, field) {
  const src = w.accumPerCombo || w.combos || {};
  let best = null, v = 0;
  for (const [k, c] of Object.entries(src)) {
    const g = (w.combos && w.combos[k] && w.combos[k].group) || c.group;
    if (g !== 'asd' || !((c[field] || 0) > v)) continue;
    v = c[field]; best = k;
  }
  if (!best) return '—';
  return lcRef(w.combos, best);
}
function hwT(w) { return w.hwDemand ? [w.hwDemand.tL, w.hwDemand.tR, w.hwDemand.cL, w.hwDemand.cR] : [w.governingTensionLeft, w.governingTensionRight, w.governingComprLeft, w.governingComprRight]; }
function overturningSummaryRows(pl) {
  return pl.walls.map(w => {
    const st = w.steps || {}, lv = w.live || { L: {}, Lr: {} };
    const [tL, tR, cL, cR] = hwT(w);
    const gT = tL >= tR ? governingCombo(w, 'tensionLeft') : governingCombo(w, 'tensionRight');
    const gC = cL >= cR ? governingCombo(w, 'comprLeft') : governingCombo(w, 'comprRight');
    const dfr = lateralDeferred(w);
    return [w.mark + (w.hwDemand ? ' Σ' : ''), pairTxt(w.share_1E, w.share_1W), dfr ? DEFERRED_TEXT : pairTxt(st.otm1E, st.otm1W), pairTxt(w.dlRL, w.dlRR),
      pairTxt(lv.L.rL, lv.L.rR), pairTxt(lv.Lr.rL, lv.Lr.rR), dfr ? DEFERRED_TEXT : pairTxt(tL, tR), pairTxt(cL, cR) + (dfr ? ' gravity only' : ''), dfr ? '—' : gT + ' / ' + gC];
  });
}
// Detailed rows: [label, value]
function overturningRows(w) {
  const st = w.steps || {};
  const rows = [];
  const panel = w.method === 'wswh';
  rows.push(['Lateral share (1.0)', 'V_E = ' + f2(w.share_1E) + ' k' + (w.share_1W ? ', V_W = ' + f2(w.share_1W) + ' k' : '')]);
  rows.push(['Height / arm', panel ? 'h = H_e = ' + f2(w.wswh.He) + ' in, arm = B = ' + w.wswh.B + ' in' : 'h = ' + f2(w.floorH) + ' ft (floor-to-floor)' + (w.otmH != null ? ', overturning height h + d_fl = ' + f2(w.floorH) + ' + ' + f2(w.floorDepthBelow) + ' = ' + f2(w.otmH) + ' ft (floor plate depth below)' : '') + ', arm = L = ' + f2(w.length) + ' ft']);
  if (lateralDeferred(w)) {
    rows.push(['OTM / end forces (lateral)', DEFERRED_TEXT + ' — the panel\'s overturning is carried into the stack base moment; hold-down ' + ((w.anchorageLeft && w.anchorageLeft.id) || 'TSS kit') + ' (user 2026-11-10)']);
    rows.push(['End forces (gravity only)', 'C ' + pairTxt(w.governingComprLeft, w.governingComprRight) + ' k']);
    return rows;
  }
  rows.push(['OTM at the 1.0 level', 'E: ' + f2(st.otm1E) + ' k·ft' + (st.otm1W ? ', W: ' + f2(st.otm1W) + ' k·ft' : '') + (panel && w.wswh.role === 'stackedLower' ? ' (stack base: V₁·h₁ + V₂·(h₂ + d), story heights)' : w.otmH != null ? ' (= V·(h + d_fl))' : ' (= V·h)')]);
  rows.push(['ASD OTM (design)', (st.seismic ? '0.7ρ·OTM_E = ' + f2(st.seismic.otm) + ' k·ft' : '') + (st.wind ? (st.seismic ? '; ' : '') + '0.6·OTM_W = ' + f2(st.wind.otm) + ' k·ft' : '')]);
  const lv = w.live || { L: {}, Lr: {} };
  rows.push(['Resisting end reactions', 'R_D ' + pairTxt(w.dlRL, w.dlRR) + ', R_L ' + pairTxt(lv.L.rL, lv.L.rR) + ', R_Lr ' + pairTxt(lv.Lr.rL, lv.Lr.rR) + ' k (L / R)']);
  rows.push(['This wall, governing ASD', 'T ' + pairTxt(w.governingTensionLeft, w.governingTensionRight) + ' k, C ' + pairTxt(w.governingComprLeft, w.governingComprRight) + ' k']);
  for (const src of w.injections || []) {
    rows.push(['Load from above', src.label + ' → ' + (src.side === 'left' ? 'left' : 'right') + ' end: ASD T ' + f2(src.env && src.env.T) + ' / C ' + f2(src.env && src.env.C) + ' k']);
  }
  const [tL, tR, cL, cR] = hwT(w);
  rows.push(['Hardware / post demand', 'T ' + pairTxt(tL, tR) + ' k, C ' + pairTxt(cL, cR) + ' k' + (w.hwDemand ? ' (Σ incl. loads from above)' : '')
    + ' — T: ' + (tL >= tR ? governingCombo(w, 'tensionLeft') : governingCombo(w, 'tensionRight')) + '; C: ' + (cL >= cR ? governingCombo(w, 'comprLeft') : governingCombo(w, 'comprRight'))]);
  return rows;
}
function overturningDetail(w) {
  const box = el('div');
  box.appendChild(el('div', { style: { fontWeight: '600', marginTop: '0.35rem' } }, 'Overturning — loads used for the end forces'));
  for (const [k, v] of overturningRows(w)) {
    box.appendChild(el('div', null, el('span', { style: { display: 'inline-block', minWidth: '170px', color: 'var(--ink-tertiary)' } }, k + ':'), v));
  }
  return box;
}

// === Posts & Beams tab (replaces the Load path tab, user 2026-10-01) ===
// Combo metadata of a line (group / LC# per stored key) from any wall's combos
function lineCombos(ln) {
  for (const pl of ln.perLevel) for (const w of pl.walls) if (w.combos) return w.combos;
  return {};
}
// ASD envelope of a signed per-combo map (+ = compression): largest T and C with the LC# that gives each
function asdEnvelope(map, combos) {
  let T = 0, C = 0, tKey = null, cKey = null;
  for (const [k, v] of Object.entries(map || {})) {
    if (!combos[k] || combos[k].group !== 'asd') continue;
    if (-v > T) { T = -v; tKey = k; }
    if (v > C) { C = v; cKey = k; }
  }
  return { T, C, tLC: tKey ? lcRef(combos, tKey) : '—', cLC: cKey ? lcRef(combos, cKey) : '—' };
}
// Hardware schedule of the isolated posts and the beam supports: they have HD / strap (and posts) like the walls
export const POSTS_BEAMS_HEADERS = ['Element', 'Level', 'x (ft)', 'ΣT (k) — LC', 'ΣC (k) — LC', 'Base HD/Strap (D/C)', 'Post (D/C)', 'Lands on'];
export function postsBeamsRows(ln) {
  const combos = lineCombos(ln), rows = [];
  const hd = (item) => {
    const r = item.receiver;
    if (!r || !['beam', 'cross_beam', 'post', 'wall_end', 'foundation'].includes(r.type)) return '— (no connection)';
    return item.anchorage ? dcCell(item.anchorage.id + (item.anchorageDC != null ? ' (' + item.anchorageDC.toFixed(2) + ')' : ''), item.anchorageDC) : OVER();
  };
  for (const pp of ln.postPaths || []) {
    const e = asdEnvelope(pp.perCombo, combos);
    rows.push([pp.mark + ' (post)', pp.levelName, pp.position.toFixed(2), f2(e.T) + ' — ' + e.tLC, f2(e.C) + ' — ' + e.cLC, hd(pp),
      pp.post ? dcCell(pp.post.postLabel + (pp.postDC != null ? ' (' + pp.postDC.toFixed(2) + ')' : '') + (pp.postGoverns === 'Ω₀ ASD' ? ' Ω_{0} ASD' : ''), pp.postDC) : OVER(),
      fmtReceiver(pp.receiver)]);
  }
  for (const bt of ln.beamTransfers || []) {
    if (!bt.supports.length) { rows.push([bt.mark + ' (beam)', bt.levelName, '—', '—', '—', '—', '—', 'Needs 2 valid supports']); continue; }
    bt.supports.forEach((sp, i) => {
      const e = asdEnvelope(sp.perCombo, combos);
      rows.push([bt.mark + (i === 0 ? ' L' : ' R') + ' support (' + (sp.type === 'post' ? 'post' : 'point') + ')', bt.levelName, sp.position.toFixed(2),
        f2(e.T) + ' — ' + e.tLC, f2(e.C) + ' — ' + e.cLC, hd(sp), sp.type === 'post' ? 'see the post below' : '—', fmtReceiver(sp.receiver)]);
    });
  }
  return rows;
}
// "Not carried" gravity notes collapse into one line (carried by framing outside this line — not checked here)
export function notCarriedSummary(notes) {
  const nc = (notes || []).filter(n => n.type === 'gravity_unsupported');
  if (!nc.length) return null;
  return nc.length + ' gravity load' + (nc.length !== 1 ? 's are' : ' is') + ' carried by framing outside this line (no wall, beam or post below) — not checked here: '
    + nc.map(n => n.message.replace(/ — .*$/, '')).join('; ');
}
function lineTabPostsBeams(ln) {
  const box = el('div');
  let any = false;
  const pb = postsBeamsRows(ln);
  if (pb.length) {
    any = true;
    box.appendChild(subHead('Isolated posts and beam supports — hardware (ASD envelope, governing LC#)'));
    box.appendChild(simpleTable(POSTS_BEAMS_HEADERS, pb, [2]));
  }
  if (ln.wallDeliveries && ln.wallDeliveries.some(d => d.receiver.type !== 'foundation')) {
    any = true;
    box.appendChild(subHead('Wall ends that land on a wall, post or beam (not the foundation)'));
    box.appendChild(simpleTable(WALL_END_HEADERS, wallEndRows(ln), [3, 4]));
  }
  const audit = ln.loadPathAudit;
  if (audit && audit.warnings.length) {
    any = true;
    box.appendChild(el('div', { style: { fontWeight: '500', fontSize: '0.85rem', marginTop: '0.5rem', marginBottom: '0.25rem' } },
      el('span', { className: 'badge badge-fail', style: { marginRight: '0.5rem' } }, audit.warnings.length + ' load path issue' + (audit.warnings.length !== 1 ? 's' : ''))));
    const atbl = el('table', { className: 'data-table', style: { fontSize: '0.85rem' } });
    atbl.appendChild(el('tr', null, el('th', null, 'Element'), el('th', null, 'Level'), el('th', null, 'Issue')));
    for (const w of audit.warnings) {
      atbl.appendChild(el('tr', null, el('td', { className: 'mono' }, w.elementMark), el('td', null, w.levelName), el('td', { style: { color: 'var(--fail)' } }, w.message)));
    }
    box.appendChild(el('div', { className: 'table-scroll', style: { marginBottom: '0.75rem' } }, atbl));
  } else if (audit && audit.allClear && any) {
    box.appendChild(el('div', { style: { marginBottom: '0.5rem' } }, el('span', { className: 'badge badge-pass' }, 'All load paths verified')));
  }
  if (audit && audit.notes && audit.notes.length) {
    any = true;
    const nbox = el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.75rem' } });
    const nc = notCarriedSummary(audit.notes);
    if (nc) nbox.appendChild(el('div', null, 'ⓘ ' + nc));
    audit.notes.filter(n => n.type !== 'gravity_unsupported').forEach(n => nbox.appendChild(el('div', null, 'ⓘ ' + n.message)));
    box.appendChild(nbox);
  }
  if (ln.beamTransfers && ln.beamTransfers.length) {
    const det = el('details', { style: { marginTop: '0.5rem' } }, el('summary', { style: { cursor: 'pointer', fontSize: '0.85rem' } }, 'Transfer beams — loads, reactions and lever tables (beam design deferred)'));
    det.appendChild(simpleTable(BEAM_HEADERS, beamSupportRows(ln), [2, 3, 5, 6]));
    const bl = beamLoadRows(ln);
    if (bl.length) {
      det.appendChild(subHead('Loads on the transfer beams (reactions by statics at the 2 supports; member design deferred)'));
      det.appendChild(simpleTable(BEAM_LOAD_HEADERS, bl, [1]));
    }
    for (const bt of ln.beamTransfers) {
      const t = beamLeverTable(bt);
      if (!t) continue;
      det.appendChild(subHead(bt.mark + ' lever table — reactions by statics, per load case (x_a = ' + f2(t.xa) + ' ft, x_b = ' + f2(t.xb) + ' ft, + = compression)'));
      det.appendChild(detailTable(t.headers, t.rows));
    }
    box.appendChild(det);
  }
  if (ln.crossBeamTransfers && ln.crossBeamTransfers.length) {
    any = true;
    box.appendChild(subHead('Perpendicular beams — loads that land on them (beam design deferred; ASD envelope, governing LC#, Ω₀ ASD and LRFD)'));
    box.appendChild(simpleTable(XB_HEADERS, crossBeamRows(ln), [2, 4, 5]));
  }
  if (!any) box.appendChild(emptyNote('No isolated posts or beams, and every wall end lands on the foundation or on an aligned wall end below — nothing to show here.'));
  return box;
}

// === Forces tab (replaces LRFD and Ω₀, user 2026-10-01): T / C at each end for one LC# or load case, or the ASD envelope ===
export const FORCES_HEADERS = ['Element', 'Level', 'End', 'T (k)', 'C (k)', 'HD / Strap', 'Cap (k)', 'D/C'];
export function forceOptions(ln) {
  const combos = lineCombos(ln), keys = Object.keys(combos);
  const groups = [['asd', 'ASD (design)'], ['lrfd', 'LRFD (forces only)'], ['asd_omega', 'Ω₀ ASD (forces only)'], ['lrfd_omega', 'Ω₀ LRFD (forces only)'], ['load_case', 'Load cases']];
  return groups.map(([g, label]) => ({ label, options: keys.filter(k => combos[k].group === g).map(k => [k, g === 'load_case' ? k : lcRef(combos, k) + '  ' + (combos[k].text || '')]) }))
    .filter(g => g.options.length);
}
export function forcesRows(ln, key) {
  const combos = lineCombos(ln), env = !key || key === 'governing';
  const group = env ? 'asd' : (combos[key] || {}).group;
  const capOf = (a) => (!a ? null : group === 'asd' ? a.cap / 1000 : group === 'lrfd' ? (lrfdCap(a) != null ? lrfdCap(a) / 1000 : null) : null);
  const rows = [];
  const push = (mark, level, end, T, C, a, tLC, cLC) => {
    const cap = capOf(a), dc = cap > 0 && T > 0 ? T / cap : null;
    rows.push([mark, level, end, f2(T) + (env && tLC ? ' — ' + tLC : ''), f2(C) + (env && cLC ? ' — ' + cLC : ''), a ? a.id : '—',
      cap != null ? f2(cap) : group === 'lrfd' && a ? 'no LRFD value' : group === 'asd' ? '—' : 'forces only', dc != null ? dcCell(dc.toFixed(2), dc) : '—']);
  };
  // walls: accumulated end forces (own + from above) at each end
  for (const pl of ln.perLevel) for (const w of pl.walls) {
    const acc = w.accumPerCombo || w.combos || {};
    for (const side of ['left', 'right']) {
      const S = side === 'left' ? 'Left' : 'Right', a = side === 'left' ? w.anchorageLeft : w.anchorageRight;
      if (env) {
        let T = 0, C = 0, tk = null, ck = null;
        for (const [k, c] of Object.entries(acc)) {
          if (!combos[k] || combos[k].group !== 'asd') continue;
          const t = c['tension' + S] || 0, cc = c['compr' + S] || 0;
          if (t > T) { T = t; tk = k; }
          if (cc > C) { C = cc; ck = k; }
        }
        push(w.mark, pl.levelName, S, T, C, a, tk ? lcRef(combos, tk) : '—', ck ? lcRef(combos, ck) : '—');
      } else {
        const c = acc[key] || {};
        push(w.mark, pl.levelName, S, c['tension' + S] || 0, c['compr' + S] || 0, a);
      }
    }
  }
  const signed = (mark, level, end, map, a) => {
    if (env) { const e = asdEnvelope(map, combos); push(mark, level, end, e.T, e.C, a, e.tLC, e.cLC); return; }
    const v = (map || {})[key] || 0;
    push(mark, level, end, Math.max(0, -v), Math.max(0, v), a);
  };
  for (const pp of ln.postPaths || []) signed(pp.mark + ' (post)', pp.levelName, 'Base', pp.perCombo, pp.anchorage);
  for (const bt of ln.beamTransfers || []) bt.supports.forEach((sp, i) => signed(bt.mark, bt.levelName, (i === 0 ? 'L' : 'R') + ' support', sp.perCombo, sp.anchorage));
  return rows;
}
function lineTabForces(ln, state = {}) {
  const box = el('div');
  const key = state.forcesKey || 'governing';
  const sel = el('select', { className: 'form-select', style: { width: 'auto', maxWidth: '100%' }, onChange(e) { if (state.onForcesKey) state.onForcesKey(e.target.value); } });
  sel.appendChild(el('option', { value: 'governing', selected: key === 'governing' }, 'ASD envelope (governing LC# per value)'));
  for (const g of forceOptions(ln)) {
    const og = el('optgroup', { label: g.label });
    g.options.forEach(([k, label]) => og.appendChild(el('option', { value: k, selected: k === key }, label)));
    sel.appendChild(og);
  }
  box.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap' } },
    el('span', { style: { fontSize: '0.85rem' } }, 'Load combination:'), sel));
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.35rem' } },
    'End forces = the LC factors × the 1.0-level loads, own + from the walls above (T = uplift, C = compression). Cap / D/C: ASD cap for ASD LCs, LRFD cap of the hardware table (reported only, never a design check) for LRFD LCs; Ω₀ LCs and load cases are forces only. LC# definitions: Summary / Config → Load Combinations.'));
  const rows = forcesRows(ln, key);
  if (!rows.length) box.appendChild(emptyNote('No walls, posts or beams in this line yet.'));
  else box.appendChild(simpleTable(FORCES_HEADERS, rows, [3, 4, 6]));
  return box;
}

// Drift summary (user 2026-10-01; also in the Summary PDF): one row per story and load type
export const DRIFT_SUMMARY_HEADERS = ['Level', 'h_sx (ft)', 'Governing wall', 'δ_xe (in)', 'δ_x = C_d·δ_xe/I_e (in)', 'Δ_a (in)', 'δ_x / Δ_a', 'Status', 'Sizing applied'];
export function driftSummaryRows(ln) {
  const d = ln.drift;
  if (!d) return [];
  const bypass = ln.driftSizing && ln.driftSizing.mode === 'bypass';
  const log = (ln.driftSizing && ln.driftSizing.log) || [];
  const rows = [];
  for (const r of d.rows) {
    const steps = log.filter(l => l.levelName === r.levelName).map(l => l.detail);
    if (r.frameDeferred) { rows.push([r.levelName, f2(r.hsx), r.frameDeferred, '—', '—', '—', '—', 'moment frame: drift by the frame designer', '—']); continue; }
    if (r.seismic) {
      const sx = r.seismic, ratio = sx.allowable > 0 ? sx.deltaX / sx.allowable : null;
      rows.push([r.levelName + ' (seismic)', f2(r.hsx), sx.wallMark, f3(sx.deltaXE), f3(sx.deltaX), sx.allowable != null ? f3(sx.allowable) : '—',
        ratio != null ? dcCell(ratio.toFixed(2), ratio) : '—',
        sx.pass == null ? '— (no limit: risk category missing)' : sx.pass ? dcCell('OK', 0) : bypass ? dcCell('NG (bypassed)', 0.9) : dcCell('NG', 9),
        steps.length ? steps.join('; ') : '—']);
    }
  }
  return rows;
}

// Wind drift (service level, α_s × 1.0W) against the serviceability limit h_sx / n — report only (user 2026-10-01)
export const WIND_DRIFT_HEADERS = ['Level', 'h_sx (ft)', 'Governing wall', 'δ_w = α_s·δ(1.0W) (in)', 'Δ_allow = h_sx·12 / n (in)', 'δ_w / Δ_allow', 'Status'];
export function windDriftRows(ln) {
  const d = ln.drift;
  if (!d) return [];
  return d.rows.filter(r => r.wind).map(r => {
    const w = r.wind, ratio = w.allowable > 0 ? w.delta / w.allowable : null;
    return [r.levelName, f2(r.hsx), w.wallMark, f3(w.delta), w.allowable != null ? f3(w.allowable) + ' (h/' + w.limitDen + ')' : '—',
      ratio != null ? dcCell(ratio.toFixed(2), ratio) : '—', w.pass == null ? '—' : w.pass ? dcCell('OK', 0) : dcCell('NG (report only)', 0.9)];
  });
}

// Drift tab: the summary on top, the sizing steps / calcs / wall deflections in a collapsed Details block
function lineTabDrift(ln) {
  const box = el('div');
  if (!driftSummaryRows(ln).length && !windDriftRows(ln).length) {
    // nothing computed: say why (e.g. wind without α_s) instead of implying the walls carry no shear
    const carries = ln.perLevel.some(pl => (pl.storyShear_1E || 0) > 0 || (pl.storyShear_1W || 0) > 0);
    if (ln.drift && ln.drift.missing) box.appendChild(el('div', { style: { fontSize: '0.85rem', color: 'var(--stale, #b7791f)', margin: '0.25rem 0 0.5rem' } }, 'ⓘ No story drift: ' + ln.drift.missing + '.'));
    else box.appendChild(emptyNote(carries ? 'No story drift computed (no wall deflection available — check that every wall has nailing, hardware and posts).' : 'No deflection results (no walls carrying shear).'));
    return box;
  }
  const sRows = driftSummaryRows(ln), wRows = windDriftRows(ln);
  if (sRows.length) {
    box.appendChild(subHead('Story drift — seismic (ASCE 7-22 §12.8.6, Table 12.12-1)'));
    box.appendChild(simpleTable(DRIFT_SUMMARY_HEADERS, sRows, [1, 3, 4, 5]));
  }
  if (wRows.length) {
    box.appendChild(subHead('Story drift — wind, service level (limit h_{sx} / ' + ((ln.drift && ln.drift.windLimitDen) || 400) + ', report only)'));
    box.appendChild(simpleTable(WIND_DRIFT_HEADERS, wRows, [1, 3, 4]));
  }
  if (ln.drift && ln.drift.missing) box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--stale, #b7791f)', marginBottom: '0.5rem' } }, 'ⓘ ' + ln.drift.missing + '.'));
  // T above the LRFD cap (Δa extrapolated beyond its LRFD pair): warning sign only (no NG, no upsizing; user 2026-10-13)
  for (const wn of ln.deflWarnings || []) box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--stale, #b7791f)', marginBottom: '0.25rem' } }, '⚠ ' + wn.message + (wn.levelName ? ' (' + wn.levelName + ')' : '') + '.'));
  const details = el('details', { style: { marginTop: '0.25rem' } },
    el('summary', { style: { cursor: 'pointer', fontSize: '0.85rem' } }, 'Details — drift sizing steps, drift calcs, wall deflections'));
  driftDetails(ln, details);
  box.appendChild(details);
  return box;
}

function driftDetails(ln, box) {
  const dr = driftRows(ln);

  const ds = ln.driftSizing;
  if (ds) {
    const bad = ds.mode === 'check' && ds.ngLevels.length;
    box.appendChild(el('div', { style: { fontSize: '0.8rem', marginBottom: '0.5rem', color: bad ? 'var(--fail)' : ds.mode === 'bypass' ? 'var(--stale, #b7791f)' : 'var(--ink-secondary)' } },
      el('strong', null, ds.mode === 'bypass' ? 'Drift check: bypassed. ' : 'Drift check: on — at each failing story, the step that cuts the governing wall’s δ more is applied (nailing for the story, or that wall’s holdown / strap one size up) until every story passes. '),
      ds.note || 'Strength governs every wall (no drift upsizing needed).'));
    if (ds.log && ds.log.length) {
      box.appendChild(subHead('Drift sizing steps — estimated Δδ of the governing wall (Eq. 4.3-1 terms)'));
      box.appendChild(simpleTable(['Step', 'Level', 'Governing wall', 'δx (in)', 'Δa (in)', 'Δδ nailing (in)', 'Δδ HD / strap (in)', 'Applied'],
        ds.log.map((l, i) => [String(i + 1), l.levelName, l.mark, l.deltaX != null ? l.deltaX.toFixed(3) : '—', l.allowable != null ? l.allowable.toFixed(3) : '—',
          l.saveNailing != null ? l.saveNailing.toFixed(4) : 'n/a', l.saveAnchorage != null ? l.saveAnchorage.toFixed(4) : 'n/a', l.detail]), [3, 4, 5, 6]));
      box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem' } },
        'Δδ nailing = vh/(1000·Ga)·(1 − Ga/Ga,new); Δδ HD / strap = (h/b)·T·(δ_LRFD/T_LRFD − δ_LRFD,new/T_LRFD,new), taken only when the larger size is stiffer (lower δ_LRFD/T_LRFD). n/a = step not available (manual, override, heaviest / largest size, OVER). The line is recalculated after each step.'));
    }
  }
  if (dr.length) {
    box.appendChild(subHead('Seismic story drift (C_d, I_e)'));
    box.appendChild(simpleTable(DRIFT_HEADERS, dr, [1, 2, 4, 5, 6]));
  }
  const dc = driftCalcRows(ln);
  if (dc.length) {
    box.appendChild(subHead('Drift calc — numbers substituted'));
    box.appendChild(detailTable(DRIFT_CALC_HEADERS, dc));
  }
  const wd = wallDeflectionRows(ln);
  if (wd.length) {
    box.appendChild(subHead('Wall deflections (SDPWS Eq. 4.3-1 terms)'));
    box.appendChild(simpleTable(WALL_DEFL_HEADERS, wd, [2, 3, 4, 5, 6, 7, 8]));
  }
  const d = ln.distribution;
  if (d && d.method === 'deflection' && d.spreadRows && d.spreadRows.length) {
    box.appendChild(subHead('Deflection distribution — δ spread per level'));
    box.appendChild(simpleTable(['Level', 'Case', 'δmax (in)', 'δmin (in)', 'Spread', 'Walls'],
      d.spreadRows.map(r => [r.levelName, r.loadType === 'E' ? '1.0E' : '1.0W', r.deltaMax.toFixed(3), r.deltaMin.toFixed(3), (r.spread * 100).toFixed(1) + '%', r.maxMark + ' / ' + r.minMark]), [2, 3, 4]));
  }
  return box;
}

function lineTabLrfd(ln) {
  const box = el('div');
  const lr = lrfdRows(ln);
  if (!lr.length) { box.appendChild(emptyNote('No LRFD forces.')); return box; }
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.35rem' } },
    'ASCE 7-22 §2.3.6 combinations, reported as forces only (e.g. for foundations); all design checks are ASD. LRFD caps (holdowns and straps) come from the hardware tables and are reported only.'));
  box.appendChild(simpleTable(LRFD_HEADERS, lr, [2, 3, 4, 5]));
  return box;
}

function lineTabOmega(ln) {
  const box = el('div');
  const rows = omegaRows(ln);
  if (!rows.length) { box.appendChild(emptyNote('No Ω₀ forces (seismic load type only).')); return box; }
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.35rem' } }, OMEGA_NOTE));
  box.appendChild(simpleTable(OMEGA_HEADERS, rows, []));
  return box;
}

// === Walls → Detailed: layered tabs (level → wall type → mark) and one wall's calc sheet ===
// Sheet order: A wall definition (inputs) · B applied loading · C calculations and equations.
const WALL_TYPES = [['wall', 'Segmented'], ['ftao', 'FTAO'], ['wswh', 'WSWH']];
function tabBar(items, active, onPick, small) {
  const bar = el('div', { style: { display: 'flex', gap: '2px', flexWrap: 'wrap', margin: '0.25rem 0 0.5rem', borderBottom: small ? 'none' : '1px solid var(--border-light)' } });
  for (const [key, label] of items) {
    bar.appendChild(el('button', { className: 'btn btn-sm' + (key === active ? ' btn-primary' : ' btn-ghost'), type: 'button',
      style: { borderRadius: '4px 4px 0 0', fontSize: small ? '0.78rem' : null }, onClick() { onPick(key); } }, label));
  }
  return bar;
}
const sheetHead = (text) => el('div', { style: { fontWeight: '600', fontSize: '0.85rem', margin: '0.75rem 0 0.25rem', borderBottom: '1px solid var(--border-light)', paddingBottom: '2px' } }, text);
// Calc sheet text: symbols written X_y (R_L, M_R, h_sx, d_e …) show as subscripts, the same rule as the PDF (subMarkup)
const sheetText = (text) => (typeof text === 'string' ? rich(subMarkup(text)) : text);
const sheetSub = (text) => el('div', { style: { fontWeight: '500', fontSize: '0.8rem', margin: '0.4rem 0 0.15rem' } }, sheetText(text));
const sheetNote = (text, color) => el('div', { style: { fontSize: '0.78rem', color: color || 'var(--ink-secondary)', margin: '0.15rem 0 0.35rem' } }, sheetText(text));
const subCell = (c) => (typeof c === 'string' ? subMarkup(c) : c && typeof c === 'object' && !(c instanceof Node) && 't' in c ? { ...c, t: subMarkup(String(c.t)) } : c);
const sheetTable = (headers, rows) => detailTable(headers, rows.map(r => (r.cells ? { ...r, cells: r.cells.map(subCell) } : r.map(subCell))));
const kvTable = (rows) => sheetTable(['Item', 'Value'], rows);
const sgnTxt = (v) => (v < 0 ? '− ' + f2(-v) : f2(v));
const sheetLink = (text, label, onClick) => el('div', { style: { fontSize: '0.78rem', color: 'var(--ink-secondary)', margin: '0.15rem 0 0.35rem' } }, text + ' ',
  el('button', { className: 'btn btn-sm btn-ghost', type: 'button', style: { fontSize: '0.75rem', padding: '0 0.35rem' }, onClick }, label + ' →'));
// Link from a calc sheet to another wall's sheet ({ level, type, mark }) or a results tab ({ tab })
function navButton(nav, state) {
  if (!nav) return '';
  const go = nav.tab ? () => state.onTab && state.onTab(nav.tab) : () => state.onDetail && state.onDetail({ level: nav.level, type: nav.type, mark: nav.mark });
  return el('button', { className: 'btn btn-sm btn-ghost', type: 'button', style: { fontSize: '0.72rem', padding: '0 0.35rem' }, onClick: go }, nav.tab ? 'Load path →' : 'Open ' + nav.mark + ' →');
}

// Level → type → mark tabs; state.detail = { level, type, mark }, state.onDetail(patch)
function renderWallTabs(ln, dirOut, state) {
  const box = el('div');
  const levels = ln.perLevel.filter(pl => pl.walls.length);
  if (!levels.length) return box;
  const det = state.detail || {};
  const pick = (patch) => { if (state.onDetail) state.onDetail(patch); };
  const pl = levels.find(p => p.levelId === det.level) || levels[0];
  box.appendChild(tabBar(levels.map(p => [p.levelId, p.levelName || '?']), pl.levelId, (k) => pick({ level: k })));
  const types = WALL_TYPES.map(([t, label]) => [t, label, pl.walls.filter(w => w.method === t)]).filter(([, , ws]) => ws.length);
  const ty = types.find(t => t[0] === det.type) || types[0];
  box.appendChild(tabBar(types.map(([t, label, ws]) => [t, label + ' (' + ws.length + ')']), ty[0], (k) => pick({ type: k }), true));
  const walls = ty[2];
  const w = walls.find(x => x.mark === det.mark) || walls[0];
  box.appendChild(tabBar(walls.map(x => [x.mark, x.mark + (x.nailingBasis === 'drift' ? ' ·drift' : '') + (x.dcRatio > 1 ? ' ·NG' : '')]), w.mark, (k) => pick({ mark: k }), true));
  box.appendChild(renderWallSheet(w, pl, dirOut, ln, state.defs || {}, state));
  return box;
}

// === Calc sheet of one wall — ONE content list, two outputs (user 2026-10-01: the PDF calc sheet is the same as the
// tool's). wallSheetBlocks builds the blocks; renderWallSheet draws them on screen, wallSheetPdfSections turns them
// into PDF sections. Change the calc sheet here only.
// Blocks: { k: 'title' | 'head' | 'sub' | 'note' | 'kv' | 'table' | 'link' | 'details', … }
function wallSheetBlocks(w, pl, dirOut, ln, defs) {
  const inputs = defs.inputs || {}, line = defs.line || {};
  const wallIn = (line.walls || []).find(x => x.id === w.wallId) || {};
  const lvl = (inputs.levels || []).find(l => l.id === pl.levelId) || {};
  const lineThickness = line.wallThickness || inputs.wallThickness || '4';
  const grade = woodBasis(inputs);
  const rho = dirOut && dirOut.rho != null ? dirOut.rho : 1;
  const loadType = inputs.loadType || (w.share_1W > 0 && !(w.share_1E > 0) ? 'wind' : 'seismic');
  const lts = loadType === 'both' ? ['E', 'W'] : loadType === 'wind' ? ['W'] : ['E'];
  const B = [];
  const head = (text) => B.push({ k: 'head', text });
  const sub = (text) => B.push({ k: 'sub', text });
  const note = (text, color) => B.push({ k: 'note', text, color });
  const kv = (rows) => B.push({ k: 'kv', rows });
  const table = (headers, rows, nav) => B.push({ k: 'table', headers, rows, nav });

  B.push({ k: 'title', text: 'Calc sheet — ' + w.mark + ' (' + pl.levelName + ', ' + wallTypeOf(w) + ')' });
  note('N = vertical force at a wall end (k), + = compression, − = uplift (N = C − T). x from the wall left end. → = shear toward the right end (left end uplift), ← = mirror.');

  // A. Definition
  head('A. Wall definition (inputs)');
  kv(wallDefinitionRows(w, { wallIn, levelName: pl.levelName, lineThickness, gradeLabel: grade.label, sheathing: inputs.sheathing, rho,
    dlType: (inputs.wallDLTypes || []).find(t => t.id === wallIn.wallDLTypeId) }));

  // B. Applied loading
  head('B. Applied loading');
  sub('B1. Lateral (1.0 level)');
  kv(lateralShareRows(w, pl, ln, inputs, line));
  B.push({ k: 'link', text: 'The Σ parts (every wall at ' + pl.levelName + ') are in the Distribution tab.', label: 'Open Distribution tab', tab: 'distribution',
    pdfText: 'The Σ parts (every wall at ' + pl.levelName + ') are in the Distribution table of this wall line.' });
  sub('B2. Gravity on this wall (R_R = P·x̄ / L, R_L = P − R_R)');
  const gr = gravityRowsOf(w);
  if (gr) table(GRAVITY_HEADERS, gr); else note('No gravity load on this wall.');
  sub('B3. Loads from above at the wall ends (per load case, k)');
  const ab = aboveRows(w);
  if (ab.length) table(ABOVE_HEADERS, ab); else note('Nothing lands on the ends of this wall from above.');

  // C. Calculations
  head('C. Calculations and equations');
  if (w.method === 'wall') {
    sub('C1. Sheathing capacity (SDPWS 2021 Table 4.3A, footnote 10, §4.3.4 aspect ratio)');
    kv(capacityRows(w, lts));
    sub('Nailing selection (lightest pattern with v ≤ v_cap)');
    kv(nailingTraceRows(w, rho, lts));
    sub('C2. Shear demand and D/C');
    kv(demandRows(w, rho, lts));
  } else if (w.method === 'ftao' && w.ftao) {
    sub('C1–C2. FTAO engine (APA T555 / Diekmann): capacity, demand and zone checks');
    kv(ftaoSummaryLines(w));
    for (const lt of Object.keys(w.ftao.perType)) {
      note(LT_LABEL[lt] + ' — piers and zone checks');
      table(FTAO_PIER_HEADERS, ftaoPierRows(w, lt));
      table(FTAO_CHECK_HEADERS, ftaoCheckRows(w, lt));
    }
    if ((w.ftao.jambs || []).length) { note('Jamb posts — C = d·D + l·L + lr·Lr + k·v_i·h_o (governing ASD combination)'); table(FTAO_JAMB_HEADERS, ftaoJambRows(w)); }
    w.ftao.warnings.forEach(m => note('⚠ ' + m, 'warn'));
  } else if (w.method === 'wswh') {
    sub('C1–C2. Strong-Wall ' + famOf(w) + ' panel (tabulated capacity, demand, anchors)');
    kv(wswhSheetRows(w));
  }
  const cases = caseKeysOf(w);
  if (w.combos && (cases.gravity.length || cases.lateral.length)) {
    sub('C3. Overturning about each corner, per load case (unfactored)');
    for (const dir of ['→', '←']) {
      const t = cornerOverturningRows(w, dir);
      table(t.headers, t.rows);
    }
    const mr = resistingMomentRows(w);
    if (mr && mr.note) note(mr.note);
    else if (mr) {
      B.push({ k: 'details', summary: 'M_R breakdown — lever of each gravity piece to each corner', blocks: [
        { k: 'note', text: 'x from the wall left end, L = ' + f2(w.length) + ' ft. A uniform piece acts at its centroid. The Σ row equals the M_R row of each C3 table (→ uses L − x, ← uses x).' },
        { k: 'table', headers: mr.headers, rows: mr.rows }] });
    }
    sub('C4. End forces by load case (unfactored): own + from above = total');
    const c4 = loadCaseEnds(w);
    table(c4.headers, c4.rows);
    const refs = aboveSourceRefs(w, ln);
    if (refs.length) {
      note('Where each "from above" value comes from (C3 and C4; lateral values are the → direction, ← = the negative):');
      table(['End', 'Load case', 'From above (k)', 'Source'], refs.map(r => [r.side === 'left' ? 'Left' : 'Right', r.key, sgnTxt(r.value), r.text]), refs.map(r => r.nav));
    }
    sub('C5. Governing ASD combination at each end — superposition of the C4 totals');
    const sup = superpositionRows(w);
    table(SUPERPOSITION_HEADERS, sup.map(r => (Math.abs(r.diff || 0) > 0.005 ? { cells: r.cells, bad: true } : r.cells)));
    note('The tool forms each combination at every wall and adds it down the load path per combination; here the load-case totals are factored and added. Both give the same result (superposition, check G12); end forces are kept unrounded, so the difference is 0.00 k. A red row differs by more than 0.005 k — see the Checks tab.');
    B.push({ k: 'details', summary: 'All combinations (this wall only, before loads from above)', blocks: [
      { k: 'note', text: endForceTitle(w) },
      { k: 'table', headers: END_FORCE_HEADERS, rows: endForceRowsOf(w) }] });
  }
  const hw = hardwareTraceRows(w, { floorSpan: strapSpanOf(inputs.levels || [], lvl.id), lineThickness, wallIn, gradeLabel: grade.label });
  if (hw.length) { sub('C6. Hardware and posts (ASD demand incl. loads from above)'); kv(hw); }
  const dr = deflectionSubstitutionRows(w, { lineThickness, grade });
  if (dr.length) { sub('C7. Deflection at 1.0E / α_s·W (SDPWS 2021 Eq. 4.3-1) — used for story drift'); kv(dr); }
  return B;
}

// Screen output of the calc sheet
function renderWallSheet(w, pl, dirOut, ln, defs, state = {}) {
  const box = el('div', { style: { borderLeft: '3px solid var(--border-light)', paddingLeft: '0.75rem' } });
  const draw = (b, into) => {
    if (b.k === 'title') into.appendChild(el('div', { style: { fontWeight: '600', fontSize: '0.9rem' } }, b.text));
    else if (b.k === 'head') into.appendChild(sheetHead(b.text));
    else if (b.k === 'sub') into.appendChild(sheetSub(b.text));
    else if (b.k === 'note') into.appendChild(sheetNote(b.text, b.color === 'warn' ? 'var(--stale, #b7791f)' : b.color));
    else if (b.k === 'kv') into.appendChild(kvTable(b.rows));
    else if (b.k === 'table') {
      const rows = b.rows.map(r => (r && r.bad ? { cells: r.cells, style: { color: 'var(--fail)', fontWeight: '600' } } : r));
      into.appendChild(b.nav ? sheetTable([...b.headers, ''], rows.map((r, i) => [...(r.cells || r), navButton(b.nav[i], state)])) : sheetTable(b.headers, rows));
    } else if (b.k === 'link') { if (state.onTab) into.appendChild(sheetLink(b.text, b.label, () => state.onTab(b.tab))); }
    else if (b.k === 'details') {
      const d = el('details', null, el('summary', { style: { cursor: 'pointer', fontSize: '0.8rem' } }, sheetText(b.summary)));
      b.blocks.forEach(x => draw(x, d));
      into.appendChild(d);
    }
  };
  wallSheetBlocks(w, pl, dirOut, ln, defs).forEach(b => draw(b, box));
  return box;
}

// Calc sheet marks "← used" / "← governs (used for drift)" print as words in bold (guide §5: no arrows)
function govMark(c) {
  const t = c && typeof c === 'object' ? c.t : c;
  if (typeof t !== 'string' || !/ ← (used|governs)/.test(t)) return c;
  const g = { t: t.replace(' ← governs (used for drift)', ' (governs, used for drift)').replace(/ ← used\b/, ' (governs)'), bold: true };
  return c && typeof c === 'object' ? { ...c, ...g } : g;
}
// PDF output of the same calc sheet: headings + sub-headings become section titles, collapsed parts are printed open
function wallSheetPdfSections(w, pl, dirOut, ln, defs, T) {
  const out = [];
  let pending = [];
  const title = () => { const t = pending.join(' — '); pending = []; return t; };
  const cells = (r) => (r && r.cells ? r.cells : r).map(c => govMark(pdfCell(subCell(c))));
  const emit = (b) => {
    if (b.k === 'title') { out.push({ title: T(b.text.replace('Calc sheet — ', 'Calc sheet ')), pageBreakBefore: true, text: '' }); return; }
    if (b.k === 'head') { pending = [b.text]; return; }
    if (b.k === 'sub') { pending = pending.length ? [pending[0], b.text] : [b.text]; return; }
    if (b.k === 'note') { out.push({ title: title(), text: subMarkup(b.text) }); return; }
    if (b.k === 'link') { out.push({ title: title(), text: subMarkup(b.pdfText || b.text) }); return; }
    if (b.k === 'kv') { out.push({ title: title(), rows: b.rows.map(r => { const c = r.cells || r; return [subMarkup(String(c[0])), govMark(pdfCell(subCell(c[1])))]; }) }); return; } // a row may be { cells, style }
    if (b.k === 'table') {
      out.push({ title: title(), table: { headers: b.headers, rows: b.rows.map(r => {
        const cs = cells(r);
        return r && r.bad ? cs.map(c => ({ t: c && typeof c === 'object' ? c.t : String(c == null ? '' : c), color: DC_RGB.fail })) : cs;
      }) } });
      return;
    }
    if (b.k === 'details') { pending = [b.summary]; b.blocks.forEach(emit); }
  };
  wallSheetBlocks(w, pl, dirOut, ln, defs).forEach(emit);
  // the sheet title section carries the first note (sign convention) instead of an empty text
  if (out.length > 1 && out[0].text === '' && out[1].text && !out[1].title) { out[0].text = out[1].text; out.splice(1, 1); }
  out.forEach(x => { x.sheetOf = w.wallId; }); // marks the sections of this wall's sheet (tests)
  return out;
}

// B1: story shear build-up and this wall's share
function lateralShareRows(w, pl, ln, inputs, line) {
  const rows = [];
  const lvls = inputs.levels || [];
  const idx = lvls.findIndex(l => l.id === pl.levelId);
  for (const [lt, key, V, share] of [['E', 'seismic', pl.storyShear_1E, w.shareExact_1E], ['W', 'wind', pl.storyShear_1W, w.shareExact_1W]]) {
    if (!(V > 0)) continue;
    const parts = idx >= 0 ? lvls.slice(0, idx + 1).map(l => ({ n: l.name, v: parseFloat(((line.levelLoads || {})[l.id] || {})[key]) || 0 })).filter(p => p.v) : [];
    rows.push(['Story shear V_x (1.0' + lt + ')', (parts.length ? parts.map(p => 'F_' + p.n + ' ' + f2(p.v)).join(' + ') + ' = ' : '') + f2(V) + ' k']);
    if (ln.distribution && ln.distribution.method === 'deflection') {
      const dS = (w.deltaShare || {})[lt], lvl = ((ln.distribution.levels || []).find(l => l.levelId === pl.levelId && l.loadType === lt)) || null;
      rows.push(['Share V_w (deflection)', 'the share at which δ_w = story δ*' + (lvl ? ' = ' + f3(lvl.delta) + ' in' : '') + ': V_w = ' + f2(share) + ' k'
        + (dS > 0 ? ', δ_w = ' + f3(dS) + ' in' : '') + ' (1.0 level, final pass; Distribution tab)']);
    } else {
      const tot = pl.walls.reduce((a, x) => a + ((x.capWeight || {})[lt] || 0), 0), wt = (w.capWeight || {})[lt] || 0;
      rows.push(['Share V_w (capacity)', 'V_x × wt_w / Σwt = ' + f2(V) + ' × ' + f0(wt) + ' / ' + f0(tot) + ' = ' + f2(share) + ' k  (wt = v_cap × L, Distribution tab)']);
    }
  }
  if (!rows.length) rows.push(['Lateral', 'no story shear at this level']);
  return rows;
}

// B3: loads from above per source and end
const ABOVE_HEADERS = ['Source', 'End', '1.0D', '1.0L', '1.0Lr', '1.0E →', '1.0W →'];
function aboveRows(w) {
  return (w.injections || []).map(s => [s.label || s.id, s.side === 'left' ? 'Left' : 'Right',
    ...['1.0D', '1.0L', '1.0Lr', '1.0E', '1.0W'].map(k => (s.map && s.map[k] != null ? (+s.map[k]).toFixed(2) : '—'))]);
}

// C2: shear demand and D/C (segmented)
function demandRows(w, rho, lts) {
  const rows = [];
  const L = w.length || 0;
  for (const lt of lts) {
    const V = lt === 'E' ? w.shareExact_1E : w.shareExact_1W;
    const v = lt === 'E' ? w.unitShear_seismic : w.unitShear_wind;
    const cap = lt === 'E' ? w.effectiveSeismicCap : w.effectiveWindCap;
    rows.push(['v ' + (lt === 'E' ? 'seismic' : 'wind') + ' (ASD)', (lt === 'E' ? '0.7 × ρ ' + rho + ' × ' : '0.6 × ') + f2(V) + ' k × 1000 / ' + f2(L) + ' ft = ' + f0(v) + ' plf']);
    rows.push(['D/C ' + (lt === 'E' ? 'seismic' : 'wind'), f0(v) + ' / ' + f0(cap) + ' = ' + f2(cap > 0 ? v / cap : null)]);
  }
  rows.push(['Governing', f2(w.dcRatio) + ' (' + (w.dcGoverning || '') + ')' + (w.dcRatio > 1 ? ' — NG' : ' — OK')]);
  return rows;
}

// C1–C2 for a WSWH panel
function wswhSheetRows(w) {
  const x = w.wswh;
  if (!x.ok) return [['Problem', x.errors.join('; ') + ' — panel carries no shear']];
  const lt = w.dcGoverning === 'wind' ? 'W' : 'E';
  const sc = x.stacked && x.stacked[lt];
  const an = (a, dc) => (!a ? 'OVER' : a.byRDP || a.byKit ? a.id : a.id + (a.cap ? ' ' + a.cap + ' lb' : '') + (a.W ? ', W ' + a.W + '" d_e ' + a.de + '" L_ftg ' + a.Lftg + '"' : '') + (dc != null ? ' (D/C ' + f2(dc) + ')' : ''));
  return [
    ['Panel', x.evalModel + (x.orderModel !== x.evalModel ? ' (order ' + x.orderModel + ', trimmed)' : '') + ' — ' + conditionLabel(x.role === 'stackedLower' ? 'concrete' : x.condition, famOf(w)) + (x.role === 'stackedLower' ? ', stack base' : '') + (x.kit ? ', ' + x.kit : '')],
    ['Table values', 'H_e ' + f2(x.He) + ' in, B ' + x.B + ' in; V_allow E ' + f0(x.Vcap.E) + ' / W ' + f0(x.Vcap.W) + ' lb; Δ_cap E ' + f2(x.Dcap.E) + ' / W ' + f2(x.Dcap.W) + ' in; V_LRFD E ' + f0(x.VcapL.E) + ' / W ' + f0(x.VcapL.W) + ' lb with Δ_LRFD E ' + f2(x.DcapL.E) + ' / W ' + f2(x.DcapL.W) + ' in — drift Δ = Δ_LRFD × V / V_LRFD (' + x.table + ')'],
    ['Vertical load P', 'E ' + f0(x.P.E) + ' lb = max((1.0+0.14SDS)D, (1.0+0.105SDS)D + 0.75L); W ' + f0(x.P.W) + ' lb = max(D, D + 0.75L + 0.75Lr)' + (x.fromAbove ? ' — incl. the panel above' : '')],
    ['Shear check', sc ? 'M_d = V₁·h₁ + V₂·(h₂ + d) = ' + f0(sc.Md) + ' / M_allow ' + f0(sc.Mallow) + ' lb-ft (Table 07, ' + (sc.model || '') + '; h₁ ' + f2(sc.h1) + ', h₂ ' + f2(sc.h2) + ', d ' + f2(sc.d) + ' ft) → D/C ' + f2(w.dcRatio) : 'V_ASD ' + f0(x.Vd[lt]) + ' / V_allow ' + f0(x.Vcap[lt]) + ' lb → D/C ' + f2(w.dcRatio)],
    ['Anchors L / R', an(w.anchorageLeft, w.anchorageDCLeft) + ' / ' + an(w.anchorageRight, w.anchorageDCRight)],
  ];
}

// === Verification tab: a seeded verification case (inputs.verification, scripts/seedCases.mjs) ===
// Expected values come from the case hand calc; calculated values from the current inputs. Editing the
// inputs changes the model, so the expected values then no longer apply.
export function renderVerificationTab(inputs) {
  const v = inputs.verification;
  const box = el('div');
  let ev = null, err = null;
  try { ev = evaluateCase(v, calcAll(inputs)); } catch (e) { err = e.message; }
  box.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.35rem' } },
    el('strong', null, v.id + ' — ' + v.title),
    ev ? el('span', { className: 'badge ' + (ev.pass ? 'badge-pass' : 'badge-fail') }, ev.pass ? 'PASS' : 'FAIL') : null));
  const note = (text, color) => el('div', { style: { fontSize: '0.8rem', color: color || 'var(--ink-secondary)', marginBottom: '0.4rem', lineHeight: '1.5' } }, text);
  box.appendChild(note(v.intent));
  if ((v.covers || []).length) box.appendChild(note('Covers: ' + v.covers.join(' · ')));
  box.appendChild(note('Expected = the hand calc of this case; Calculated = the tool with the inputs as they are now. Changing the inputs changes the model — the expected values then no longer apply (re-seed with npm run seed:cases to restore).', 'var(--stale, #b7791f)'));
  if (err) { box.appendChild(note('Could not evaluate: ' + err, 'var(--fail)')); return box; }
  box.appendChild(sheetHead('Hand calc'));
  const ol = el('ol', { style: { fontSize: '0.82rem', paddingLeft: '1.25rem', margin: '0.25rem 0 0.5rem', lineHeight: '1.55' } });
  (v.handCalc || []).forEach(s => ol.appendChild(el('li', null, s.text)));
  box.appendChild(ol);
  box.appendChild(sheetHead('Expected vs calculated'));
  box.appendChild(detailTable(['Step', 'Value', 'Expected', 'Calculated', 'Difference', 'Tolerance', ''], ev.values.map(r => ({
    cells: [String(r.step), r.label, fmtValue(r.value), r.error || fmtValue(r.actual), r.diff != null ? r.diff.toFixed(4) : '', r.tol != null ? String(r.tol) : '', r.pass ? 'OK' : 'NG'],
    style: r.pass ? null : { color: 'var(--fail)', fontWeight: '600' } }))));
  const must = (v.expectChecks && v.expectChecks.fail) || [];
  box.appendChild(sheetHead('Line checks G1–G12' + (must.length ? ' — ' + must.join(', ') + ' must fail' : ' — all must pass')));
  box.appendChild(detailTable(['Line', 'Check', 'Status', 'Expected', ''], ev.checks.map(r => ({
    cells: [r.line, r.id + ' ' + (r.title || ''), r.status, r.expected, r.pass ? 'OK' : 'NG'], style: r.pass ? null : { color: 'var(--fail)', fontWeight: '600' } }))));
  if (ev.warnings.length) box.appendChild(note('Required load path warnings: ' + ev.warnings.map(w => w.type + (w.pass ? ' ✓' : ' — missing')).join(', ')));
  if (v.notChecked) box.appendChild(note('Not hand-checked here: ' + v.notChecked));
  return box;
}

// === Equilibrium checks (gatekeepers) G1–G12 — shearWallChecks.js ===
export const CHECK_ROW_HEADERS = ['Where', 'Case', 'Expected', 'Calculated', 'Diff', 'Tol.', 'Status', 'Detail'];
const statusBadge = (st) => el('span', { className: 'badge ' + (st === 'fail' ? 'badge-fail' : st === 'pass' ? 'badge-pass' : 'badge-stale') },
  st === 'fail' ? 'NG' : st === 'pass' ? 'OK' : st === 'note' ? 'NOTE' : 'N/A');
const checkValue = (v, unit) => (typeof v === 'number' ? v.toFixed(Math.abs(v) >= 100 ? 1 : 3) + (unit ? ' ' + unit : '') : v || '—');
export function checkRowCells(r) {
  return [r.where, r.case, checkValue(r.expected, r.unit), checkValue(r.actual, r.unit), typeof r.diff === 'number' ? r.diff.toFixed(3) : '',
    typeof r.tol === 'number' ? r.tol.toFixed(3) : '', r.status === 'fail' ? 'NG' : 'OK', r.detail || ''];
}
function checkSummaryText(c) {
  if (c.status === 'na') return 'Not applicable (nothing to check in this line)';
  const n = c.passCount + c.failCount;
  return c.failCount ? c.failCount + ' of ' + n + ' row' + (n !== 1 ? 's' : '') + ' NG' : n ? (n === 1 ? '1 row OK' : 'All ' + n + ' rows OK') : 'See notes';
}
const CHECK_ROW_LIMIT = 200;
function lineTabChecks(ln) {
  const box = el('div');
  const checks = ln.checks || [];
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.5rem', lineHeight: '1.6' } },
    el('div', null, el('strong', null, 'What these are: '), 'independent statics checks of this line — shear, gravity and overturning must balance at every step. Applied loads are rebuilt from your inputs, not taken from the calc.'),
    el('div', null, el('strong', null, 'Sign convention: '), 'N = vertical force at a wall end / post base / beam support (k), + = compression, N = C − T; x is measured from the line left end (ft).'),
    el('div', null, el('strong', null, 'Load cases: '), 'G6–G9 run on 1.0D, 1.0L, 1.0Lr, 1.0E (ρ = 1) and 1.0W. G12 proves every combination is the factored sum of these, so every combination balances too (superposition).'),
    el('div', null, el('strong', null, 'Excluded loads: '), 'forces the load path audit already lists (unsupported ends, reaction-only supports, gravity with nothing below) are counted as excluded and noted, not failed.')));
  if (!checks.length) { box.appendChild(emptyNote('No checks (no results for this line).')); return box; }
  const tbl = el('table', { className: 'data-table', style: { fontSize: '0.85rem' } });
  tbl.appendChild(el('tr', null, ...['ID', 'Check', 'Intent', 'Result', 'Status'].map(h => el('th', null, h))));
  for (const c of checks) tbl.appendChild(el('tr', null, el('td', { className: 'mono' }, c.id), el('td', null, c.title), el('td', null, c.intent), el('td', null, checkSummaryText(c)), el('td', null, statusBadge(c.status))));
  box.appendChild(el('div', { className: 'table-scroll', style: { marginBottom: '0.75rem' } }, tbl));
  for (const c of checks) {
    if (c.status === 'na') continue;
    const body = el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', padding: '0.25rem 0 0.5rem' } },
      el('div', null, el('strong', null, 'Rule: '), el('span', { className: 'mono' }, c.rule)),
      el('div', { style: { marginBottom: '0.25rem' } }, el('strong', null, 'Variables: '), c.vars));
    c.notes.forEach(n => body.appendChild(el('div', null, 'ⓘ ' + n)));
    if (c.rows.length) {
      const rows = [...c.rows].sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1));
      const shown = rows.slice(0, CHECK_ROW_LIMIT);
      body.appendChild(detailTable(CHECK_ROW_HEADERS, shown.map(r => (r.status === 'fail' ? { cells: checkRowCells(r), style: { color: 'var(--fail)', fontWeight: '600' } } : checkRowCells(r)))));
      if (rows.length > shown.length) body.appendChild(el('div', null, '… ' + (rows.length - shown.length) + ' more rows (all OK)'));
    }
    const d = el('details', { style: { marginBottom: '0.5rem', borderLeft: '3px solid ' + (c.status === 'fail' ? 'var(--fail)' : 'var(--border-light)'), paddingLeft: '0.75rem' } },
      el('summary', { style: { cursor: 'pointer', fontSize: '0.82rem', fontWeight: '500' } }, c.id + ' — ' + c.title + ': ' + checkSummaryText(c)), body);
    if (c.status === 'fail') d.open = true;
    box.appendChild(d);
  }
  return box;
}

// Full results of one line with sub-tabs. state: { tab, onTab(tab), report: 'summary' | 'detailed', onReport(r) }
export function renderLineResults(container, ln, dirOut, state) {
  const st = lineStats(ln);
  container.appendChild(el('div', { style: { display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.35rem' } },
    lineStatusBadge(st),
    el('span', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)' } }, distributionText(ln))));
  if (ln.distribution && ln.distribution.note) container.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--stale, #b7791f)', marginBottom: '0.25rem' } }, 'ⓘ ' + ln.distribution.note));
  for (const dw of ln.depthWarnings || []) container.appendChild(dw.ground
    ? el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.25rem' } }, 'ⓘ ' + dw.message + '.')
    : el('div', { style: { fontSize: '0.8rem', color: 'var(--stale, #b7791f)', marginBottom: '0.25rem' } }, '⚠ ' + dw.message + '.'));
  const banner = distWarningBanner(ln, state);
  if (banner) container.appendChild(banner);
  container.appendChild(designBasisLine(ln));

  // Tab order (user 2026-10-01): Walls first (default), Checks last; Posts & Beams replaces Load path, Forces replaces LRFD / Ω₀
  const tabs = [['walls', 'Walls'], ['distribution', 'Distribution'], ['postsbeams', 'Posts & Beams' + (st.issues ? ' (' + st.issues + ')' : '')],
    ['drift', 'Drift' + (st.drift === 'NG' ? ' (NG)' : '')], ['forces', 'Forces'], ['checks', 'Checks' + (st.checksFailed ? ' (' + st.checksFailed + ' NG)' : '')]];
  const tab = tabs.some(t => t[0] === state.tab) ? state.tab : 'walls';
  const bar = el('div', { style: { display: 'flex', gap: '2px', marginBottom: '0.5rem', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' } });
  for (const [key, label] of tabs) {
    bar.appendChild(el('button', { className: 'btn btn-sm' + (key === tab ? ' btn-primary' : ' btn-ghost'), type: 'button',
      style: { borderRadius: '4px 4px 0 0' }, onClick() { state.onTab(key); } }, label));
  }
  container.appendChild(bar);
  const body = tab === 'distribution' ? lineTabDistribution(ln, state) : tab === 'checks' ? lineTabChecks(ln) : tab === 'postsbeams' ? lineTabPostsBeams(ln)
    : tab === 'drift' ? lineTabDrift(ln) : tab === 'forces' ? lineTabForces(ln, state) : lineTabWalls(ln, dirOut, state);
  container.appendChild(body);
}

// "Distribution: …" label for a line's results
function distributionText(ln) {
  const d = ln.distribution;
  if (!d || d.method !== 'deflection') return 'distribution by wall capacity';
  const pct = (v) => (v * 100).toFixed(1) + '%';
  const zero = (d.noted || []).filter(n => n.zeroShare).map(n => n.mark);
  const tail = zero.length ? '; no story shear at ' + [...new Set(zero)].join(', ') + ' (rotated by the forces above)' : '';
  return d.converged
    ? 'distribution by deflection (equal δ at every level, spread ' + pct(d.spread) + ', ' + d.passes + ' pass' + (d.passes !== 1 ? 'es' : '') + ')' + tail
    : 'distribution by deflection — shares still moving ' + d.shareChange + ' k after ' + d.passes + ' passes; closest pass used (δ spread ' + pct(d.spread) + ')' + tail;
}

// A wall fails when sheathing D/C > 1, h/b > 3.5, or (FTAO) the strap or a jamb post fails. Sill plate bearing at the
// chords is not a design check (user 2026-11-09, CALC v25); the crushing stays in the deflection (Δ_c).
function wallFails(w) {
  if (w.dcRatio > 1.0 || w.hbNotPermitted) return true;
  if (w.method === 'wswh' && !w.wswh.ok) return true;
  if (w.method === 'ftao' && w.ftao) {
    if (w.ftao.strapDC == null || w.ftao.strapDC > 1.0) return true;
    if ((w.ftao.jambs || []).some(j => !j.post || j.dc > 1.0)) return true;
  }
  return false;
}

const f0 = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toString());
const f2 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
const f3 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(3));
const f4 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(4));
const LT_LABEL = { E: 'Seismic', W: 'Wind' };

// FTAO wall rows for one load type: summary lines, pier table rows, zone check rows
function ftaoSummaryLines(w) {
  const f = w.ftao;
  const lines = [];
  const any = Object.values(f.perType)[0];
  if (any) {
    const g = any.geometry;
    lines.push(['Geometry', 'L_wall = ' + g.Lwall.toFixed(2) + ' ft, h = ' + g.h.toFixed(2) + ' ft; governing opening ' + g.governing
      + ' (h_a ' + g.ha.toFixed(2) + ' / h_o ' + g.ho.toFixed(2) + ' / h_b ' + g.hb.toFixed(2) + ' ft)']);
  }
  for (const [lt, r] of Object.entries(f.perType)) {
    lines.push([LT_LABEL[lt] + ' loads', 'V1.0 = ' + f0(r.V_1p0) + ' lb; V_ASD = ' + r.kASD.toFixed(3) + '·V = ' + f0(r.V_ASD) + ' lb']);
    lines.push([LT_LABEL[lt] + ' forces', 'H (gross T = C) = ' + f0(r.H) + ' lb; v_a = v_b = ' + f0(r.va) + ' plf; F_max = ' + f0(r.Fmax) + ' lb; anchorage ' + f0(r.anchorage_plf) + ' plf']);
    lines.push([LT_LABEL[lt] + ' governing', r.governing.zone + ', DCR ' + f2(r.governing.dcr) + ' (' + r.governing.status + ')']);
    if (r.deflection) lines.push([LT_LABEL[lt] + ' deflection', 'Δ = ' + f3(r.deflection.Delta_in) + ' in (average of ' + r.deflection.cases.length + ' pier cases at V = ' + f0(r.deflection.V_defl) + ' lb)']);
  }
  const st = f.strap;
  lines.push(['Strap', st ? st.id + (st.override ? ' *' : '') + ' — ' + st.cap + ' lb ASD, D/C ' + f2(f.strapDC) + ' at F_max ' + f.strapDemand + ' lb; ('
    + st.nailing.count + ') ' + st.nailing.d + ', ' + st.nailing.endLength + '" end length; continuous full wall length above and below openings' : 'OVER — no strap carries ' + f.strapDemand + ' lb']);
  return lines;
}

function ftaoPierRows(w, lt) {
  const r = w.ftao.perType[lt];
  if (!r) return [];
  const car = r.geometry.piers;
  return r.piers.map((p, i) => [
    'Pier ' + p.i, p.L.toFixed(2), car[i].aspect.toFixed(2), car[i].Car.toFixed(3), f0(p.v), f0(p.vc), f0(p.R),
  ]);
}
const FTAO_PIER_HEADERS = ['Pier', 'L (ft)', 'h_o/b', 'C_ar', 'v (plf)', 'v_c corner (plf)', 'R (lb)'];

function ftaoCheckRows(w, lt) {
  const r = w.ftao.perType[lt];
  if (!r) return [];
  const rows = r.sheathing.map(z => [z.zone, f0(z.demand) + ' plf', f0(z.capacity) + ' plf', f2(z.dcr), z.status]);
  return rows;
}
const FTAO_CHECK_HEADERS = ['Zone', 'Demand', 'Capacity', 'DCR', 'Status'];

// Jamb posts at the opening edges: C = fD·DL + v_i·h_o (Diekmann pier chord), NDS post capacity
function ftaoJambRows(w) {
  return (w.ftao.jambs || []).map(j => [
    'Opening ' + j.opening + ' ' + j.side, f2(j.dl) + ' / ' + f2(j.ll || 0) + ' / ' + f2(j.lr || 0) + (j.combo ? ' — ' + j.combo : ''), f0(j.v) + ' × ' + f2(j.ho), f2(j.C),
    j.post ? j.post.label + (j.override ? ' *' : '') : 'OVER', j.post ? f2(j.post.capacityKips) : '—', f2(j.dc),
  ]);
}
const FTAO_JAMB_HEADERS = ['Jamb', 'D / L / Lr (k) — governing ASD combo', 'v_i × h_o (plf × ft)', 'C (k)', 'Post', 'Cap (k)', 'D/C'];

const LRFD_HEADERS = ['Element', 'Level', 'T L (k)', 'T R (k)', 'C L (k)', 'C R (k)', 'HDUE LRFD cap L / R (lb)'];

// LRFD envelopes (accumulated through the load path) for walls, post bases and beam supports
function lrfdRows(ln) {
  const rows = [];
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      if (!w.lrfd) continue;
      const caps = [w.lrfdCapLeft, w.lrfdCapRight].map(c => (c == null ? '—' : c)).join(' / ');
      rows.push([w.mark, pl.levelName, f2(w.lrfd.tL), f2(w.lrfd.tR), f2(w.lrfd.cL), f2(w.lrfd.cR), caps]);
    }
  }
  for (const pp of ln.postPaths || []) {
    if (pp.lrfd) rows.push([pp.mark + ' base', pp.levelName, f2(pp.lrfd.T), '', f2(pp.lrfd.C), '', lrfdCap(pp.anchorage) || '—']);
  }
  for (const bt of ln.beamTransfers || []) {
    (bt.supports || []).forEach((s, i) => {
      if (s.lrfd) rows.push([bt.mark + (i === 0 ? ' L' : ' R') + ' support', bt.levelName, f2(s.lrfd.T), '', f2(s.lrfd.C), '', lrfdCap(s.anchorage) || '—']);
    });
  }
  return rows;
}

const WSWH_HEADERS = ['Mark', 'Level', 'Model (order)', 'Condition', 'H_e (in)', 'P E / W (lb)', 'V_ASD / V_allow (lb)', 'D/C', 'Δ 1.0E (in)', 'Anchor L / R'];
const WSWH_STACK_HEADERS = ['Base panel', 'Case', 'M_allow (lb-ft)', 'M_d (lb-ft)', 'D/C', 'V₁ avail (lb)'];

function wswhRows(ln) {
  const rows = [];
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      if (w.method !== 'wswh') continue;
      const x = w.wswh;
      const lt = w.dcGoverning === 'wind' ? 'W' : 'E';
      const anc = (a, dc) => !a ? 'OVER' : a.byRDP || a.byKit ? a.id : a.id + (a.W ? ', W ' + a.W + '" d_e ' + a.de + '" L ' + a.Lftg + '"' : '') + (dc != null ? ' (' + dc.toFixed(2) + ')' : '') + (a.override ? ' *' : '');
      rows.push([
        w.mark, pl.levelName,
        x.ok ? x.evalModel + (x.orderModel && x.orderModel !== x.evalModel ? ' (' + x.orderModel + ')' : '') : 'not tabulated',
        conditionLabel(x.role === 'stackedLower' ? 'concrete' : x.condition, famOf(w)) + (x.role === 'stackedLower' ? ' — stack base' : '') + (x.kit ? ', ' + x.kit : ''),
        x.ok ? x.He.toFixed(2) : '—', f0(x.P.E) + ' / ' + f0(x.P.W),
        f0(x.Vd[lt]) + ' / ' + f0(x.Vcap[lt]) + (x.role === 'stackedLower' ? ' (M check)' : ''), f2(w.dcRatio),
        w.deflection && w.deflection.E ? f3(w.deflection.E.delta) : '—',
        anc(w.anchorageLeft, w.anchorageDCLeft) + ' / ' + anc(w.anchorageRight, w.anchorageDCRight),
      ]);
    }
  }
  return rows;
}

function wswhStackRows(ln) {
  const rows = [];
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      if (w.method !== 'wswh' || w.wswh.role !== 'stackedLower') continue;
      for (const [lt, st] of Object.entries(w.wswh.stacked || {})) {
        if (!st || (lt === 'W' && !(w.share_1W > 0)) || (lt === 'E' && !(w.share_1E > 0))) continue;
        rows.push([w.mark, lt === 'E' ? 'Seismic (0.7ρE)' : 'Wind (0.6W)', f0(st.Mallow), f0(st.Md), f2(st.dc), f0(st.V1avail)]);
      }
    }
  }
  return rows;
}

function wswhNoteLines(ln) {
  const lines = ['Stack base: M_allow from Table 07 (C-L-SW26 p. 50); M_d = V₁·h₁ + V₂·(h₂ + d) at story heights (V₁ includes the upper shear, d = Setup floor plate depth); T = M·12/B − P/2. Single panels: T = V·H_e/B − P/2 with combo-factored D.'];
  for (const pl of ln.perLevel) for (const w of pl.walls) {
    if (w.method !== 'wswh') continue;
    (w.wswh.notes || []).forEach(n => lines.push(w.mark + ': ' + n));
    (w.wswh.errors || []).forEach(n => lines.push(w.mark + ': ' + n + ' — panel carries no shear'));
    (w.wswh.warnings || []).forEach(n => lines.push(w.mark + ': ⚠ ' + n));
  }
  const fams = lineFamilies(ln);
  return [...lines, ...(fams.includes('WSWH') || !fams.length ? WSWH_NOTES : []), ...(fams.includes('SSWH') ? SSWH_NOTES : [])];
}

const OMEGA_HEADERS = ['Element', 'Level', 'Ω₀ ASD T L / R (k)', 'Ω₀ ASD C L / R (k)', 'Ω₀ LRFD T L / R (k)', 'Ω₀ LRFD C L / R (k)'];

// Ω₀ envelopes (accumulated through the load path) — reported forces only
function omegaRows(ln) {
  const rows = [];
  const pair = (a, b) => f2(a) + ' / ' + f2(b);
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      const o = w.omega;
      if (!o || !o.asd || !w.combos || !Object.values(w.combos).some(c => c.group === 'asd_omega')) continue;
      rows.push([w.mark, pl.levelName, pair(o.asd.tL, o.asd.tR), pair(o.asd.cL, o.asd.cR), pair(o.lrfd.tL, o.lrfd.tR), pair(o.lrfd.cL, o.lrfd.cR)]);
    }
  }
  if (!rows.length) return rows;
  for (const pp of ln.postPaths || []) {
    if (pp.omega) rows.push([pp.mark + ' base', pp.levelName, f2(pp.omega.asd.T), f2(pp.omega.asd.C), f2(pp.omega.lrfd.T), f2(pp.omega.lrfd.C)]);
  }
  for (const bt of ln.beamTransfers || []) {
    (bt.supports || []).forEach((s, i) => {
      if (s.omega) rows.push([bt.mark + (i === 0 ? ' L' : ' R') + ' support', bt.levelName, f2(s.omega.asd.T), f2(s.omega.asd.C), f2(s.omega.lrfd.T), f2(s.omega.lrfd.C)]);
    });
  }
  return rows;
}
const OMEGA_NOTE = 'Amplified seismic (Ω₀) combinations, ASCE 7-22 §2.4.5 (ASD) and §2.3.6 (LRFD) with Ω₀ in place of ρ — reported forces only, not used for design.';

const DRIFT_HEADERS = ['Level', 'h_sx (ft)', 'δxe (in)', 'Governing wall', 'δx = Cd·δxe/Ie (in)', 'δx / h_sx', 'Allowable Δa (in)', 'Status'];

function driftRows(ln) {
  const d = ln.drift;
  if (!d) return [];
  const bypass = ln.driftSizing && ln.driftSizing.mode === 'bypass';
  const rows = [];
  for (const r of d.rows) {
    if (r.seismic) {
      const s = r.seismic;
      rows.push([r.levelName + ' (seismic)', f2(r.hsx), f3(s.deltaXE), s.wallMark, f3(s.deltaX), f4(s.ratio), s.allowable != null ? f3(s.allowable) : '—',
        s.pass == null ? '—' : s.pass ? 'OK' : bypass ? 'NG (bypassed)' : 'NG']);
    }

  }
  return rows;
}

// S7: δx = Cd·δxe/Ie and Δa = limit × h_sx × 12 with the numbers
export const DRIFT_CALC_HEADERS = ['Level', 'Amplified drift δx (in)', 'Allowable Δa (in)', 'Check'];
export function driftCalcRows(ln) {
  const d = ln.drift;
  if (!d) return [];
  const bypass = ln.driftSizing && ln.driftSizing.mode === 'bypass';
  const rows = [];
  for (const r of d.rows) {
    const s = r.seismic;
    if (s && s.deltaX != null) {
      const dx = 'δx = Cd·δxe / Ie = ' + d.cd + ' × ' + f3(s.deltaXE) + ' / ' + d.ie + ' = ' + f3(s.deltaX) + ' (δxe = ' + s.wallMark + ')';
      const da = s.allowable != null ? 'Δa = limit × h_sx × 12 = ' + s.limit + ' × ' + f2(r.hsx) + ' × 12 = ' + f3(s.allowable) + ' (ASCE 7-22 Table 12.12-1' + (d.riskCategory ? ', RC ' + d.riskCategory : '') + ')' : 'no limit (risk category missing)';
      const ck = s.allowable != null ? f3(s.deltaX) + (s.pass ? ' ≤ ' : ' > ') + f3(s.allowable) + ' → ' + (s.pass ? 'OK' : bypass ? 'NG (bypassed)' : 'NG') : '—';
      rows.push([r.levelName + ' (seismic)', dx, da, ck]);
    }
    if (r.wind) {
      const w = r.wind;
      rows.push([r.levelName + ' (wind, service)', 'δ_{w} = α_{s}·δ(1.0W) = ' + f3(w.delta) + ' (' + w.wallMark + ')',
        w.allowable != null ? 'Δ_{allow} = h_{sx} × 12 / n = ' + f2(r.hsx) + ' × 12 / ' + w.limitDen + ' = ' + f3(w.allowable) + ' (Commentary CC.2.2)' : 'no limit',
        w.pass == null ? '—' : f3(w.delta) + (w.pass ? ' ≤ ' : ' > ') + f3(w.allowable) + ' → ' + (w.pass ? 'OK' : 'NG (report only)')]);
    }
  }
  return rows;
}

const WALL_DEFL_HEADERS = ['Wall', 'Case', 'v (plf)', 'Ga (k/in)', '8vh³/EAb', 'vh/1000Ga', 'Δa (in)', 'hΔa/b', 'δ (in)'];

function wallDeflectionRows(ln) {
  const rows = [];
  for (const pl of ln.perLevel) {
    for (const w of pl.walls) {
      for (const [lt, d] of Object.entries(w.deflection || {})) {
        if (!d) continue;
        const note = (w.onBeam ? ' — on beam, support deflection not included' : '');
        if (d.dirs) {
          const g = d.dirs.reduce((a, b) => (b.delta > a.delta ? b : a));
          rows.push([w.mark, (lt === 'E' ? '1.0E ' : 'α_s·W ') + g.dir + note, f0(d.v), d.Ga, f4(g.t1), f4(g.t2), f4(g.dHD + g.dC), f4(g.t3), f3(d.delta)]);
        } else {
          rows.push([w.mark, (lt === 'E' ? '1.0E' : 'α_s·W') + ' ' + (d.label || 'FTAO pier average') + note, '—', '—', '—', '—', '—', '—', f3(d.delta)]);
        }
      }
    }
  }
  return rows;
}

const WALL_END_HEADERS = ['Wall', 'Level', 'End', 'ΣT (k)', 'ΣC (k)', 'Delivers to'];

// Ends landing on the foundation are omitted — the wall's own holdown covers them
function wallEndRows(ln) {
  const wallById = {}, levelById = {};
  ln.perLevel.forEach(pl => pl.walls.forEach(w => { wallById[w.wallId] = w; levelById[w.wallId] = pl.levelName; }));
  return ln.wallDeliveries.filter(d => d.receiver.type !== 'foundation').map(d => [
    (wallById[d.wallId] || {}).mark || d.wallId, levelById[d.wallId] || '', d.side === 'left' ? 'Left' : 'Right',
    d.env.T.toFixed(2), d.env.C.toFixed(2),
    d.receiver.type === 'wall_mid' || d.receiver.type === 'none' ? d.receiver.label + ' — needs a post' : d.receiver.label,
  ]);
}

const BEAM_HEADERS = ['Beam', 'Level', 'Span (ft)', 'Support (ft)', 'Type', 'R T (k)', 'R C (k)', 'HD/Strap', 'Goes to'];
const POST_HEADERS = ['Post', 'Story', 'Pos (ft)', 'ΣT (k)', 'ΣC (k)', 'Base HD/Strap', 'Post', 'Lands on'];

function fmtConnection(item) {
  const r = item.receiver;
  if (!r || !['beam', 'cross_beam', 'post', 'wall_end', 'foundation'].includes(r.type)) return '—';
  if (!item.anchorage) return 'OVER';
  return item.anchorage.id + (item.anchorageDC != null ? ' (' + item.anchorageDC.toFixed(2) + ')' : '');
}

function fmtReceiver(r) {
  if (!r) return '—';
  if (r.type === 'reported') return 'Reaction only (design externally)';
  if (r.type === 'cross_beam') return r.label + ' (perpendicular beam)';
  return r.label;
}

// Perpendicular beams (user 2026-12-16): what lands on each, ASD envelope with the governing LC#, Ω₀ ASD and LRFD
// envelopes — for the beam designer (beam design deferred). + = down (C), − = up (T).
export const XB_HEADERS = ['Perp. beam', 'Under story', 'x (ft)', 'Loads landing on it', 'T (k) — LC', 'C (k) — LC', 'Ω_{0} ASD T / C (k)', 'LRFD T / C (k)'];
export function crossBeamRows(ln) {
  const combos = lineCombos(ln);
  return (ln.crossBeamTransfers || []).map(xb => {
    const e = asdEnvelope(xb.perCombo, combos);
    return [xb.label, xb.levelName, xb.position.toFixed(2), xb.loads.length ? xb.loads.map(ld => ld.label).join(', ') : 'nothing lands on it',
      f2(e.T) + ' — ' + e.tLC, f2(e.C) + ' — ' + e.cLC, f2(xb.omega.asd.T) + ' / ' + f2(xb.omega.asd.C) + (xb.omegaGoverns ? ' Ω_{0}' : ''), f2(xb.lrfd.T) + ' / ' + f2(xb.lrfd.C)];
  });
}

function beamSupportRows(ln) {
  return ln.beamTransfers.flatMap(bt => {
    if (!bt.supports.length) return [[bt.mark, bt.levelName, bt.length.toFixed(1), '—', '—', '—', '—', '—', 'Needs 2 valid supports']];
    return bt.supports.map((s, i) => [
      i === 0 ? bt.mark : '', i === 0 ? bt.levelName : '', i === 0 ? bt.length.toFixed(1) : '',
      s.position.toFixed(2), s.type === 'post' ? 'Post' : 'Point',
      s.envelopeT.toFixed(2), s.envelopeC.toFixed(2), fmtConnection(s), fmtReceiver(s.receiver),
    ]);
  });
}

const BEAM_LOAD_HEADERS = ['Beam', 'x (ft)', 'Load on the beam', 'D / L / Lr (k)', 'ASD T / C (k)'];
// Every load on a transfer beam: wall ends / posts above and gravity loads on the beam (uniform at its centroid)
function beamLoadRows(ln) {
  const rows = [];
  for (const bt of ln.beamTransfers || []) {
    (bt.loads || []).forEach((ld, i) => {
      const g = ld.gravity;
      const what = ld.label + (g && g.uniform ? ' (' + ['D', 'L', 'Lr'].filter(c => g.uniform.w[c]).map(c => c + ' ' + g.uniform.w[c]).join(' / ') + ' plf, at its centroid)' : '');
      rows.push([i === 0 ? bt.mark : '', ld.x.toFixed(2), what, g ? ['D', 'L', 'Lr'].map(c => (g[c] || 0).toFixed(2)).join(' / ') : '—',
        (ld.env ? ld.env.T.toFixed(2) + ' / ' + ld.env.C.toFixed(2) : '—')]);
    });
  }
  return rows;
}

function postRows(ln) {
  return ln.postPaths.map(pp => [
    pp.mark, pp.levelName, pp.position.toFixed(1), pp.envelopeT.toFixed(2), pp.envelopeC.toFixed(2),
    fmtConnection(pp), (pp.post ? pp.post.postLabel + (pp.postDC != null ? ' (' + pp.postDC.toFixed(2) + ')' : '') : 'OVER')
      + (pp.postDesignC != null ? ' · C ' + pp.postDesignC.toFixed(2) + 'k ' + pp.postGoverns : ''),
    fmtReceiver(pp.receiver),
  ]);
}

// === Load combinations and their role (design / deflection / forces only) ===
// Load cases and load combinations (user decision 2026-10-01): load cases are separate from the combinations; each
// combination has an LC# that every other table refers to (lcRef) instead of repeating the equation.
export const LOAD_CASE_HEADERS = ['Case', 'Role', 'Used for'];
export function loadCaseTableRows(inputs) {
  return loadCaseRows(projectComboDefs(inputs)).map(r => [r.name, r.role, r.usedFor]);
}
export const LC_HEADERS = ['LC#', 'Group', 'Combination', 'ASCE 7-22', 'Role'];
const LC_ROLE = {
  asd: 'Design — sheathing, HD / strap, posts, WSWH, post-base and beam-support hardware (governing = ASD envelope)',
  lrfd: 'Forces only (e.g. foundations)',
  asd_omega: 'Forces only; support post members sized for max(ASD, Ω_{0} ASD) (§12.3.3.3)',
  lrfd_omega: 'Forces only',
};
export function lcTableRows(inputs) {
  return projectComboDefs(inputs).filter(d => d.lc).sort((a, b) => +a.lc.slice(2) - +b.lc.slice(2)).map(d => [d.lc, d.lcTag, d.rich, d.ref.replace(' with Ω₀', ''), LC_ROLE[d.group] || '']);
}
export function projectComboDefs(inputs) {
  return comboDefs({ loadType: inputs.loadType || 'seismic', sds: inputs.sds, rho: 1, omega0: omega0Of(inputs), lrfdHalfL: !!inputs.lrfdHalfL });
}
export function designBasisNote(inputs) {
  return 'D, L, Lr, W and E are tracked (S, R, H, F are not; ASCE 7-22 §2.4.5 (6) and §2.3.6 (6) carry S, not Lr). ρ from each direction; Ω_{0} = ' + omega0Of(inputs) + '. '
    + (inputs.lrfdHalfL ? 'LRFD L factor 0.5 in §2.3.1 (3), (4) and §2.3.6 (6) (L_{o} ≤ 100 psf, not garages / places of public assembly).' : 'LRFD L factor 1.0.')
    + ' Elsewhere a combination is referred to by its LC# (→ / ← = direction of the lateral load).';
}
function designBasisTables(inputs) {
  const box = el('div', { style: { marginBottom: '1rem' } });
  box.appendChild(el('div', { className: 'section-header' }, 'Load Cases (unfactored)'));
  box.appendChild(simpleTable(LOAD_CASE_HEADERS, loadCaseTableRows(inputs), []));
  box.appendChild(el('div', { className: 'section-header' }, 'Load Combinations'));
  box.appendChild(simpleTable(LC_HEADERS, lcTableRows(inputs), []));
  box.appendChild(el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginTop: '-0.5rem' } }, rich(designBasisNote(inputs))));
  return box;
}
function designBasisLine(ln) {
  const hasOmega = omegaRows(ln).length > 0;
  return el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '0.35rem' } },
    el('strong', null, 'Design: '), 'ASD combinations · ', el('strong', null, 'Deflection: '), '1.0 load cases · ',
    el('strong', null, 'Forces only: '), 'LRFD' + (hasOmega ? ', Ω₀ ASD, Ω₀ LRFD' : ''));
}

// D/C colour (same thresholds as the elevation dcInk): red > 1.0, amber ≥ 0.8, green otherwise
export function dcLevel(dc) { return dc == null || !Number.isFinite(dc) ? null : dc > 1.0 ? 'fail' : dc >= 0.8 ? 'warn' : 'pass'; }
const DC_CSS = { fail: 'var(--fail)', warn: 'var(--stale)', pass: 'var(--pass, #15803d)' };
export const DC_RGB = { fail: [200, 40, 40], warn: [190, 110, 0], pass: [21, 128, 61] };
// A D/C value as a table cell: { t, dc } → coloured in the app (cellNode) and in the PDF (pdfCell)
export const dcCell = (text, dc) => ({ t: text, dc });
// Table cell → DOM: a Node as is, { t, dc } coloured by D/C, strings with _{…} subscript markup
function cellNode(c) {
  if (c instanceof Node) return c;
  if (c != null && typeof c === 'object' && 't' in c) {
    const lv = dcLevel(c.dc);
    return el('span', { style: { color: lv ? DC_CSS[lv] : null, fontWeight: lv === 'fail' ? '600' : null } }, rich(String(c.t)));
  }
  return typeof c === 'string' ? rich(c) : c;
}
// Table cell → PDF cell (pdf.js: string or { t, color })
export function pdfCell(c) {
  if (c != null && typeof c === 'object' && 't' in c) { const lv = dcLevel(c.dc); return lv ? { t: String(c.t), color: DC_RGB[lv] } : String(c.t); }
  return c instanceof Node ? c.textContent : c;
}

function simpleTable(headers, rows, numCols) {
  const isNum = (i) => (numCols || []).includes(i);
  const tbl = el('table', { className: 'data-table', style: { fontSize: '0.85rem' } });
  tbl.appendChild(el('tr', null, ...headers.map((h, i) => el('th', isNum(i) ? { className: 'num' } : null, rich(h, true)))));
  rows.forEach(r => tbl.appendChild(el('tr', null, ...r.map((c, i) => el('td', { className: isNum(i) ? 'num mono' : 'mono', style: { color: c === 'OVER' ? 'var(--fail)' : null } }, cellNode(c))))));
  return el('div', { className: 'table-scroll', style: { marginBottom: '0.75rem' } }, tbl);
}

function renderMethodFootnotes() {
  const notes = el('div', { style: { fontSize: '0.8rem', color: 'var(--ink-secondary)', marginBottom: '1rem', lineHeight: '1.6' } });
  notes.appendChild(el('div', null,
    el('strong', null, 'Distribution: '), 'Wall capacity approach (SDPWS 4.3.3.4.1): load proportional to wall ASD capacity × length (FTAO walls: engine V_cap,ASD). Deflection approach: walls at a level deflect equally — shares ∝ k = V/δ (SDPWS Eq. 4.3-1 at 1.0E / 1.0W), iterated until the walls’ δ at every level are within 5% ((δmax − δmin)/δmax, max 20 passes; otherwise the closest pass is used and flagged). ' + FOOTNOTE_10_NOTE));
  notes.appendChild(el('div', null,
    el('strong', null, 'Aspect ratio: '), 'SDPWS 2021 — h/b > 2: capacity × (1.25 − 0.125h/b); h/b > 3.5 is not a shear wall (carries no shear).'));
  notes.appendChild(el('div', null,
    el('strong', null, 'Openings: '), 'Segmented walls are solid full-height walls and cannot have openings (model a window between solid walls as two walls). Openings are FTAO only: APA T555 (Diekmann) with the governing opening height; wall-end T/C still includes dead load, the FTAO H shown is gross (no dead load).'));
  notes.appendChild(el('div', null,
    el('strong', null, 'Deflection: '), 'SDPWS 2021 Eq. 4.3-1 at 1.0E (ρ = 1; wind α_s·1.0W), lateral end forces only (own + from above); Δa = δ_LRFD × T / T_LRFD of the holdown / strap (linear from its LRFD pair; warning sign when T > LRFD cap) + sill plate crushing. FTAO: the same pair over the APA T555 pier cases; WSWH: Δ_LRFD × V / V_LRFD of the Simpson table. δx = Cd·δxe/Ie vs ASCE 7-22 Table 12.12-1.'));
  notes.appendChild(el('div', null,
    el('strong', null, 'LRFD: '), 'ASCE 7-22 §2.3.6 combinations are reported as forces only (e.g. for foundations); all design checks are ASD. LRFD caps (holdowns and straps) come from the hardware tables and are reported only.'));
  notes.appendChild(el('div', null,
    el('strong', null, 'T/C: '), 'ASCE 7-22 ASD Combos 5 & 8 with E', el('sub', null, 'v'),
    ' = 0.2S', el('sub', null, 'DS'), '×D (0.7 applied to full E including E', el('sub', null, 'v'), ').'));
  notes.appendChild(el('div', null,
    el('strong', null, 'Stacking: '), 'Simple force addition at aligned wall ends — net T at lower end = local T + accumulated T from above. A wall end landing mid-wall must sit on a post; its load goes down the post and does not change the T/C of the wall below.'));
  notes.appendChild(el('div', null,
    el('strong', null, 'Beams & posts: '), 'Wall end forces and post loads are applied per load combination as point loads; beam reactions by statics at the 2 user-defined supports. ΣT/ΣC and R values are ASD envelopes. Beam reactions exclude floor gravity load.'));
  return notes;
}

// === Calc detail: gravity loads on a wall and the resisting (end) forces of every combination ===
const CASES = ['D', 'L', 'Lr'];
const nz = (v) => Math.abs(v || 0) > 1e-9;
const caseText = (o, d = 2) => { const t = CASES.filter(c => o && nz(o[c])).map(c => c + ' ' + (+o[c]).toFixed(d)); return t.length ? t.join(' / ') : '—'; };
const trimNum = (v) => String(+(+v).toFixed(4));
const detailTable = (headers, rows) => {
  const tbl = el('table', { className: 'data-table', style: { fontSize: '0.75rem', whiteSpace: 'normal', margin: '0.25rem 0 0.5rem' } });
  tbl.appendChild(el('tr', null, ...headers.map(h => el('th', null, rich(h, true)))));
  rows.forEach(r => tbl.appendChild(el('tr', r.style ? { style: r.style } : null, ...(r.cells || r).map(c => el('td', { className: 'mono' }, cellNode(c))))));
  return el('div', { className: 'table-scroll' }, tbl);
};

const GRAVITY_HEADERS = ['Load', 'On wall (ft)', 'w or P', 'P (k)', 'x̄ (ft)', 'R_L (k)', 'R_R (k)'];
// Every load piece on the wall (shape, position, magnitude, resultant, centroid, share to each end) + self-weight
export function gravityDetail(w) {
  const box = el('div');
  box.appendChild(el('div', { style: { fontWeight: '600', marginTop: '0.35rem' } }, 'Gravity loads on this wall (x from its left end; R_R = P·x̄ / L, R_L = P − R_R)'));
  const rows = gravityRowsOf(w);
  if (!rows) box.appendChild(el('div', null, 'No gravity load on this wall.'));
  else box.appendChild(detailTable(GRAVITY_HEADERS, rows));
  return box;
}
function gravityRowsOf(w) {
  const L = w.length || 0;
  const rows = (w.gravRows || []).map(r => {
    const atPoint = r.shape === 'point' || r.shape === 'stack';
    const where = atPoint ? 'x = ' + r.x.toFixed(2) : r.a.toFixed(2) + '–' + r.b.toFixed(2);
    const mag = atPoint ? caseText(r.mag) + ' k'
      : (r.psf ? caseText(r.psf, 1) + ' psf × ' + r.trib + ' ft = ' : '') + caseText(r.w, 0) + ' plf' + (r.assemblyId ? ' (Flat Load)' : '');
    // stack: gravity of the WSWH panel above
    const name = r.shape === 'stack' ? r.label
      : '#' + r.index + ' ' + (r.shape === 'point' ? 'Point' : r.shape === 'full' ? 'Uniform (full line)' : 'Uniform');
    return [name, where, mag, caseText(r.P), r.x.toFixed(2), caseText(r.rL), caseText(r.rR)];
  });
  if (nz(w.dlWallSelf)) rows.push(['Wall self-weight', '0–' + L.toFixed(2), 'wall DL type × area', 'D ' + w.dlWallSelf.toFixed(2), (L / 2).toFixed(2), 'D ' + (w.dlWallSelf / 2).toFixed(2), 'D ' + (w.dlWallSelf / 2).toFixed(2)]);
  const lv = w.live || { L: {}, Lr: {} };
  const tot = { D: w.dlTotal, L: lv.L.total, Lr: lv.Lr.total };
  const rl = { D: w.dlRL, L: lv.L.rL, Lr: lv.Lr.rL }, rr = { D: w.dlRR, L: lv.L.rR, Lr: lv.Lr.rR };
  rows.push({ cells: ['Σ end reactions', '', '', caseText(tot), '', caseText(rl), caseText(rr)], style: { fontWeight: '600' } });
  return (w.gravRows || []).length || nz(w.dlWallSelf) ? rows : null;
}

const GROUP_TITLE = { asd: 'ASD — used for design', load_case: 'Load cases — deflection / display', lrfd: 'LRFD — forces only', asd_omega: 'Ω₀ ASD — forces only (support posts: max with ASD)', lrfd_omega: 'Ω₀ LRFD — forces only' };

// Resisting / end forces of this wall for every combination, with the numbers substituted:
// N = d·R_D + l·R_L + lr·R_Lr ∓ (e·V_E·h + w·V_W·h) / arm   (+ = compression; T = max(0, −N))
const END_FORCE_HEADERS = ['Combination', 'ASCE 7-22', 'Left end N (k)', 'T / C left', 'Right end N (k)', 'T / C right'];
function endForceTitle(w) { return 'End forces by combination — ' + endForceEquation(w); }
// N per combination of this wall (PDF: own text line under the title so it wraps; user 2026-10-01)
function endForceEquation(w) {
  const st = w.steps || {};
  return 'N = d·R_{D} + l·R_{L} + lr·R_{Lr} ∓ (e·' + (st.otm1E || 0).toFixed(2) + ' + w·' + (st.otm1W || 0).toFixed(2) + ') / ' + trimNum(st.arm || w.length || 0)
    + '  (1.0-level V·h in k·ft; + = compression; this wall only — Σ with the loads from above in the Forces tab)';
}
export function endForceDetail(w) {
  const box = el('div');
  if (!w.combos) return box;
  box.appendChild(el('div', { style: { fontWeight: '600', marginTop: '0.35rem' } }, rich(endForceTitle(w))));
  box.appendChild(detailTable(END_FORCE_HEADERS, endForceRowsOf(w)));
  box.appendChild(el('div', null, 'Governing ASD: T L / R ' + w.governingTensionLeft.toFixed(2) + ' / ' + w.governingTensionRight.toFixed(2)
    + ' k, C L / R ' + w.governingComprLeft.toFixed(2) + ' / ' + w.governingComprRight.toFixed(2) + ' k (→ = shear toward the right end, left end uplift side)'));
  return box;
}
function endForceRowsOf(w) {
  const st = w.steps || {};
  const R = { D: [st.rL || 0, st.rR || 0], L: (st.live && st.live.L) || [0, 0], Lr: (st.live && st.live.Lr) || [0, 0] };
  const arm = st.arm || w.length || 0;
  const byGroup = {};
  for (const [k, c] of Object.entries(w.combos)) (byGroup[c.group] = byGroup[c.group] || []).push([k, c]);
  const rows = [];
  for (const g of ['asd', 'load_case', 'lrfd', 'asd_omega', 'lrfd_omega']) {
    if (!byGroup[g]) continue;
    rows.push({ cells: [GROUP_TITLE[g], '', '', '', '', '', ''], style: { fontWeight: '600', background: 'var(--surface-2, rgba(0,0,0,0.03))' } });
    for (const [k, c] of byGroup[g]) {
      const f = c.f || {};
      const m = arm > 0 ? ((f.e || 0) * (st.otm1E || 0) + (f.w || 0) * (st.otm1W || 0)) / arm : 0;
      const sgn = k.endsWith('_neg') ? -1 : 1;
      const expr = (i, mSign) => {
        const t = [];
        for (const [fac, key] of [[f.d, 'D'], [f.l, 'L'], [f.lr, 'Lr']]) if (nz(fac) && nz(R[key][i])) t.push(trimNum(fac) + '×' + (+R[key][i]).toFixed(2));
        if (nz(m)) t.push((mSign * sgn < 0 ? '− ' : '+ ') + Math.abs(m).toFixed(2));
        return (t.length ? t.join(' + ').replace(/\+ ([−+]) /g, '$1 ') : '0');
      };
      const name = lcRef(w.combos, k);
      rows.push([name, c.ref || '', expr(0, -1), c.tensionLeft.toFixed(2) + ' / ' + c.comprLeft.toFixed(2), expr(1, 1), c.tensionRight.toFixed(2) + ' / ' + c.comprRight.toFixed(2), '']);
    }
  }
  return rows.map(r => (r.cells ? { ...r, cells: r.cells.slice(0, 6) } : r.slice(0, 6)));
}

// === Definition migrations ===
// Saved definitions are upgraded step by step to the current schema. To change the definition shape:
// add a step here, bump schemaVersion, and add a legacy fixture of the previous version in
// tests/fixtures/legacy/. Steps must be idempotent. Results are never migrated — they are regenerated.

function migrateToV4(inp) {
  if (!inp.wallThickness) inp.wallThickness = '4';
  if (!inp.woodGrade) inp.woodGrade = 'dfir_no1';
  (inp.levels || []).forEach(l => {
    if (!l.floorClearSpan) l.floorClearSpan = '16';
    if (!l.anchorageType) l.anchorageType = 'auto';
  });
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => {
    if (ln.wallThickness === undefined) ln.wallThickness = '';
    if (!ln.beams) ln.beams = [];
    if (!ln.supportPosts) ln.supportPosts = [];
    (ln.walls || []).forEach(w => { delete w.capacity; }); // v2 stored a derived capacity on walls
  }));
  return inp;
}

// Schema v6: wall openings (segmented / FTAO), deflection and drift settings
export function migrateV5toV6(inp) {
  if (!inp) return inp;
  const dd = deflectionDefaults();
  for (const [k, v] of Object.entries(dd)) if (inp[k] === undefined) inp[k] = v;
  if (!inp.refs) inp.refs = {};
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => (ln.walls || []).forEach(w => {
    const wd = wallOpeningDefaults();
    for (const [k, v] of Object.entries(wd)) if (w[k] === undefined) w[k] = v;
  })));
  return inp;
}

// Schema v7: Ω₀ (forces-only combos), SDC / f'c / detached dwelling, wall system type (sheathed | WSWH)
export function migrateV6toV7(inp) {
  if (!inp) return inp;
  for (const [k, v] of Object.entries(projectV7Defaults())) if (inp[k] === undefined) inp[k] = v;
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => (ln.walls || []).forEach(w => {
    for (const [k, v] of Object.entries(wallSystemDefaults())) if (w[k] === undefined) w[k] = v;
  })));
  return inp;
}

// Schema v8: gravity loads become rows { shape, D, L, Lr } (uniform → partial, point → point, dead load only);
// LRFD live-load factor setting
export function migrateV7toV8(inp) {
  if (!inp) return inp;
  for (const [k, v] of Object.entries(projectV8Defaults())) if (inp[k] === undefined) inp[k] = v;
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => {
    for (const [lvlId, gl] of Object.entries(ln.gravityLoads || {})) {
      if (!gl || Array.isArray(gl.loads)) continue;
      const loads = [];
      (gl.uniform || []).forEach(u => loads.push({ id: u.id, shape: 'partial', position: u.start ?? 0, start: u.start ?? 0, end: u.end ?? 0, D: u.dlPlf ?? '', L: '', Lr: '', perArea: false, trib: '', assemblyId: '' }));
      (gl.point || []).forEach(p => loads.push({ id: p.id, shape: 'point', position: p.position ?? 0, start: p.position ?? 0, end: p.position ?? 0, D: p.dlKips ?? '', L: '', Lr: '', perArea: false, trib: '', assemblyId: '' }));
      ln.gravityLoads[lvlId] = { loads };
    }
  }));
  return inp;
}

// Schema v9: drift check mode (project bypass + per-line override)
export function migrateV8toV9(inp) {
  if (!inp) return inp;
  for (const [k, v] of Object.entries(projectV9Defaults())) if (inp[k] === undefined) inp[k] = v;
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => { if (ln.driftBypass === undefined) ln.driftBypass = ''; }));
  return inp;
}

// Schema v10: segmented walls are solid full-height walls — a segmented wall with openings becomes FTAO
export function migrateV9toV10(inp) {
  if (!inp) return inp;
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => (ln.walls || []).forEach(w => {
    if (w.systemType !== 'wswh' && Array.isArray(w.openings) && w.openings.length && w.method !== 'ftao') w.method = 'ftao';
  })));
  return inp;
}

// Schema v11: engineer-reviewed distribution warnings per line ([{ key, message, date }], user request 2026-10-01)
export function migrateV10toV11(inp) {
  if (!inp) return inp;
  (inp.directions || []).forEach(d => (d.lines || []).forEach(ln => { if (!Array.isArray(ln.distReviewed)) ln.distReviewed = []; }));
  return inp;
}

// Schema v12: wind drift limit h / n (default 400), report only
export function migrateV11toV12(inp) {
  if (!inp) return inp;
  for (const [k, v] of Object.entries(projectV12Defaults())) if (inp[k] === undefined) inp[k] = v;
  return inp;
}

// Schema v13 (user 2026-10-13): wood species (DF-L / SP / SPF / HF; sets the DF/SP or SPF/HF hardware tables) and the
// posts & timbers grade (NDS Table 4D, 6x6 / 8x6 posts). Older items are DF-L; the P&T grade follows the dimension
// grade (Select Structural → SS, No.1 & Btr / No.1 → No.1, No.2 / No.3 → No.2, the lowest P&T grade).
const PT_FROM_DIM = { dfir_ss: 'dfir_pt_ss', dfir_no1btr: 'dfir_pt_no1', dfir_no1: 'dfir_pt_no1', dfir_no2: 'dfir_pt_no2', dfir_no3: 'dfir_pt_no2' };
export function migrateV12toV13(inp) {
  if (!inp) return inp;
  if (!inp.woodGrade) inp.woodGrade = 'dfir_no1';
  if (inp.species === undefined) inp.species = getGradeById(inp.woodGrade).species || 'DF-L';
  if (inp.postGrade === undefined) inp.postGrade = PT_FROM_DIM[inp.woodGrade] || speciesOf(inp.species).defaults[1];
  return inp;
}

const DEFINITION_MIGRATIONS = [
  { to: 4, up: migrateToV4 },
  { to: 5, up: migrateV4toV5 },
  { to: 6, up: migrateV5toV6 },
  { to: 7, up: migrateV6toV7 },
  { to: 8, up: migrateV7toV8 },
  { to: 9, up: migrateV8toV9 },
  { to: 10, up: migrateV9toV10 },
  { to: 11, up: migrateV10toV11 },
  { to: 12, up: migrateV11toV12 },
  { to: 13, up: migrateV12toV13 },
];
const CURRENT_SCHEMA = DEFINITION_MIGRATIONS[DEFINITION_MIGRATIONS.length - 1].to;

export function migrateDefinition(item) {
  return withPlanLengths(migrateSchema(item));
}
function migrateSchema(item) {
  const from = parseInt(item.schemaVersion, 10) || 1;
  if (from >= CURRENT_SCHEMA && item.inputs && item.inputs.directions) return item;
  let inp = item.inputs && item.inputs.directions ? JSON.parse(JSON.stringify(item.inputs)) : defaultInputs();
  for (const step of DEFINITION_MIGRATIONS) {
    if (step.to > from) inp = step.up(inp);
  }
  return { ...item, inputs: inp, schemaVersion: CURRENT_SCHEMA };
}
// Grid link (user 2026-11-05): an item that adopted the plan grids opens with every line length taken from the plan
// (start → end of the longest diaphragm stretch), so the elevation, the PDF and the calc use the length the header
// shows. Any other item is returned as it is.
function withPlanLengths(item) {
  if (!item || !planLinkOn(item.inputs)) return item;
  const lines = (item.inputs.directions || []).flatMap(d => d.lines || []);
  if (!lines.some(l => { const L = planLineLength(item.inputs, l); return L !== null && Math.abs((parseFloat(l.totalLength) || 0) - L) > 1e-6; })) return item;
  const inputs = JSON.parse(JSON.stringify(item.inputs));
  for (const d of inputs.directions || []) for (const l of d.lines || []) syncLineLength(inputs, l);
  return { ...item, inputs };
}

// Schema v5: unique beam/post ids (v4 generated duplicate 'bm-NaN'/'sp-NaN'), marks,
// explicit beam supports (v4 beams were implicitly supported at both ends).
export function migrateV4toV5(inp) {
  if (!inp) return inp;
  const maxOf = (prefix, ids) => ids.reduce((m, id) => {
    const mm = String(id || '').match(new RegExp('^' + prefix + '-(\\d+)$'));
    return mm ? Math.max(m, +mm[1]) : m;
  }, 0);
  const lines = (inp.directions || []).flatMap(d => d.lines || []);
  const allBeams = lines.flatMap(l => l.beams || []);
  const allPosts = lines.flatMap(l => l.supportPosts || []);
  let nb = maxOf('bm', allBeams.map(b => b.id));
  let np = maxOf('sp', allPosts.map(p => p.id));
  let ns = maxOf('bs', allBeams.flatMap(b => (b.supports || []).map(s => s.id)));
  let mb = maxOf('BM', allBeams.map(b => b.mark));
  let mp = maxOf('P', allPosts.map(p => p.mark));
  const seenB = new Set(), seenP = new Set();

  for (const ln of lines) {
    if (!ln.beams) ln.beams = [];
    if (!ln.supportPosts) ln.supportPosts = [];
    for (const p of ln.supportPosts) {
      if (!/^sp-\d+$/.test(p.id || '') || seenP.has(p.id)) p.id = 'sp-' + (++np);
      seenP.add(p.id);
      if (!p.mark) p.mark = 'P-' + (++mp);
      if (p.anchorageOverride === undefined) p.anchorageOverride = '';
      if (p.postOverride === undefined) p.postOverride = '';
    }
    for (const b of ln.beams) {
      if (!/^bm-\d+$/.test(b.id || '') || seenB.has(b.id)) b.id = 'bm-' + (++nb);
      seenB.add(b.id);
      if (!b.mark) b.mark = 'BM-' + (++mb);
      if (!Array.isArray(b.supports)) {
        const bs = parseFloat(b.position) || 0;
        const be = bs + (parseFloat(b.length) || 0);
        b.supports = [bs, be].map(x => ({
          id: 'bs-' + (++ns), position: x,
          type: ln.supportPosts.some(p => Math.abs((parseFloat(p.position) || 0) - x) <= 0.1) ? 'post' : 'point',
          anchorageOverride: '',
        }));
      }
    }
  }
  return inp;
}
