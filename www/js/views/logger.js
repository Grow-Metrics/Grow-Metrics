/**
 * GrowMetrics — Daily Logger View
 * Features:
 *  - Environment logger with live Air / Leaf VPD calculation & target status
 *  - Bug-free Per-Cultivar / Variety Multi-Reading Averager:
 *      Drafts are stored per (date, room, cultivar) inside state.plantDrafts.
 *      Switching cultivars ONLY updates activeStrainKey — never wiping other cultivars' readings or averages.
 *  - Independent Per-Cultivar averages + Rolled-Up Room Average table
 *  - Sync status & BYO Sheet quick controls + CSV/JSON Export/Import
 *  - Filterable History table with Edit & Delete on every Environment & Plant row
 */

import { getActiveRooms, getRoomColor, generateId, APPS_SCRIPT_TEMPLATE } from '../state.js';
import { cleanNum, saveEnv, savePlant, savePlantDrafts } from '../storage.js';
import {
  calcVPD,
  computeSampleAverages,
  computeRoomDayRollup,
  getCultivarKey,
  getLatestRoomSnapshot,
  evalMetricStatus,
  getTodayDateStr,
  getCurrentTimeStr,
  fmt,
  escHtml
} from '../calc.js';
import { isRowSynced, getPendingSyncSummary } from '../sync.js';
import { openEnvEditModal, openPlantEditModal, confirmDeleteEnv, confirmDeletePlant } from './entry-editor.js';
import { showToast } from '../ui/toast.js';

function getCurrentBucketKey(state) {
  const roomKey = String(state.loggerRoom || '').trim().toLowerCase();
  return `${state.loggerDate || getTodayDateStr()}::${roomKey}`;
}

function ensureRoomDateBucket(state) {
  const key = getCurrentBucketKey(state);
  if (!state.plantDrafts[key]) {
    state.plantDrafts[key] = { activeStrainKey: '', strains: {} };
  }
  const bucket = state.plantDrafts[key];
  if (!bucket.strains || typeof bucket.strains !== 'object') bucket.strains = {};

  // Hydrate already-saved records for this (date, room) into the switcher if not present yet
  const roomKey = String(state.loggerRoom || '').trim().toLowerCase();
  (state.plant || []).forEach(p => {
    if (p.date !== state.loggerDate || String(p.room || '').trim().toLowerCase() !== roomKey) return;
    const cKey = getCultivarKey(p.strain);
    if (!cKey || bucket.strains[cKey]) return;
    const samples = Array.isArray(p.samples) && p.samples.length
      ? p.samples.map(s => Object.assign({}, s))
      : [{
          id: generateId('smp'),
          ec: p.ec != null ? p.ec : null,
          wc: p.wc != null ? p.wc : null,
          lst: p.lst != null ? p.lst : null,
          height: p.height != null ? p.height : null,
          recordedAt: p.updatedAt || new Date().toISOString()
        }];
    bucket.strains[cKey] = {
      strain: p.strain,
      nutrient: p.nutrient || '',
      notes: p.notes || '',
      samples,
      computedAvg: computeSampleAverages(samples),
      savedRecordId: p.id,
      status: p.syncStatus === 'pending_update' ? 'modified' : 'saved'
    };
  });

  return bucket;
}

function getOrCreateCultivarDraft(bucket, cultivarName) {
  const cleanName = String(cultivarName || '').trim();
  const cKey = getCultivarKey(cleanName);
  if (!cKey) return null;
  if (!bucket.strains[cKey]) {
    bucket.strains[cKey] = {
      strain: cleanName,
      nutrient: '',
      notes: '',
      samples: [],
      computedAvg: { ec: null, wc: null, lst: null, height: null, counts: { total: 0, ec: 0, wc: 0, lst: 0, height: 0 } },
      savedRecordId: null,
      status: 'draft'
    };
  }
  return { cKey, draft: bucket.strains[cKey] };
}

function upsertDraftToPlantLog(state, cKey, draft, date, room) {
  const samples = Array.isArray(draft.samples) ? draft.samples : [];
  if (!samples.length) return null;
  const avgs = computeSampleAverages(samples);
  draft.computedAvg = avgs;
  const nowIso = new Date().toISOString();

  let existing = draft.savedRecordId
    ? state.plant.find(p => p.id === draft.savedRecordId)
    : null;
  if (!existing) {
    existing = state.plant.find(p =>
      p.date === date &&
      String(p.room || '').trim().toLowerCase() === String(room || '').trim().toLowerCase() &&
      getCultivarKey(p.strain) === cKey
    );
  }

  if (existing) {
    const wasSynced = isRowSynced(state, existing);
    existing.strain = draft.strain;
    existing.nutrient = draft.nutrient || '';
    existing.notes = draft.notes || '';
    existing.samples = samples.map(s => Object.assign({}, s));
    existing.sampleCount = samples.length;
    existing.ec = avgs.ec;
    existing.wc = avgs.wc;
    existing.lst = avgs.lst;
    existing.height = avgs.height;
    existing.syncStatus = wasSynced ? 'pending_update' : (existing.syncStatus || 'pending');
    existing.updatedAt = nowIso;
    if (wasSynced) {
      state.sync.syncedIds = state.sync.syncedIds.filter(x => x !== existing.id);
    }
    draft.savedRecordId = existing.id;
    draft.status = 'saved';
    return { record: existing, action: 'updated' };
  }

  const newRec = {
    id: generateId('plt'),
    date,
    room,
    strain: draft.strain,
    ec: avgs.ec,
    wc: avgs.wc,
    lst: avgs.lst,
    height: avgs.height,
    nutrient: draft.nutrient || '',
    notes: draft.notes || '',
    samples: samples.map(s => Object.assign({}, s)),
    sampleCount: samples.length,
    syncStatus: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso
  };
  state.plant.push(newRec);
  draft.savedRecordId = newRec.id;
  draft.status = 'saved';
  return { record: newRec, action: 'created' };
}

export function renderLogger(state, callbacks) {
  const rooms = getActiveRooms(state);
  if (!rooms.length) return;
  if (!state.loggerRoom || !rooms.some(r => r.name === state.loggerRoom)) {
    const firstProd = rooms.find(r => r.type === 'production') || rooms[0];
    state.loggerRoom = firstProd.name;
  }
  if (!state.loggerDate) state.loggerDate = getTodayDateStr();
  if (!state.loggerTime) state.loggerTime = getCurrentTimeStr();

  // Room pills
  const pillsEl = document.getElementById('logger-room-pills');
  pillsEl.innerHTML = rooms.map(rm => {
    const act = rm.name === state.loggerRoom;
    const col = getRoomColor(state, rm.name);
    return `<button type="button" data-log-room="${escHtml(rm.name)}" class="py-2 px-2 rounded-lg text-xs font-mono font-bold border transition flex items-center justify-center gap-1.5 ${act ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400' : 'bg-obsidian text-slate-400 border-borderc hover:text-white'}">
      <span class="w-2 h-2 rounded-full shrink-0" style="background:${col}"></span>
      <span class="truncate">${escHtml(rm.name)}</span>
    </button>`;
  }).join('');
  pillsEl.querySelectorAll('[data-log-room]').forEach(b => {
    b.addEventListener('click', () => {
      state.loggerRoom = b.getAttribute('data-log-room');
      renderLogger(state, callbacks);
    });
  });

  const dateInp = document.getElementById('log-date');
  const timeInp = document.getElementById('log-time');
  if (dateInp && dateInp.value !== state.loggerDate) dateInp.value = state.loggerDate;
  if (timeInp && timeInp.value !== state.loggerTime) timeInp.value = state.loggerTime;

  const snap = getLatestRoomSnapshot(state, state.loggerRoom);
  const phaseEl = document.getElementById('logger-active-phase');
  if (phaseEl) {
    phaseEl.textContent = snap.cycle
      ? `${snap.cycle.id} · ${snap.roomObj.type === 'veg' || snap.roomObj.type === 'propagation' ? 'Continuous' : `Wk ${snap.cycle.weekNum}/${snap.totalWeeks}`}`
      : `${snap.room} · Ready`;
  }

  updateLiveVpdPreview(state);
  renderCultivarAverager(state, callbacks);
  renderLogTable(state, callbacks);
  updateSyncCardUI(state);

  const codeEl = document.getElementById('apps-script-code');
  if (codeEl && !codeEl.textContent) codeEl.textContent = APPS_SCRIPT_TEMPLATE;
}

export function updateLiveVpdPreview(state) {
  const t = cleanNum(document.getElementById('log-temp')?.value);
  const rh = cleanNum(document.getElementById('log-rh')?.value);
  const lst = cleanNum(document.getElementById('log-env-leaf')?.value);
  const useLeaf = Boolean(document.getElementById('log-use-leaf-vpd')?.checked);

  const vpd = calcVPD(t, rh, useLeaf && lst !== null ? lst : null);
  const valEl = document.getElementById('live-vpd-value');
  const formEl = document.getElementById('live-vpd-formula');
  const statusEl = document.getElementById('live-vpd-status');
  if (!valEl) return;

  if (vpd === null) {
    valEl.textContent = '—';
    valEl.className = 'text-xl font-mono font-bold text-slate-500 tabular-nums';
    formEl.textContent = 'Enter Temp & RH';
    statusEl.textContent = '';
    return;
  }

  valEl.textContent = vpd.toFixed(2);
  formEl.textContent = (useLeaf && lst !== null) ? `Leaf VPD (LST ${lst}°F)` : `Air VPD (${t}°F / ${rh}%)`;

  const snap = getLatestRoomSnapshot(state, state.loggerRoom);
  const st = evalMetricStatus(vpd, snap.tBand.vpd);
  const targetStr = `Target ${snap.tBand.vpd[0].toFixed(2)}–${snap.tBand.vpd[1].toFixed(2)}`;
  if (st === 'ok') {
    valEl.className = 'text-xl font-mono font-bold text-emerald-400 tabular-nums';
    statusEl.className = 'text-[10px] font-mono text-emerald-400';
    statusEl.textContent = `IN-BAND · ${targetStr}`;
  } else if (st === 'warn') {
    valEl.className = 'text-xl font-mono font-bold text-amber-400 tabular-nums';
    statusEl.className = 'text-[10px] font-mono text-amber-400';
    statusEl.textContent = `WATCH · ${targetStr}`;
  } else {
    valEl.className = 'text-xl font-mono font-bold text-rose-400 tabular-nums';
    statusEl.className = 'text-[10px] font-mono text-rose-400';
    statusEl.textContent = `OUT-OF-RANGE · ${targetStr}`;
  }
}

export function renderCultivarAverager(state, callbacks) {
  const container = document.getElementById('cultivar-averager-panel');
  if (!container) return;

  const bucket = ensureRoomDateBucket(state);
  const knownCultivars = Array.from(new Set(state.plant.map(p => p.strain).filter(Boolean))).sort();
  const entries = Object.entries(bucket.strains);

  // Pick first entry as active only if none is selected
  if (!bucket.activeStrainKey && entries.length) {
    bucket.activeStrainKey = entries[0][0];
  } else if (bucket.activeStrainKey && !bucket.strains[bucket.activeStrainKey] && entries.length) {
    bucket.activeStrainKey = entries[0][0];
  }

  const activeDraft = bucket.activeStrainKey ? bucket.strains[bucket.activeStrainKey] : null;
  const unsavedCount = entries.filter(([, d]) => d.samples.length && d.status !== 'saved').length;
  const rollup = computeRoomDayRollup(state, state.loggerDate, state.loggerRoom);

  const tabsHtml = entries.map(([cKey, d]) => {
    const isAct = cKey === bucket.activeStrainKey;
    const statusBadge = d.status === 'saved'
      ? '<span class="text-emerald-400">✓</span>'
      : d.status === 'modified'
        ? '<span class="text-amber-300">●</span>'
        : '<span class="text-cyan-300">○</span>';
    return `<button type="button" data-switch-cultivar="${escHtml(cKey)}" class="px-2.5 py-1.5 rounded-lg text-xs font-medium border transition flex items-center gap-1.5 ${isAct ? 'cultivar-pill-active' : 'bg-obsidian text-slate-300 border-borderc hover:border-slate-500'}">
      ${statusBadge}
      <span class="truncate max-w-[130px]">${escHtml(d.strain)}</span>
      <span class="px-1.5 py-0.5 rounded bg-panel text-[10px] font-mono text-slate-300">${d.samples.length}</span>
    </button>`;
  }).join('');

  let activePanelHtml = '';
  if (activeDraft) {
    const avgs = activeDraft.samples.length ? computeSampleAverages(activeDraft.samples) : { ec: null, wc: null, lst: null, height: null, counts: { total: 0 } };
    const statusPill = activeDraft.status === 'saved'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">Saved to Log</span>'
      : activeDraft.status === 'modified'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/40">Modified (Unsaved)</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">Draft</span>';

    activePanelHtml = `
      <div class="p-3.5 rounded-xl bg-obsidian/90 border border-emerald-500/30 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-sm font-bold text-white truncate">${escHtml(activeDraft.strain)}</span>
            ${statusPill}
          </div>
          <button type="button" id="avg-remove-cultivar-btn" class="text-[11px] font-mono text-slate-400 hover:text-rose-400" title="Remove draft tab (does not delete saved log)">Clear Draft</button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div>
            <label for="avg-in-ec" class="block text-[10px] font-mono text-slate-400 mb-1">EC (mS/cm)</label>
            <input id="avg-in-ec" type="number" step="0.01" placeholder="e.g. 2.4" class="w-full px-2.5 py-2 rounded-lg bg-panel border border-borderc text-sm font-mono text-white" />
          </div>
          <div>
            <label for="avg-in-wc" class="block text-[10px] font-mono text-slate-400 mb-1">WC (%)</label>
            <input id="avg-in-wc" type="number" step="0.1" placeholder="e.g. 52.0" class="w-full px-2.5 py-2 rounded-lg bg-panel border border-borderc text-sm font-mono text-white" />
          </div>
          <div>
            <label for="avg-in-lst" class="block text-[10px] font-mono text-slate-400 mb-1">Leaf Temp (°F)</label>
            <input id="avg-in-lst" type="number" step="0.1" placeholder="e.g. 76.5" class="w-full px-2.5 py-2 rounded-lg bg-panel border border-borderc text-sm font-mono text-white" />
          </div>
          <div>
            <label for="avg-in-ht" class="block text-[10px] font-mono text-slate-400 mb-1">Height (in)</label>
            <input id="avg-in-ht" type="number" step="0.1" placeholder="e.g. 34.5" class="w-full px-2.5 py-2 rounded-lg bg-panel border border-borderc text-sm font-mono text-white" />
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="avg-add-reading-btn" class="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/45 transition">+ Add Reading to ${escHtml(activeDraft.strain)}</button>
        </div>

        <!-- Sample List -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400">
            <span>Entered Readings (${activeDraft.samples.length})</span>
            <span>Auto-Averaged</span>
          </div>
          ${activeDraft.samples.length ? `
            <div class="max-h-40 overflow-y-auto rounded-lg border border-borderc divide-y divide-borderc/40 bg-panel/70">
              ${activeDraft.samples.map((s, idx) => `
                <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-mono">
                  <span class="text-slate-500 w-6">#${idx + 1}</span>
                  <span class="text-cyan-300 flex-1">EC ${fmt(s.ec, 2)}</span>
                  <span class="text-emerald-300 flex-1">WC ${fmt(s.wc, 1, '%')}</span>
                  <span class="text-violet-300 flex-1">LST ${fmt(s.lst, 1, '°')}</span>
                  <span class="text-amber-300 flex-1">Ht ${fmt(s.height, 1, '"')}</span>
                  <button type="button" data-del-sample="${idx}" class="text-rose-400 hover:text-rose-300 px-1.5" title="Remove reading">✕</button>
                </div>
              `).join('')}
            </div>
          ` : `<div class="p-3 rounded-lg border border-dashed border-borderc text-center text-[11px] text-slate-500">Enter one or more metrics above and tap "+ Add Reading".</div>`}
        </div>

        <!-- Live Per-Cultivar Average -->
        <div class="grid grid-cols-4 gap-2 p-2.5 rounded-lg bg-panel border border-emerald-500/30 text-center font-mono">
          <div><div class="text-[9px] text-slate-400 uppercase">Avg EC</div><div id="cur-cult-avg-ec" class="text-sm font-bold text-cyan-300 tabular-nums">${fmt(avgs.ec, 2)}</div></div>
          <div><div class="text-[9px] text-slate-400 uppercase">Avg WC%</div><div id="cur-cult-avg-wc" class="text-sm font-bold text-emerald-300 tabular-nums">${fmt(avgs.wc, 1, '%')}</div></div>
          <div><div class="text-[9px] text-slate-400 uppercase">Avg LST</div><div id="cur-cult-avg-lst" class="text-sm font-bold text-violet-300 tabular-nums">${fmt(avgs.lst, 1, '°')}</div></div>
          <div><div class="text-[9px] text-slate-400 uppercase">Avg Ht</div><div id="cur-cult-avg-ht" class="text-sm font-bold text-amber-300 tabular-nums">${fmt(avgs.height, 1, '"')}</div></div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label for="avg-nutrient" class="block text-[10px] text-slate-400 mb-1">Nutrient Program</label>
            <input id="avg-nutrient" type="text" value="${escHtml(activeDraft.nutrient || '')}" placeholder="e.g. Base Feed Program A" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-white" />
          </div>
          <div>
            <label for="avg-notes" class="block text-[10px] text-slate-400 mb-1">Cultivar Notes</label>
            <input id="avg-notes" type="text" value="${escHtml(activeDraft.notes || '')}" placeholder="Runoff check, canopy note..." class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-white" />
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <button type="button" id="avg-save-one-btn" class="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 transition">
            Save ${escHtml(activeDraft.strain)} Average
          </button>
          ${unsavedCount > 1 ? `
            <button type="button" id="avg-save-all-btn" class="py-2 px-3 rounded-lg text-xs font-bold bg-surface hover:bg-slate-800 text-emerald-300 border border-emerald-500/40">
              Save All (${unsavedCount})
            </button>
          ` : ''}
        </div>
      </div>
    `;
  } else {
    activePanelHtml = `<div class="p-4 rounded-xl bg-obsidian/70 border border-dashed border-borderc text-center text-xs text-slate-400">Add a cultivar / variety name above to start logging multiple readings and computing independent averages.</div>`;
  }

  // Room Rollup & Per-Cultivar Comparison Summary
  const rollupHtml = rollup.perCultivar.length ? `
    <div class="p-3 rounded-xl bg-obsidian/90 border border-borderc space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] font-mono uppercase font-bold text-cyan-400">${escHtml(state.loggerRoom)} Summary · ${escHtml(state.loggerDate)}</span>
        <span class="text-[10px] font-mono text-slate-400">${rollup.roomAverage.cultivarCount} cultivar${rollup.roomAverage.cultivarCount === 1 ? '' : 's'} · ${rollup.roomAverage.totalSamples} total reading${rollup.roomAverage.totalSamples === 1 ? '' : 's'}</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-[11px] font-mono">
          <thead class="text-[10px] uppercase text-slate-500 border-b border-borderc">
            <tr>
              <th class="py-1 px-1">Cultivar / Variety</th>
              <th class="py-1 px-1 text-right">n</th>
              <th class="py-1 px-1 text-right">EC</th>
              <th class="py-1 px-1 text-right">WC%</th>
              <th class="py-1 px-1 text-right">LST</th>
              <th class="py-1 px-1 text-right">Ht</th>
              <th class="py-1 px-1 text-right">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-borderc/40">
            ${rollup.perCultivar.map(c => `
              <tr class="hover:bg-surface/40">
                <td class="py-1.5 px-1 text-slate-200 font-sans font-medium truncate max-w-[120px]">${escHtml(c.strain)}</td>
                <td class="py-1.5 px-1 text-right text-slate-400">${c.sampleCount}</td>
                <td class="py-1.5 px-1 text-right text-cyan-300">${fmt(c.ec, 2)}</td>
                <td class="py-1.5 px-1 text-right text-emerald-300">${fmt(c.wc, 1, '%')}</td>
                <td class="py-1.5 px-1 text-right text-violet-300">${fmt(c.lst, 1, '°')}</td>
                <td class="py-1.5 px-1 text-right text-amber-300">${fmt(c.height, 1, '"')}</td>
                <td class="py-1.5 px-1 text-right ${c.status === 'saved' ? 'text-emerald-400' : c.status === 'modified' ? 'text-amber-300' : 'text-cyan-300'}">${c.status === 'saved' ? 'Saved' : c.status === 'modified' ? 'Mod' : 'Draft'}</td>
              </tr>
            `).join('')}
          </tbody>
          <tfoot class="border-t border-cyan-500/40 bg-panel/90 font-bold">
            <tr>
              <td class="py-1.5 px-1 text-white font-sans">Room Rollup Avg</td>
              <td class="py-1.5 px-1 text-right text-slate-300">${rollup.roomAverage.totalSamples}</td>
              <td class="py-1.5 px-1 text-right text-cyan-300">${fmt(rollup.roomAverage.ec, 2)}</td>
              <td class="py-1.5 px-1 text-right text-emerald-300">${fmt(rollup.roomAverage.wc, 1, '%')}</td>
              <td class="py-1.5 px-1 text-right text-violet-300">${fmt(rollup.roomAverage.lst, 1, '°')}</td>
              <td class="py-1.5 px-1 text-right text-amber-300">${fmt(rollup.roomAverage.height, 1, '"')}</td>
              <td class="py-1.5 px-1 text-right text-slate-500">—</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  ` : '';

  container.innerHTML = `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="text-xs font-semibold text-emerald-400 uppercase tracking-wider font-mono">Cultivar / Variety Multi-Reading Averager</span>
          <p class="text-[11px] text-slate-400">Switch cultivars freely — each cultivar keeps its own readings &amp; average.</p>
        </div>
      </div>

      <!-- Add / Select Cultivar Input -->
      <div class="flex gap-2">
        <input id="avg-new-cultivar" list="cultivar-datalist" type="text" placeholder="Type cultivar / variety name..." class="flex-1 px-3 py-2 rounded-lg bg-panel border border-borderc text-xs text-white" />
        <datalist id="cultivar-datalist">
          ${knownCultivars.map(s => `<option value="${escHtml(s)}"></option>`).join('')}
        </datalist>
        <button type="button" id="avg-select-cultivar-btn" class="px-3 py-2 rounded-lg text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 shrink-0">+ Cultivar</button>
      </div>

      <!-- Persistent Cultivar Tabs -->
      ${entries.length ? `<div class="flex flex-wrap gap-1.5">${tabsHtml}</div>` : ''}

      ${activePanelHtml}
      ${rollupHtml}
    </div>
  `;

  // Wire Add / Select Cultivar (never wipes other cultivars)
  const addOrSwitchCultivar = () => {
    const inp = document.getElementById('avg-new-cultivar');
    const name = inp ? inp.value.trim() : '';
    if (!name) {
      showToast('Enter a cultivar / variety name', 'warn');
      return;
    }
    const created = getOrCreateCultivarDraft(bucket, name);
    if (!created) return;
    bucket.activeStrainKey = created.cKey;
    savePlantDrafts(state);
    renderCultivarAverager(state, callbacks);
    const ecEl = document.getElementById('avg-in-ec');
    if (ecEl) ecEl.focus();
  };

  document.getElementById('avg-select-cultivar-btn').addEventListener('click', addOrSwitchCultivar);
  document.getElementById('avg-new-cultivar').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addOrSwitchCultivar(); }
  });

  // Wire Cultivar Tab Switching (ONLY switches activeStrainKey!)
  container.querySelectorAll('[data-switch-cultivar]').forEach(btn => {
    btn.addEventListener('click', () => {
      bucket.activeStrainKey = btn.getAttribute('data-switch-cultivar');
      savePlantDrafts(state);
      renderCultivarAverager(state, callbacks);
    });
  });

  if (activeDraft) {
    // Wire Add Reading
    const addReading = () => {
      const ec = cleanNum(document.getElementById('avg-in-ec').value);
      const wc = cleanNum(document.getElementById('avg-in-wc').value);
      const lst = cleanNum(document.getElementById('avg-in-lst').value);
      const height = cleanNum(document.getElementById('avg-in-ht').value);
      if (ec === null && wc === null && lst === null && height === null) {
        showToast('Enter at least one metric (EC, WC%, Leaf Temp, or Height)', 'warn');
        return;
      }
      activeDraft.samples.push({
        id: generateId('smp'),
        ec, wc, lst, height,
        recordedAt: new Date().toISOString()
      });
      activeDraft.computedAvg = computeSampleAverages(activeDraft.samples);
      activeDraft.status = activeDraft.savedRecordId ? 'modified' : 'draft';
      savePlantDrafts(state);
      renderCultivarAverager(state, callbacks);
      const ecEl = document.getElementById('avg-in-ec');
      if (ecEl) ecEl.focus();
      showToast(`Added reading #${activeDraft.samples.length} to ${activeDraft.strain}`);
    };

    document.getElementById('avg-add-reading-btn').addEventListener('click', addReading);
    ['avg-in-ec', 'avg-in-wc', 'avg-in-lst', 'avg-in-ht'].forEach(id => {
      document.getElementById(id).addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); addReading(); }
      });
    });

    // Wire delete individual sample
    container.querySelectorAll('[data-del-sample]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-del-sample'));
        activeDraft.samples.splice(idx, 1);
        activeDraft.computedAvg = computeSampleAverages(activeDraft.samples);
        activeDraft.status = activeDraft.savedRecordId ? 'modified' : 'draft';
        savePlantDrafts(state);
        renderCultivarAverager(state, callbacks);
      });
    });

    // Persist nutrient/notes edits live
    document.getElementById('avg-nutrient').addEventListener('input', e => {
      activeDraft.nutrient = e.target.value;
      if (activeDraft.savedRecordId) activeDraft.status = 'modified';
      savePlantDrafts(state);
    });
    document.getElementById('avg-notes').addEventListener('input', e => {
      activeDraft.notes = e.target.value;
      if (activeDraft.savedRecordId) activeDraft.status = 'modified';
      savePlantDrafts(state);
    });

    // Clear draft tab (does not delete saved log)
    document.getElementById('avg-remove-cultivar-btn').addEventListener('click', () => {
      delete bucket.strains[bucket.activeStrainKey];
      const rem = Object.keys(bucket.strains);
      bucket.activeStrainKey = rem.length ? rem[0] : '';
      savePlantDrafts(state);
      renderCultivarAverager(state, callbacks);
      showToast('Draft tab cleared (saved log entries kept)');
    });

    // Save current cultivar average
    document.getElementById('avg-save-one-btn').addEventListener('click', () => {
      if (!activeDraft.samples.length) {
        showToast('Add at least one reading before saving', 'warn');
        return;
      }
      const res = upsertDraftToPlantLog(state, bucket.activeStrainKey, activeDraft, state.loggerDate, state.loggerRoom);
      if (!res) return;
      savePlant(state);
      savePlantDrafts(state);
      state.selectedRooms.add(state.loggerRoom);
      if (callbacks.onDataMutated) callbacks.onDataMutated();
      showToast(`Saved ${activeDraft.strain} average (${activeDraft.samples.length} reading${activeDraft.samples.length === 1 ? '' : 's'})`);
    });

    const saveAllBtn = document.getElementById('avg-save-all-btn');
    if (saveAllBtn) {
      saveAllBtn.addEventListener('click', () => {
        let count = 0;
        Object.entries(bucket.strains).forEach(([cKey, d]) => {
          if (d.samples.length && d.status !== 'saved') {
            const r = upsertDraftToPlantLog(state, cKey, d, state.loggerDate, state.loggerRoom);
            if (r) count++;
          }
        });
        savePlant(state);
        savePlantDrafts(state);
        state.selectedRooms.add(state.loggerRoom);
        if (callbacks.onDataMutated) callbacks.onDataMutated();
        showToast(`Saved ${count} cultivar average${count === 1 ? '' : 's'} for ${state.loggerRoom}`);
      });
    }
  }
}

export function renderLogTable(state, callbacks) {
  document.getElementById('env-count-lbl').textContent = String(state.env.length);
  document.getElementById('plant-count-lbl').textContent = String(state.plant.length);

  document.querySelectorAll('.logtab-btn').forEach(b => {
    const act = b.getAttribute('data-logtab') === state.logTab;
    b.className = `logtab-btn px-3 py-1 rounded-md text-xs font-semibold transition ${act ? 'text-cyan-300 bg-surface' : 'text-slate-400 hover:text-white'}`;
  });

  // Populate room filter dynamically
  const rf = document.getElementById('log-filter-room');
  const prevRf = rf.value || 'ALL';
  const roomsPresent = Array.from(new Set(
    getActiveRooms(state).map(r => r.name)
      .concat(state.env.map(e => e.room))
      .concat(state.plant.map(p => p.room))
  )).filter(Boolean);
  rf.innerHTML = `<option value="ALL">All Rooms</option>` + roomsPresent.map(r => `<option value="${escHtml(r)}">${escHtml(r)}</option>`).join('');
  rf.value = roomsPresent.includes(prevRf) ? prevRf : 'ALL';

  const roomF = rf.value || 'ALL';
  const q = (document.getElementById('log-search').value || '').trim().toLowerCase();
  const thead = document.getElementById('log-table-head');
  const tbody = document.getElementById('log-table-body');

  const syncDot = row => {
    if (row.syncStatus === 'pending_update') {
      return '<span class="text-amber-300 mr-2 text-[10px]" title="Edited — pending sync update">↻</span>';
    }
    if (isRowSynced(state, row)) {
      return '<span class="text-emerald-500/80 mr-2 text-[10px]" title="Synced">✓</span>';
    }
    return '<span class="text-cyan-400 mr-2 text-[10px]" title="Pending sync">●</span>';
  };

  if (state.logTab === 'env') {
    thead.innerHTML = `<tr>
      <th class="py-2 px-2">Date</th><th class="py-2 px-2">Time</th><th class="py-2 px-2">Room</th>
      <th class="py-2 px-2 text-right">Temp</th><th class="py-2 px-2 text-right">RH</th>
      <th class="py-2 px-2 text-right">VPD</th><th class="py-2 px-2 text-right">Actions</th>
    </tr>`;
    const rows = state.env
      .filter(e => (roomF === 'ALL' || e.room === roomF) && (!q || e.date.includes(q) || e.room.toLowerCase().includes(q) || (e.notes || '').toLowerCase().includes(q)))
      .slice()
      .sort((a, b) => (b.date + ' ' + (b.time || '')).localeCompare(a.date + ' ' + (a.time || '')))
      .slice(0, 150);

    tbody.innerHTML = rows.map(e => `
      <tr class="hover:bg-surface/50">
        <td class="py-2 px-2 text-slate-300">${escHtml(e.date)}</td>
        <td class="py-2 px-2 text-slate-400">${escHtml(e.time || '—')}</td>
        <td class="py-2 px-2 font-bold text-white">${escHtml(e.room)}</td>
        <td class="py-2 px-2 text-right text-slate-200">${fmt(e.temp, 1, '°F')}</td>
        <td class="py-2 px-2 text-right text-slate-200">${fmt(e.rh, 1, '%')}</td>
        <td class="py-2 px-2 text-right text-cyan-400 font-semibold">${fmt(e.vpd, 2)}</td>
        <td class="py-2 px-2 text-right whitespace-nowrap">
          ${syncDot(e)}
          <button type="button" data-edit-env="${escHtml(e.id)}" class="text-cyan-400 hover:text-cyan-300 text-[11px] mr-2">Edit</button>
          <button type="button" data-del-env="${escHtml(e.id)}" class="text-rose-400 hover:text-rose-300 text-[11px]">Delete</button>
        </td>
      </tr>
    `).join('') || `<tr><td colspan="7" class="py-6 text-center text-slate-500">No environment logs yet.</td></tr>`;

    tbody.querySelectorAll('[data-edit-env]').forEach(btn => {
      btn.addEventListener('click', () => openEnvEditModal(state, btn.getAttribute('data-edit-env'), callbacks.onDataMutated));
    });
    tbody.querySelectorAll('[data-del-env]').forEach(btn => {
      btn.addEventListener('click', () => confirmDeleteEnv(state, btn.getAttribute('data-del-env'), callbacks.onDataMutated));
    });
  } else {
    thead.innerHTML = `<tr>
      <th class="py-2 px-2">Date</th><th class="py-2 px-2">Room</th><th class="py-2 px-2">Cultivar / Variety</th>
      <th class="py-2 px-2 text-right">n</th><th class="py-2 px-2 text-right">EC</th><th class="py-2 px-2 text-right">WC%</th>
      <th class="py-2 px-2 text-right">LST</th><th class="py-2 px-2 text-right">Ht</th><th class="py-2 px-2 text-right">Actions</th>
    </tr>`;
    const rows = state.plant
      .filter(p => (roomF === 'ALL' || p.room === roomF) && (!q || p.date.includes(q) || p.strain.toLowerCase().includes(q) || p.room.toLowerCase().includes(q)))
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 150);

    tbody.innerHTML = rows.map(p => `
      <tr class="hover:bg-surface/50">
        <td class="py-2 px-2 text-slate-300">${escHtml(p.date)}</td>
        <td class="py-2 px-2 font-bold text-white">${escHtml(p.room)}</td>
        <td class="py-2 px-2 text-emerald-300 font-sans truncate max-w-[150px]">${escHtml(p.strain)}</td>
        <td class="py-2 px-2 text-right text-slate-400">${p.sampleCount || 1}</td>
        <td class="py-2 px-2 text-right text-slate-200">${fmt(p.ec, 2)}</td>
        <td class="py-2 px-2 text-right text-slate-200">${fmt(p.wc, 1, '%')}</td>
        <td class="py-2 px-2 text-right text-violet-300">${fmt(p.lst, 1, '°')}</td>
        <td class="py-2 px-2 text-right text-amber-300">${fmt(p.height, 1, '"')}</td>
        <td class="py-2 px-2 text-right whitespace-nowrap">
          ${syncDot(p)}
          <button type="button" data-edit-plant="${escHtml(p.id)}" class="text-cyan-400 hover:text-cyan-300 text-[11px] mr-2">Edit</button>
          <button type="button" data-del-plant="${escHtml(p.id)}" class="text-rose-400 hover:text-rose-300 text-[11px]">Delete</button>
        </td>
      </tr>
    `).join('') || `<tr><td colspan="9" class="py-6 text-center text-slate-500">No cultivar / variety logs yet.</td></tr>`;

    tbody.querySelectorAll('[data-edit-plant]').forEach(btn => {
      btn.addEventListener('click', () => openPlantEditModal(state, btn.getAttribute('data-edit-plant'), callbacks.onDataMutated));
    });
    tbody.querySelectorAll('[data-del-plant]').forEach(btn => {
      btn.addEventListener('click', () => confirmDeletePlant(state, btn.getAttribute('data-del-plant'), callbacks.onDataMutated));
    });
  }
}

export function updateSyncCardUI(state, feedbackMsg = null, feedbackType = 'info') {
  const pending = getPendingSyncSummary(state);
  const hdrBadge = document.getElementById('header-sync-badge');
  const pill = document.getElementById('sync-unsynced-pill');
  const dot = document.getElementById('sync-status-dot');
  const lastEl = document.getElementById('sync-last-time');
  const urlInp = document.getElementById('sync-webhook-url');
  const pullBtn = document.getElementById('header-pull-btn');
  const syncBtn = document.getElementById('header-sync-btn');

  const isSheets = state.sync.mode === 'sheets' && Boolean(state.sync.webhookUrl);
  if (pullBtn) pullBtn.classList.toggle('hidden', !isSheets);
  if (syncBtn) syncBtn.classList.toggle('hidden', !isSheets);

  if (hdrBadge) {
    hdrBadge.textContent = pending.total > 0 ? String(pending.total) : '✓';
    hdrBadge.className = pending.total > 0
      ? 'px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300'
      : 'px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-300';
  }
  if (pill) {
    if (!isSheets) {
      pill.textContent = `Local-Only · ${pending.total} local record${pending.total === 1 ? '' : 's'}`;
      pill.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35';
    } else if (pending.total > 0) {
      pill.textContent = `${pending.total} pending (${pending.env.length} Env · ${pending.plant.length} Plant · ${pending.deleteEnvIds.length + pending.deletePlantIds.length} Del)`;
      pill.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40';
    } else {
      pill.textContent = 'All synced';
      pill.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35';
    }
  }
  if (dot) {
    dot.className = state.syncInProgress
      ? 'w-2 h-2 rounded-full bg-cyan-400 animate-ping'
      : isSheets && pending.total > 0
        ? 'w-2 h-2 rounded-full bg-amber-400'
        : 'w-2 h-2 rounded-full bg-emerald-400';
  }
  if (lastEl) {
    lastEl.textContent = state.sync.lastSyncedAt
      ? 'Last synced: ' + state.sync.lastSyncedAt.replace('T', ' ').slice(0, 16)
      : (isSheets ? 'Not synced yet' : 'Local storage active');
  }
  if (urlInp && document.activeElement !== urlInp) {
    urlInp.value = state.sync.webhookUrl || '';
  }

  const fb = document.getElementById('sync-feedback');
  if (fb && feedbackMsg !== null) {
    fb.textContent = feedbackMsg;
    fb.classList.remove('hidden');
    fb.className = 'px-3 py-2 rounded-lg text-xs font-mono border ' + (
      feedbackType === 'error'
        ? 'bg-rose-500/10 text-rose-300 border-rose-500/40'
        : feedbackType === 'ok'
          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/40'
          : 'bg-cyan-500/10 text-cyan-300 border-cyan-500/40'
    );
  }
}

export function saveEnvFormEntry(state, onAfterSave) {
  const room = state.loggerRoom;
  const date = document.getElementById('log-date').value || getTodayDateStr();
  const time = document.getElementById('log-time').value || getCurrentTimeStr();
  const temp = cleanNum(document.getElementById('log-temp').value);
  const rh = cleanNum(document.getElementById('log-rh').value);
  const leafTemp = cleanNum(document.getElementById('log-env-leaf').value);
  const useLeafVpd = Boolean(document.getElementById('log-use-leaf-vpd').checked);
  const notes = document.getElementById('log-env-notes').value.trim();

  if (!room || temp === null || rh === null) {
    showToast('Enter Room Temp (°F) and Relative Humidity (%)', 'warn');
    return;
  }

  const vpd = calcVPD(temp, rh, useLeafVpd && leafTemp !== null ? leafTemp : null);
  const nowIso = new Date().toISOString();
  state.env.push({
    id: generateId('env'),
    date,
    time,
    room,
    temp,
    rh,
    leafTemp,
    useLeafVpd,
    vpd,
    notes,
    syncStatus: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso
  });
  saveEnv(state);
  state.selectedRooms.add(room);

  ['log-temp', 'log-rh', 'log-env-leaf', 'log-env-notes'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  updateLiveVpdPreview(state);
  showToast(`Saved ${room} climate (VPD ${fmt(vpd, 2)} kPa)`);
  if (onAfterSave) onAfterSave();
}
