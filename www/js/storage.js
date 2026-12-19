/**
 * GrowMetrics — Safe localStorage Persistence, Hygiene Helpers & CSV/JSON Backup
 * Every localStorage call is wrapped in try/catch.
 */

import { DEFAULT_TARGETS, createDefaultFacility, createDefaultSync, generateId } from './state.js';

export const STORAGE_KEYS = {
  facility:    'cea_telemetry_facility_v1',
  env:         'cea_telemetry_env_v1',
  plant:       'cea_telemetry_plant_v1',
  plantDrafts: 'cea_telemetry_plant_drafts_v1',
  targets:     'cea_telemetry_targets_v1',
  changes:     'cea_telemetry_changes_v1',
  sync:        'cea_telemetry_sync_v1'
};

export function lsGet(key, fallback = null) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function lsSet(key, val) {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}

export function lsRemove(key) {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function clearAllAppStorage() {
  Object.values(STORAGE_KEYS).forEach(lsRemove);
}

export function loadPersistedState(state) {
  const facility = lsGet(STORAGE_KEYS.facility);
  if (facility && typeof facility === 'object') {
    state.facility = Object.assign(createDefaultFacility(), facility);
    if (!Array.isArray(state.facility.rooms)) state.facility.rooms = [];
  }
  const env = lsGet(STORAGE_KEYS.env);
  if (Array.isArray(env)) state.env = env;

  const plant = lsGet(STORAGE_KEYS.plant);
  if (Array.isArray(plant)) state.plant = plant;

  const drafts = lsGet(STORAGE_KEYS.plantDrafts);
  if (drafts && typeof drafts === 'object') state.plantDrafts = drafts;

  const targets = lsGet(STORAGE_KEYS.targets);
  if (targets && typeof targets === 'object') {
    state.targets = Object.assign(JSON.parse(JSON.stringify(DEFAULT_TARGETS)), targets);
  }

  const changes = lsGet(STORAGE_KEYS.changes);
  if (Array.isArray(changes)) state.changes = changes;

  const sync = lsGet(STORAGE_KEYS.sync);
  if (sync && typeof sync === 'object') {
    const defSync = createDefaultSync();
    state.sync = Object.assign(defSync, sync);
    if (!Array.isArray(state.sync.syncedIds)) state.sync.syncedIds = [];
    if (!state.sync.pendingDeletes || typeof state.sync.pendingDeletes !== 'object') {
      state.sync.pendingDeletes = { env: [], plant: [] };
    }
    if (!Array.isArray(state.sync.pendingDeletes.env)) state.sync.pendingDeletes.env = [];
    if (!Array.isArray(state.sync.pendingDeletes.plant)) state.sync.pendingDeletes.plant = [];
  }
}

export function saveFacility(state) { return lsSet(STORAGE_KEYS.facility, state.facility); }
export function saveEnv(state) { return lsSet(STORAGE_KEYS.env, state.env); }
export function savePlant(state) { return lsSet(STORAGE_KEYS.plant, state.plant); }
export function savePlantDrafts(state) { return lsSet(STORAGE_KEYS.plantDrafts, state.plantDrafts); }
export function saveTargets(state) { return lsSet(STORAGE_KEYS.targets, state.targets); }
export function saveChanges(state) { return lsSet(STORAGE_KEYS.changes, state.changes); }
export function saveSync(state) { return lsSet(STORAGE_KEYS.sync, state.sync); }

export function cleanNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const cleaned = String(v).replace(/[,% ]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function normalizePct(v) {
  const n = cleanNum(v);
  if (n === null) return null;
  if (n > 0 && n <= 1) return Math.round(n * 10000) / 100;
  return n;
}

export function cleanText(v) {
  const s = String(v == null ? '' : v).trim();
  return s === '],[' ? '' : s;
}

export function downloadTextFile(filename, content, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ',') { out.push(cur); cur = ''; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function slugifyFilename(name) {
  const s = String(name || 'growmetrics').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return s || 'growmetrics';
}

export function exportEnvCsv(state) {
  const rows = ['Date,Time,Room,Room Temp (°F),Relative Humidity (%),VPD (kPa),Notes,Record ID'];
  state.env.forEach(e => {
    rows.push([e.date, e.time, e.room, e.temp, e.rh, e.vpd, e.notes || '', e.id].map(csvEscape).join(','));
  });
  downloadTextFile(`${slugifyFilename(state.facility.facilityName)}_environment.csv`, rows.join('\n'));
}

export function exportPlantCsv(state) {
  const rows = ['Date,Room,Cultivar / Variety,Average EC,Average WC (%),Leaf Temp (°F),Plant Height (in),Nutrient Program,Sample Count,Notes,Record ID'];
  state.plant.forEach(p => {
    rows.push([p.date, p.room, p.strain, p.ec, p.wc, p.lst, p.height, p.nutrient || '', p.sampleCount || 1, p.notes || '', p.id].map(csvEscape).join(','));
  });
  downloadTextFile(`${slugifyFilename(state.facility.facilityName)}_plant_data.csv`, rows.join('\n'));
}

export function exportJsonBackup(state) {
  const payload = {
    app: 'GrowMetrics',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    facility: state.facility,
    env: state.env,
    plant: state.plant,
    plantDrafts: state.plantDrafts,
    targets: state.targets,
    changes: state.changes,
    sync: {
      mode: state.sync.mode,
      webhookUrl: state.sync.webhookUrl,
      lastSyncedAt: state.sync.lastSyncedAt,
      syncedIds: state.sync.syncedIds,
      pendingDeletes: state.sync.pendingDeletes
    }
  };
  downloadTextFile(`${slugifyFilename(state.facility.facilityName)}_backup.json`, JSON.stringify(payload, null, 2), 'application/json');
}

export function importJsonBackup(state, jsonText) {
  const obj = JSON.parse(jsonText);
  if (!obj || typeof obj !== 'object') throw new Error('Invalid JSON backup file');

  if (obj.facility && typeof obj.facility === 'object') {
    state.facility = Object.assign(createDefaultFacility(), obj.facility);
    saveFacility(state);
  }
  if (Array.isArray(obj.env)) {
    state.env = obj.env;
    saveEnv(state);
  }
  if (Array.isArray(obj.plant)) {
    state.plant = obj.plant;
    savePlant(state);
  }
  if (obj.plantDrafts && typeof obj.plantDrafts === 'object') {
    state.plantDrafts = obj.plantDrafts;
    savePlantDrafts(state);
  }
  if (obj.targets && typeof obj.targets === 'object') {
    state.targets = Object.assign(JSON.parse(JSON.stringify(DEFAULT_TARGETS)), obj.targets);
    saveTargets(state);
  }
  if (Array.isArray(obj.changes)) {
    state.changes = obj.changes;
    saveChanges(state);
  }
  if (obj.sync && typeof obj.sync === 'object') {
    state.sync = Object.assign(createDefaultSync(), obj.sync);
    saveSync(state);
  }
  return {
    envCount: Array.isArray(obj.env) ? obj.env.length : 0,
    plantCount: Array.isArray(obj.plant) ? obj.plant.length : 0,
    changesCount: Array.isArray(obj.changes) ? obj.changes.length : 0
  };
}

export function importCsvData(state, csvText, calcVpdFn, normalizeRoomFn) {
  const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { type: 'none', added: 0 };

  const headers = parseCsvLine(lines[0]).map(h => h.trim().toLowerCase());
  const isPlant = headers.some(h =>
    h.includes('cultivar') || h.includes('variety') || h.includes('strain') || h.includes('ec') || h.includes('leaf')
  );

  const colIdx = (matchers, fallback) => {
    const idx = headers.findIndex(h => matchers.some(m => h.includes(m)));
    return idx >= 0 ? idx : fallback;
  };

  let added = 0;
  const nowIso = new Date().toISOString();

  if (isPlant) {
    const iDate = colIdx(['date'], 0);
    const iRoom = colIdx(['room', 'zone'], 1);
    const iCult = colIdx(['cultivar', 'variety', 'strain'], 2);
    const iEc = colIdx(['ec'], 3);
    const iWc = colIdx(['wc', 'water content'], 4);
    const iLst = colIdx(['leaf', 'lst'], 5);
    const iHt = colIdx(['height'], 6);
    const iNut = colIdx(['nutrient', 'program'], 7);
    const iCnt = colIdx(['sample'], -1);
    const iNotes = colIdx(['note'], 8);
    const iId = colIdx(['record id', 'id'], -1);

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const date = String(cols[iDate] || '').trim().slice(0, 10);
      const room = normalizeRoomFn(cols[iRoom]);
      const strain = cleanText(cols[iCult]);
      if (!date || !room || !strain) continue;
      const ec = cleanNum(cols[iEc]);
      const wc = normalizePct(cols[iWc]);
      const lst = cleanNum(cols[iLst]);
      const height = cleanNum(cols[iHt]);
      const sampleCount = iCnt >= 0 ? (cleanNum(cols[iCnt]) || 1) : 1;
      const id = (iId >= 0 && cleanText(cols[iId])) ? cleanText(cols[iId]) : generateId('plt-csv');
      state.plant.push({
        id,
        date,
        room,
        strain,
        ec,
        wc,
        lst,
        height,
        nutrient: cleanText(cols[iNut]),
        notes: cleanText(cols[iNotes]),
        samples: [{ id: generateId('smp'), ec, wc, lst, height, recordedAt: nowIso }],
        sampleCount: Math.max(1, Math.round(sampleCount)),
        syncStatus: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      added++;
    }
    savePlant(state);
    return { type: 'plant', added };
  } else {
    const iDate = colIdx(['date'], 0);
    const iTime = colIdx(['time'], 1);
    const iRoom = colIdx(['room', 'zone'], 2);
    const iTemp = colIdx(['temp'], 3);
    const iRh = colIdx(['humidity', 'rh'], 4);
    const iVpd = colIdx(['vpd'], 5);
    const iNotes = colIdx(['note'], 6);
    const iId = colIdx(['record id', 'id'], -1);

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const date = String(cols[iDate] || '').trim().slice(0, 10);
      const time = String(cols[iTime] || '12:00').trim();
      const room = normalizeRoomFn(cols[iRoom]);
      const temp = cleanNum(cols[iTemp]);
      const rh = normalizePct(cols[iRh]);
      let vpd = cleanNum(cols[iVpd]);
      if (vpd === null && temp !== null && rh !== null) vpd = calcVpdFn(temp, rh);
      if (!date || !room || temp === null) continue;
      const id = (iId >= 0 && cleanText(cols[iId])) ? cleanText(cols[iId]) : generateId('env-csv');
      state.env.push({
        id,
        date,
        time,
        room,
        temp,
        rh,
        leafTemp: null,
        useLeafVpd: false,
        vpd,
        notes: cleanText(cols[iNotes]),
        syncStatus: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      added++;
    }
    saveEnv(state);
    return { type: 'env', added };
  }
}
