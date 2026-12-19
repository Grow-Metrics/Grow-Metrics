/**
 * GrowMetrics — App Bootstrap, Navigation & Event Orchestration
 */

import { createBlankState, getActiveRooms, APPS_SCRIPT_TEMPLATE } from './state.js';
import {
  loadPersistedState,
  saveChanges,
  saveSync,
  exportEnvCsv,
  exportPlantCsv,
  exportJsonBackup,
  importJsonBackup,
  importCsvData
} from './storage.js';
import { calcVPD, normalizeRoomName, detectAllCycles, getTodayDateStr, getCurrentTimeStr } from './calc.js';
import { pullLiveSheetData, syncToGoogleSheet, isValidAppsScriptUrl } from './sync.js';
import { openOnboardingWizard } from './onboarding.js';
import { renderOverview, renderMainChart } from './views/overview.js';
import { renderLogger, renderLogTable, updateLiveVpdPreview, updateSyncCardUI, saveEnvFormEntry } from './views/logger.js';
import { renderCyclesView, renderCycleComparison } from './views/cycles.js';
import { renderChanges } from './views/changes.js';
import { renderSettings, bindSettingsEvents } from './views/settings.js';
import { bindConfirmModal } from './ui/modal.js';
import { showToast } from './ui/toast.js';

const state = createBlankState();

function updateHeaderBrand() {
  const titleEl = document.getElementById('header-brand-title');
  const pillEl = document.getElementById('header-mode-pill');
  const subEl = document.getElementById('header-subtitle');
  if (titleEl) {
    titleEl.textContent = state.facility.facilityName
      ? state.facility.facilityName.toUpperCase()
      : 'GROWMETRICS';
  }
  if (pillEl) {
    const isSheets = state.sync.mode === 'sheets' && Boolean(state.sync.webhookUrl);
    pillEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${isSheets ? 'bg-cyan-400 animate-pulse' : 'bg-emerald-400'}"></span>${isSheets ? 'BYO SHEET SYNC' : 'LOCAL FIRST'}`;
  }
  if (subEl) {
    const activeRooms = getActiveRooms(state);
    const allDates = state.env.map(e => e.date).concat(state.plant.map(p => p.date)).filter(Boolean).sort();
    const latestDate = allDates.length ? allDates[allDates.length - 1] : 'No logs yet';
    subEl.textContent = `${activeRooms.length} Zones · ${state.env.length} Env · ${state.plant.length} Cultivar Logs · Latest: ${latestDate}`;
  }
}

function getLoggerCallbacks() {
  return {
    onDataMutated: () => refreshAll()
  };
}

function switchView(viewName) {
  state.view = viewName;
  document.querySelectorAll('.view-section').forEach(s => s.classList.add('hidden'));
  const target = document.getElementById('view-' + viewName);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(b => {
    const act = b.getAttribute('data-view') === viewName;
    b.classList.toggle('nav-pill-active', act);
  });

  if (viewName === 'overview') {
    renderOverview(state, {
      onSwitchView: switchView,
      onGoToLoggerRoom: roomName => {
        state.loggerRoom = roomName;
        switchView('logger');
      }
    });
  } else if (viewName === 'logger') {
    renderLogger(state, getLoggerCallbacks());
  } else if (viewName === 'cycles') {
    renderCyclesView(state);
  } else if (viewName === 'changes') {
    renderChanges(state);
  } else if (viewName === 'settings') {
    renderSettings(state, getLoggerCallbacks());
  }
}

function refreshAll() {
  detectAllCycles(state);
  updateHeaderBrand();
  updateSyncCardUI(state);
  switchView(state.view);
}

async function handlePull(manual = false) {
  const icon = document.getElementById('header-pull-icon');
  if (icon) icon.classList.add('gm-spin');
  const res = await pullLiveSheetData(state, info => {
    if (info.message) updateSyncCardUI(state, info.message, info.feedbackType);
  }, manual);
  if (icon) icon.classList.remove('gm-spin');
  if (res.ok) {
    refreshAll();
    if (manual) showToast(res.message);
  } else if (manual && res.message) {
    showToast(res.message, 'error');
  }
}

async function handleSync() {
  const res = await syncToGoogleSheet(state, info => {
    updateSyncCardUI(state, info.message, info.feedbackType);
  });
  if (res.ok) {
    refreshAll();
    showToast(res.message);
  } else if (res.message) {
    updateSyncCardUI(state, res.message, 'error');
    showToast(res.message, 'error');
  }
}

function init() {
  // Hide JS-paused fallback banner immediately
  const jsBanner = document.getElementById('js-disabled-banner');
  if (jsBanner) jsBanner.style.display = 'none';

  loadPersistedState(state);
  state.loggerDate = getTodayDateStr();
  state.loggerTime = getCurrentTimeStr();
  detectAllCycles(state);

  const activeRooms = getActiveRooms(state);
  if (activeRooms.length) {
    state.selectedRooms = new Set(activeRooms.map(r => r.name));
    const firstProd = activeRooms.find(r => r.type === 'production') || activeRooms[0];
    state.loggerRoom = firstProd.name;
  }

  bindConfirmModal();
  bindSettingsEvents(state, getLoggerCallbacks());

  // Navigation
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.addEventListener('click', () => switchView(b.getAttribute('data-view')));
  });
  document.getElementById('quick-log-btn')?.addEventListener('click', () => switchView('logger'));
  document.getElementById('alerts-edit-targets-btn')?.addEventListener('click', () => switchView('settings'));

  // Header sync / pull
  document.getElementById('header-pull-btn')?.addEventListener('click', () => handlePull(true));
  document.getElementById('header-sync-btn')?.addEventListener('click', handleSync);
  document.getElementById('logger-sync-btn')?.addEventListener('click', handleSync);
  document.getElementById('settings-sync-now-btn')?.addEventListener('click', handleSync);

  // Logger inline webhook controls
  document.getElementById('save-webhook-btn')?.addEventListener('click', () => {
    const url = document.getElementById('sync-webhook-url').value.trim();
    if (url && !isValidAppsScriptUrl(url)) {
      showToast('URL should start with https://script.google.com/macros/s/...', 'warn');
    }
    state.sync.webhookUrl = url;
    state.sync.mode = url ? 'sheets' : 'local';
    saveSync(state);
    refreshAll();
    updateSyncCardUI(state, url ? 'Web App URL saved locally.' : 'Switched to 100% Local Offline mode.', 'info');
    showToast(url ? 'BYO Google Sheet URL saved' : 'Local-only mode active');
  });
  document.getElementById('toggle-script-btn')?.addEventListener('click', () => {
    document.getElementById('apps-script-drawer')?.classList.toggle('hidden');
  });
  document.getElementById('copy-script-btn')?.addEventListener('click', () => {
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

  // Overview chart controls
  document.querySelectorAll('.metric-btn').forEach(b => {
    b.addEventListener('click', () => {
      state.activeMetric = b.getAttribute('data-metric');
      renderMainChart(state);
    });
  });
  document.querySelectorAll('.range-btn').forEach(b => {
    b.addEventListener('click', () => {
      state.dateRange = b.getAttribute('data-range');
      renderMainChart(state);
    });
  });
  document.getElementById('band-stage-select')?.addEventListener('change', e => {
    state.bandStage = e.target.value;
    renderMainChart(state);
  });

  // Logger date/time & live VPD
  document.getElementById('log-date')?.addEventListener('change', e => {
    state.loggerDate = e.target.value || getTodayDateStr();
    renderLogger(state, getLoggerCallbacks());
  });
  document.getElementById('log-time')?.addEventListener('change', e => {
    state.loggerTime = e.target.value || getCurrentTimeStr();
  });
  document.getElementById('log-now-btn')?.addEventListener('click', () => {
    state.loggerDate = getTodayDateStr();
    state.loggerTime = getCurrentTimeStr();
    renderLogger(state, getLoggerCallbacks());
  });
  ['log-temp', 'log-rh', 'log-env-leaf'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => updateLiveVpdPreview(state));
  });
  document.getElementById('log-use-leaf-vpd')?.addEventListener('change', () => updateLiveVpdPreview(state));
  document.getElementById('env-log-form')?.addEventListener('submit', e => {
    e.preventDefault();
    saveEnvFormEntry(state, () => refreshAll());
  });

  // Log history table controls
  document.querySelectorAll('.logtab-btn').forEach(b => {
    b.addEventListener('click', () => {
      state.logTab = b.getAttribute('data-logtab');
      renderLogTable(state, getLoggerCallbacks());
    });
  });
  document.getElementById('log-filter-room')?.addEventListener('change', () => renderLogTable(state, getLoggerCallbacks()));
  document.getElementById('log-search')?.addEventListener('input', () => renderLogTable(state, getLoggerCallbacks()));

  // CSV / JSON export & import
  document.getElementById('export-env-csv-btn')?.addEventListener('click', () => {
    exportEnvCsv(state);
    showToast('Exported Environment CSV');
  });
  document.getElementById('export-plant-csv-btn')?.addEventListener('click', () => {
    exportPlantCsv(state);
    showToast('Exported Cultivar / Plant Data CSV');
  });
  document.getElementById('import-csv-input')?.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const res = importCsvData(state, ev.target.result, calcVPD, raw => normalizeRoomName(raw, getActiveRooms(state)));
      refreshAll();
      showToast(`Imported ${res.added} ${res.type === 'plant' ? 'Cultivar / Plant' : 'Environment'} rows`);
    };
    reader.readAsText(file);
    e.target.value = '';
  });
  document.getElementById('export-json-btn')?.addEventListener('click', () => {
    exportJsonBackup(state);
    showToast('Downloaded JSON backup');
  });
  document.getElementById('import-json-input')?.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const res = importJsonBackup(state, ev.target.result);
        refreshAll();
        showToast(`Restored backup (${res.envCount} Env · ${res.plantCount} Cultivar rows)`);
      } catch (err) {
        showToast('Invalid JSON backup file', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Cycles view controls
  document.getElementById('cycle-filter-room')?.addEventListener('change', () => renderCyclesView(state));
  document.getElementById('cycle-search-cultivar')?.addEventListener('input', () => renderCyclesView(state));
  document.querySelectorAll('.cmpmode-btn').forEach(b => {
    b.addEventListener('click', () => {
      state.compareMode = b.getAttribute('data-cmpmode');
      renderCycleComparison(state);
    });
  });
  document.getElementById('clear-compare-btn')?.addEventListener('click', () => {
    state.compareCycleIds = [];
    renderCyclesView(state);
  });

  // Changes & Ideas controls
  document.getElementById('change-log-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const editId = document.getElementById('chg-edit-id').value;
    const rec = {
      id: editId || ('chg-' + Date.now()),
      room: document.getElementById('chg-room').value,
      category: document.getElementById('chg-category').value,
      status: document.getElementById('chg-status').value,
      title: document.getElementById('chg-title').value.trim(),
      details: document.getElementById('chg-details').value.trim(),
      timestamp: new Date().toISOString()
    };
    if (!rec.title) return;
    if (editId) {
      const idx = state.changes.findIndex(x => x.id === editId);
      if (idx >= 0) { rec.timestamp = state.changes[idx].timestamp; state.changes[idx] = rec; }
    } else {
      state.changes.unshift(rec);
    }
    saveChanges(state);
    document.getElementById('change-log-form').reset();
    document.getElementById('chg-edit-id').value = '';
    document.getElementById('chg-submit-btn').textContent = 'Save Entry';
    document.getElementById('chg-cancel-btn').classList.add('hidden');
    renderChanges(state);
    showToast(editId ? 'Change entry updated' : 'Change entry saved');
  });
  document.getElementById('chg-cancel-btn')?.addEventListener('click', () => {
    document.getElementById('change-log-form').reset();
    document.getElementById('chg-edit-id').value = '';
    document.getElementById('chg-submit-btn').textContent = 'Save Entry';
    document.getElementById('chg-cancel-btn').classList.add('hidden');
  });
  document.querySelectorAll('.tpl-btn').forEach(b => {
    b.addEventListener('click', () => {
      const tpl = b.getAttribute('data-tpl');
      const firstRoom = getActiveRooms(state)[0]?.name || 'All Rooms';
      document.getElementById('chg-room').value = firstRoom;
      if (tpl === 'hvac') {
        document.getElementById('chg-category').value = 'Environment';
        document.getElementById('chg-status').value = 'Active';
        document.getElementById('chg-title').value = 'Adjust daytime cooling setpoint for VPD target';
        document.getElementById('chg-details').value = 'Verify dehumidifier staging and canopy airflow after setpoint change.';
      } else if (tpl === 'fert') {
        document.getElementById('chg-category').value = 'Fertigation';
        document.getElementById('chg-status').value = 'Testing';
        document.getElementById('chg-title').value = 'Tune substrate EC target & overnight dryback';
        document.getElementById('chg-details').value = 'Monitor runoff EC, rootzone WC%, and leaf surface temp response over 3 days.';
      } else {
        document.getElementById('chg-category').value = 'IPM';
        document.getElementById('chg-status').value = 'Completed';
        document.getElementById('chg-title').value = 'Preventative IPM scouting & canopy airflow check';
        document.getElementById('chg-details').value = 'Completed sticky card inspection and verified sub-canopy circulation.';
      }
    });
  });
  ['chg-filter-room', 'chg-filter-cat', 'chg-filter-status'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => renderChanges(state));
  });
  document.getElementById('chg-search')?.addEventListener('input', () => renderChanges(state));

  // Initial render
  updateHeaderBrand();
  updateSyncCardUI(state);
  switchView('overview');

  // Launch first-run onboarding wizard if not configured yet
  if (!state.facility.onboardingCompleted) {
    openOnboardingWizard(state, () => {
      refreshAll();
      if (state.sync.mode === 'sheets' && state.sync.webhookUrl) {
        handlePull(false);
      }
    }, false);
  } else if (state.sync.mode === 'sheets' && state.sync.webhookUrl) {
    handlePull(false);
  }
}

window.addEventListener('DOMContentLoaded', init);

if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
