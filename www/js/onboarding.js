/**
 * GrowMetrics — 4-Step First-Run Facility Onboarding Wizard
 */

import {
  ROOM_COLOR_PALETTE,
  ROOM_TYPES,
  ROOM_PRESETS,
  APPS_SCRIPT_TEMPLATE,
  DEFAULT_TARGETS,
  getStageWeekRanges,
  generateId
} from './state.js';
import { saveFacility, saveSync, saveTargets } from './storage.js';
import { testSheetConnection, isValidAppsScriptUrl } from './sync.js';
import { escHtml } from './calc.js';
import { showToast } from './ui/toast.js';

let _draft = null;
let _step = 1;
let _onComplete = null;

export function openOnboardingWizard(state, onComplete, allowCancel = false) {
  _onComplete = onComplete;
  _step = 1;
  const existingRooms = (state.facility.rooms || []).map(r => Object.assign({}, r));
  _draft = {
    allowCancel,
    facilityName: state.facility.facilityName || '',
    operatorName: state.facility.operatorName || '',
    defaultCycleWeeks: Number(state.facility.defaultCycleWeeks) || 9,
    rooms: existingRooms.length
      ? existingRooms
      : ROOM_PRESETS.standard4.rooms.map(r => Object.assign({}, r)),
    syncMode: state.sync.mode || 'local',
    webhookUrl: state.sync.webhookUrl || '',
    testStatus: null,
    showScript: false
  };
  const root = document.getElementById('onboarding-modal');
  if (root) root.classList.remove('hidden');
  renderOnboarding(state);
}

export function closeOnboardingWizard() {
  const root = document.getElementById('onboarding-modal');
  if (root) root.classList.add('hidden');
}

function updateWeekLabelsInTargets(state, cycleWeeks) {
  const ranges = getStageWeekRanges(cycleWeeks);
  state.targets.veg.weeks = 'Continuous';
  state.targets.early.weeks = `Weeks ${ranges.early[0]}–${ranges.early[1]}`;
  state.targets.mid.weeks = `Weeks ${ranges.mid[0]}–${ranges.mid[1]}`;
  state.targets.late.weeks = `Weeks ${ranges.late[0]}–${ranges.late[1]}`;
}

function copyScriptText() {
  const onDone = () => showToast('Copied Code.gs template to clipboard');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE).then(onDone).catch(() => fallbackCopy(onDone));
  } else {
    fallbackCopy(onDone);
  }
}

function fallbackCopy(onDone) {
  const ta = document.createElement('textarea');
  ta.value = APPS_SCRIPT_TEMPLATE;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  onDone();
}

function renderOnboarding(state) {
  const card = document.getElementById('onboarding-card');
  if (!card) return;

  const steps = [
    { n: 1, title: 'Facility' },
    { n: 2, title: 'Grow Rooms' },
    { n: 3, title: 'Sync Mode' },
    { n: 4, title: 'Launch' }
  ];

  const stepperHtml = `
    <div class="grid grid-cols-4 gap-2 mb-5">
      ${steps.map(s => {
        const active = s.n === _step;
        const done = s.n < _step;
        const cls = active
          ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300'
          : done
            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
            : 'border-borderc bg-obsidian text-slate-500';
        return `<div class="px-2 py-2 rounded-lg border text-center text-[11px] font-mono font-semibold ${cls}">
          <span class="opacity-75">${done ? '✓' : s.n}.</span> ${s.title}
        </div>`;
      }).join('')}
    </div>
  `;

  let bodyHtml = '';

  if (_step === 1) {
    bodyHtml = `
      <div class="space-y-4">
        <div>
          <h3 class="text-base font-bold text-white">Welcome to GrowMetrics</h3>
          <p class="text-xs text-slate-400 mt-1">Configure your controlled-environment facility. All data starts blank and stays privately on your device unless you connect your own Google Sheet.</p>
        </div>
        <div class="space-y-3">
          <div>
            <label for="ob-facility-name" class="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">Facility Name *</label>
            <input id="ob-facility-name" type="text" value="${escHtml(_draft.facilityName)}" placeholder="e.g. Northside Hydroponic Greenhouse" class="w-full px-3 py-2.5 rounded-lg bg-obsidian border border-borderc text-sm text-white focus:border-cyan-500" />
          </div>
          <div>
            <label for="ob-operator-name" class="block text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-1">Team / Lead Operator (Optional)</label>
            <input id="ob-operator-name" type="text" value="${escHtml(_draft.operatorName)}" placeholder="e.g. Cultivation Ops" class="w-full px-3 py-2.5 rounded-lg bg-obsidian border border-borderc text-sm text-white focus:border-cyan-500" />
          </div>
          <div class="p-3.5 rounded-xl bg-obsidian border border-borderc flex flex-wrap items-center justify-between gap-3">
            <div>
              <label for="ob-cycle-weeks" class="block text-xs font-semibold text-white">Default Production Cycle Length</label>
              <p class="text-[11px] text-slate-400">Used to track Week X of N progress bars and target stages (default 9 weeks).</p>
            </div>
            <div class="flex items-center gap-2">
              <input id="ob-cycle-weeks" type="number" min="4" max="16" step="1" value="${_draft.defaultCycleWeeks}" class="w-20 px-3 py-2 rounded-lg bg-panel border border-borderc text-sm font-mono font-bold text-cyan-300 text-center" />
              <span class="text-xs font-mono text-slate-400">weeks</span>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (_step === 2) {
    bodyHtml = `
      <div class="space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-white">Configure Grow Rooms &amp; Zones</h3>
            <p class="text-xs text-slate-400 mt-0.5">Start with a preset or customize your facility's rooms, types, and colors.</p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-ob-preset="standard4" class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-surface hover:bg-slate-800 text-cyan-300 border border-borderc">4-Room Preset</button>
            <button type="button" data-ob-preset="starter2" class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-surface hover:bg-slate-800 text-emerald-300 border border-borderc">2-Room Starter</button>
            <button type="button" data-ob-preset="empty" class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-obsidian hover:bg-surface text-slate-400 border border-borderc">Clear</button>
          </div>
        </div>

        <div id="ob-rooms-list" class="space-y-2 max-h-64 overflow-y-auto pr-1">
          ${_draft.rooms.map((r, idx) => `
            <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl bg-obsidian border border-borderc" data-ob-room-idx="${idx}">
              <input type="color" data-ob-rcolor="${idx}" value="${r.color || ROOM_COLOR_PALETTE[idx % ROOM_COLOR_PALETTE.length]}" class="w-8 h-8 rounded cursor-pointer bg-transparent border-0 p-0 shrink-0" title="Room accent color" />
              <input type="text" data-ob-rname="${idx}" value="${escHtml(r.name)}" placeholder="Room name" class="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-white font-semibold" />
              <select data-ob-rtype="${idx}" class="px-2.5 py-1.5 rounded-lg bg-panel border border-borderc text-xs text-slate-200">
                ${ROOM_TYPES.map(t => `<option value="${t.value}" ${r.type === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
              </select>
              <button type="button" data-ob-rdel="${idx}" class="px-2 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/15 border border-transparent hover:border-rose-500/30" title="Remove room">✕</button>
            </div>
          `).join('') || `<div class="p-6 text-center text-xs text-slate-400 border border-dashed border-borderc rounded-xl">No rooms yet. Click "+ Add Room" or pick a preset above.</div>`}
        </div>

        <button type="button" id="ob-add-room-btn" class="w-full py-2 rounded-lg text-xs font-semibold bg-surface hover:bg-slate-800 text-cyan-300 border border-dashed border-cyan-500/40">+ Add Grow Room / Zone</button>
      </div>
    `;
  } else if (_step === 3) {
    const isSheets = _draft.syncMode === 'sheets';
    bodyHtml = `
      <div class="space-y-4">
        <div>
          <h3 class="text-base font-bold text-white">Choose Storage &amp; Sync Mode</h3>
          <p class="text-xs text-slate-400 mt-0.5">Run 100% offline with local backups, or connect your own Google Sheet for multi-device sync.</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button type="button" data-ob-mode="local" class="text-left p-4 rounded-xl border transition ${!isSheets ? 'border-emerald-400 bg-emerald-500/10' : 'border-borderc bg-obsidian hover:border-slate-500'}">
            <div class="flex items-center justify-between mb-1">
              <span class="text-sm font-bold text-white">100% Local Offline</span>
              <span class="w-3 h-3 rounded-full border ${!isSheets ? 'bg-emerald-400 border-emerald-300' : 'border-slate-500'}"></span>
            </div>
            <p class="text-[11px] text-slate-400 leading-relaxed">Zero cloud setup. Data stays on this device with one-tap CSV &amp; JSON export/import backup.</p>
          </button>

          <button type="button" data-ob-mode="sheets" class="text-left p-4 rounded-xl border transition ${isSheets ? 'border-cyan-400 bg-cyan-500/10' : 'border-borderc bg-obsidian hover:border-slate-500'}">
            <div class="flex items-center justify-between mb-1">
              <span class="text-sm font-bold text-white">Bring-Your-Own Sheet</span>
              <span class="w-3 h-3 rounded-full border ${isSheets ? 'bg-cyan-400 border-cyan-300' : 'border-slate-500'}"></span>
            </div>
            <p class="text-[11px] text-slate-400 leading-relaxed">Connect your own Google Sheet via Apps Script Web App URL for CORS-safe two-way sync across devices.</p>
          </button>
        </div>

        ${isSheets ? `
          <div class="p-3.5 rounded-xl bg-obsidian border border-borderc space-y-3">
            <div>
              <label for="ob-webhook-url" class="block text-[11px] font-mono uppercase text-slate-400 mb-1">Google Apps Script Web App URL</label>
              <div class="flex flex-col sm:flex-row gap-2">
                <input id="ob-webhook-url" type="url" value="${escHtml(_draft.webhookUrl)}" placeholder="https://script.google.com/macros/s/.../exec" class="flex-1 px-3 py-2 rounded-lg bg-panel border border-borderc text-xs font-mono text-white" />
                <button type="button" id="ob-test-url-btn" class="px-3 py-2 rounded-lg text-xs font-semibold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 shrink-0">Test Connection</button>
              </div>
            </div>
            ${_draft.testStatus ? `
              <div class="px-3 py-2 rounded-lg text-[11px] font-mono border ${_draft.testStatus.ok ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-rose-500/10 border-rose-500/40 text-rose-300'}">${escHtml(_draft.testStatus.message)}</div>
            ` : ''}
            <div class="flex items-center justify-between pt-1">
              <span class="text-[11px] text-slate-400">Need the blank backend script?</span>
              <div class="flex gap-2">
                <button type="button" id="ob-toggle-script-btn" class="text-[11px] font-mono text-cyan-400 hover:underline">${_draft.showScript ? 'Hide' : 'View'} Code.gs</button>
                <button type="button" id="ob-copy-script-btn" class="text-[11px] font-mono text-emerald-400 hover:underline">Copy Code.gs</button>
              </div>
            </div>
            ${_draft.showScript ? `<pre class="text-[10px] font-mono max-h-40 overflow-auto p-2 rounded-lg bg-panel border border-borderc">${escHtml(APPS_SCRIPT_TEMPLATE)}</pre>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  } else {
    const ranges = getStageWeekRanges(_draft.defaultCycleWeeks);
    bodyHtml = `
      <div class="space-y-4">
        <div>
          <h3 class="text-base font-bold text-white">Ready to Launch ${escHtml(_draft.facilityName || 'Your Facility')}</h3>
          <p class="text-xs text-slate-400 mt-0.5">Review your configuration and default environmental target bands. You can adjust any setting later.</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div class="p-3 rounded-xl bg-obsidian border border-borderc">
            <div class="text-[10px] font-mono uppercase text-slate-500">Grow Rooms</div>
            <div class="text-lg font-mono font-bold text-white mt-0.5">${_draft.rooms.length}</div>
            <div class="text-[11px] text-slate-400 truncate">${escHtml(_draft.rooms.map(r => r.name).join(', '))}</div>
          </div>
          <div class="p-3 rounded-xl bg-obsidian border border-borderc">
            <div class="text-[10px] font-mono uppercase text-slate-500">Cycle Length</div>
            <div class="text-lg font-mono font-bold text-cyan-400 mt-0.5">${_draft.defaultCycleWeeks} Weeks</div>
            <div class="text-[11px] text-slate-400">W${ranges.early[0]}–${ranges.early[1]} / W${ranges.mid[0]}–${ranges.mid[1]} / W${ranges.late[0]}–${ranges.late[1]}</div>
          </div>
          <div class="p-3 rounded-xl bg-obsidian border border-borderc">
            <div class="text-[10px] font-mono uppercase text-slate-500">Data Mode</div>
            <div class="text-lg font-mono font-bold ${_draft.syncMode === 'sheets' ? 'text-cyan-400' : 'text-emerald-400'} mt-0.5">${_draft.syncMode === 'sheets' ? 'BYO Sheet' : 'Local Only'}</div>
            <div class="text-[11px] text-slate-400">${_draft.syncMode === 'sheets' && _draft.webhookUrl ? 'URL configured' : 'CSV / JSON backups'}</div>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
          ${['veg', 'early', 'mid', 'late'].map(k => {
            const t = DEFAULT_TARGETS[k];
            const wk = k === 'veg' ? 'Continuous' : `W${ranges[k][0]}–${ranges[k][1]}`;
            return `<div class="p-2.5 rounded-lg bg-obsidian/90 border border-borderc">
              <div class="text-slate-200 font-sans font-semibold text-xs truncate">${t.label.split(' ')[0]}</div>
              <div class="text-cyan-400 text-[10px] mb-1">${wk}</div>
              <div class="text-slate-400">${t.temp[0]}–${t.temp[1]}°F</div>
              <div class="text-slate-400">${t.rh[0]}–${t.rh[1]}% RH</div>
              <div class="text-emerald-400">${t.vpd[0].toFixed(2)}–${t.vpd[1].toFixed(2)} kPa</div>
            </div>`;
          }).join('')}
        </div>
      </div>
    `;
  }

  card.innerHTML = `
    <div class="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-borderc">
      <div class="flex items-center gap-2.5">
        <div class="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-500/25 to-cyan-500/25 border border-emerald-500/40 flex items-center justify-center text-emerald-300 font-bold text-sm">GM</div>
        <div>
          <div class="text-sm font-bold text-white">GrowMetrics Facility Setup</div>
          <div class="text-[10px] font-mono text-slate-400">Step ${_step} of 4 &middot; Blank Multi-User Workspace</div>
        </div>
      </div>
      ${_draft.allowCancel ? `<button type="button" id="ob-close-btn" class="px-2.5 py-1 rounded-lg text-xs text-slate-400 hover:text-white bg-obsidian border border-borderc">Close</button>` : ''}
    </div>
    ${stepperHtml}
    ${bodyHtml}
    <div class="flex items-center justify-between gap-2 pt-5 mt-5 border-t border-borderc">
      <button type="button" id="ob-back-btn" class="px-4 py-2 rounded-lg text-xs font-semibold bg-surface text-slate-300 border border-borderc ${_step === 1 ? 'invisible' : ''}">Back</button>
      <div class="flex items-center gap-2">
        ${_step < 4
          ? `<button type="button" id="ob-next-btn" class="px-5 py-2 rounded-lg text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition">Continue →</button>`
          : `<button type="button" id="ob-launch-btn" class="px-5 py-2 rounded-lg text-xs font-bold bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 transition shadow-lg shadow-emerald-500/20">Launch GrowMetrics</button>`
        }
      </div>
    </div>
  `;

  // Bind step-specific handlers
  const closeBtn = document.getElementById('ob-close-btn');
  if (closeBtn) closeBtn.addEventListener('click', closeOnboardingWizard);

  if (_step === 1) {
    document.getElementById('ob-facility-name').addEventListener('input', e => { _draft.facilityName = e.target.value; });
    document.getElementById('ob-operator-name').addEventListener('input', e => { _draft.operatorName = e.target.value; });
    document.getElementById('ob-cycle-weeks').addEventListener('input', e => {
      const n = Math.max(4, Math.min(16, Math.round(Number(e.target.value) || 9)));
      _draft.defaultCycleWeeks = n;
    });
  }

  if (_step === 2) {
    card.querySelectorAll('[data-ob-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-ob-preset');
        _draft.rooms = ROOM_PRESETS[key].rooms.map(r => Object.assign({}, r, { id: generateId('rm') }));
        renderOnboarding(state);
      });
    });
    card.querySelectorAll('[data-ob-rname]').forEach(inp => {
      inp.addEventListener('input', () => {
        const i = Number(inp.getAttribute('data-ob-rname'));
        if (_draft.rooms[i]) _draft.rooms[i].name = inp.value;
      });
    });
    card.querySelectorAll('[data-ob-rtype]').forEach(sel => {
      sel.addEventListener('change', () => {
        const i = Number(sel.getAttribute('data-ob-rtype'));
        if (_draft.rooms[i]) _draft.rooms[i].type = sel.value;
      });
    });
    card.querySelectorAll('[data-ob-rcolor]').forEach(inp => {
      inp.addEventListener('input', () => {
        const i = Number(inp.getAttribute('data-ob-rcolor'));
        if (_draft.rooms[i]) _draft.rooms[i].color = inp.value;
      });
    });
    card.querySelectorAll('[data-ob-rdel]').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-ob-rdel'));
        _draft.rooms.splice(i, 1);
        renderOnboarding(state);
      });
    });
    const addBtn = document.getElementById('ob-add-room-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        const idx = _draft.rooms.length;
        _draft.rooms.push({
          id: generateId('rm'),
          name: `Room ${idx + 1}`,
          type: 'production',
          color: ROOM_COLOR_PALETTE[idx % ROOM_COLOR_PALETTE.length],
          cycleWeeks: null,
          active: true,
          sortOrder: idx
        });
        renderOnboarding(state);
      });
    }
  }

  if (_step === 3) {
    card.querySelectorAll('[data-ob-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        _draft.syncMode = btn.getAttribute('data-ob-mode');
        renderOnboarding(state);
      });
    });
    const urlInp = document.getElementById('ob-webhook-url');
    if (urlInp) urlInp.addEventListener('input', () => { _draft.webhookUrl = urlInp.value.trim(); });
    const testBtn = document.getElementById('ob-test-url-btn');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        _draft.testStatus = { ok: true, message: 'Testing read-only GET connection...' };
        renderOnboarding(state);
        const res = await testSheetConnection(_draft.webhookUrl);
        _draft.testStatus = res;
        renderOnboarding(state);
      });
    }
    const togBtn = document.getElementById('ob-toggle-script-btn');
    if (togBtn) {
      togBtn.addEventListener('click', () => {
        _draft.showScript = !_draft.showScript;
        renderOnboarding(state);
      });
    }
    const copyBtn = document.getElementById('ob-copy-script-btn');
    if (copyBtn) copyBtn.addEventListener('click', copyScriptText);
  }

  // Navigation buttons
  document.getElementById('ob-back-btn').addEventListener('click', () => {
    if (_step > 1) { _step--; renderOnboarding(state); }
  });

  const nextBtn = document.getElementById('ob-next-btn');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (_step === 1) {
        const name = _draft.facilityName.trim();
        if (!name) {
          showToast('Enter a facility name to continue', 'warn');
          document.getElementById('ob-facility-name').focus();
          return;
        }
        _draft.facilityName = name;
        const wk = Number(document.getElementById('ob-cycle-weeks').value);
        _draft.defaultCycleWeeks = (Number.isFinite(wk) && wk >= 4 && wk <= 16) ? Math.round(wk) : 9;
      }
      if (_step === 2) {
        const cleaned = _draft.rooms
          .map((r, idx) => Object.assign({}, r, { name: String(r.name || '').trim(), sortOrder: idx }))
          .filter(r => r.name);
        if (!cleaned.length) {
          showToast('Add at least one grow room to continue', 'warn');
          return;
        }
        // Dedupe room names case-insensitively
        const seen = new Set();
        const deduped = [];
        for (const r of cleaned) {
          const k = r.name.toLowerCase();
          if (seen.has(k)) {
            showToast(`Duplicate room name "${r.name}" — please make room names unique`, 'warn');
            return;
          }
          seen.add(k);
          deduped.push(r);
        }
        _draft.rooms = deduped;
      }
      if (_step === 3 && _draft.syncMode === 'sheets' && _draft.webhookUrl && !isValidAppsScriptUrl(_draft.webhookUrl)) {
        showToast('URL should look like https://script.google.com/macros/s/.../exec', 'warn');
      }
      _step++;
      renderOnboarding(state);
    });
  }

  const launchBtn = document.getElementById('ob-launch-btn');
  if (launchBtn) {
    launchBtn.addEventListener('click', () => {
      state.facility.facilityName = _draft.facilityName.trim();
      state.facility.operatorName = _draft.operatorName.trim();
      state.facility.defaultCycleWeeks = _draft.defaultCycleWeeks;
      state.facility.rooms = _draft.rooms.map((r, idx) => Object.assign({}, r, { active: true, sortOrder: idx }));
      state.facility.onboardingCompleted = true;

      state.sync.mode = _draft.syncMode === 'sheets' && _draft.webhookUrl ? 'sheets' : 'local';
      state.sync.webhookUrl = _draft.syncMode === 'sheets' ? _draft.webhookUrl.trim() : '';

      updateWeekLabelsInTargets(state, state.facility.defaultCycleWeeks);

      state.selectedRooms = new Set(state.facility.rooms.map(r => r.name));
      if (!state.loggerRoom && state.facility.rooms.length) {
        const firstProd = state.facility.rooms.find(r => r.type === 'production') || state.facility.rooms[0];
        state.loggerRoom = firstProd.name;
      }

      saveFacility(state);
      saveSync(state);
      saveTargets(state);

      closeOnboardingWizard();
      showToast(`${state.facility.facilityName} is ready!`);
      if (_onComplete) _onComplete();
    });
  }
}
