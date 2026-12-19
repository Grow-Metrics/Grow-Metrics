/**
 * GrowMetrics — Facility Settings, Grow Rooms Manager, Target Bands & BYO Sheet Config
 */

import {
  ROOM_COLOR_PALETTE,
  ROOM_TYPES,
  DEFAULT_TARGETS,
  APPS_SCRIPT_TEMPLATE,
  getStageWeekRanges,
  generateId
} from '../state.js';
import { saveFacility, saveTargets, saveSync, clearAllAppStorage } from '../storage.js';
import { testSheetConnection, isValidAppsScriptUrl } from '../sync.js';
import { escHtml } from '../calc.js';
import { openOnboardingWizard } from '../onboarding.js';
import { openConfirmModal } from '../ui/modal.js';
import { showToast } from '../ui/toast.js';

export function renderSettings(state, callbacks) {
  // Facility Profile
  const facNameInp = document.getElementById('set-facility-name');
  const opNameInp = document.getElementById('set-operator-name');
  const cycWksInp = document.getElementById('set-cycle-weeks');
  if (facNameInp) facNameInp.value = state.facility.facilityName || '';
  if (opNameInp) opNameInp.value = state.facility.operatorName || '';
  if (cycWksInp) cycWksInp.value = state.facility.defaultCycleWeeks || 9;

  // Rooms Manager
  const roomsList = document.getElementById('set-rooms-list');
  if (roomsList) {
    const rooms = state.facility.rooms || [];
    roomsList.innerHTML = rooms.map((r, idx) => `
      <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl bg-obsidian border border-borderc">
        <input type="color" data-sr-color="${idx}" value="${r.color || ROOM_COLOR_PALETTE[idx % ROOM_COLOR_PALETTE.length]}" class="w-8 h-8 rounded bg-transparent border-0 p-0 cursor-pointer shrink-0" />
        <input type="text" data-sr-name="${idx}" value="${escHtml(r.name)}" class="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-white font-semibold" />
        <select data-sr-type="${idx}" class="px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-slate-200">
          ${ROOM_TYPES.map(t => `<option value="${t.value}" ${r.type === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
        </select>
        <input type="number" min="4" max="16" placeholder="Def (${state.facility.defaultCycleWeeks || 9}w)" data-sr-wks="${idx}" value="${r.cycleWeeks || ''}" class="w-24 px-2 py-1.5 rounded-lg bg-panel border border-borderc text-[11px] font-mono text-cyan-300" title="Optional room-specific cycle length in weeks" />
        <button type="button" data-sr-del="${idx}" class="px-2 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/15 border border-transparent hover:border-rose-500/30">✕</button>
      </div>
    `).join('') || `<div class="p-4 text-center text-xs text-slate-500 border border-dashed border-borderc rounded-xl">No configured rooms. Click "+ Add Room".</div>`;

    roomsList.querySelectorAll('[data-sr-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-sr-del'));
        if (state.facility.rooms.length <= 1) {
          showToast('Keep at least one grow room configured', 'warn');
          return;
        }
        state.facility.rooms.splice(idx, 1);
        saveFacility(state);
        renderSettings(state, callbacks);
        if (callbacks.onDataMutated) callbacks.onDataMutated();
      });
    });
  }

  // Target Bands Editor
  const ranges = getStageWeekRanges(state.facility.defaultCycleWeeks || 9);
  const grid = document.getElementById('targets-editor-grid');
  if (grid) {
    const keys = ['veg', 'early', 'mid', 'late'];
    grid.innerHTML = keys.map(k => {
      const t = state.targets[k];
      const wkLabel = k === 'veg' ? 'Continuous' : `Weeks ${ranges[k][0]}–${ranges[k][1]}`;
      return `
        <div class="p-4 rounded-xl bg-obsidian border border-borderc space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-sm font-bold text-white">${escHtml(t.label)}</h3>
              <span class="text-[11px] font-mono text-cyan-400">${wkLabel}</span>
            </div>
            <span class="w-2.5 h-2.5 rounded-full ${k === 'veg' ? 'bg-emerald-400' : k === 'late' ? 'bg-amber-400' : 'bg-cyan-400'}"></span>
          </div>
          <div class="grid grid-cols-2 gap-3 text-xs">
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">Temp Min (°F)</label><input data-tkey="${k}" data-tfield="temp-0" type="number" step="0.5" value="${t.temp[0]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">Temp Max (°F)</label><input data-tkey="${k}" data-tfield="temp-1" type="number" step="0.5" value="${t.temp[1]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">RH Min (%)</label><input data-tkey="${k}" data-tfield="rh-0" type="number" step="1" value="${t.rh[0]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">RH Max (%)</label><input data-tkey="${k}" data-tfield="rh-1" type="number" step="1" value="${t.rh[1]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">VPD Min (kPa)</label><input data-tkey="${k}" data-tfield="vpd-0" type="number" step="0.05" value="${t.vpd[0]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
            <div><label class="block text-[10px] font-mono text-slate-400 mb-1">VPD Max (kPa)</label><input data-tkey="${k}" data-tfield="vpd-1" type="number" step="0.05" value="${t.vpd[1]}" class="w-full px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-white font-mono" /></div>
          </div>
        </div>
      `;
    }).join('');
  }

  // BYO Google Sheet Sync URL
  const urlInp = document.getElementById('settings-webhook-url');
  if (urlInp) urlInp.value = state.sync.webhookUrl || '';
  const modeSel = document.getElementById('settings-sync-mode');
  if (modeSel) modeSel.value = state.sync.mode || 'local';
  const codePre = document.getElementById('settings-codegs-pre');
  if (codePre && !codePre.textContent) codePre.textContent = APPS_SCRIPT_TEMPLATE;
}

export function bindSettingsEvents(state, callbacks) {
  document.getElementById('set-add-room-btn')?.addEventListener('click', () => {
    const idx = state.facility.rooms.length;
    state.facility.rooms.push({
      id: generateId('rm'),
      name: `Room ${idx + 1}`,
      type: 'production',
      color: ROOM_COLOR_PALETTE[idx % ROOM_COLOR_PALETTE.length],
      cycleWeeks: null,
      active: true,
      sortOrder: idx
    });
    saveFacility(state);
    renderSettings(state, callbacks);
  });

  document.getElementById('set-save-facility-btn')?.addEventListener('click', () => {
    const name = document.getElementById('set-facility-name').value.trim();
    const op = document.getElementById('set-operator-name').value.trim();
    const cyc = Math.max(4, Math.min(16, Math.round(Number(document.getElementById('set-cycle-weeks').value) || 9)));
    if (!name) {
      showToast('Facility name cannot be empty', 'warn');
      return;
    }

    const updatedRooms = state.facility.rooms.map((r, idx) => {
      const rName = document.querySelector(`[data-sr-name="${idx}"]`)?.value.trim() || r.name;
      const rType = document.querySelector(`[data-sr-type="${idx}"]`)?.value || r.type;
      const rColor = document.querySelector(`[data-sr-color="${idx}"]`)?.value || r.color;
      const rWksRaw = document.querySelector(`[data-sr-wks="${idx}"]`)?.value;
      const rWks = rWksRaw ? Math.max(4, Math.min(16, Math.round(Number(rWksRaw)))) : null;
      return Object.assign({}, r, { name: rName, type: rType, color: rColor, cycleWeeks: rWks, sortOrder: idx });
    });

    state.facility.facilityName = name;
    state.facility.operatorName = op;
    state.facility.defaultCycleWeeks = cyc;
    state.facility.rooms = updatedRooms;
    saveFacility(state);

    const ranges = getStageWeekRanges(cyc);
    state.targets.early.weeks = `Weeks ${ranges.early[0]}–${ranges.early[1]}`;
    state.targets.mid.weeks = `Weeks ${ranges.mid[0]}–${ranges.mid[1]}`;
    state.targets.late.weeks = `Weeks ${ranges.late[0]}–${ranges.late[1]}`;
    saveTargets(state);

    state.selectedRooms = new Set(updatedRooms.map(r => r.name));
    showToast('Facility profile & grow rooms saved');
    if (callbacks.onDataMutated) callbacks.onDataMutated();
  });

  document.getElementById('set-rerun-wizard-btn')?.addEventListener('click', () => {
    openOnboardingWizard(state, () => {
      if (callbacks.onDataMutated) callbacks.onDataMutated();
    }, true);
  });

  document.getElementById('targets-save-btn')?.addEventListener('click', () => {
    const next = JSON.parse(JSON.stringify(state.targets));
    let invalid = false;
    document.querySelectorAll('[data-tkey]').forEach(inp => {
      const k = inp.getAttribute('data-tkey');
      const [field, idx] = inp.getAttribute('data-tfield').split('-');
      const val = parseFloat(inp.value);
      if (!Number.isFinite(val)) invalid = true;
      else next[k][field][parseInt(idx, 10)] = val;
    });
    Object.values(next).forEach(t => {
      if (t.temp[0] >= t.temp[1] || t.rh[0] >= t.rh[1] || t.vpd[0] >= t.vpd[1]) invalid = true;
    });
    if (invalid) {
      showToast('Ensure every Min value is strictly less than Max', 'warn');
      return;
    }
    state.targets = next;
    saveTargets(state);
    showToast('Target bands saved & alerts recalculated');
    if (callbacks.onDataMutated) callbacks.onDataMutated();
  });

  document.getElementById('targets-reset-btn')?.addEventListener('click', () => {
    state.targets = JSON.parse(JSON.stringify(DEFAULT_TARGETS));
    const ranges = getStageWeekRanges(state.facility.defaultCycleWeeks || 9);
    state.targets.early.weeks = `Weeks ${ranges.early[0]}–${ranges.early[1]}`;
    state.targets.mid.weeks = `Weeks ${ranges.mid[0]}–${ranges.mid[1]}`;
    state.targets.late.weeks = `Weeks ${ranges.late[0]}–${ranges.late[1]}`;
    saveTargets(state);
    renderSettings(state, callbacks);
    showToast('Target bands reset to defaults');
    if (callbacks.onDataMutated) callbacks.onDataMutated();
  });

  document.getElementById('settings-save-webhook-btn')?.addEventListener('click', () => {
    const url = document.getElementById('settings-webhook-url').value.trim();
    const mode = document.getElementById('settings-sync-mode').value;
    if (mode === 'sheets' && url && !isValidAppsScriptUrl(url)) {
      showToast('URL should look like https://script.google.com/macros/s/.../exec', 'warn');
    }
    state.sync.webhookUrl = url;
    state.sync.mode = mode === 'sheets' && url ? 'sheets' : 'local';
    saveSync(state);
    showToast(state.sync.mode === 'sheets' ? 'BYO Google Sheet sync enabled' : 'Switched to 100% Local Offline mode');
    if (callbacks.onDataMutated) callbacks.onDataMutated();
  });

  document.getElementById('settings-test-url-btn')?.addEventListener('click', async () => {
    const url = document.getElementById('settings-webhook-url').value.trim();
    const fb = document.getElementById('settings-test-feedback');
    if (fb) {
      fb.classList.remove('hidden');
      fb.className = 'px-3 py-2 rounded-lg text-xs font-mono border bg-cyan-500/10 border-cyan-500/40 text-cyan-300';
      fb.textContent = 'Testing read-only GET connection...';
    }
    const res = await testSheetConnection(url);
    if (fb) {
      fb.className = `px-3 py-2 rounded-lg text-xs font-mono border ${res.ok ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-rose-500/10 border-rose-500/40 text-rose-300'}`;
      fb.textContent = res.message;
    }
  });

  document.getElementById('settings-toggle-codegs-btn')?.addEventListener('click', () => {
    document.getElementById('settings-codegs-drawer')?.classList.toggle('hidden');
  });

  document.getElementById('settings-copy-codegs-btn')?.addEventListener('click', () => {
    const done = () => showToast('Copied Code.gs template to clipboard');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE).then(done).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = APPS_SCRIPT_TEMPLATE;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        done();
      });
    }
  });

  document.getElementById('settings-reset-all-btn')?.addEventListener('click', () => {
    openConfirmModal(
      'Clear All Local GrowMetrics Data?',
      'This will erase your facility profile, rooms, environment logs, cultivar averages, change notes, and sync settings on this device. Export a JSON backup first if you want to keep a copy.',
      () => {
        clearAllAppStorage();
        window.location.reload();
      },
      'Erase & Restart'
    );
  });
}
