/**
 * GrowMetrics — In-Place Edit & Delete Modals for Environment & Plant Data Logs
 * Automatically recalculates VPD, per-cultivar averages, room averages, and N-week cycle stats.
 * Flags edited entries as syncStatus: 'pending_update' so updates sync cleanly.
 */

import { getActiveRooms, generateId } from '../state.js';
import { cleanNum, saveEnv, savePlant, savePlantDrafts } from '../storage.js';
import { calcVPD, computeSampleAverages, escHtml, fmt, getCultivarKey, getLatestRoomSnapshot, evalMetricStatus } from '../calc.js';
import { markRowPendingUpdate, recordDeletedRow } from '../sync.js';
import { openConfirmModal } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

let _editSamples = [];

function getModalRoot() {
  return document.getElementById('entry-edit-modal');
}

export function closeEntryEditor() {
  const modal = getModalRoot();
  if (modal) modal.classList.add('hidden');
  _editSamples = [];
}

export function openEnvEditModal(state, envId, onAfterChange) {
  const rec = state.env.find(x => x.id === envId);
  if (!rec) return;
  const rooms = getActiveRooms(state);
  const modal = getModalRoot();
  const card = document.getElementById('entry-edit-card');
  if (!modal || !card) return;

  card.innerHTML = `
    <div class="flex items-center justify-between pb-3 mb-4 border-b border-borderc">
      <div>
        <h3 class="text-base font-bold text-white">Edit Environment Reading</h3>
        <p class="text-[11px] font-mono text-slate-400">Changes recalculate VPD &amp; mark this row pending sync.</p>
      </div>
      <button type="button" id="edit-close-btn" class="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-white bg-obsidian border border-borderc">✕</button>
    </div>

    <form id="edit-env-form" class="space-y-3.5">
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label for="edit-env-room" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Room / Zone</label>
          <select id="edit-env-room" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white">
            ${rooms.map(r => `<option value="${escHtml(r.name)}" ${r.name === rec.room ? 'selected' : ''}>${escHtml(r.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="edit-env-date" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Date</label>
          <input id="edit-env-date" type="date" required value="${escHtml(rec.date)}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs font-mono text-white" />
        </div>
        <div>
          <label for="edit-env-time" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Time</label>
          <input id="edit-env-time" type="time" value="${escHtml((rec.time || '').slice(0, 5))}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs font-mono text-white" />
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div>
          <label for="edit-env-temp" class="block text-[11px] text-slate-400 mb-1">Room Temp (°F)</label>
          <input id="edit-env-temp" type="number" step="0.1" required value="${rec.temp != null ? rec.temp : ''}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-sm font-mono text-white" />
        </div>
        <div>
          <label for="edit-env-rh" class="block text-[11px] text-slate-400 mb-1">Relative Humidity (%)</label>
          <input id="edit-env-rh" type="number" step="0.1" required value="${rec.rh != null ? rec.rh : ''}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-sm font-mono text-white" />
        </div>
        <div class="col-span-2 sm:col-span-1">
          <label for="edit-env-lst" class="block text-[11px] text-slate-400 mb-1">Leaf Temp (°F, opt)</label>
          <input id="edit-env-lst" type="number" step="0.1" value="${rec.leafTemp != null ? rec.leafTemp : ''}" placeholder="For leaf VPD" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-sm font-mono text-white" />
        </div>
      </div>

      <label class="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
        <input id="edit-env-use-leaf" type="checkbox" ${rec.useLeafVpd ? 'checked' : ''} class="rounded bg-panel border-borderc text-cyan-500" />
        <span>Use Leaf Temp to calculate VPD</span>
      </label>

      <div class="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-obsidian border border-borderc">
        <div>
          <div class="text-[10px] font-mono uppercase text-slate-400">Recalculated VPD</div>
          <div id="edit-env-vpd-note" class="text-[11px] text-slate-500">—</div>
        </div>
        <div class="text-right">
          <span id="edit-env-vpd-val" class="text-xl font-mono font-bold text-cyan-400 tabular-nums">—</span>
          <span class="text-xs font-mono text-slate-400 ml-0.5">kPa</span>
        </div>
      </div>

      <div>
        <label for="edit-env-notes" class="block text-[11px] text-slate-400 mb-1">Notes</label>
        <input id="edit-env-notes" type="text" value="${escHtml(rec.notes || '')}" placeholder="Optional context..." class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white" />
      </div>

      <div class="flex items-center justify-between gap-2 pt-3 border-t border-borderc">
        <button type="button" id="edit-env-delete-btn" class="px-3 py-2 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40">Delete Entry</button>
        <div class="flex gap-2">
          <button type="button" id="edit-cancel-btn" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-surface text-slate-300 border border-borderc">Cancel</button>
          <button type="submit" class="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950">Save Changes</button>
        </div>
      </div>
    </form>
  `;

  const updatePreview = () => {
    const temp = cleanNum(document.getElementById('edit-env-temp').value);
    const rh = cleanNum(document.getElementById('edit-env-rh').value);
    const lst = cleanNum(document.getElementById('edit-env-lst').value);
    const useLeaf = document.getElementById('edit-env-use-leaf').checked;
    const room = document.getElementById('edit-env-room').value;
    const vpd = calcVPD(temp, rh, useLeaf && lst !== null ? lst : null);
    const valEl = document.getElementById('edit-env-vpd-val');
    const noteEl = document.getElementById('edit-env-vpd-note');
    if (vpd === null) {
      valEl.textContent = '—';
      valEl.className = 'text-xl font-mono font-bold text-slate-500 tabular-nums';
      noteEl.textContent = 'Enter Temp & RH';
      return;
    }
    const snap = getLatestRoomSnapshot(state, room);
    const st = evalMetricStatus(vpd, snap.tBand.vpd);
    valEl.textContent = vpd.toFixed(2);
    valEl.className = `text-xl font-mono font-bold tabular-nums ${st === 'ok' ? 'text-emerald-400' : st === 'warn' ? 'text-amber-400' : 'text-rose-400'}`;
    noteEl.textContent = `${useLeaf && lst !== null ? 'Leaf VPD' : 'Air VPD'} · Target ${snap.tBand.vpd[0].toFixed(2)}–${snap.tBand.vpd[1].toFixed(2)} kPa`;
  };

  modal.classList.remove('hidden');
  updatePreview();

  ['edit-env-temp', 'edit-env-rh', 'edit-env-lst'].forEach(id => {
    document.getElementById(id).addEventListener('input', updatePreview);
  });
  document.getElementById('edit-env-use-leaf').addEventListener('change', updatePreview);
  document.getElementById('edit-env-room').addEventListener('change', updatePreview);
  document.getElementById('edit-close-btn').addEventListener('click', closeEntryEditor);
  document.getElementById('edit-cancel-btn').addEventListener('click', closeEntryEditor);

  document.getElementById('edit-env-delete-btn').addEventListener('click', () => {
    closeEntryEditor();
    confirmDeleteEnv(state, envId, onAfterChange);
  });

  document.getElementById('edit-env-form').addEventListener('submit', e => {
    e.preventDefault();
    const room = document.getElementById('edit-env-room').value;
    const date = document.getElementById('edit-env-date').value;
    const time = document.getElementById('edit-env-time').value || rec.time || '12:00';
    const temp = cleanNum(document.getElementById('edit-env-temp').value);
    const rh = cleanNum(document.getElementById('edit-env-rh').value);
    const leafTemp = cleanNum(document.getElementById('edit-env-lst').value);
    const useLeafVpd = document.getElementById('edit-env-use-leaf').checked;
    const notes = document.getElementById('edit-env-notes').value.trim();

    if (!date || !room || temp === null || rh === null) {
      showToast('Provide Date, Room, Temp, and RH', 'warn');
      return;
    }

    rec.room = room;
    rec.date = date;
    rec.time = time;
    rec.temp = temp;
    rec.rh = rh;
    rec.leafTemp = leafTemp;
    rec.useLeafVpd = useLeafVpd;
    rec.vpd = calcVPD(temp, rh, useLeafVpd && leafTemp !== null ? leafTemp : null);
    rec.notes = notes;
    markRowPendingUpdate(state, rec);
    saveEnv(state);

    closeEntryEditor();
    showToast(`Updated ${room} reading (VPD ${fmt(rec.vpd, 2)} kPa) — flagged pending sync`);
    if (onAfterChange) onAfterChange();
  });
}

export function openPlantEditModal(state, plantId, onAfterChange) {
  const rec = state.plant.find(x => x.id === plantId);
  if (!rec) return;
  const rooms = getActiveRooms(state);
  const modal = getModalRoot();
  const card = document.getElementById('entry-edit-card');
  if (!modal || !card) return;

  _editSamples = Array.isArray(rec.samples) && rec.samples.length
    ? rec.samples.map(s => Object.assign({}, s))
    : [{
        id: generateId('smp'),
        ec: rec.ec != null ? rec.ec : null,
        wc: rec.wc != null ? rec.wc : null,
        lst: rec.lst != null ? rec.lst : null,
        height: rec.height != null ? rec.height : null,
        recordedAt: rec.updatedAt || new Date().toISOString()
      }];

  const renderPlantEdit = () => {
    const avgs = computeSampleAverages(_editSamples);
    const keepRoom = document.getElementById('edit-pl-room')?.value || rec.room;
    const keepDate = document.getElementById('edit-pl-date')?.value || rec.date;
    const keepCultivar = document.getElementById('edit-pl-cultivar')?.value ?? rec.strain;
    const keepNut = document.getElementById('edit-pl-nutrient')?.value ?? (rec.nutrient || '');
    const keepNotes = document.getElementById('edit-pl-notes')?.value ?? (rec.notes || '');

    card.innerHTML = `
      <div class="flex items-center justify-between pb-3 mb-4 border-b border-borderc">
        <div>
          <h3 class="text-base font-bold text-white">Edit Cultivar / Variety Log</h3>
          <p class="text-[11px] font-mono text-slate-400">Edit individual samples to auto-recalculate averages &amp; cycle stats.</p>
        </div>
        <button type="button" id="edit-close-btn" class="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-white bg-obsidian border border-borderc">✕</button>
      </div>

      <form id="edit-plant-form" class="space-y-3.5">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label for="edit-pl-room" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Room / Zone</label>
            <select id="edit-pl-room" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white">
              ${rooms.map(r => `<option value="${escHtml(r.name)}" ${r.name === keepRoom ? 'selected' : ''}>${escHtml(r.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label for="edit-pl-date" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Date</label>
            <input id="edit-pl-date" type="date" required value="${escHtml(keepDate)}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs font-mono text-white" />
          </div>
          <div>
            <label for="edit-pl-cultivar" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Cultivar / Variety</label>
            <input id="edit-pl-cultivar" type="text" required value="${escHtml(keepCultivar)}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white" />
          </div>
        </div>

        <div class="p-3 rounded-xl bg-obsidian border border-borderc space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-[11px] font-mono uppercase text-emerald-400 font-bold">Individual Samples (${_editSamples.length})</span>
            <button type="button" id="edit-add-sample-btn" class="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35">+ Add Sample Row</button>
          </div>
          <div class="overflow-x-auto max-h-52 overflow-y-auto">
            <table class="w-full text-xs font-mono">
              <thead class="text-[10px] uppercase text-slate-400 border-b border-borderc">
                <tr>
                  <th class="py-1.5 px-1">#</th>
                  <th class="py-1.5 px-1">EC (mS)</th>
                  <th class="py-1.5 px-1">WC (%)</th>
                  <th class="py-1.5 px-1">Leaf °F</th>
                  <th class="py-1.5 px-1">Height (in)</th>
                  <th class="py-1.5 px-1 text-right">Del</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-borderc/40">
                ${_editSamples.map((s, idx) => `
                  <tr>
                    <td class="py-1.5 px-1 text-slate-500">${idx + 1}</td>
                    <td class="py-1 px-1"><input data-es-idx="${idx}" data-es-field="ec" type="number" step="0.01" value="${s.ec != null ? s.ec : ''}" class="w-20 px-2 py-1 rounded bg-panel border border-borderc text-xs font-mono text-white" /></td>
                    <td class="py-1 px-1"><input data-es-idx="${idx}" data-es-field="wc" type="number" step="0.1" value="${s.wc != null ? s.wc : ''}" class="w-20 px-2 py-1 rounded bg-panel border border-borderc text-xs font-mono text-white" /></td>
                    <td class="py-1 px-1"><input data-es-idx="${idx}" data-es-field="lst" type="number" step="0.1" value="${s.lst != null ? s.lst : ''}" class="w-20 px-2 py-1 rounded bg-panel border border-borderc text-xs font-mono text-white" /></td>
                    <td class="py-1 px-1"><input data-es-idx="${idx}" data-es-field="height" type="number" step="0.1" value="${s.height != null ? s.height : ''}" class="w-20 px-2 py-1 rounded bg-panel border border-borderc text-xs font-mono text-white" /></td>
                    <td class="py-1 px-1 text-right"><button type="button" data-es-del="${idx}" class="text-rose-400 hover:text-rose-300 px-1.5 py-0.5">✕</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <div class="grid grid-cols-4 gap-2 pt-2 border-t border-borderc text-center text-[11px] font-mono">
            <div class="p-1.5 rounded bg-panel"><span class="block text-[9px] text-slate-500">AVG EC</span><span id="edit-avg-ec" class="text-cyan-300 font-bold">${fmt(avgs.ec, 2)}</span></div>
            <div class="p-1.5 rounded bg-panel"><span class="block text-[9px] text-slate-500">AVG WC%</span><span id="edit-avg-wc" class="text-emerald-300 font-bold">${fmt(avgs.wc, 1, '%')}</span></div>
            <div class="p-1.5 rounded bg-panel"><span class="block text-[9px] text-slate-500">AVG LST</span><span id="edit-avg-lst" class="text-violet-300 font-bold">${fmt(avgs.lst, 1, '°')}</span></div>
            <div class="p-1.5 rounded bg-panel"><span class="block text-[9px] text-slate-500">AVG HT</span><span id="edit-avg-ht" class="text-amber-300 font-bold">${fmt(avgs.height, 1, '"')}</span></div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="edit-pl-nutrient" class="block text-[11px] text-slate-400 mb-1">Nutrient Program</label>
            <input id="edit-pl-nutrient" type="text" value="${escHtml(keepNut)}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white" />
          </div>
          <div>
            <label for="edit-pl-notes" class="block text-[11px] text-slate-400 mb-1">Notes</label>
            <input id="edit-pl-notes" type="text" value="${escHtml(keepNotes)}" class="w-full px-3 py-2 rounded-lg bg-obsidian border border-borderc text-xs text-white" />
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 pt-3 border-t border-borderc">
          <button type="button" id="edit-pl-delete-btn" class="px-3 py-2 rounded-lg text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40">Delete Entry</button>
          <div class="flex gap-2">
            <button type="button" id="edit-cancel-btn" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-surface text-slate-300 border border-borderc">Cancel</button>
            <button type="submit" class="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950">Save Changes</button>
          </div>
        </div>
      </form>
    `;

    const refreshAvgReadout = () => {
      const a = computeSampleAverages(_editSamples);
      document.getElementById('edit-avg-ec').textContent = fmt(a.ec, 2);
      document.getElementById('edit-avg-wc').textContent = fmt(a.wc, 1, '%');
      document.getElementById('edit-avg-lst').textContent = fmt(a.lst, 1, '°');
      document.getElementById('edit-avg-ht').textContent = fmt(a.height, 1, '"');
    };

    card.querySelectorAll('[data-es-idx]').forEach(inp => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.getAttribute('data-es-idx'));
        const field = inp.getAttribute('data-es-field');
        if (_editSamples[idx]) _editSamples[idx][field] = cleanNum(inp.value);
        refreshAvgReadout();
      });
    });

    card.querySelectorAll('[data-es-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-es-del'));
        if (_editSamples.length <= 1) {
          showToast('Keep at least 1 sample row or use Delete Entry', 'warn');
          return;
        }
        _editSamples.splice(idx, 1);
        renderPlantEdit();
      });
    });

    document.getElementById('edit-add-sample-btn').addEventListener('click', () => {
      _editSamples.push({ id: generateId('smp'), ec: null, wc: null, lst: null, height: null, recordedAt: new Date().toISOString() });
      renderPlantEdit();
    });

    document.getElementById('edit-close-btn').addEventListener('click', closeEntryEditor);
    document.getElementById('edit-cancel-btn').addEventListener('click', closeEntryEditor);
    document.getElementById('edit-pl-delete-btn').addEventListener('click', () => {
      closeEntryEditor();
      confirmDeletePlant(state, plantId, onAfterChange);
    });

    document.getElementById('edit-plant-form').addEventListener('submit', e => {
      e.preventDefault();
      const room = document.getElementById('edit-pl-room').value;
      const date = document.getElementById('edit-pl-date').value;
      const strain = document.getElementById('edit-pl-cultivar').value.trim();
      const nutrient = document.getElementById('edit-pl-nutrient').value.trim();
      const notes = document.getElementById('edit-pl-notes').value.trim();
      const avgs = computeSampleAverages(_editSamples);

      if (!date || !room || !strain) {
        showToast('Provide Date, Room, and Cultivar / Variety', 'warn');
        return;
      }

      const prevDate = rec.date;
      const prevRoom = rec.room;
      const prevStrainKey = getCultivarKey(rec.strain);

      rec.room = room;
      rec.date = date;
      rec.strain = strain;
      rec.nutrient = nutrient;
      rec.notes = notes;
      rec.samples = _editSamples.map(s => Object.assign({}, s));
      rec.sampleCount = _editSamples.length;
      rec.ec = avgs.ec;
      rec.wc = avgs.wc;
      rec.lst = avgs.lst;
      rec.height = avgs.height;
      markRowPendingUpdate(state, rec);
      savePlant(state);

      // Keep the multi-reading averager draft store in sync with edited records
      const oldBucketKey = `${prevDate}::${String(prevRoom || '').trim().toLowerCase()}`;
      const newBucketKey = `${rec.date}::${String(rec.room || '').trim().toLowerCase()}`;
      const newStrainKey = getCultivarKey(rec.strain);
      if (state.plantDrafts && state.plantDrafts[oldBucketKey] && state.plantDrafts[oldBucketKey].strains) {
        const oldBucket = state.plantDrafts[oldBucketKey];
        if (oldBucketKey !== newBucketKey || prevStrainKey !== newStrainKey) {
          delete oldBucket.strains[prevStrainKey];
          if (oldBucket.activeStrainKey === prevStrainKey) {
            const rem = Object.keys(oldBucket.strains);
            oldBucket.activeStrainKey = rem.length ? rem[0] : '';
          }
        }
      }
      if (!state.plantDrafts[newBucketKey]) {
        state.plantDrafts[newBucketKey] = { activeStrainKey: newStrainKey, strains: {} };
      }
      if (!state.plantDrafts[newBucketKey].strains) state.plantDrafts[newBucketKey].strains = {};
      state.plantDrafts[newBucketKey].strains[newStrainKey] = {
        strain: rec.strain,
        nutrient: rec.nutrient || '',
        notes: rec.notes || '',
        samples: rec.samples.map(s => Object.assign({}, s)),
        computedAvg: avgs,
        savedRecordId: rec.id,
        status: 'saved'
      };
      if (!state.plantDrafts[newBucketKey].activeStrainKey) {
        state.plantDrafts[newBucketKey].activeStrainKey = newStrainKey;
      }
      savePlantDrafts(state);

      closeEntryEditor();
      showToast(`Updated ${strain} (${rec.sampleCount} samples) — flagged pending sync`);
      if (onAfterChange) onAfterChange();
    });
  };

  modal.classList.remove('hidden');
  renderPlantEdit();
}

export function confirmDeleteEnv(state, envId, onAfterChange) {
  const rec = state.env.find(x => x.id === envId);
  if (!rec) return;
  openConfirmModal(
    'Delete Environment Reading?',
    `Remove ${rec.room} reading from ${rec.date} ${rec.time || ''} (${fmt(rec.temp, 1, '°F')} / ${fmt(rec.rh, 1, '%')} / VPD ${fmt(rec.vpd, 2)})? Room status and cycle stats will recalculate immediately.`,
    () => {
      recordDeletedRow(state, 'env', rec);
      state.env = state.env.filter(x => x.id !== envId);
      saveEnv(state);
      showToast('Environment reading deleted & stats recalculated');
      if (onAfterChange) onAfterChange();
    },
    'Delete'
  );
}

export function confirmDeletePlant(state, plantId, onAfterChange) {
  const rec = state.plant.find(x => x.id === plantId);
  if (!rec) return;
  openConfirmModal(
    'Delete Cultivar / Variety Entry?',
    `Remove ${rec.strain} log for ${rec.room} on ${rec.date} (EC ${fmt(rec.ec, 2)}, WC ${fmt(rec.wc, 1, '%')})? Room averages and cycle stats will recalculate immediately.`,
    () => {
      recordDeletedRow(state, 'plant', rec);
      state.plant = state.plant.filter(x => x.id !== plantId);
      savePlant(state);

      // Remove matching draft entry so deleted cultivars do not linger in the averager or room rollup
      const bucketKey = `${rec.date}::${String(rec.room || '').trim().toLowerCase()}`;
      const cKey = getCultivarKey(rec.strain);
      if (state.plantDrafts && state.plantDrafts[bucketKey] && state.plantDrafts[bucketKey].strains) {
        const bucket = state.plantDrafts[bucketKey];
        const existingDraft = bucket.strains[cKey];
        if (existingDraft && (existingDraft.savedRecordId === rec.id || !existingDraft.savedRecordId)) {
          delete bucket.strains[cKey];
          if (bucket.activeStrainKey === cKey) {
            const rem = Object.keys(bucket.strains);
            bucket.activeStrainKey = rem.length ? rem[0] : '';
          }
          savePlantDrafts(state);
        }
      }

      showToast('Cultivar entry deleted & averages recalculated');
      if (onAfterChange) onAfterChange();
    },
    'Delete'
  );
}
